// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';

// The real renderer needs the Typst wasm; inline widgets get a stub SVG instead.
vi.mock('../../../src/typst/render', () => ({
  assetsKey: () => 0,
  defaultsKey: () => 0,
  currentNoteDir: () => '',
  renderedBefore: () => undefined,
  renderMath: vi.fn(async (src: string) => ({ svg: `<svg data-src="${src.replace(/"/g, '')}"></svg>` })),
  renderBlock: vi.fn(async (src: string) => ({ svg: `<svg data-src="${src.replace(/"/g, '')}"></svg>` })),
}));

const { editorExtensions } = await import('../../../src/editor/setup');
const { renderBlock, renderMath } = await import('../../../src/typst/render');
const { parse } = await import('../../../src/typst/parse');
const { appendStream, setPrompt, setRun } = await import('../../../src/python/status');
const { inCurrentStyle, livePreview, outline, refreshRender } = await import('../../../src/editor/livePreview');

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

describe('output of a running cell', () => {
  const doc = '```python\nx = input()\n```\n';
  const started = () => {
    const v = make(doc, doc.length);
    v.dispatch({ effects: setRun.of({ id: 'r1', pos: 0, state: 'running' }) });
    return v;
  };
  const q = <T extends Element>(v: EditorView, s: string) => v.dom.querySelector<T & HTMLElement>(`.cb-cell-stream ${s}`);

  it('grows in place, and keeps a half-typed answer', () => {
    const v = started();
    v.dispatch({ effects: setPrompt.of({ id: 'r1', prompt: { text: 'Name?', password: false } }) });
    const input = q<HTMLInputElement>(v, 'input')!;
    input.value = 'Ad';
    v.dispatch({ effects: appendStream.of({ id: 'r1', text: 'one\n' }) });
    const pre = q(v, 'pre')!;
    expect(pre.nextElementSibling).toBe(input.parentElement);
    v.dispatch({ effects: appendStream.of({ id: 'r1', text: 'two\n' }) });
    expect(q(v, 'pre')).toBe(pre);
    expect(pre.textContent).toBe('one\ntwo\n');
    expect(q(v, 'input')).toBe(input);
    expect(input.value).toBe('Ad');
  });

  it('a new question gets a new field', () => {
    const v = started();
    const ask = (text: string | null) => v.dispatch({ effects: setPrompt.of({ id: 'r1', prompt: text === null ? null : { text, password: false } }) });
    v.dispatch({ effects: appendStream.of({ id: 'r1', text: 'hi\n' }) });
    ask('One?');
    const first = q<HTMLInputElement>(v, 'input')!;
    first.value = 'x';
    ask('Two?');
    expect(q(v, '.cb-cell-input')!.textContent).toBe('Two?');
    const second = q<HTMLInputElement>(v, 'input')!;
    expect(second.value).toBe('');
    // Answered: the same question again is another one.
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    v.dispatch({ effects: [appendStream.of({ id: 'r1', text: 'more\n' }), setPrompt.of({ id: 'r1', prompt: { text: 'Two?', password: false } })] });
    expect(q<HTMLInputElement>(v, 'input')!.disabled).toBe(false);
    expect(v.dom.querySelectorAll('.cb-cell-input')).toHaveLength(1);
    ask(null);
    expect(q(v, 'input')).toBeNull();
    expect(q(v, 'pre')!.textContent).toBe('hi\nmore\n');
  });
});

describe('outline', () => {
  it('lists headings with level and position', () => {
    const doc = '= One\ntext\n== Two *b*\n```\n= not\n```\n=== Three';
    const o = outline(make(doc).state);
    expect(o.map((h) => [h.level, h.title])).toEqual([
      [1, 'One'],
      [2, 'Two *b*'],
      [3, 'Three'],
    ]);
    expect(o[1].pos).toBe(doc.indexOf('== Two'));
  });
});

describe('line breaks in math', () => {
  /** Type into `doc` at its `|` (Enter and Backspace as keys, the rest as text). Returns the doc with `|` at the cursor. */
  function typed(doc: string, ...input: string[]): string {
    const at = doc.indexOf('|');
    const v = make(doc.replace('|', ''), at);
    for (const s of input) {
      if (s === 'Enter' || s === 'Backspace') {
        key(v, s);
        continue;
      }
      const { from, to } = v.state.selection.main;
      const insert = () => v.state.replaceSelection(s);
      if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, s, () => v.state.update(insert())))) v.dispatch(insert());
    }
    const { head } = v.state.selection.main;
    return `${v.state.sliceDoc(0, head)}|${v.state.sliceDoc(head)}`;
  }

  it('a `\\` before the closing `$` does not turn the rest of the note into math', () => {
    typed('$a|$\n\nText $x$ more', '\\');
    const text = view!.state.doc.toString();
    const maths = parse(text).filter((nd) => nd.type === 'math');
    expect(maths.map((nd) => text.slice(nd.from, nd.to))).toEqual(['$a\\ $', '$x$']);
  });

  it.each([
    ['new row', '$a |$', ['\\', 'Enter'], '$a \\\n|$'],
    ['new row in a display equation', '$ a | $', ['\\', 'Enter', 'b'], '$ a \\\nb| $'],
    ['indented row', '$\n  a | $', ['\\', 'Enter', 'b'], '$\n  a \\\n  b| $'],
    ['escaped brace', '$a |$', ['\\', '{'], '$a \\{|$'],
    ['escaped dollar', '$a |$', ['\\', '$'], '$a \\$|$'],
    ['own space', '$a |$', ['\\', ' ', 'b'], '$a \\ b|$'],
    ['two backslashes', '$a |$', ['\\', '\\'], '$a \\\\|$'],
    ['backspace', '$a |$', ['\\', 'Backspace'], '$a |$'],
    ['not at the end', '$a | b$', ['\\'], '$a \\| b$'],
    ['outside math', 'a | $b$', ['\\'], 'a \\| $b$'],
    ['right before an opening $', 'a |$b$', ['\\'], 'a \\|$b$'],
    ['rows starting with a sign are not lists', '$ a \\\n+ b | $', ['\\', 'Enter'], '$ a \\\n+ b \\\n| $'],
    ['nor is a lone sign', '$ a \\\n- | $', ['Enter'], '$ a \\\n- \n| $'],
  ])('%s', (_name, doc, input, expected) => {
    expect(typed(doc, ...input)).toBe(expected);
  });
});

describe('preview of the inline equation being edited', () => {
  const tip = () => document.querySelector<HTMLElement>('.cb-math-tip');
  /** What the preview shows: the rendered source, an error, or null when there is none. */
  const shown = () => {
    const el = tip();
    if (!el || el.classList.contains('cb-math-tip-empty')) return null;
    return el.querySelector('svg')?.getAttribute('data-src') ?? el.textContent;
  };
  const settle = () => new Promise((r) => setTimeout(r));
  /** Equations with `bad` in them do not compile. */
  const compile = async (src: string) => (src.includes('bad') ? { error: `cannot compile ${src}` } : { svg: `<svg data-src="${src}"></svg>` });
  const type = async (v: EditorView, from: number, to: number, insert: string) => {
    v.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
    await settle();
  };
  beforeEach(() => void vi.mocked(renderMath).mockImplementation(compile));

  it('shows while the cursor is in an inline equation only', async () => {
    const v = make('ab $x1$ cd\n\n$ y $\n\nend', 5);
    await settle();
    expect(shown()).toBe('$x1$');
    v.dispatch({ selection: { anchor: 0 } });
    expect(tip()).toBeNull();
    v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf('y') } });
    expect(tip()).toBeNull(); // has its preview in the text
  });

  it('keeps the last version that compiled', async () => {
    const v = make('ab $x2$ cd', 6);
    await settle();
    await type(v, 6, 6, '+bad');
    expect(shown()).toBe('$x2$');
    await type(v, 0, 0, 'more ');
    v.dispatch({ selection: { anchor: 10 } });
    await type(v, 11, 15, '+y');
    expect(v.state.doc.toString()).toBe('more ab $x2+y$ cd');
    expect(shown()).toBe('$x2+y$');
  });

  it('shows the error when no version compiled yet, until one does', async () => {
    const v = make('$bad3$ and $x3$', 1);
    await settle();
    expect(shown()).toBe('cannot compile $bad3$');
    await type(v, 1, 4, 'z');
    expect(shown()).toBe('$z3$');
    await type(v, 1, 2, 'bad');
    expect(shown()).toBe('$z3$');
  });

  it('does not carry a version over to another equation', async () => {
    const v = make('$x4$ and $bad4$', 2);
    await settle();
    expect(shown()).toBe('$x4$');
    v.dispatch({ selection: { anchor: 11 } });
    await settle();
    expect(shown()).toBe('cannot compile $bad4$');
  });

  it('is hidden for an empty equation', async () => {
    const v = make('a $$ b', 3);
    await settle();
    expect(shown()).toBeNull();
    await type(v, 3, 3, 'x5');
    expect(shown()).toBe('$x5$');
    await type(v, 3, 5, '');
    expect(shown()).toBeNull();
  });

  it('compiles one version at a time, then only the latest', async () => {
    const waiting = new Map<string, () => void>();
    vi.mocked(renderMath).mockImplementation((src) => new Promise((r) => waiting.set(src, () => void compile(src).then(r))));
    const v = make('$x6$', 3);
    await type(v, 3, 3, 'a');
    await type(v, 4, 4, 'b');
    expect([...waiting.keys()]).toEqual(['$x6$']);
    waiting.get('$x6$')!();
    await settle();
    expect(shown()).toBe('$x6$');
    expect([...waiting.keys()]).toEqual(['$x6$', '$x6ab$']);
    waiting.get('$x6ab$')!();
    await settle();
    expect(shown()).toBe('$x6ab$');
  });
});

describe('rendered blocks while they change', () => {
  const settle = () => new Promise((r) => setTimeout(r));
  let waiting: Map<string, (res?: { error: string }) => void>;
  beforeEach(() => {
    waiting = new Map();
    vi.mocked(renderBlock).mockImplementation((src) => new Promise((r) => waiting.set(src, (res) => r(res ?? { svg: `<svg data-src="${src}"></svg>` }))));
  });
  afterEach(() => void vi.mocked(renderBlock).mockReset());
  const block = () => document.querySelector<HTMLElement>('.cb-block')!;
  const shown = () => block().querySelector('svg')?.getAttribute('data-src') ?? block().textContent;
  const finish = async (src: string, res?: { error: string }) => {
    waiting.get(src)!(res);
    waiting.delete(src);
    await settle();
  };
  const at = (v: EditorView, text: string) => v.state.doc.toString().indexOf(text);
  const type = (v: EditorView, pos: number, insert: string) => v.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length } });

  it('keeps the last render below the source, and skips versions typed over', async () => {
    const v = make('#rect[a1]\n\nend', 8);
    expect(shown()).toBe('#rect[a1]'); // the source, until there is a render
    await finish('#rect[a1]');
    const el = block();
    for (const c of 'xyz') type(v, at(v, ']'), c);
    await settle();
    expect(block()).toBe(el);
    expect(el.classList.contains('cb-loading')).toBe(false);
    expect(shown()).toBe('#rect[a1]');
    expect([...waiting.keys()]).toEqual(['#rect[a1x]']);
    await finish('#rect[a1x]');
    expect(shown()).toBe('#rect[a1x]'); // older than the source, but newer than what was there
    expect([...waiting.keys()]).toEqual(['#rect[a1xyz]']);
    await finish('#rect[a1xyz]');
    expect(shown()).toBe('#rect[a1xyz]');
  });

  it('shows the error of the current version only', async () => {
    const v = make('#rect[b1]\n\nend', 8);
    await finish('#rect[b1]');
    type(v, 8, 'x');
    type(v, 9, 'y');
    await finish('#rect[b1x]', { error: 'old' });
    expect(shown()).toBe('#rect[b1]');
    await finish('#rect[b1xy]', { error: 'now' });
    expect(block().querySelector('.cb-error-msg')!.textContent).toBe('now');
    type(v, 10, 'z');
    await finish('#rect[b1xyz]');
    expect(shown()).toBe('#rect[b1xyz]');
    expect(block().classList.contains('cb-error')).toBe(false);
  });

  it('a version rendered before shows at once, whatever still compiles', async () => {
    const v = make('#rect[c1]\n\nend', 8);
    await finish('#rect[c1]');
    type(v, 8, 'x');
    v.dispatch({ changes: { from: 8, to: 9 } });
    expect(shown()).toBe('#rect[c1]');
    await finish('#rect[c1x]');
    expect(shown()).toBe('#rect[c1]');
  });

  it('holds a block whose rules change, but never shows one block in place of another', async () => {
    const v = make('#let k = 1\n\n#rect[d1]\n\n#rect[d2]\n\nend', 10);
    await finish('#rect[d1]');
    await finish('#rect[d2]');
    const html = () => [...document.querySelectorAll('.cb-block')].map((e) => e.querySelector('svg')?.getAttribute('data-src') ?? `source ${e.textContent}`);
    v.dispatch({ changes: { from: 9, to: 10, insert: '2' }, selection: { anchor: v.state.doc.length } });
    expect(html()).toEqual(['#rect[d1]', '#rect[d2]']);
    expect([...waiting.keys()]).toEqual(['#rect[d1]', '#rect[d2]']);
    v.dispatch({ changes: { from: at(v, 'd1'), to: at(v, 'd1') + 2, insert: 'd3' } });
    expect(html()).toEqual(['source #rect[d3]', '#rect[d2]']);
  });

  it('forgets what a block that left the note was waiting for', async () => {
    const v = make('#rect[e1]\n\nend', 8);
    await finish('#rect[e1]');
    type(v, 8, 'x');
    type(v, 9, 'y');
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'nothing' } });
    await finish('#rect[e1x]');
    expect(waiting.size).toBe(0);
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

describe('render style of kept notes', () => {
  it('a kept state is brought up to date only when the style changed', () => {
    const kept = EditorState.create({ doc: 'x $a$ y\n\nz', selection: { anchor: 9 }, extensions: editorExtensions(() => {}) });
    expect(inCurrentStyle(kept)).toBe(kept);
    const v = make('other');
    v.dispatch({ effects: refreshRender.of({ color: '#123456', size: 20, width: 500 }) });
    const updated = inCurrentStyle(kept);
    expect(updated).not.toBe(kept);
    expect(inCurrentStyle(updated)).toBe(updated);
    vi.mocked(renderMath).mockClear();
    v.setState(updated);
    expect(vi.mocked(renderMath).mock.calls.map((c) => c[1].color)).toEqual(['#123456']);
  });
});

describe('notes without any markup', () => {
  // CodeMirror has one empty decoration set for all of them.
  const mk = (doc: string) => EditorState.create({ doc, extensions: editorExtensions(() => {}) });

  it('stay editable while a longer one is open', () => {
    const short = mk('short');
    mk('plain prose\n'.repeat(3000) + '\n= Far heading\n');
    expect(outline(short)).toEqual([]);
    const typed = short.update({ changes: { from: 5, insert: ' one\n\n= Title' } }).state;
    expect(outline(typed).map((h) => h.title)).toEqual(['Title']);
  });
});
