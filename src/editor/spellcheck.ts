/**
 * The system's spellchecker in the editor. It underlines words and never
 * changes them. Code, math and names carry `spellcheck="false"` (see `source`
 * in `livePreview.ts`), so only prose is checked.
 */
import { EditorView } from '@codemirror/view';

let enabled = true;

/** Read again on every update, as each note has a state of its own. */
export const spellcheck = EditorView.contentAttributes.of(() => ({ spellcheck: String(enabled) }));

export function setSpellcheck(on: boolean, view?: EditorView) {
  enabled = on;
  if (!view) return;
  // WebKit leaves its underlines on text it has already marked, so draw it anew.
  const scroll = view.scrollSnapshot();
  view.setState(view.state);
  view.dispatch({ effects: scroll });
}
export const spellcheckOn = () => enabled;
