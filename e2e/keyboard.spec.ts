/** Everything the README promises can be done from the keyboard, and the keyboard is never left stuck. */
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { expect, test, type Carbon } from './fixtures';

const editor = (page: Page) => page.locator('.cm-content');
const NOTE = { files: { '/n/a.typ': 'one two' }, folder: '/n' };

async function start(carbon: Carbon, opts: Parameters<Carbon['boot']>[0] = NOTE) {
  await carbon.boot(opts);
  await editor(carbon.page).click();
}

/** Every shortcut in the README's table, in its words. */
const SHORTCUTS: Record<string, (carbon: Carbon, page: Page) => Promise<void>> = {
  '⌘O': async (carbon, page) => {
    await start(carbon);
    await carbon.press('Mod+o');
    await expect(page.locator('#palette-input')).toBeFocused();
    await expect(page.locator('#palette-input')).toHaveAttribute('placeholder', /note/);
  },
  '⌘⇧O': async (carbon, page) => {
    await start(carbon, { files: { ...NOTE.files, '/m/b.typ': 'other' }, folder: '/n' });
    await carbon.fake((t) => t.dialog.open.push('/m'));
    await carbon.press('Mod+Shift+o');
    await expect(editor(page)).toHaveText('other');
  },
  '⌘P': async (carbon, page) => {
    await start(carbon);
    await carbon.press('Mod+p');
    await expect(page.locator('#palette-input')).toHaveAttribute('placeholder', /command/);
    await page.keyboard.type('new note');
    await page.keyboard.press('Enter');
    await expect.poll(() => carbon.fake((t) => t.list())).toContain('/n/Untitled.typ');
  },
  '⌘N': async (carbon) => {
    await start(carbon);
    await carbon.press('Mod+n');
    await expect.poll(() => carbon.fake((t) => t.list())).toContain('/n/Untitled.typ');
  },
  '⌘E': async (carbon, page) => {
    await start(carbon);
    await carbon.press('Mod+e');
    await expect(page.locator('.paper svg').first()).toBeVisible();
    await carbon.press('Mod+e');
    await expect(editor(page)).toBeFocused();
  },
  '⌘K': async (carbon, page) => {
    await start(carbon);
    await carbon.press('Mod+k');
    await expect(page.locator('#lk-search')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#lookup')).toBeHidden();
    await expect(editor(page)).toBeFocused();
  },
  '⌘,': async (carbon, page) => {
    await start(carbon);
    await carbon.press('Mod+,');
    await expect(page.getByLabel('Search settings')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.settings-dialog')).toHaveCount(0);
    await expect(editor(page)).toBeFocused();
  },
  '⌘S': async (carbon, page) => {
    await start(carbon);
    const files = page.locator('#panel-files');
    await expect(files).toBeInViewport();
    await carbon.press('Mod+s');
    await expect(files).not.toBeInViewport();
    await carbon.press('Mod+s');
    await expect(files).toBeInViewport();
  },
  '⌘⇧I': async (carbon) => {
    await start(carbon, { files: { ...NOTE.files, '/pics/x.png': 'png' }, folder: '/n' });
    await carbon.fake((t) => t.dialog.open.push('/pics/x.png'));
    await carbon.press('Mod+Shift+i');
    await expect.poll(() => carbon.editorText()).toContain('#image("assets/x.png")');
  },
  '⌘B / ⌘I / ⌘M': async (carbon) => {
    await start(carbon);
    for (const [key, mark, end] of [['b', '*', '*'], ['i', '_', '_'], ['m', '$', '$']]) {
      await carbon.press('Mod+a');
      await carbon.press(`Mod+${key}`);
      await expect.poll(() => carbon.editorText()).toBe(`${mark}one two${end}`);
      await carbon.press('Mod+z');
      await expect.poll(() => carbon.editorText()).toBe('one two');
    }
  },
  '⌘F': async (carbon, page) => {
    await start(carbon);
    await carbon.press('Mod+f');
    await expect(page.locator('.cm-search input').first()).toBeFocused();
    await page.keyboard.type('two');
    await expect(page.locator('.cm-searchMatch')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(editor(page)).toBeFocused();
  },
  '⌘+ / ⌘− / ⌘0': async (carbon, page) => {
    await start(carbon);
    const size = () => editor(page).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await size();
    await carbon.press('Mod+=');
    await expect.poll(size).toBeGreaterThan(normal);
    await carbon.press('Mod+0');
    await expect.poll(size).toBe(normal);
    await carbon.press('Mod+-');
    await expect.poll(size).toBeLessThan(normal);
  },
  '⇧↩ / ⌘⇧↩': async (carbon, page) => {
    await carbon.boot({ files: { '/n/a.typ': '```python\nprint("1")\n```\n\n```python\nprint("2")\n```\n' }, folder: '/n' });
    const outputs = async () => (await carbon.editorText()).match(/carbon:output/g)?.length ?? 0;
    await page.locator('.cm-line', { hasText: 'print("1")' }).click();
    await page.keyboard.press('Shift+Enter');
    await expect.poll(outputs).toBe(1);
    await carbon.press('Mod+Shift+Enter');
    await expect.poll(outputs).toBe(2);
  },
};

test('the README lists the shortcuts tested here', () => {
  const table = readFileSync('README.md', 'utf8').split('| Shortcut | Action |')[1].split('\n\n')[0];
  expect([...table.matchAll(/^\| ([^|-]+) \|/gm)].map((m) => m[1])).toEqual(Object.keys(SHORTCUTS));
});

for (const [keys, works] of Object.entries(SHORTCUTS)) test(`shortcut ${keys}`, ({ carbon, page }) => works(carbon, page));

test('nothing changes behind an open dialog', async ({ carbon, page }) => {
  await start(carbon);
  await carbon.press('Mod+,');
  await expect(page.locator('.settings-dialog')).toBeVisible();
  for (const key of ['n', 'e', 'k', 'o', 'p', 's']) await carbon.press(`Mod+${key}`);
  await page.keyboard.press('Escape');
  await expect(page.locator('.settings-dialog')).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
  expect(await carbon.fake((t) => t.list())).toEqual(['/n/a.typ']);
  await expect(page.locator('#palette')).toBeHidden();
  await expect(page.locator('#lookup')).toBeHidden();
});

test('typing never goes to the note behind the palette', async ({ carbon, page }) => {
  await start(carbon);
  await carbon.press('Mod+p');
  await carbon.press('Mod+n');
  await expect(page.locator('.tab-rename')).toBeFocused();
  await expect(page.locator('#palette')).toBeHidden();
});

test('custom rules: Tab indents, Escape and then Tab moves on', async ({ carbon, page }) => {
  await start(carbon);
  await carbon.press('Mod+,');
  await page.getByRole('button', { name: 'Custom rules' }).click();
  const rules = page.getByRole('textbox', { name: 'Custom rules' });
  await rules.click();
  await page.keyboard.press('Tab');
  await expect(rules).toHaveValue('  ');
  await page.keyboard.press('Escape');
  await expect(rules).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(rules).not.toBeFocused();
  await expect(rules).toHaveValue('  ');
  await page.keyboard.press('Escape');
  await expect(page.locator('.settings-dialog')).toHaveCount(0);
});

test('exporting a PDF takes only the keyboard', async ({ carbon, page }) => {
  await start(carbon);
  await carbon.fake((t) => t.dialog.save.push('/n/a.pdf'));
  await carbon.press('Mod+p');
  await page.keyboard.type('export');
  await page.keyboard.press('Enter');
  await expect(page.locator('.export-dialog .tpl-card[aria-selected="true"]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const chosen = await page.locator('.export-dialog .tpl-card[aria-selected="true"]').getAttribute('data-id');
  expect(chosen).not.toBe('plain');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText('PDF exported');
  await expect(editor(page)).toBeFocused();
});

test('templates in the page preview: arrows move, Enter picks, Escape returns', async ({ carbon, page }) => {
  await start(carbon);
  await carbon.press('Mod+e');
  const button = page.locator('.reading-template');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.tpl-card[data-id="plain"]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.tpl-card[data-id="plain"]')).not.toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.tpl-picker')).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.locator('.reading-template-label')).not.toHaveText('Plain');
  await expect(button).toBeFocused();
});

test('the page preview scrolls from the keyboard at once', async ({ carbon, page }) => {
  await start(carbon, { files: { '/n/a.typ': 'Lorem ipsum. '.repeat(900) }, folder: '/n' });
  await carbon.press('Mod+e');
  await expect(page.locator('.paper').first()).toBeVisible();
  await page.keyboard.press('PageDown');
  await expect.poll(() => page.locator('.reading-body').evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
});

test('tabs: arrows move, Enter opens, Delete closes', async ({ carbon, page }) => {
  await start(carbon, { files: { '/n/a.typ': 'aaa', '/n/b.typ': 'bbb' }, folder: '/n' });
  await page.locator('[data-action="new-tab"]').click();
  await page.locator('#panel-files .tree-item', { hasText: 'b' }).click();
  const tab = (name: string) => page.locator('#tabs [role="tab"]:not(.leaving)', { hasText: name });
  await expect(tab('b')).toHaveAttribute('aria-selected', 'true');
  await tab('b').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tab('a')).toBeFocused();
  await expect(tab('b')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(tab('a')).toHaveAttribute('aria-selected', 'true');
  await tab('a').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Delete');
  await expect(tab('b')).toHaveCount(0);
  await expect(editor(page)).toHaveText('aaa');
});

test('the delete question starts on Cancel, and gives the focus back', async ({ carbon, page }) => {
  await start(carbon);
  await carbon.press('Mod+p');
  await page.keyboard.type('delete current');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
  expect(await carbon.fake((t) => t.list())).toEqual(['/n/a.typ']);
});
