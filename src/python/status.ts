/**
 * Editor-side state of running cells (spinner, streamed output) and the
 * commands the editor binds. Kept free of app imports so the editor can use it;
 * `run.ts` plugs in the actual runner.
 */
import { StateEffect, StateField } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { cellAt, findCells } from './cells';

export interface RunInfo {
  id: string;
  /** Start of the cell, mapped through edits made while it runs. */
  pos: number;
  /** `stopping`: asked to stop, and not done yet. */
  state: 'queued' | 'running' | 'stopping';
  /** When it started running (epoch ms). */
  since: number | null;
  stream: string;
  /** Set while the cell waits in `input()`. */
  prompt: { text: string; password: boolean } | null;
}

export const setRun = StateEffect.define<{ id: string; pos: number; state: RunInfo['state']; since?: number }>({
  map: (v, ch) => ({ ...v, pos: ch.mapPos(v.pos, 1) }),
});
export const appendStream = StateEffect.define<{ id: string; text: string }>();
export const endRun = StateEffect.define<string>();
export const setPrompt = StateEffect.define<{ id: string; prompt: RunInfo['prompt'] }>();

/** How much of the end of a running cell's output is shown. */
export const MAX_STREAM = 20000;

export const runs = StateField.define<RunInfo[]>({
  create: () => [],
  update(list, tr) {
    if (tr.docChanged) list = list.map((r) => ({ ...r, pos: tr.changes.mapPos(r.pos, 1) }));
    for (const e of tr.effects) {
      if (e.is(setRun)) {
        const prev = list.find((r) => r.id === e.value.id);
        list = prev ? list.map((r) => (r.id === e.value.id ? { ...r, ...e.value } : r)) : [...list, { since: null, ...e.value, stream: '', prompt: null }];
      } else if (e.is(appendStream)) {
        list = list.map((r) => (r.id === e.value.id ? { ...r, stream: (r.stream + e.value.text).slice(-MAX_STREAM) } : r));
      } else if (e.is(setPrompt)) {
        list = list.map((r) => (r.id === e.value.id ? { ...r, prompt: e.value.prompt } : r));
      } else if (e.is(endRun)) {
        list = list.filter((r) => r.id !== e.value);
      }
    }
    return list;
  },
});

export interface CellRunner {
  run(view: EditorView, pos: number): Promise<boolean>;
  runAll(view: EditorView): Promise<void>;
  interrupt(): void;
  /** Answer the `input()` a run waits in; `null` sends end-of-input. */
  reply(runId: string, value: string | null): void;
}

let runner: CellRunner | null = null;
export function setCellRunner(r: CellRunner) {
  runner = r;
}
export const cellRunner = () => runner;

/** Shift-Enter: run the cell under the cursor, then move to the next cell. */
export function runCellCommand(view: EditorView): boolean {
  const pos = view.state.selection.main.head;
  const cells = findCells(view.state.doc.toString());
  const cell = cellAt(cells, pos);
  if (!cell || !runner) return false;
  runner.run(view, cell.from);
  // Move into the next cell's code, else to the line after this cell and its
  // output (added if the note ends there), so the output shows rendered.
  const { doc } = view.state;
  const next = cells[cells.indexOf(cell) + 1];
  if (next) {
    const line = doc.lineAt(next.from);
    view.dispatch({ selection: { anchor: Math.min(doc.length, line.to + 1) }, scrollIntoView: true });
  } else {
    const end = doc.lineAt(cell.output?.to ?? cell.to);
    if (end.number < doc.lines) view.dispatch({ selection: { anchor: doc.line(end.number + 1).from }, scrollIntoView: true });
    else view.dispatch({ changes: { from: end.to, insert: '\n' }, selection: { anchor: end.to + 1 }, scrollIntoView: true });
  }
  return true;
}

export function runAllCommand(view: EditorView): boolean {
  if (!runner || !findCells(view.state.doc.toString()).length) return false;
  runner.runAll(view);
  return true;
}
