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
  renderMath: async () => ({ svg: '<svg></svg>' }),
  renderBlock: async () => ({ svg: '<svg></svg>' }),
}));

const { editorExtensions } = await import('../../../src/editor/setup');
const { livePreview } = await import('../../../src/editor/livePreview');
const { setRun, endRun, appendStream } = await import('../../../src/python/status');

const ext = editorExtensions(() => {});
const fresh = (s: EditorState) => EditorState.create({ doc: s.doc, selection: s.selection, extensions: ext }).field(livePreview);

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
  });

  it('cursor moves stay equal to a full build', () => {
    let s = EditorState.create({ doc: note(20_000), extensions: ext });
    for (let p = 0; p < s.doc.length; p += 97) {
      s = s.update({ selection: { anchor: p } }).state;
      same(s);
    }
  });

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
