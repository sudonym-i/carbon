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
  state: 'queued' | 'running';
  stream: string;
}

export const setRun = StateEffect.define<{ id: string; pos: number; state: RunInfo['state'] }>({
  map: (v, ch) => ({ ...v, pos: ch.mapPos(v.pos, 1) }),
});
export const appendStream = StateEffect.define<{ id: string; text: string }>();
export const endRun = StateEffect.define<string>();

const MAX_STREAM = 20000;

export const runs = StateField.define<RunInfo[]>({
  create: () => [],
  update(list, tr) {
    if (tr.docChanged) list = list.map((r) => ({ ...r, pos: tr.changes.mapPos(r.pos, 1) }));
    for (const e of tr.effects) {
      if (e.is(setRun)) {
        const prev = list.find((r) => r.id === e.value.id);
        list = prev ? list.map((r) => (r.id === e.value.id ? { ...r, ...e.value } : r)) : [...list, { ...e.value, stream: '' }];
      } else if (e.is(appendStream)) {
        list = list.map((r) => (r.id === e.value.id ? { ...r, stream: (r.stream + e.value.text).slice(-MAX_STREAM) } : r));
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
  const next = cells[cells.indexOf(cell) + 1];
  if (next) {
    const line = view.state.doc.lineAt(next.from);
    const at = Math.min(view.state.doc.length, line.to + 1);
    view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
  } else {
    const end = view.state.doc.lineAt(cell.output?.to ?? cell.to).to;
    view.dispatch({ selection: { anchor: end }, scrollIntoView: true });
  }
  return true;
}

export function runAllCommand(view: EditorView): boolean {
  if (!runner || !findCells(view.state.doc.toString()).length) return false;
  runner.runAll(view);
  return true;
}
