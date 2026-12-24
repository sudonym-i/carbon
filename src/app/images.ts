/**
 * Inserting images: from a file picker (⌘⇧I), by pasting, or by dropping files
 * on the editor. Images inside the open folder are referenced where they are;
 * anything else is copied into `assets/` first, so notes never point outside
 * the folder (the Typst compiler cannot read there).
 */
import { EditorView } from '@codemirror/view';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import { baseName, FileVault, type Vault } from '../vault';
import { $ } from './dom';
import { updateNote } from './notes';
import { current, dirOf, reading, requireVault, vault, view } from './state';
import { toast } from './ui';

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'];
const ASSETS_DIR = 'assets';

const isImage = (name: string) => IMAGE_EXTENSIONS.includes(name.split('.').pop()?.toLowerCase() ?? '');

/** Path to `target` (vault-relative) as written in a note in folder `dir`. */
function relativeTo(dir: string, target: string): string {
  const from = dir.split('/').filter(Boolean);
  const to = target.split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  return [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/');
}

/** Where images go: the user can open another note or folder while they are copied. */
interface Target {
  v: Vault;
  note: string;
}
const target = (): Target => ({ v: requireVault(), note: current.get()! });

/** A free `assets/<name>` path: `photo.png`, `photo 2.png`, … */
async function freeAssetPath(v: Vault, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  const stem = (dot > 0 ? name.slice(0, dot) : name).replace(/[\\/"]/g, '-') || 'image';
  const ext = dot > 0 ? name.slice(dot) : '.png';
  for (let n = 1; ; n++) {
    const path = `${ASSETS_DIR}/${n === 1 ? stem : `${stem} ${n}`}${ext}`;
    if (!(await v.exists(path))) return path;
  }
}

/** Vault-relative path for an absolute file path inside the vault, else null. */
function insideVault(v: Vault, abs: string): string | null {
  if (v instanceof FileVault) return null;
  const root = v.root.replace(/[\\/]+$/, '');
  if (!abs.startsWith(root) || !/[\\/]/.test(abs[root.length] ?? '')) return null;
  return abs.slice(root.length + 1).replace(/\\/g, '/');
}

let lastSave: Promise<unknown> = Promise.resolve();
/** Store bytes as a new attachment; returns its vault path. One after another, so that two never pick the same free name. */
function saveAsset(v: Vault, name: string, bytes: Uint8Array): Promise<string> {
  const saved = lastSave.then(async () => {
    const path = await freeAssetPath(v, name);
    await v.writeBytes(path, bytes);
    return path;
  });
  lastSave = saved.catch(() => undefined);
  return saved;
}

/** Bring an image on disk into the vault (if needed); returns its vault path. */
async function importFile(v: Vault, abs: string): Promise<string> {
  return insideVault(v, abs) ?? saveAsset(v, baseName(abs), await readFile(abs));
}

/**
 * Insert `#image(...)` lines for vault paths, each on its own line so it
 * renders as a block: at `pos`, or below the line holding it when it has text.
 */
function insertImages({ v, note }: Target, paths: string[], pos?: number) {
  if (!paths.length) return;
  const dir = dirOf(note);
  const body = paths.map((p) => `#image("${relativeTo(dir, p).replace(/["\\]/g, '\\$&')}")`).join('\n');
  const inserted = vault.get() === v && updateNote(note, ({ doc, selection }) => {
    const line = doc.lineAt(Math.min(pos ?? selection.main.head, doc.length));
    const empty = line.text.trim() === '';
    const at = empty ? line.from : line.to;
    const to = empty ? line.to : at;
    const insert = (empty ? '' : '\n') + body + (to === doc.length ? '\n' : '');
    return {
      changes: { from: at, to, insert },
      selection: { anchor: at + insert.length },
      scrollIntoView: true,
      userEvent: 'input.image',
    };
  });
  if (!inserted) toast(`The note was closed before the image was there. It is in “${v.name}”: ${paths.join(', ')}`, { title: 'Image not inserted' });
}

function canInsert(): boolean {
  if (!current.get()) return false;
  if (vault.get() instanceof FileVault) {
    toast('Open the folder to add images to it.', { title: 'Single file open' });
    return false;
  }
  return true;
}

function report(e: unknown) {
  toast(String((e as Error)?.message ?? e), { kind: 'error', title: 'Could not insert image' });
}

/** Pick image files and insert them at the cursor. */
export async function insertImage() {
  if (!canInsert()) return;
  const into = target();
  const picked = await open({
    title: 'Insert image',
    multiple: true,
    defaultPath: into.v.root,
    filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }],
  });
  const list = Array.isArray(picked) ? picked : picked ? [picked] : [];
  if (!list.length) return;
  try {
    const paths: string[] = [];
    for (const abs of list) paths.push(await importFile(into.v, abs));
    reading.set(false);
    insertImages(into, paths);
    view().focus();
  } catch (e) {
    report(e);
  }
}

/** Timestamped name for pasted images, e.g. `pasted 2026-11-20 14.03.07.png`. */
function pastedName(type: string): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const ext = type === 'image/jpeg' ? 'jpg' : type.replace(/^image\//, '').replace('svg+xml', 'svg');
  return `pasted ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}.${isImage(`x.${ext}`) ? ext : 'png'}`;
}

/** Pasting image data (screenshots, copied images) saves it into `assets/`. */
export const imagePaste = EditorView.domEventHandlers({
  paste(e) {
    const items = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!items.length) return false;
    e.preventDefault();
    if (!canInsert()) return true;
    const into = target();
    const pos = view().state.selection.main.head;
    (async () => {
      const paths: string[] = [];
      for (const f of items) {
        const name = f.name && isImage(f.name) && f.name !== 'image.png' ? f.name : pastedName(f.type);
        paths.push(await saveAsset(into.v, name, new Uint8Array(await f.arrayBuffer())));
      }
      insertImages(into, paths, pos);
    })().catch(report);
    return true;
  },
});

/** Files dropped on the window arrive as paths through Tauri, not DOM events. */
async function initDrop() {
  const editor = $('#editor');
  await getCurrentWebview().onDragDropEvent(async (e) => {
    const p = e.payload;
    // Positions are physical pixels.
    const overEditor = (pos: { x: number; y: number }) => {
      const at = { x: pos.x / devicePixelRatio, y: pos.y / devicePixelRatio };
      const el = document.elementFromPoint(at.x, at.y);
      return el && editor.contains(el) && current.get() && !reading.get() ? at : null;
    };
    if (p.type === 'over' || p.type === 'enter') {
      editor.classList.toggle('drop-target', !!overEditor(p.position));
      return;
    }
    editor.classList.remove('drop-target');
    if (p.type !== 'drop') return;
    const images = p.paths.filter(isImage);
    const at = overEditor(p.position);
    if (!images.length || !at || !canInsert()) return;
    const into = target();
    const pos = view().posAtCoords(at) ?? undefined;
    try {
      const paths: string[] = [];
      for (const abs of images) paths.push(await importFile(into.v, abs));
      insertImages(into, paths, pos);
      view().focus();
    } catch (err) {
      report(err);
    }
  });
}

export function initImages() {
  initDrop().catch((e) => console.warn('Could not listen for dropped files', e));
}
