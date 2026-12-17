// @vitest-environment happy-dom
/**
 * The live preview updates its decorations incrementally. Whatever happens,
 * the result must equal decorating the same state from scratch.
 */
import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { EditorSelection, EditorState, RangeSet, type Transaction } from '@codemirror/state';
import type { Decoration, DecorationSet } from '@codemirror/view';
import { note } from '../../support/corpus';

vi.mock('../../../src/typst/render', () => ({
  assetsKey: () => 0,
  defaultsKey: () => 0,
  currentNoteDir: () => '',
  renderedBefore: () => undefined,
  renderMath: async () => ({ svg: '<svg></svg>' }),
  renderBlock: async () => ({ svg: '<svg></svg>' }),
}));

const { editorExtensions } = await import('../../../src/editor/setup');
const { cellsOf, livePreview, livePreviewTesting: T, outline } = await import('../../../src/editor/livePreview');
const { findCells } = await import('../../../src/python/cells');
const { parse } = await import('../../../src/typst/parse');
const { setRun, endRun, appendStream } = await import('../../../src/python/status');

const ext = editorExtensions(() => {});
/** Hundreds of full builds each: seconds here, several times that on a CI runner with coverage. */
const MANY_BUILDS_TIMEOUT = 30_000;
/** A from-scratch build of `s`, decorating the same ranges with the same (applied) rules. */
const fresh = (s: EditorState) => {
  const { shown, preamble } = T.model(s);
  return EditorState.create({ doc: s.doc, selection: s.selection, extensions: ext })
    .update({ effects: T.rebuildWith.of({ shown, preamble }) })
    .state.field(livePreview);
};

function dump(set: DecorationSet, s: EditorState): string[] {
  const out: string[] = [];
  set.between(0, s.doc.length, (from, to, d: Decoration) => {
    const spec = d.spec as Record<string, any>;
    out.push(`${from}-${to} ${spec.class ?? ''}${spec.widget ? spec.widget.constructor.name + JSON.stringify(spec.widget) : ''}${spec.block ? ' block' : ''}`);
  });
  return out;
}

/** The incremental field value must equal a from-scratch build (runs aside, which `fresh` lacks). */
function same(s: EditorState) {
  const inc = s.field(livePreview);
  const full = fresh(s);
  if (!RangeSet.eq([inc], [full])) expect(dump(inc, s)).toEqual(dump(full, s));
  // The outline and cells come from the same analysis.
  const text = s.doc.toString();
  expect(cellsOf(s)).toEqual(findCells(text));
  expect(outline(s).map((h) => h.pos)).toEqual(parse(text).filter((n) => n.type === 'heading').map((n) => n.from));
}

const snippets = [
  'x', ' ', '\n', '\n\n', '*', '_', '$', '`', '```', '```python\nprint(1)\n```\n', '= H', '== Sub', '- item', '+ next', '1. one', '/ T: d',
  '$x^2$', '$ y $', '$ a $ <eq>', '@eq', '@sec0', '<lbl>', '#set text(red)', '#let k = 1', '#table(columns: 2)[a][b]', '#figure(rect())[c] <fig>',
  '#link("https://x.org")[x]', '// c', '/* b */', '\\*', 'https://typst.app', '#{', '}', '"', '\\',
  '// carbon:output 0123abcd [1]\n#block[x]\n// carbon:end\n',
];

describe('incremental live preview', () => {
  it('typing a long paragraph stays equal to a full build', () => {
    let s = EditorState.create({ doc: note(20_000), extensions: ext });
    let pos = s.doc.toString().indexOf('Section 10') + 3;
    for (const ch of 'Some *new* text with $m$ and @sec3 typed.\n\n- a\n+ b\n+ c\n') {
      s = s.update({ changes: { from: pos, insert: ch }, selection: { anchor: pos + 1 } }).state;
      pos++;
      same(s);
    }
  }, MANY_BUILDS_TIMEOUT);

  it('cursor moves stay equal to a full build', () => {
    let s = EditorState.create({ doc: note(20_000), extensions: ext });
    for (let p = 0; p < s.doc.length; p += 97) {
      s = s.update({ selection: { anchor: p } }).state;
      same(s);
    }
  }, MANY_BUILDS_TIMEOUT);

  it('small edits anywhere, where most change nothing note-wide (property)', () => {
    const base =
      '= One <one>\n\n+ a\n\n  more\n\n+ b\nplain\n+ c\n\nSee @one, @eq and @fig.\n\n$ x $ <eq>\n\nword\n\n<late>\n\n' +
      '```python\nprint(1)\n```\n// carbon:output 0123abcd [1]\n#block[x]\n// carbon:end\n\ntext @late\n\n```python\n2\n```\n// carbon:output 0123abcd [1]\n\n' +
      'tail\n\n#figure(rect())[c] <fig>\n\nlast words here\n';
    const chars = ['a', 'b', ' ', '  ', '+', '+ ', '-', '\n', '$', '*', '<', '@', '/', '// carbon:end', '`', '=', ''];
    const step = fc.record({ at: fc.nat(), len: fc.constantFrom(0, 0, 0, 1, 1, 2), text: fc.constantFrom(...chars) });
    fc.assert(
      fc.property(fc.array(step, { minLength: 1, maxLength: 15 }), (steps) => {
        let s = EditorState.create({ doc: base, extensions: ext });
        for (const { at, len, text } of steps) {
          const from = at % (s.doc.length + 1);
          s = s.update({ changes: { from, to: Math.min(s.doc.length, from + len), insert: text }, selection: { anchor: from + text.length } }).state;
          same(s);
        }
      }),
      { numRuns: 1500 },
    );
  }, MANY_BUILDS_TIMEOUT);

  it('random edits and selections (property)', () => {
    const base = note(3_000);
    const step = fc.oneof(
      fc.record({ kind: fc.constant('edit' as const), at: fc.nat(), len: fc.nat(30), text: fc.constantFrom(...snippets) }),
      fc.record({ kind: fc.constant('select' as const), at: fc.nat(), len: fc.nat(40) }),
      fc.record({ kind: fc.constant('multi' as const), at: fc.nat(), at2: fc.nat() }),
    );
    fc.assert(
      fc.property(fc.array(step, { minLength: 1, maxLength: 12 }), (steps) => {
        let s = EditorState.create({ doc: base, extensions: ext });
        for (const st of steps) {
          const n = s.doc.length;
          let tr: Transaction;
          if (st.kind === 'edit') {
            const from = st.at % (n + 1);
            tr = s.update({ changes: { from, to: Math.min(n, from + st.len), insert: st.text }, selection: { anchor: from + st.text.length } });
          } else if (st.kind === 'select') {
            const a = st.at % (n + 1);
            tr = s.update({ selection: { anchor: a, head: Math.min(n, a + st.len) } });
          } else {
            tr = s.update({ selection: EditorSelection.create([EditorSelection.cursor(st.at % (n + 1)), EditorSelection.cursor(st.at2 % (n + 1))]), });
          }
          s = tr.state;
          same(s);
        }
      }),
      { numRuns: 400 },
    );
  }, MANY_BUILDS_TIMEOUT);

  it('random edits, selections and scrolling with only part of the note decorated (property)', () => {
    const base = note(3_000);
    const step = fc.oneof(
      fc.record({ kind: fc.constant('edit' as const), at: fc.nat(), len: fc.nat(30), text: fc.constantFrom(...snippets) }),
      fc.record({ kind: fc.constant('select' as const), at: fc.nat(), len: fc.nat(40) }),
      fc.record({ kind: fc.constant('show' as const), at: fc.nat(), len: fc.nat(600) }),
      fc.record({ kind: fc.constant('apply' as const) }),
    );
    fc.assert(
      fc.property(fc.nat(2_500), fc.nat(800), fc.array(step, { minLength: 1, maxLength: 12 }), (from, len, steps) => {
        let s = EditorState.create({ doc: base, extensions: ext });
        s = s.update({ effects: T.rebuildWith.of({ shown: [[from, from + len]], preamble: T.model(s).preamble }) }).state;
        same(s);
        for (const st of steps) {
          const n = s.doc.length;
          if (st.kind === 'edit') {
            const at = st.at % (n + 1);
            s = s.update({ changes: { from: at, to: Math.min(n, at + st.len), insert: st.text }, selection: { anchor: at + st.text.length } }).state;
          } else if (st.kind === 'select') {
            const a = st.at % (n + 1);
            s = s.update({ selection: { anchor: a, head: Math.min(n, a + st.len) } }).state;
          } else if (st.kind === 'show') {
            const a = st.at % (n + 1);
            s = s.update({ effects: T.showRange.of([a, Math.min(n, a + st.len)]) }).state;
          } else {
            s = s.update({ effects: T.applyPreamble.of(null) }).state;
          }
          same(s);
        }
      }),
      { numRuns: 400 },
    );
  }, MANY_BUILDS_TIMEOUT);

  it('outside the shown ranges, only blocks are rendered; scrolling there decorates the rest', () => {
    let s = EditorState.create({ doc: note(60_000), extensions: ext });
    const far = s.doc.length - 5_000;
    const between = (from: number, to: number) => dump(s.field(livePreview), s).filter((d) => +d.split('-')[0] >= from && +d.split('-')[0] < to);
    const tail = () => between(far, s.doc.length);
    expect(T.model(s).shown.every(([, b]) => b < far)).toBe(true);
    expect(tail().some((d) => d.includes('block'))).toBe(true); // rendered equations and tables keep their height
    expect(tail().some((d) => d.includes('cb-h'))).toBe(false); // no heading styles yet
    s = s.update({ effects: T.showRange.of([far, s.doc.length]) }).state;
    expect(tail().some((d) => d.includes('cb-h'))).toBe(true);
    same(s);
    // Everything shown equals the plain full build.
    s = s.update({ effects: T.showRange.of([0, s.doc.length]) }).state;
    const all = EditorState.create({ doc: s.doc, selection: s.selection, extensions: ext });
    expect(dump(s.field(livePreview), s)).toEqual(dump(all.update({ effects: T.rebuildWith.of({ shown: [[0, s.doc.length]], preamble: T.model(all).preamble }) }).state.field(livePreview), s));
  });

  it('typing in a rule keeps rendered snippets on the old rules until it is applied or the cursor leaves', () => {
    const doc = '#set text(size: 11pt)\n\npara\n\n$ x $\n\nend';
    const preambles = (st: EditorState) => [...new Set(dump(st.field(livePreview), st).filter((d) => d.includes('MathWidget')).map((d) => JSON.parse(d.slice(d.indexOf('{'), d.lastIndexOf('}') + 1)).preamble))];
    let s = EditorState.create({ doc, extensions: ext });
    const at = doc.indexOf('11pt') + 2;
    s = s.update({ changes: { from: at, insert: '5' }, selection: { anchor: at + 1 } }).state;
    expect(T.model(s).pending).toBe(true);
    expect(preambles(s)).toEqual(['#set text(size: 11pt)']);
    same(s);
    const applied = s.update({ effects: T.applyPreamble.of(null) }).state;
    expect(T.model(applied).pending).toBe(false);
    expect(preambles(applied)).toEqual(['#set text(size: 115pt)']);
    // Moving the cursor out of the rule applies it too.
    const left = s.update({ selection: { anchor: doc.indexOf('para') + 1 } }).state;
    expect(preambles(left)).toEqual(['#set text(size: 115pt)']);
    // An edit outside a rule (e.g. deleting a rule line from elsewhere) applies right away.
    const del = EditorState.create({ doc, extensions: ext, selection: { anchor: doc.length } }).update({ changes: { from: 0, to: 22 } }).state;
    expect(preambles(del)).toEqual(['']);
  });

  /** Insert `text` at `at` and check against a full build. */
  const edit = (doc: string, at: number, text: string) => {
    const s = EditorState.create({ doc, extensions: ext }).update({ changes: { from: at, insert: text }, selection: { anchor: at } }).state;
    same(s);
    return s;
  };

  it('renumbers `+` items after the edited paragraph', () => {
    const doc = 'intro\n\n+ a\n\n+ b\n\n+ c\n\n+ d\n\nend';
    const s = edit(doc, doc.indexOf('+ a'), '+ new\n\n');
    expect(dump(s.field(livePreview), s).filter((d) => d.includes('NumberWidget')).map((d) => /"n":(\d+)/.exec(d)![1])).toEqual(['2', '3', '4', '5']); // item 1 is under the cursor
  });

  it('updates reference texts far from the edit', () => {
    const doc = '#set heading(numbering: "1.")\n\n= One\n\n= Two <two>\n\n' + 'para\n\n'.repeat(20) + 'See @two.\n\nend';
    const s = edit(doc, doc.indexOf('= One'), '= Zero\n\n');
    expect(dump(s.field(livePreview), s).some((d) => d.includes('Section 3'))).toBe(true);
  });

  it('renumbers equations after a new display equation', () => {
    const doc = '#set math.equation(numbering: "(1)")\n\n$ a $\n\n' + 'para\n\n'.repeat(10) + '$ b $\n\nend';
    edit(doc, doc.indexOf('$ a $'), '$ z $\n\n');
  });

  it('moves the Run all button when a new first cell appears', () => {
    const doc = 'intro\n\n' + 'para\n\n'.repeat(10) + '```python\nprint(1)\n```\n\nend';
    edit(doc, doc.indexOf('intro'), '```python\nprint(0)\n```\n\n');
  });

  it('cell run state changes update the cell and match a build with the same runs', () => {
    const doc = 'intro\n\n```python\nprint(1)\n```\n\nmiddle $x$\n\n```python\nprint(2)\n```\n';
    let s = EditorState.create({ doc, extensions: ext });
    const second = doc.lastIndexOf('```python');
    s = s.update({ effects: setRun.of({ id: 'r1', pos: second, state: 'running' }) }).state;
    s = s.update({ effects: appendStream.of({ id: 'r1', text: 'out\n' }) }).state;
    const withRuns = (st: EditorState) => EditorState.create({ doc: st.doc, selection: st.selection, extensions: ext });
    // A from-scratch state with the same runs, built through the same effects.
    let ref = withRuns(s).update({ effects: setRun.of({ id: 'r1', pos: second, state: 'running' }) }).state;
    ref = ref.update({ effects: appendStream.of({ id: 'r1', text: 'out\n' }) }).state;
    expect(dump(s.field(livePreview), s)).toEqual(dump(ref.field(livePreview), ref));
    expect(dump(s.field(livePreview), s).some((d) => d.includes('StreamWidget'))).toBe(true);
    s = s.update({ effects: endRun.of('r1') }).state;
    same(s);
  });
});
