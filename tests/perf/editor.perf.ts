// @vitest-environment happy-dom
/** Editor costs: live-preview decorations and keystrokes. Results → perf/results/editor.json */
import { afterAll, describe, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { mathNote, note } from '../support/corpus';
import { benchmark, record, summarize, type Metric } from '../support/perf';

vi.mock('../../src/typst/render', () => ({
  assetsKey: () => 0,
  defaultsKey: () => 0,
  currentNoteDir: () => '',
  renderedBefore: () => undefined,
  renderMath: async () => ({ svg: '<svg></svg>' }),
  renderBlock: async () => ({ svg: '<svg></svg>' }),
}));

const { editorExtensions } = await import('../../src/editor/setup');
const { livePreview, outline } = await import('../../src/editor/livePreview');

const results: Record<string, Metric> = {};
const bench = (name: string, fn: () => unknown) => it(name, () => void (results[name] = summarize(benchmark(fn), 'ms')));
afterAll(() => record('editor', results));

describe('editor', () => {
  for (const kb of [20, 200, 1000]) {
    const doc = EditorState.create({ doc: note(kb * 1000) }).doc;
    const ext = editorExtensions(() => {});
    bench(`decorations from scratch ${kb}KB`, () => EditorState.create({ doc, extensions: ext }).field(livePreview));
    let s = EditorState.create({ doc, extensions: ext });
    bench(`keystroke ${kb}KB`, () => {
      s = s.update({ changes: { from: 100, insert: 'x' } }).state;
      s.field(livePreview);
    });
    bench(`cursor move ${kb}KB`, () => {
      s = s.update({ selection: { anchor: (s.selection.main.head + 997) % s.doc.length } }).state;
      s.field(livePreview);
    });
    bench(`outline ${kb}KB`, () => outline(doc));
  }

  // What else runs per keystroke, outside CodeMirror (src/app/notes.ts, header.ts, sidebar.ts):
  // the autosave snapshot, the status-bar word count and the sidebar outline all re-read the whole note.
  const big = EditorState.create({ doc: note(200_000) }).doc;
  bench('doc.toString 200KB', () => big.toString());
  bench('word count 200KB', () => big.toString().match(/[\p{L}\p{N}]+/gu)?.length);
  {
    let s = EditorState.create({ doc: big, extensions: editorExtensions(() => {}) });
    bench('keystroke + app subscribers 200KB', () => {
      s = s.update({ changes: { from: 100, insert: 'x' } }).state;
      s.field(livePreview);
      s.doc.toString(); // pendingSave snapshot
      s.doc.toString().match(/[\p{L}\p{N}]+/gu); // word count
      outline(s.doc); // sidebar outline (full parse)
    });
  }

  // Typing in the note's rules (`#set …`) changes the preamble every keystroke → full rebuild.
  {
    let s = EditorState.create({ doc: big, extensions: editorExtensions(() => {}) });
    const at = s.doc.toString().indexOf('size: 11pt') + 'size: 1'.length;
    let i = 0;
    bench('preamble keystroke 200KB', () => {
      s = s.update({ changes: i++ % 2 ? { from: at, to: at + 1 } : { from: at, insert: '1' } }).state;
      s.field(livePreview);
    });
  }

  // A math-heavy note: how many widgets the decoration pass creates.
  {
    const doc = EditorState.create({ doc: mathNote(200) }).doc;
    const ext = editorExtensions(() => {});
    bench('decorations from scratch math-heavy (200 parts)', () => EditorState.create({ doc, extensions: ext }).field(livePreview));
    let s = EditorState.create({ doc, extensions: ext });
    bench('keystroke math-heavy (200 parts)', () => {
      s = s.update({ changes: { from: s.doc.length - 2, insert: 'x' } }).state;
      s.field(livePreview);
    });
  }
});
