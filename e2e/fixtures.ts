/**
 * Playwright fixtures: boot Carbon's web UI with the fake Tauri backend,
 * serve Typst fonts from the local cache, keep the network closed, and fail a
 * test on any uncaught page error or console error.
 */
import { test as base, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cachedFont, FONT_HOST } from '../tests/support/fontCache';

// Directory of this file (ESM; vitest may also provide __dirname).
const HERE: string = (import.meta as any).dirname ?? __dirname;

const FAKE = resolve(HERE, '.fake-tauri.js');

export interface BootOptions {
  files?: Record<string, string | Buffer>;
  /** localStorage entries (without the `carbon:` prefix). */
  store?: Record<string, string>;
  folder?: string;
  file?: string;
  /** Wait for the Typst compiler to be ready (default true when something is opened). */
  waitForTypst?: boolean;
  theme?: 'light' | 'dark';
}

export interface Carbon {
  page: Page;
  boot(opts?: BootOptions): Promise<void>;
  /** Run a function against the fake backend in the page. */
  fake<T>(fn: (t: any, arg: any) => T, arg?: unknown): Promise<T>;
  readFile(path: string): Promise<string>;
  /** Wait until a fake file's text satisfies the predicate. */
  waitForFile(path: string, pred: (text: string) => boolean): Promise<string>;
  editorText(): Promise<string>;
  /** ⌘ on macOS-like runs, Ctrl elsewhere — matches what the app checks (meta || ctrl). */
  mod: 'Meta' | 'Control';
  press(keys: string): Promise<void>;
  /** Errors collected from the page. */
  errors: string[];
}

export const test = base.extend<{ carbon: Carbon }>({
  carbon: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
    });

    // Fonts from the local cache; packages and anything else external are blocked.
    await page.route(FONT_HOST, async (route) => {
      const bytes = await cachedFont(route.request().url());
      await (bytes ? route.fulfill({ body: Buffer.from(bytes) }) : route.abort());
    });
    await page.route(/^https:\/\/packages\.typst\.org\//, (route) => route.fulfill({ status: 404, body: 'blocked in tests' }));

    const isMac = process.platform === 'darwin';
    const mod = isMac ? 'Meta' : 'Control';
    const carbon: Carbon = {
      page,
      errors,
      mod,
      async boot(opts = {}) {
        const files = Object.fromEntries(Object.entries(opts.files ?? {}).map(([p, c]) => [p, typeof c === 'string' ? c : { b64: c.toString('base64') }]));
        const store: Record<string, string> = { ...opts.store };
        if (opts.folder) store['last-vault'] = JSON.stringify({ kind: 'folder', path: opts.folder });
        if (opts.file) store['last-vault'] = JSON.stringify({ kind: 'file', path: opts.file });
        if (opts.theme) store.theme = opts.theme;
        // Seed once per test: reloads keep the (fake) disk and local storage.
        await page.addInitScript(
          ({ files, store, platform }) => {
            (window as any).__carbonSeed = { files, platform };
            if (!sessionStorage.getItem('__carbonSeeded')) {
              sessionStorage.setItem('__carbonSeeded', '1');
              localStorage.clear();
              for (const [k, v] of Object.entries(store)) localStorage.setItem(`carbon:${k}`, v);
            }
          },
          { files, store, platform: isMac ? 'MacIntel' : 'Linux x86_64' },
        );
        await page.addInitScript({ content: readFileSync(FAKE, 'utf8') });
        await page.goto('/');
        if (opts.folder || opts.file) {
          await expect(page.locator('.cm-content')).toBeVisible();
          if (opts.waitForTypst !== false) await expect(page.locator('#status-typst')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
        }
      },
      fake: (fn, arg) => page.evaluate(([src, a]) => new Function('t', 'a', `return (${src})(t, a)`)((window as any).__carbonTest, a), [fn.toString(), arg] as const),
      readFile: (path) => carbon.fake((t, p) => t.readText(p), path),
      async waitForFile(path, pred) {
        let text = '';
        await expect.poll(async () => pred((text = await carbon.readFile(path).catch(() => ''))), { message: `file ${path}` }).toBe(true);
        return text;
      },
      editorText: () => page.locator('.cm-content').evaluate((el) => ((el as any).cmTile?.root?.view ?? (el as any).cmView?.view).state.doc.toString()),
      press: (keys) => page.keyboard.press(keys.replace(/\bMod\b/g, mod)),
    };
    await use(carbon);
    expect(errors, 'page errors').toEqual([]);
  },
});

export { expect };
