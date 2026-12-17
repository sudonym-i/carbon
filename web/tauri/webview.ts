/** `@tauri-apps/api/webview` in the browser: files dropped on the page, reported the way Tauri does. */
import { pathFor } from '../files/outside';

type Position = { x: number; y: number };
type Payload =
  | { type: 'enter' | 'drop'; paths: string[]; position: Position }
  | { type: 'over'; position: Position }
  | { type: 'leave' };

async function onDragDropEvent(handler: (e: { payload: Payload }) => void) {
  const listening = new AbortController();
  const on = (type: 'dragover' | 'dragleave' | 'drop', report: (e: DragEvent) => Payload | null) =>
    window.addEventListener(
      type,
      (e) => {
        if (!e.dataTransfer?.types.includes('Files')) return;
        // Else the browser opens the file, or the editor pastes its text.
        e.preventDefault();
        e.stopPropagation();
        const payload = report(e);
        if (payload) handler({ payload });
      },
      { capture: true, signal: listening.signal },
    );
  // Tauri's positions are physical pixels.
  const position = (e: DragEvent) => ({ x: e.clientX * devicePixelRatio, y: e.clientY * devicePixelRatio });
  on('dragover', (e) => ({ type: 'over', position: position(e) }));
  on('dragleave', (e) => (e.relatedTarget ? null : { type: 'leave' }));
  on('drop', (e) => ({ type: 'drop', position: position(e), paths: [...e.dataTransfer!.files].map(pathFor) }));
  return () => listening.abort();
}

export const getCurrentWebview = () => ({ onDragDropEvent });
