/**
 * Running Python cells: one kernel per open note, cells of a note run one after
 * another, and each finished run is written back into the note as a generated
 * output region (see `cells.ts`). Nothing runs unless the user asks.
 */
import type { EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { remove } from '@tauri-apps/plugin-fs';
import { noteState, updateNote } from '../app/notes';
import { current, dirOf, displayName, requireVault, store, tabs, vault, vaultKey, view } from '../app/state';
import { animate } from '../app/dom';
import { toast } from '../app/ui';
import { FileVault, parentDir } from '../vault';
import { buildOutput, findCells, hash, imageExpr, Part, pngWidth, svgWidth, typstString } from './cells';
import { Done, execCell, interruptKernel, kernelInput, onInput, onStream, shutdownAllKernels, shutdownKernel, startKernel } from './kernel';
import { appendStream, endRun, MAX_STREAM, runs, setCellRunner, setPrompt, setRun } from './status';

const OUT_DIR = '.carbon/out';

/** Interpreter setting for the open folder; '' means find one automatically. */
export const pythonSetting = () => store.get(vaultKey('python')) ?? '';
export const setPythonSetting = (v: string) => store.set(vaultKey('python'), v.trim());

let seq = 0;
/** Run id → note path, to route streamed output. */
const runNote = new Map<string, string>();
/** Run ids whose results are dropped (kernel restarted meanwhile). */
const cancelled = new Set<string>();
/** Per note: the end of its queue of runs. */
const queues = new Map<string, Promise<unknown>>();
/** Notes with a kernel started, by note path → kernel id. */
const kernels = new Map<string, string>();

const kernelId = (path: string) => requireVault().abs(path);

/** Where a note's plots go, relative to the note's folder. */
const outFolder = (path: string) => `${OUT_DIR}/${displayName(path).replace(/[\\/"]/g, '-')}`;

function bytesFromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Turn kernel outputs into Typst parts, saving images next to the note. */
async function toParts(path: string, codeHash: string, outputs: Done['outputs']): Promise<Part[]> {
  const v = requireVault();
  const parts: Part[] = [];
  for (const o of outputs) {
    if (o.kind !== 'svg' && o.kind !== 'png') {
      parts.push(o);
      continue;
    }
    const bytes = o.kind === 'svg' ? new TextEncoder().encode(o.data) : bytesFromBase64(o.data);
    const width = o.kind === 'svg' ? svgWidth(o.data) : pngWidth(bytes);
    if (v instanceof FileVault) {
      // A single open file has no folder to save into: embed SVGs in the note.
      if (o.kind === 'svg') parts.push({ kind: 'image', expr: imageExpr(`bytes(${typstString(o.data)})`, width, 'svg') });
      else parts.push({ kind: 'text', text: '[image not saved: open the folder to keep images from cells]' });
      continue;
    }
    const rel = `${outFolder(path)}/${codeHash}-${hash(o.data)}.${o.kind}`;
    const vaultPath = dirOf(path) + rel;
    if (!(await v.exists(vaultPath))) await v.writeBytes(vaultPath, bytes);
    parts.push({ kind: 'image', expr: imageExpr(typstString(rel), width) });
  }
  return parts;
}

function runFor(state: EditorState, id: string) {
  return state.field(runs, false)?.find((r) => r.id === id);
}

/** Output that came since the last frame, by run. */
const streamed = new Map<string, string>();
let frame = 0;

/** A cell may print thousands of times a second: the editor gets it once per frame. */
function stream(id: string, text: string) {
  const all = (streamed.get(id) ?? '') + text;
  // Frames stop while the window is covered; only the end is ever shown.
  streamed.set(id, all.length > 10 * MAX_STREAM ? all.slice(-MAX_STREAM) : all);
  frame ||= requestAnimationFrame(flushStreams);
}

function flushStreams() {
  cancelAnimationFrame(frame);
  frame = 0;
  const texts = [...streamed];
  streamed.clear();
  for (const [id, text] of texts) {
    const path = runNote.get(id);
    if (path) updateNote(path, () => ({ effects: appendStream.of({ id, text }) }));
  }
}

/** Ease in the output that was just written at `pos`. */
function fadeInOutput(pos: number) {
  const v = view();
  const el = [...v.contentDOM.querySelectorAll<HTMLElement>('.cb-output')].find((o) => v.posAtDOM(o) === pos);
  if (el) animate(el, [{ opacity: 0 }, { opacity: 1 }], 180);
}

/** Write a finished run's outputs under its cell. */
async function writeOutput(path: string, id: string, done: Done) {
  const before = noteState(path);
  const run = before && runFor(before, id);
  if (!before || !run) return;
  const cell = findCells(before.doc.toString()).find((c) => c.from === run.pos);
  if (!cell) return;
  const region = buildOutput(cell.hash, done.count, await toParts(path, cell.hash, done.outputs));
  let at = -1;
  updateNote(path, (state) => {
    // Find the cell again: the note may have changed while images were saved.
    const r = runFor(state, id);
    const c = r && findCells(state.doc.toString()).find((x) => x.from === r.pos);
    if (!c) return null;
    const from = c.to;
    const to = c.output?.to ?? c.to;
    const insert = region ? `\n${region}` : '';
    if (state.sliceDoc(from, to) === insert) return null;
    if (insert) at = from + 1;
    return { changes: { from, to, insert }, annotations: [isolateHistory.of('full')], userEvent: 'carbon.output' };
  });
  if (at >= 0 && path === current.get()) fadeInOutput(at);
}

/**
 * Queue a cell. With `stopOnError`, a failure cancels the note's other queued
 * runs before the next one can start (it starts as soon as this job settles).
 */
async function runCell(view: EditorView, pos: number, stopOnError = false): Promise<boolean> {
  const path = current.get();
  const v = vault.get();
  if (!path || !v) return false;
  const cell = findCells(view.state.doc.toString()).find((c) => c.from === pos);
  if (!cell) return false;
  const id = `r${++seq}`;
  const prev = queues.get(path) ?? Promise.resolve();
  view.dispatch({ effects: setRun.of({ id, pos: cell.from, state: 'queued' }) });

  const job = prev.then(async (): Promise<boolean> => {
    // Run the code as it is now, not as it was when queued.
    const state = noteState(path);
    const r = state && runFor(state, id);
    const now = r && state && findCells(state.doc.toString()).find((c) => c.from === r.pos);
    if (!now || cancelled.has(id)) return false;
    updateNote(path, () => ({ effects: setRun.of({ id, pos: r.pos, state: 'running', since: Date.now() }) }));
    const kid = kernelId(path);
    const cwd = parentDir(kid);
    await startKernel(kid, pythonSetting(), cwd, v.root);
    kernels.set(path, kid);
    if (cancelled.has(id)) return false; // stopped while Python was starting
    runNote.set(id, path);
    const done = await execCell(kid, id, now.code);
    if (!cancelled.has(id)) await writeOutput(path, id, done);
    return done.ok;
  }).then(
    (ok) => {
      if (!ok && stopOnError) cancelQueued(path);
      return ok;
    },
    (e) => {
      if (stopOnError) cancelQueued(path);
      throw e;
    },
  );
  const settled = job.catch(() => false);
  queues.set(path, settled);
  try {
    return await job;
  } catch (e) {
    toast(String((e as Error)?.message ?? e), { kind: 'error', title: 'Could not run cell' });
    return false;
  } finally {
    const kid = kernels.get(path);
    if (kid && stopping.has(kid)) {
      clearTimeout(stopping.get(kid));
      stopping.delete(kid);
    }
    runNote.delete(id);
    streamed.delete(id);
    cancelled.delete(id);
    updateNote(path, () => ({ effects: endRun.of(id) }));
    if (queues.get(path) === settled) queues.delete(path);
  }
}

async function runAll(view: EditorView) {
  const path = current.get();
  if (!path) return;
  const starts = findCells(view.state.doc.toString()).map((c) => c.from);
  // Queue them all at once (so they show as queued); the first error cancels the rest.
  await Promise.all(starts.map((pos) => runCell(view, pos, true)));
}

/** Drop queued runs of a note (they will not start). */
function cancelQueued(path: string) {
  const state = noteState(path);
  for (const r of state?.field(runs, false) ?? []) if (r.state === 'queued') cancelled.add(r.id);
}

/** Kernels sent an interrupt whose cell has not stopped yet → force-stop timer. */
const stopping = new Map<string, ReturnType<typeof setTimeout>>();
/** How long a cell gets to honour KeyboardInterrupt before its kernel is killed. */
const FORCE_STOP_MS = 2500;

const isRunning = (path: string) => (noteState(path)?.field(runs, false) ?? []).some((r) => r.state !== 'queued');

/** Kill a note's kernel: for a cell stuck in C code or swallowing KeyboardInterrupt. */
function forceStop(path: string, kid: string) {
  clearTimeout(stopping.get(kid));
  stopping.delete(kid);
  if (kernels.get(path) !== kid || !isRunning(path)) return;
  kernels.delete(path);
  shutdownKernel(kid).catch(() => undefined);
  toast('The cell did not respond to the interrupt, so its kernel was stopped. Variables are cleared.', { title: 'Kernel stopped' });
}

/**
 * Stop the running cell: KeyboardInterrupt first; if the cell is still running
 * after a moment (or Stop is pressed again), the kernel is killed.
 */
export function interrupt() {
  const path = current.get();
  if (!path) return;
  cancelQueued(path);
  // Show at once that it was heard: the cell may take a while to stop.
  const running = (noteState(path)?.field(runs, false) ?? []).filter((r) => r.state === 'running');
  if (running.length) updateNote(path, () => ({ effects: running.map(({ id, pos }) => setRun.of({ id, pos, state: 'stopping' })) }));
  const kid = kernels.get(path);
  if (!kid) return running.forEach((r) => cancelled.add(r.id));
  if (stopping.has(kid)) return forceStop(path, kid);
  interruptKernel(kid).catch(() => undefined);
  stopping.set(kid, setTimeout(() => forceStop(path, kid), FORCE_STOP_MS));
}

export async function restartKernel() {
  const path = current.get();
  if (!path) return;
  const state = noteState(path);
  for (const r of state?.field(runs, false) ?? []) cancelled.add(r.id);
  const kid = kernels.get(path);
  kernels.delete(path);
  if (kid) await shutdownKernel(kid).catch(() => undefined);
  toast('Variables are cleared. The next run starts a fresh Python.', { title: 'Kernel restarted' });
}

/** Remove every output region from the note, and its saved plots. */
export async function clearOutputs(view: EditorView) {
  const path = current.get();
  if (!path) return;
  const cells = findCells(view.state.doc.toString()).filter((c) => c.output);
  if (cells.length) {
    view.dispatch({
      changes: cells.map((c) => ({ from: c.to, to: c.output!.to })),
      annotations: [isolateHistory.of('full')],
      userEvent: 'carbon.output',
    });
  }
  const v = requireVault();
  if (!(v instanceof FileVault)) {
    const dir = v.abs(dirOf(path) + outFolder(path));
    await remove(dir, { recursive: true }).catch(() => undefined);
  }
}

/** Answer a cell waiting in `input()`. */
function reply(runId: string, value: string | null) {
  const path = runNote.get(runId);
  const kid = path && kernels.get(path);
  if (!path || !kid) return;
  updateNote(path, () => ({ effects: setPrompt.of({ id: runId, prompt: null }) }));
  kernelInput(kid, value).catch((e) => toast(String(e), { kind: 'error', title: 'Could not send input' }));
}

export function initPython() {
  setCellRunner({ run: runCell, runAll, interrupt, reply });
  onInput((id, text, password) => {
    flushStreams(); // what it printed comes before what it asks
    const path = runNote.get(id);
    if (path) updateNote(path, () => ({ effects: setPrompt.of({ id, prompt: { text, password } }) }));
  });
  onStream(stream);
  // A note's kernel stops when its last tab closes, and all stop with the folder.
  tabs.subscribe((list) => {
    for (const [path, kid] of kernels) {
      if (list.some((t) => t.path === path)) continue;
      kernels.delete(path);
      shutdownKernel(kid).catch(() => undefined);
    }
  });
  vault.subscribe(() => {
    kernels.clear();
    shutdownAllKernels().catch(() => undefined);
  });
}
