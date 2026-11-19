/**
 * Shared app state: a tiny signal implementation, the localStorage wrapper and
 * the single CodeMirror view. Modules subscribe to signals instead of poking
 * each other's DOM.
 */
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { BrowserVault, Vault } from '../vault';

export interface Signal<T> {
  get(): T;
  set(v: T): void;
  subscribe(fn: (v: T) => void): () => void;
}

export function signal<T>(initial: T): Signal<T> {
  let value = initial;
  const subs = new Set<(v: T) => void>();
  return {
    get: () => value,
    set(v) {
      if (Object.is(v, value)) return;
      value = v;
      subs.forEach((fn) => fn(v));
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

export const store = {
  get(k: string) {
    try {
      return localStorage.getItem(`typemd:${k}`);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(`typemd:${k}`, v);
    } catch {
      /* ignore */
    }
  },
};

export type TypstStatus = 'loading' | 'ready' | 'failed';

export const vault = signal<Vault>(new BrowserVault());
export const files = signal<string[]>([]);
export const current = signal<string | null>(null);
export const reading = signal(false);
/** Latest editor state of the open note (drives outline and word count). */
export const editorState = signal<EditorState | null>(null);
/** Transient message in the status bar ("Saving…", "Saved", …). */
export const saveStatus = signal('');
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
