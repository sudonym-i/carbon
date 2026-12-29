/**
 * Shared app state: a tiny signal implementation, the localStorage wrapper and
 * the single CodeMirror view. Modules subscribe to signals instead of poking
 * each other's DOM.
 */
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { Vault } from '../vault';

export interface Signal<T> {
  get(): T;
  set(v: T): void;
  subscribe(fn: (v: T) => void): () => void;
}

/** While a `batch` runs: the subscribers to call when it ends, once each. */
let batched: Map<unknown, () => void> | null = null;

/** Set several signals as one change: a subscriber to more than one of them runs once, after the last. */
export function batch(fn: () => void) {
  if (batched) return fn();
  const calls = (batched = new Map());
  try {
    fn();
  } finally {
    batched = null;
    calls.forEach(tell);
  }
}

/** One subscriber that fails keeps nothing from the others, nor from what comes after the change, like saving. */
function tell(call: () => void) {
  try {
    call();
  } catch (e) {
    reportError(e);
  }
}

export function signal<T>(initial: T): Signal<T> {
  let value = initial;
  const subs = new Set<(v: T) => void>();
  return {
    get: () => value,
    set(v) {
      if (Object.is(v, value)) return;
      value = v;
      subs.forEach((fn) => (batched ? batched.set(fn, () => fn(value)) : tell(() => fn(v))));
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

/**
 * Coalesce bursts of calls (keystrokes) into one trailing call `wait` ms after
 * the last, but at least every `maxWait` ms while calls keep coming.
 * `flush()` runs a pending call now; `cancel()` drops it.
 */
export function debounce(fn: () => void, wait: number, maxWait = Infinity) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let first = 0; // when the pending burst started
  const run = () => {
    clearTimeout(timer);
    timer = undefined;
    fn();
  };
  const call = () => {
    const now = Date.now();
    if (timer === undefined) first = now;
    else clearTimeout(timer);
    timer = setTimeout(run, Math.max(0, Math.min(wait, first + maxWait - now)));
  };
  call.flush = () => timer !== undefined && run();
  call.cancel = () => (clearTimeout(timer), (timer = undefined));
  return call;
}

export const store = {
  get(k: string) {
    try {
      return localStorage.getItem(`carbon:${k}`);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(`carbon:${k}`, v);
    } catch {
      /* ignore */
    }
  },
  remove(k: string) {
    try {
      localStorage.removeItem(`carbon:${k}`);
    } catch {
      /* ignore */
    }
  },
};

export type TypstStatus = 'loading' | 'ready' | 'failed';

/** The open folder or file; null shows the start screen. */
export const vault = signal<Vault | null>(null);
export function requireVault(): Vault {
  const v = vault.get();
  if (!v) throw new Error('No folder is open');
  return v;
}
/** Store key scoped to the open vault (tabs and last note are per folder). */
export const vaultKey = (k: string) => `${k}:${vault.get()?.root ?? ''}`;
export const files = signal<string[]>([]);
/** Subfolders of the open folder (`a`, `a/b`), including ones without notes. */
export const folders = signal<string[]>([]);
export const current = signal<string | null>(null);
/** The note being read from disk, about to become `current`; null the rest of the time. */
export const opening = signal<string | null>(null);
/** Open tabs; `path` is null for an empty "New tab". */
export interface Tab {
  id: number;
  path: string | null;
}
export const tabs = signal<Tab[]>([]);
export const activeTab = signal<number>(0);
export const reading = signal(false);
/**
 * Latest editor state of the open note (drives outline and word count). Set on
 * every edit: subscribers should debounce anything that reads the whole doc.
 */
export const editorState = signal<EditorState | null>(null);
/** Transient message in the status bar ("Saving…", "Saved", …). */
export const saveStatus = signal('');
export const SAVING = 'Saving…';
export const typstStatus = signal<TypstStatus>('loading');

let theView: EditorView | null = null;
export function setView(v: EditorView) {
  theView = v;
}
export function view(): EditorView {
  if (!theView) throw new Error('Editor not initialised');
  return theView;
}

export const displayName = (path: string) => path.split('/').pop()!.replace(/\.typ$/, '');
export const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '');
