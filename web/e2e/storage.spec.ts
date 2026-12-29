/** What can go wrong with notes that only live in a browser: no room, no network, other tabs, names that clash. */
import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const editor = (page: Page) => page.locator('.cm-content');
const note = (page: Page, name: string) => page.locator('#panel-files [data-path]', { hasText: name });

async function open(page: Page) {
  await page.goto('/');
  await expect(note(page, 'Welcome').first()).toBeVisible();
  await expect(editor(page)).toBeVisible();
}

async function replaceText(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.insertText(text);
}

/** The text of a note as it is stored. */
const stored = (page: Page, path = '/Notes/Welcome.typ') =>
  page.evaluate(
    (key) =>
      new Promise<string | null>((resolve, reject) => {
        const req = indexedDB.open('carbon-files');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const get = req.result.transaction('entries').objectStore('entries').get(key);
          get.onsuccess = () => (req.result.close(), resolve(get.result ? new TextDecoder().decode(get.result) : null));
        };
      }),
    path,
  );

/** From now on the browser has no room, until `room` is set. */
const fillStorage = (page: Page) =>
  page.evaluate(() => {
    const w = window as any;
    const { put, add } = IDBObjectStore.prototype;
    for (const [name, original] of Object.entries({ put, add }))
      (IDBObjectStore.prototype as any)[name] = function (this: IDBObjectStore, value: unknown, key: IDBValidKey) {
        const req = original.call(this, value, key);
        if (!w.room && value) {
          const tx = this.transaction;
          Object.defineProperty(tx, 'error', { value: new DOMException('Encountered full disk while opening backing store', 'QuotaExceededError') });
          tx.abort();
        }
        return req;
      };
  });

test('asks the browser to keep the notes', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.asked = 0;
    Object.defineProperty(navigator, 'storage', { value: { persisted: async () => false, persist: async () => (w.asked++, true) } });
  });
  await open(page);
  // Not on arrival, as some browsers put that to the visitor.
  expect(await page.evaluate(() => (window as any).asked)).toBe(0);
  await replaceText(page, 'mine');
  await expect.poll(() => page.evaluate(() => (window as any).asked)).toBe(1);
  await page.keyboard.insertText(' and more');
  await expect.poll(() => stored(page)).toBe('mine and more');
  expect(await page.evaluate(() => (window as any).asked)).toBe(1);
});

test('a full browser: says so, keeps the text on screen, and saves it once there is room', async ({ page }) => {
  await open(page);
  await replaceText(page, 'before');
  await expect.poll(() => stored(page)).toBe('before');
  await fillStorage(page);
  await replaceText(page, 'too much');
  await expect(page.locator('.toast-error')).toContainText(/no room|storage is full/i);
  await expect(editor(page)).toHaveText('too much');
  expect(await stored(page)).toBe('before');
  await page.evaluate(() => ((window as any).room = true));
  await page.keyboard.insertText('!');
  await expect.poll(() => stored(page)).toBe('too much!');
});

test('the note open in two tabs has the same text in both, and in storage, once typing stops', async ({ page, context }) => {
  await open(page);
  const other = await context.newPage();
  await open(other);
  for (const text of ['first', 'second', 'third']) {
    await replaceText(page, `${text} here`);
    await expect(editor(other)).toHaveText(`${text} here`);
    await replaceText(other, `${text} there`);
    await expect(editor(page)).toHaveText(`${text} there`);
  }
  expect(await stored(page)).toBe('third there');
});

test('writing goes on without a network', async ({ page, context }) => {
  await open(page);
  await expect(page.locator('#status-typst')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  // Parts that open on demand are fetched ahead of time, once the app is idle.
  const loaded = (part: string) => page.evaluate((name) => performance.getEntriesByType('resource').some((r) => r.name.includes(name)), part);
  for (const part of ['settingsDialog', 'lookupDrawer']) await expect.poll(() => loaded(part)).toBe(true);
  await context.setOffline(true);
  await replaceText(page, 'Offline $x^2$ #strong[bold] `code`\n\nend');
  await expect.poll(() => stored(page)).toContain('Offline');
  await expect(editor(page).locator('svg').first()).toBeVisible();
  await page.keyboard.press(`${mod}+,`);
  await expect(page.locator('.settings-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press(`${mod}+k`);
  await expect(page.locator('#lk-search')).toBeVisible();
  await context.setOffline(false);
  await page.reload();
  await expect(editor(page)).toContainText('Offline');
});

test('files with the same name are all imported', async ({ page }) => {
  await open(page);
  const choosing = page.waitForEvent('filechooser');
  await page.keyboard.press(`${mod}+p`);
  await page.keyboard.type('Import files');
  await page.keyboard.press('Enter');
  const file = (name: string, text: string) => ({ name, mimeType: '', buffer: Buffer.from(text) });
  await (await choosing).setFiles([file('Welcome.typ', 'one'), file('Welcome.typ', 'two'), file('Welcome 2.typ', 'three')]);
  await expect(page.locator('.toast')).toContainText('3 files');
  await expect(note(page, 'Welcome')).toHaveCount(4);
  const texts = await Promise.all(['Welcome 2', 'Welcome 3', 'Welcome 2 2'].map((name) => stored(page, `/Notes/${name}.typ`)));
  expect(texts).toEqual(['one', 'two', 'three']);
});
