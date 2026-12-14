/** Typing inside equations: `\` before the closing `$`, and Enter between rows. */
import { type Extension, Prec, StateEffect, StateField } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { mathAt } from './livePreview';

/**
 * A `\` typed right before an equation's closing `$` would escape it: the
 * equation would run on to the next `$` in the note, turning the text after it
 * into math until the next key. So it gets a space after it (`\ $`), which
 * Typst reads as the line break it usually is. This field remembers where that
 * space is until the next edit or cursor move: whatever is typed next takes
 * its place, so `\{` or `\$` come out as typed.
 */
const setPad = StateEffect.define<number>();
const pad = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setPad)) return e.value;
    return tr.docChanged || tr.selection ? null : value;
  },
});

const typeInMath = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  if (view.composing || state.readOnly || state.selection.ranges.length > 1) return false;
  if (from === to && state.field(pad) === from) {
    view.dispatch({ changes: { from, to: from + 1, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.type', scrollIntoView: true });
    return true;
  }
  if (text !== '\\' || mathAt(state, from)?.to !== to + 1) return false;
  // The second `\` of `\\` is escaped itself and escapes nothing.
  let slashes = 0;
  while (state.sliceDoc(from - slashes - 1, from - slashes) === '\\') slashes++;
  if (slashes % 2) return false;
  view.dispatch({ changes: { from, to, insert: '\\ ' }, selection: { anchor: from + 1 }, effects: setPad.of(from + 1), userEvent: 'input.type', scrollIntoView: true });
  return true;
});

/** Backspace right after such a `\` takes the added space with it. */
function deletePadded(view: EditorView): boolean {
  const at = view.state.field(pad);
  if (at === null) return false;
  view.dispatch({ changes: { from: at - 1, to: at + 1 }, userEvent: 'delete.backward', scrollIntoView: true });
  return true;
}

/**
 * Enter inside an equation starts a new row. A row starting with `+` or `-` is
 * not a list item, and the space before the closing `$` stays: it is what makes
 * this a display equation, and a plain Enter would remove it.
 */
function newRow(view: EditorView): boolean {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty || state.readOnly || state.selection.ranges.length > 1) return false;
  const math = mathAt(state, r.head);
  if (!math) return false;
  const keepsSpace = math.display && state.field(pad) !== r.head && /^[ \t]+$/.test(state.sliceDoc(r.head, math.to - 1));
  if (!keepsSpace) return insertNewlineAndIndent(view);
  const line = state.doc.lineAt(r.head);
  const insert = '\n' + /^[ \t]*/.exec(line.text)![0];
  view.dispatch({ changes: { from: r.head, insert }, selection: { anchor: r.head + insert.length }, userEvent: 'input', scrollIntoView: true });
  return true;
}

export const mathEditing: Extension = [
  pad,
  // Before closeBrackets, which would type over or double a `$` after the `\`.
  Prec.high([
    typeInMath,
    keymap.of([
      { key: 'Enter', run: newRow },
      { key: 'Backspace', run: deletePadded },
    ]),
  ]),
];
