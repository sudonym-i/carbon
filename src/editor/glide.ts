/**
 * The cursor glides to where it is sent by a click or a jump, so the eye can
 * follow it. Typing and stepping with the arrow keys move it at once: there,
 * any smoothing would feel like lag.
 */
import { ViewPlugin, type ViewUpdate } from '@codemirror/view';

/** Longer than --dur-cursor. Changes of layout after that move the cursor along at once. */
const GLIDE_MS = 120;

function glides(u: ViewUpdate): boolean {
  if (!u.selectionSet || u.docChanged) return false;
  const from = u.startState.selection.main;
  const to = u.state.selection.main;
  if (!to.empty || from.head === to.head) return false;
  const doc = u.state.doc;
  const lines = Math.abs(doc.lineAt(from.head).number - doc.lineAt(to.head).number);
  if (lines <= 1 && !u.transactions.some((tr) => tr.isUserEvent('select.pointer'))) return false;
  // From off screen it would only streak in from the edge.
  const top = (pos: number) => u.view.lineBlockAt(pos).top;
  return Math.abs(top(from.head) - top(to.head)) < window.innerHeight;
}

export const cursorGlide = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | undefined;
    update(u: ViewUpdate) {
      if (!u.selectionSet && !u.docChanged) return;
      clearTimeout(this.timer);
      // On the scroller: CodeMirror rewrites the classes of the editor itself.
      const { classList } = u.view.scrollDOM;
      const on = glides(u);
      classList.toggle('cb-glide', on);
      if (on) this.timer = setTimeout(() => classList.remove('cb-glide'), GLIDE_MS);
    }
    destroy() {
      clearTimeout(this.timer);
    }
  },
);
