// @vitest-environment happy-dom
/** Editor costs: live-preview decorations and keystrokes. Results → perf/results/editor.json */
import { afterAll, describe, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { note } from '../support/corpus';
import { benchmark, record, summarize, type Metric } from '../support/perf';

vi.mock('../../src/typst/render', () => ({
  assetsKey: () => 0,
  defaultsKey: () => 0,
  currentNoteDir: () => '',
  renderMath: async () => ({ svg: '<svg></svg>' }),
  renderBlock: async () => ({ svg: '<svg></svg>' }),
}));

const { editorExtensions } = await import('../../src/editor/setup');
const { livePreview, outline } = await import('../../src/editor/livePreview');

const results: Record<string, Metric> = {};
const bench = (name: string, fn: () => unknown) => it(name, () => void (results[name] = summarize(benchmark(fn), 'ms')));
afterAll(() => record('editor', results));

describe('editor', () => {
  for (const kb of [20, 200]) {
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
});
