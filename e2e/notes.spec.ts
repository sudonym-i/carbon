import { expect, test } from './fixtures';

const files = { '/n/Alpha.typ': '= Alpha\n', '/n/Beta.typ': '= Beta\n', '/n/sub/Gamma.typ': '= Gamma\n' };

test('Mod-N creates a note, rename it in its tab', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  await carbon.press('Mod+n');
  const rename = page.getByRole('textbox', { name: 'Note name' });
  await expect(rename).toBeVisible();
  await rename.fill('Meeting notes');
  await rename.press('Enter');
  await expect(page.locator('.tab.active')).toContainText('Meeting notes');
  await expect.poll(() => carbon.fake((t) => t.exists('/n/Meeting notes.typ'))).toBe(true);
  await expect(page.locator('.tab')).toHaveCount(2);
});

test('delete asks for confirmation', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  await carbon.press('Mod+p');
  await page.locator('#palette-input').fill('delete');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: /Delete “Alpha”/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete note' }).click();
  await expect.poll(() => carbon.fake((t) => t.exists('/n/Alpha.typ'))).toBe(false);
  await expect(page.locator('#panel-files .tree-item', { hasText: 'Alpha' })).toHaveCount(0);
});

test('quick switcher opens notes by fuzzy name', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  await carbon.press('Mod+o');
  await page.locator('#palette-input').fill('gam');
  await expect(page.locator('.palette-item').first()).toContainText('Gamma');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tab.active')).toContainText('Gamma');
  await expect(page.locator('#palette')).toBeHidden();
});

test('tabs: new tab, switch, close', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  await page.locator('[data-action="new-tab"]').click();
  await page.locator('#panel-files .tree-item', { hasText: 'Beta' }).click();
  await expect(page.locator('.tab')).toHaveCount(2);
  await page.locator('.tab', { hasText: 'Alpha' }).click();
  expect(await carbon.editorText()).toBe('= Alpha\n');
  await page.getByRole('button', { name: 'Close Alpha' }).click();
  await expect(page.locator('.tab')).toHaveCount(1);
  await expect(page.locator('.tab.active')).toContainText('Beta');
});

test('edits from other programs show up live; deleted notes close', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  await carbon.fake((t) => t.fs.externalWrite('/n/Alpha.typ', '= Alpha\n\nchanged elsewhere\n'));
  await expect(page.locator('.cm-content')).toContainText('changed elsewhere');
  await carbon.fake((t) => t.fs.externalWrite('/n/New.typ', '= New\n'));
  await expect(page.locator('#panel-files .tree-item', { hasText: 'New' })).toBeVisible();
  await carbon.fake((t) => t.fs.externalRemove('/n/Alpha.typ'));
  await expect(page.locator('.toast')).toContainText('was deleted or moved outside Carbon');
});

test('sidebar toggles and remembers nothing broken', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  const sidebar = page.locator('#sidebar');
  const before = await sidebar.boundingBox();
  await carbon.press('Mod+s');
  await expect.poll(async () => JSON.stringify(await sidebar.boundingBox())).not.toBe(JSON.stringify(before));
  await carbon.press('Mod+s');
});

test('outline click jumps to the heading', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': '= One\n\n' + 'para\n\n'.repeat(80) + '= Far\n\nend' }, folder: '/n' });
  await page.getByRole('tab', { name: 'Outline' }).click();
  await page.locator('.outline-item', { hasText: 'Far' }).click();
  await expect(page.locator('.cm-line', { hasText: 'Far' })).toBeInViewport();
});
