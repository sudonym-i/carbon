import { expect, test } from './fixtures';

test('math renders as SVG and its source opens on click', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': 'Inline $x^2$ here.\n\n$ sum_(i=1)^n i $\n\nend' }, folder: '/n' });
  await page.locator('.cm-line').last().click();
  await expect(page.locator('.cb-math-inline svg')).toHaveCount(1);
  await expect(page.locator('.cb-math-display svg')).toHaveCount(1);
  await page.locator('.cb-math-inline').click();
  await expect(page.locator('.cm-line').first()).toContainText('$x^2$');
});

test('block code renders, note rules apply, errors are reported', async ({ carbon, page }) => {
  await carbon.boot({
    files: { '/n/a.typ': '#let accent = blue\n\n#table(columns: 2)[a][b]\n\n#rect(fill: accent)[ok]\n\n#nope()\n\nend' },
    folder: '/n',
  });
  await page.locator('.cm-line').last().click();
  await expect(page.locator('.cb-block svg')).toHaveCount(2);
  await expect(page.locator('.cb-error-msg')).toContainText('unknown variable');
});

test('page preview shows pages and switches templates', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': '= Title\n\n' + 'Lorem ipsum. '.repeat(600) }, folder: '/n' });
  await carbon.press('Mod+e');
  await expect(page.locator('.paper').first()).toBeVisible();
  const pages = await page.locator('.paper').count();
  expect(pages).toBeGreaterThan(1);
  await page.locator('.reading-template').click();
  await page.locator('.tpl-card[data-id="slides"]').click();
  await expect(page.locator('.reading-template-label')).toHaveText('Slides');
  await carbon.press('Mod+e');
  await expect(page.locator('.cm-content')).toBeVisible();
});

test('export writes a PDF to the chosen path', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/Paper.typ': '= Paper\n\nBody.', '/out/.keep': '' }, folder: '/n' });
  await carbon.fake((t) => t.dialog.save.push('/out/Paper.pdf'));
  await page.locator('[data-action="export"]').click();
  await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('PDF exported');
  expect(await carbon.fake((t) => t.readText('/out/Paper.pdf').slice(0, 5))).toBe('%PDF-');
});

test('the compiler runs in a worker, and on this thread where workers are unavailable', async ({ carbon, page }) => {
  // Bold and monospace text need fonts the compiler only reads when used.
  const files = { '/n/a.typ': 'Inline $x^2$ here.\n\n#block[*bold* `mono`]\n\nend' };
  await carbon.boot({ files, folder: '/n' });
  await expect.poll(() => page.workers().length).toBe(1);
  await page.locator('.cm-line').last().click();
  await expect(page.locator('.cb-math-inline svg')).toHaveCount(1);
  await expect(page.locator('.cb-block svg use')).not.toHaveCount(0);

  await page.addInitScript(() => delete (window as any).Worker);
  await page.reload();
  await expect(page.locator('#status-typst')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  await page.locator('.cm-line').last().click();
  await expect(page.locator('.cb-block svg use')).not.toHaveCount(0);
  expect(page.workers().length).toBe(0);
});
