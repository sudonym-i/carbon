import { expect, test } from './fixtures';

test.describe('editing and live preview', () => {
  test.beforeEach(async ({ carbon }) => {
    await carbon.boot({ files: { '/n/a.typ': '' }, folder: '/n' });
    await carbon.page.locator('.cm-content').click();
  });

  test('markup hides away from the cursor and comes back inside it', async ({ carbon, page }) => {
    await page.keyboard.type('Some *bold* text');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('next');
    const line = page.locator('.cm-line').first();
    await expect(line).toHaveText('Some bold text');
    await line.getByText('bold').click();
    await expect(line).toHaveText('Some *bold* text');
  });

  test('headings render styled and the outline lists them', async ({ carbon, page }) => {
    await page.keyboard.type('= Title\n\n== Section\n\ntext');
    await page.getByRole('tab', { name: 'Outline' }).click();
    await expect(page.locator('#panel-outline .outline-item .tree-label')).toHaveText(['Title', 'Section']);
  });

  test('list continuation', async ({ carbon, page }) => {
    await page.keyboard.type('- one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('two');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('1. a');
    await page.keyboard.press('Enter');
    await page.keyboard.type('b');
    // Enter on the empty `- ` item clears it (ends the list) instead of adding a line.
    expect(await carbon.editorText()).toBe('- one\n- two\n1. a\n2. b');
  });

  test('Mod-B / Mod-I / Mod-M toggle markup', async ({ carbon, page }) => {
    await page.keyboard.type('word');
    await page.keyboard.press('Shift+Home');
    await carbon.press('Mod+b');
    expect(await carbon.editorText()).toBe('*word*');
    await carbon.press('Mod+i');
    expect(await carbon.editorText()).toBe('*_word_*');
    await carbon.press('Mod+i');
    await carbon.press('Mod+b');
    expect(await carbon.editorText()).toBe('word');
  });

  test('typing autosaves to disk', async ({ carbon, page }) => {
    await page.keyboard.type('saved text');
    await carbon.waitForFile('/n/a.typ', (t) => t === 'saved text');
    await expect(page.locator('#status-save')).toHaveText('Saved');
  });
});

test.describe('live preview in larger notes', () => {
  test('text scrolled into view in a long note gets decorated', async ({ carbon, page }) => {
    const body = Array.from({ length: 400 }, (_, i) => `= Heading ${i}\n\nSome *bold ${i}* text.\n\n`).join('');
    await carbon.boot({ files: { '/n/long.typ': body }, folder: '/n' });
    await page.locator('.cm-scroller').evaluate((el) => (el.scrollTop = el.scrollHeight));
    const last = page.locator('.cm-line', { hasText: 'bold 399' });
    await expect(last).toHaveText('Some bold 399 text.');
    await expect(page.locator('.cm-line.cb-h', { hasText: 'Heading 399' })).toBeVisible();
  });

  test('typing in a rule applies it to rendered math once typing pauses', async ({ carbon, page }) => {
    await carbon.boot({ files: { '/n/r.typ': '#set text(size: 11pt)\n\n$ x $\n' }, folder: '/n' });
    const svg = () => page.locator('.cb-math-display').innerHTML();
    await expect(page.locator('.cb-math-display svg')).toBeVisible();
    const before = await svg();
    await page.locator('.cm-line', { hasText: '11pt' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('0');
    await expect.poll(svg).not.toBe(before);
  });
});
