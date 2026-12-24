/** Editor setup: CodeMirror extensions, keymaps, markup toggles and list continuation. */
import { EditorSelection, EditorState, Extension } from '@codemirror/state';
import { EditorView, keymap, drawSelection, dropCursor, highlightSpecialChars, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { inlineMathPreview, livePreview, linkClick } from './livePreview';
import { cursorGlide } from './glide';
import { mathEditing } from './math';
import { spellcheck } from './spellcheck';
import { runAllCommand, runCellCommand, runs } from '../python/status';

/** Wrap the selection in a marker (`*bold*`), or unwrap it if already wrapped. */
function toggleWrap(marker: string) {
  return (view: EditorView) => {
    const { state } = view;
    const m = marker.length;
    view.dispatch(
      state.changeByRange((r) => {
        const before = state.sliceDoc(r.from - m, r.from);
        const after = state.sliceDoc(r.to, r.to + m);
        if (before === marker && after === marker) {
          return {
            changes: [
              { from: r.from - m, to: r.from },
              { from: r.to, to: r.to + m },
            ],
            range: EditorSelection.range(r.from - m, r.to - m),
          };
        }
        return {
          changes: [
            { from: r.from, insert: marker },
            { from: r.to, insert: marker },
          ],
          range: EditorSelection.range(r.from + m, r.to + m),
        };
      }),
    );
    return true;
  };
}

/** Enter inside a list item continues the list; on an empty item it ends the list. */
function continueList(view: EditorView): boolean {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty) return false;
  const line = state.doc.lineAt(r.head);
  const m = /^(\s*)([-+]|\d+\.|\/)(\s+)/.exec(line.text);
  if (!m || r.head < line.from + m[0].length) return false;
  if (line.text.trim() === m[2]) {
    view.dispatch({ changes: { from: line.from, to: line.to, insert: '' } });
    return true;
  }
  let marker = m[2];
  if (/^\d+\.$/.test(marker)) marker = `${parseInt(marker) + 1}.`;
  if (marker === '/') return false;
  const insert = `\n${m[1]}${marker}${m[3]}`;
  view.dispatch({ changes: { from: r.head, insert }, selection: { anchor: r.head + insert.length }, scrollIntoView: true });
  return true;
}

export function editorExtensions(onChange: (state: EditorState, docChanged: boolean) => void): Extension[] {
  return [
    history(),
    drawSelection(),
    cursorGlide,
    spellcheck,
    dropCursor(),
    highlightSpecialChars(),
    mathEditing,
    closeBrackets(),
    search({ top: true }),
    highlightSelectionMatches(),
    EditorView.lineWrapping,
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['(', '[', '{', '$'] } }]),
    placeholder('Start writing Typst…'),
    EditorView.contentAttributes.of({ 'aria-label': 'Note' }),
    keymap.of([
      { key: 'Shift-Enter', run: runCellCommand },
      { key: 'Mod-Shift-Enter', run: runAllCommand },
      { key: 'Enter', run: continueList },
      { key: 'Mod-b', run: toggleWrap('*') },
      { key: 'Mod-i', run: toggleWrap('_') },
      { key: 'Mod-m', run: toggleWrap('$') },
      ...closeBracketsKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...defaultKeymap,
      indentWithTab,
    ]),
    runs,
    livePreview,
    inlineMathPreview,
    linkClick,
    EditorView.updateListener.of((u) => {
      if (u.docChanged || u.selectionSet) onChange(u.state, u.docChanged);
    }),
  ];
}
