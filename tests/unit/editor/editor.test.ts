// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';

// The real renderer needs the Typst wasm; inline widgets get a stub SVG instead.
vi.mock('../../../src/typst/render', () => ({
  assetsKey: () => 0,
  defaultsKey: () => 0,
  currentNoteDir: () => '',
  renderMath: vi.fn(async (src: string) => ({ svg: `<svg data-src="${src.replace(/"/g, '')}"></svg>` })),
  renderBlock: vi.fn(async (src: string) => ({ svg: `<svg data-src="${src.replace(/"/g, '')}"></svg>` })),
}));

const { editorExtensions } = await import('../../../src/editor/setup');
const { livePreview, outline } = await import('../../../src/editor/livePreview');

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

function make(doc: string, cursor = 0) {
  const parent = document.createElement('div');
  document.body.append(parent);
  view = new EditorView({ parent, state: EditorState.create({ doc, selection: { anchor: cursor }, extensions: editorExtensions(() => {}) }) });
  return view;
}
const key = (v: EditorView, k: string, mods: Partial<KeyboardEventInit> = {}) =>
  runScopeHandlers(v, new KeyboardEvent('keydown', { key: k, ...mods }), 'editor');
const isMac = /Mac/.test(navigator.platform);
const mod = isMac ? { metaKey: true } : { ctrlKey: true };

/** Ranges of the doc that live preview hides (replace decorations without a widget). */
function hidden(v: EditorView): string[] {
  const out: string[] = [];
  v.state.field(livePreview).between(0, v.state.doc.length, (from, to, deco) => {
    if ((deco.spec as any).widget === undefined && (deco as any).point && to > from) out.push(v.state.sliceDoc(from, to));
  });
  return out;
}

describe('live preview: cursor reveals markup', () => {
  it.each([
    ['a *bold* c', 'bold', ['*', '*']],
    ['a _emph_ c', 'emph', ['_', '_']],
    ['= Heading', 'Heading', ['= ']],
  ])('%j', (doc, word, markers) => {
    const v = make(doc + '\n\nother', doc.length + 3);
    expect(hidden(v)).toEqual(markers);
    v.dispatch({ selection: { anchor: doc.indexOf(word) + 1 } });
    expect(hidden(v)).toEqual([]);
  });

  it('math is replaced by a rendered widget away from the cursor', () => {
    const v = make('x $a^2$ y\n\nz', 12);
    const widgets: string[] = [];
    v.state.field(livePreview).between(0, v.state.doc.length, (from, to, deco) => {
      if ((deco.spec as any).widget) widgets.push(v.state.sliceDoc(from, to));
    });
    expect(widgets).toContain('$a^2$');
  });
});

describe('degenerate markup does not crash the editor', () => {
  // These used to throw "Mark decorations may not be empty" from the decoration field.
  it.each(['Some text\n\n```', 'Some text\n\n```python', 'x #link("") y', '/ : d'])('%j', (doc) => {
    const v = make(doc, 0);
    v.dispatch({ selection: { anchor: v.state.doc.length } });
    v.dispatch({ changes: { from: v.state.doc.length, insert: '\n' } });
    expect(v.state.doc.toString()).toBe(doc + '\n');
  });
});

describe('outline', () => {
  it('lists headings with level and position', () => {
    const doc = '= One\ntext\n== Two *b*\n```\n= not\n```\n=== Three';
    const o = outline(EditorState.create({ doc }).doc);
    expect(o.map((h) => [h.level, h.title])).toEqual([
      [1, 'One'],
      [2, 'Two *b*'],
      [3, 'Three'],
    ]);
    expect(o[1].pos).toBe(doc.indexOf('== Two'));
  });
});

describe('list continuation', () => {
  it.each([
    ['- item', '- item\n- '],
    ['+ item', '+ item\n+ '],
    ['3. item', '3. item\n4. '],
    ['  - nested', '  - nested\n  - '],
  ])('%j + Enter', (doc, expected) => {
    const v = make(doc, doc.length);
    expect(key(v, 'Enter')).toBe(true);
    expect(v.state.doc.toString()).toBe(expected);
    expect(v.state.selection.main.head).toBe(expected.length);
  });

  it('Enter on an empty item ends the list', () => {
    const v = make('- a\n- ', 6);
    key(v, 'Enter');
    expect(v.state.doc.toString()).toBe('- a\n');
  });

  it('term items do not continue; plain lines insert a newline', () => {
    const t = make('/ T: d', 6);
    key(t, 'Enter');
    expect(t.state.doc.toString()).toBe('/ T: d\n');
  });
});

describe('markup toggles', () => {
  it.each([
    ['b', '*'],
    ['i', '_'],
    ['m', '$'],
  ])('Mod-%s wraps and unwraps the selection', (k, marker) => {
    const v = make('hello world');
    v.dispatch({ selection: EditorSelection.range(0, 5) });
    key(v, k, mod);
    expect(v.state.doc.toString()).toBe(`${marker}hello${marker} world`);
    expect(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to)).toBe('hello');
    key(v, k, mod);
    expect(v.state.doc.toString()).toBe('hello world');
  });

  it('with an empty selection inserts a pair around the cursor', () => {
    const v = make('ab', 1);
    key(v, 'b', mod);
    expect(v.state.doc.toString()).toBe('a**b');
    expect(v.state.selection.main.head).toBe(2);
  });
});
