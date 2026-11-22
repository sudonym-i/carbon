import { expect, test } from './fixtures';

test('settings: a folder setting is saved to .carbon/typst.json', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': '= A\n' }, folder: '/n' });
  await carbon.press('Mod+,');
  const search = page.getByRole('searchbox', { name: 'Search settings' }).or(page.getByLabel('Search settings'));
  await search.fill('font');
  const row = page.locator('.set-row[data-key="text.font"]');
  await expect(row).toBeVisible();
  await row.locator('input').first().fill('Libertinus Serif');
  await row.locator('input').first().press('Tab');
  const json = await carbon.waitForFile('/n/.carbon/typst.json', (t) => t.includes('Libertinus'));
  expect(JSON.parse(json).values['text.font']).toBe('Libertinus Serif');
});

test('reference: search and insert an example', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': '' }, folder: '/n' });
  await page.locator('.cm-content').click();
  await carbon.press('Mod+k');
  const lookup = page.getByRole('complementary', { name: 'Typst lookup' });
  await expect(lookup).toBeVisible();
  await lookup.locator('.lk-search-input').first().fill('#table');
  await lookup.locator('.lk-item').first().click();
  await lookup.getByRole('button', { name: 'Insert' }).click();
  await expect.poll(() => carbon.editorText()).toContain('#table(');
});

test('images: pasting a screenshot saves it to assets/ and renders it', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': '' }, folder: '/n' });
  await page.locator('.cm-content').click();
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  await page.locator('.cm-content').evaluate((el, b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, png);
  await expect.poll(() => carbon.editorText()).toMatch(/#image\("assets\/pasted .*\.png"\)/);
  const files: string[] = await carbon.fake((t) => t.list());
  expect(files.some((f) => /^\/n\/assets\/pasted .*\.png$/.test(f))).toBe(true);
  await page.keyboard.press('Enter');
  await page.keyboard.type('after');
  await expect(page.locator('.cb-block svg')).toHaveCount(1);
});

test('python: Shift-Enter runs a cell and writes its output into the note', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': '```python\nprint("hello from python")\n```\n' }, folder: '/n' });
  await page.locator('.cm-line', { hasText: 'print' }).click();
  await page.keyboard.press('Shift+Enter');
  // The output region is Typst, rendered to SVG glyphs: check the source and that it rendered.
  await expect.poll(() => carbon.editorText()).toContain('raw("hello from python", block: true)');
  await expect(page.locator('.cb-output svg')).toBeVisible();
  await carbon.waitForFile('/n/a.typ', (t) => t.includes('// carbon:output') && t.includes('hello from python'));
});

test('python: input() prompts inline', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': '```python\nname = input("Your name?")\n```\n' }, folder: '/n' });
  await page.locator('.cm-line', { hasText: 'input' }).click();
  await page.keyboard.press('Shift+Enter');
  const prompt = page.locator('.cb-cell-input input');
  await expect(page.locator('.cb-cell-input')).toContainText('Your name?');
  await prompt.fill('Ada');
  await prompt.press('Enter');
  await expect.poll(() => carbon.editorText()).toContain('you said Ada');
});

test('theme and zoom persist across reloads', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': 'text' }, folder: '/n', theme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.locator('[data-action="theme"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const size = () => page.locator('.cm-content').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const base = await size();
  await carbon.press('Mod+=');
  await expect.poll(size).toBeGreaterThan(base);
  const zoomed = await size();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(size).toBe(zoomed);
  await carbon.press('Mod+0');
  await expect.poll(size).toBe(base);
});

test('showcase.typ opens without errors in light and dark', async ({ carbon, page }) => {
  const { readFileSync } = await import('node:fs');
  const showcase = readFileSync(new URL('../examples/showcase.typ', import.meta.url), 'utf8');
  await carbon.boot({ files: { '/n/showcase.typ': showcase }, folder: '/n', theme: 'dark' });
  // Walk the note top to bottom: every Typst widget must render, none may show an error.
  const scroller = page.locator('.cm-scroller');
  let rendered = 0;
  for (let i = 0; i < 60; i++) {
    await expect(page.locator('.cb-loading')).toHaveCount(0);
    rendered = Math.max(rendered, await page.locator('.cb-math svg, .cb-block svg').count());
    await expect(page.locator('.cm-content .cb-error-msg')).toHaveCount(0);
    const atEnd = await scroller.evaluate((el) => {
      el.scrollTop += el.clientHeight * 0.8;
      return el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    });
    if (atEnd) break;
  }
  expect(rendered).toBeGreaterThan(0);
  await page.locator('[data-action="theme"]').click();
  await carbon.press('Mod+e');
  await expect(page.locator('.paper').first()).toBeVisible();
  // `carbon` fixture fails the test on any page error collected meanwhile.
});
