/** Boot the whole app in happy-dom against the fake Tauri backend. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vi } from 'vitest';
import { createFakeTauri, type FakeTauri } from './fakeTauri';

// Directory of this file (ESM; vitest may also provide __dirname).
const HERE: string = (import.meta as any).dirname ?? __dirname;

const html = readFileSync(resolve(HERE, '../../index.html'), 'utf8');
const body = /<body>([\s\S]*)<\/body>/.exec(html)![1].replace(/<script[\s\S]*?<\/script>/g, '');

export interface BootOptions {
  /** Files to put on the fake disk, by absolute path. */
  files?: Record<string, string | Uint8Array>;
  /** localStorage entries (keys without the `carbon:` prefix). */
  store?: Record<string, string>;
  /** Open this folder at launch (as if it was the last one used). */
  folder?: string;
  /** Open this file at launch. */
  file?: string;
  /** Paths the OS starts the app with. */
  opened?: string[];
}

export interface App {
  fake: FakeTauri;
  /** The app's own modules, as loaded by this boot. */
  notes: typeof import('../../src/app/notes');
  state: typeof import('../../src/app/state');
  vaults: typeof import('../../src/app/vaults');
  python: typeof import('../../src/python/run');
  status: typeof import('../../src/python/status');
  view: () => import('@codemirror/view').EditorView;
  /** Type at the end of (or replace) the current note. */
  type(text: string, at?: number): void;
  toasts(): string[];
}

/** Wait for a condition, polling (fake timers are not used; the app has real debounces). */
export async function until<T>(fn: () => T | Promise<T>, { timeout = 3000, message = 'condition' } = {}): Promise<NonNullable<T>> {
  const end = Date.now() + timeout;
  let last: unknown;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v as NonNullable<T>;
    } catch (e) {
      last = e;
    }
    if (Date.now() > end) throw new Error(`Timed out waiting for ${message}${last ? `: ${last}` : ''}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** The app booted last, still running until the next boot shuts it down. */
let previous: App | null = null;

/**
 * Stop the previous test's app. Its modules stay loaded and reach Tauri
 * through the global `window.__TAURI_INTERNALS__`, so once the next fake is
 * installed, a late autosave or output write of the old app would land on the
 * new test's disk (and show up there as an outside edit). Flush and close its
 * folder while its own fake is still installed, and stop its editor.
 */
async function shutDownPrevious() {
  const app = previous;
  previous = null;
  if (!app) return;
  await app.notes.loadVault(null).catch(() => undefined);
  try {
    app.view().destroy();
  } catch {
    // never initialised
  }
  // Booting can finish without ever yielding to timers, so let the old app's
  // zero-delay ones run (a drag's click guard would swallow the next click).
  await new Promise((r) => setTimeout(r, 0));
}

export async function bootApp(opts: BootOptions = {}): Promise<App> {
  await shutDownPrevious();
  vi.resetModules();
  document.body.innerHTML = body;
  localStorage.clear();
  const fake = createFakeTauri(window);
  fake.fs.seed(opts.files ?? {});
  fake.openedPaths.push(...(opts.opened ?? []));
  for (const [k, v] of Object.entries(opts.store ?? {})) localStorage.setItem(`carbon:${k}`, v);
  if (opts.folder) localStorage.setItem('carbon:last-vault', JSON.stringify({ kind: 'folder', path: opts.folder }));
  if (opts.file) localStorage.setItem('carbon:last-vault', JSON.stringify({ kind: 'file', path: opts.file }));

  await import('../../src/main');
  const [notes, state, vaults, python, status] = await Promise.all([
    import('../../src/app/notes'),
    import('../../src/app/state'),
    import('../../src/app/vaults'),
    import('../../src/python/run'),
    import('../../src/python/status'),
  ]);
  // initVaults runs un-awaited from main.ts; wait for it to settle.
  if (opts.folder || opts.file || opts.opened) await until(() => state.current.get() !== null || state.vault.get() && (state.files.get().length === 0 || state.tabs.get().some((t) => t.path === null)), { message: 'vault to open' });
  else await until(() => !document.querySelector<HTMLElement>('#start')!.hidden, { message: 'start screen' });

  const view = () => state.view();
  previous = {
    fake,
    notes,
    state,
    vaults,
    python,
    status,
    view,
    type(text, at) {
      const v = view();
      const pos = at ?? v.state.doc.length;
      v.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: 'input.type' });
    },
    toasts: () => [...document.querySelectorAll('.toast')].map((t) => t.textContent ?? ''),
  };
  return previous;
}
