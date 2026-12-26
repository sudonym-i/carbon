/** How typing feels: where the cursor glides, and what the spellchecker looks at. */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const doc = `First line of prose.

Some \`code\` and $x + y$ and more.

${Array.from({ length: 12 }, (_, i) => `Paragraph ${i}.\n`).join('\n')}`;

/** Every distinct top of the cursor in the frames after `act`. */
async function cursorTops(page: Page, act: () => Promise<unknown>): Promise<number[]> {
  await page.evaluate(() => {
    const w = window as any;
    w.tops = [];
    const read = () => {
      const c = document.querySelector('.cm-cursor-primary');
      if (c) w.tops.push(Math.round(c.getBoundingClientRect().top));
      w.raf = requestAnimationFrame(read);
    };
    read();
  });
  await act();
  await page.waitForTimeout(300);
  const tops: number[] = await page.evaluate(() => (cancelAnimationFrame((window as any).raf), (window as any).tops));
  return tops.filter((t, i) => t !== tops[i - 1]);
}

test('cursor: glides to a click, moves at once for keys', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': doc }, folder: '/n' });
  await page.getByText('First line of prose.').click();
  await page.waitForTimeout(300);
  const clicked = await cursorTops(page, () => page.getByText('Paragraph 5.').click());
  expect(clicked.length).toBeGreaterThan(2);
  for (let i = 1; i < clicked.length; i++) expect(clicked[i]).toBeGreaterThan(clicked[i - 1]);
  expect(await page.locator('.cb-glide').count()).toBe(0);
  expect((await cursorTops(page, () => page.keyboard.press('ArrowDown'))).length).toBe(2);
  expect((await cursorTops(page, () => page.keyboard.press('Enter'))).length).toBe(2);
});

test('cursor: typing right after a click does not wait for the glide', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': doc }, folder: '/n' });
  await page.getByText('First line of prose.').click();
  await page.waitForTimeout(300);
  await page.getByText('Paragraph 5.').click();
  await page.keyboard.type('x');
  expect(await page.locator('.cb-glide').count()).toBe(0);
});

test('cursor: does not glide with reduced motion', async ({ carbon, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await carbon.boot({ files: { '/n/a.typ': doc }, folder: '/n' });
  await page.getByText('First line of prose.').click();
  await page.waitForTimeout(300);
  expect((await cursorTops(page, () => page.getByText('Paragraph 5.').click())).length).toBe(2);
});

test('spellcheck: covers prose, not code or math, and can be turned off', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': doc }, folder: '/n' });
  const content = page.locator('.cm-content');
  await expect(content).toHaveAttribute('spellcheck', 'true');
  await expect(page.locator('.cb-inline-code').first()).toHaveAttribute('spellcheck', 'false');
  await page.getByText('and more.').click();
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.cb-math-src').first()).toHaveAttribute('spellcheck', 'false');

  const toggle = async () => {
    await page.keyboard.press('ControlOrMeta+p');
    await page.keyboard.type('spellcheck');
    await page.keyboard.press('Enter');
  };
  const drawn = await page.locator('.cm-line').first().elementHandle();
  await toggle();
  await expect(content).toHaveAttribute('spellcheck', 'false');
  // Drawn anew: WebKit keeps its underlines on old text.
  expect(await drawn!.evaluate((el) => el.isConnected)).toBe(false);
  await expect(content).toBeFocused();
  await expect(page.locator('#status-note')).toHaveText('Spellcheck off');
  await toggle();
  await expect(content).toHaveAttribute('spellcheck', 'true');
});

test('macOS: Control with a letter moves the cursor, as in every text field', async ({ carbon, page }) => {
  test.skip(process.platform !== 'darwin', 'the page takes itself to be on the Mac only there');
  await carbon.boot({ files: { '/n/a.typ': 'one two\n\nthree' }, folder: '/n' });
  await page.locator('.cm-line').first().click({ position: { x: 2, y: 5 } });
  await page.keyboard.press('Control+e');
  await page.keyboard.type('!');
  await expect.poll(() => carbon.editorText()).toBe('one two!\n\nthree');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+k');
  await expect.poll(() => carbon.editorText()).toBe('\n\nthree');
  await expect(page.locator('.paper')).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Typst lookup' })).toBeHidden();
  await carbon.press('Mod+e');
  await expect(page.locator('.paper').first()).toBeVisible();
});
