/** The web version in a real browser: its own storage, file picker and downloads. */
import { expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test as base } from './fixtures';

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Any error or blocked request fails the test. */
const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on('weberror', (e) => errors.push(e.error().message));
      context.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      await use(errors);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

const note = (page: Page, name: string) => page.locator('#panel-files [data-path]', { hasText: name });

async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect(note(page, 'Welcome')).toBeVisible();
}

/** On a phone the notes are in a drawer. */
async function showNotes(page: Page) {
  if (page.viewportSize()!.width <= 720) await page.locator('.tabbar-sidebar-btn').click();
}

async function command(page: Page, name: string) {
  await page.keyboard.press(`${mod}+p`);
  await page.locator('#palette-input').fill(name);
  await page.keyboard.press('Enter');
}

/** A new note with this text, saved. */
async function write(page: Page, text: string) {
  await page.keyboard.press(`${mod}+Alt+KeyN`);
  await expect(note(page, 'Untitled')).toBeVisible();
  await page.locator('.cm-content').click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.insertText(text);
  await expect(page.locator('#status-save')).toHaveText('Saved');
}

test('opens on a welcome note, with math rendered by Typst', async ({ page }) => {
  await open(page);
  await expect(page.locator('#status-typst')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  await expect(page.locator('.cm-content svg').first()).toBeVisible();
});

test('keeps notes across reloads', async ({ page }) => {
  await open(page);
  await write(page, 'Kept in the browser');
  await page.reload();
  await expect(page.locator('.cm-content')).toContainText('Kept in the browser');
});

test('saves what was typed just before leaving', async ({ page }) => {
  await open(page);
  await write(page, 'Before');
  await page.keyboard.insertText(' and after');
  await page.reload();
  await expect(page.locator('.cm-content')).toContainText('Before and after');
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('unfinished')))).toEqual([]);
});

test('deletes for good, and says so', async ({ page }) => {
  await open(page);
  await write(page, 'x');
  await command(page, 'Delete current note');
  await expect(page.getByRole('dialog', { name: 'Delete' })).toContainText('will be deleted for good');
  await page.getByRole('button', { name: 'Delete note' }).click();
  await expect(note(page, 'Untitled')).toHaveCount(0);
});

test('leaves out what a browser cannot do', async ({ page }) => {
  await open(page);
  await write(page, '```python\nprint(1)\n```\n\nend');
  await expect(page.locator('.cb-cell-bar')).toBeVisible();
  await expect(page.locator('.cb-cell-run')).toBeHidden();
  await showNotes(page);
  await note(page, 'Untitled').click({ button: 'right' });
  await expect(page.getByText('Copy relative path')).toBeVisible();
  await expect(page.getByText(/Reveal in/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press(`${mod}+p`);
  await expect(page.locator('#palette-list')).toContainText('Download all notes');
  await expect(page.locator('#palette-list')).not.toContainText(/kernel|Finder|Close folder/);
});

test('exports a PDF as a download', async ({ page }) => {
  await open(page);
  await command(page, 'Export current note to PDF');
  const downloading = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('dialog').getByRole('button', { name: /export/i }).last().click();
  const pdf = await downloading;
  expect(pdf.suggestedFilename()).toBe('Welcome.pdf');
  expect(readFileSync(await pdf.path()).subarray(0, 5).toString()).toBe('%PDF-');
});

test('imports files and folders, and downloads everything', async ({ page }, info) => {
  await open(page);
  let choosing = page.waitForEvent('filechooser');
  await command(page, 'Import files');
  await (await choosing).setFiles([{ name: 'Welcome.typ', mimeType: '', buffer: Buffer.from('Imported text') }]);
  await expect(page.locator('.cm-content')).toContainText('Imported text');
  await expect(note(page, 'Welcome 2')).toBeVisible(); // the one that was there stays

  const dir = info.outputPath('Course');
  mkdirSync(join(dir, 'week 1'), { recursive: true });
  mkdirSync(join(dir, '.git'));
  writeFileSync(join(dir, 'week 1', 'Lecture.typ'), 'Folder text\n\n#image("dot.png")\n\nend');
  writeFileSync(join(dir, 'week 1', 'dot.png'), PNG);
  writeFileSync(join(dir, '.git', 'config'), 'no');
  choosing = page.waitForEvent('filechooser');
  await command(page, 'Import folder');
  await (await choosing).setFiles(dir);
  await expect(page.locator('.cm-content')).toContainText('Folder text');
  await expect(page.locator('.cm-content svg image')).toHaveCount(1, { timeout: 60_000 });

  const downloading = page.waitForEvent('download');
  await command(page, 'Download all notes');
  const zip = readFileSync(await (await downloading).path()).toString('latin1');
  for (const path of ['Welcome.typ', 'Welcome 2.typ', 'Course/week 1/Lecture.typ', 'Course/week 1/dot.png']) expect(zip).toContain(path);
  expect(zip).not.toContain('.git');
});

test('inserts picked and dropped images', async ({ page }) => {
  await open(page);
  await write(page, 'Pictures\n\n');
  const choosing = page.waitForEvent('filechooser');
  await command(page, 'Insert image');
  await (await choosing).setFiles([{ name: 'picked.png', mimeType: 'image/png', buffer: PNG }]);
  await expect(page.locator('.cm-content svg image')).toHaveCount(1, { timeout: 60_000 });

  await page.evaluate((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'dropped.png', { type: 'image/png' }));
    const line = document.querySelector('.cm-line')!;
    const { left, top } = line.getBoundingClientRect();
    for (const type of ['dragover', 'drop']) line.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: left + 5, clientY: top + 5 }));
  }, [...PNG]);
  await expect(page.locator('.cm-content svg image')).toHaveCount(2, { timeout: 60_000 });
});

test('keeps two tabs in step', async ({ page, context }) => {
  await open(page);
  const other = await context.newPage();
  await open(other);
  await page.bringToFront();
  await page.locator('.cm-content').click();
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.insertText('From the first tab');
  await expect(other.locator('.cm-content')).toContainText('From the first tab');
});
