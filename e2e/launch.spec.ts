import { expect, test } from './fixtures';

const NOTES = { '/notes/Alpha.typ': '= Alpha\n\nFirst note.\n', '/notes/Beta.typ': '= Beta\n', '/notes/sub/Gamma.typ': '= Gamma\n' };

test('start screen → open folder → notes appear', async ({ carbon, page }) => {
  await carbon.boot({ files: NOTES });
  await expect(page.locator('#start')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Carbon' })).toBeVisible();
  await carbon.fake((t) => t.dialog.open.push('/notes'));
  await page.getByRole('button', { name: 'Open folder…' }).click();
  await expect(page.locator('#start')).toBeHidden();
  await expect(page.locator('#panel-files .tree-item')).toHaveText(['Gamma', 'Alpha', 'Beta']); // folders first
  await expect(page.locator('.tab.active')).toContainText('Alpha');
  expect(await carbon.editorText()).toBe('= Alpha\n\nFirst note.\n');
});

test('relaunch restores folder, tabs and the active note', async ({ carbon, page }) => {
  await carbon.boot({ files: NOTES, folder: '/notes' });
  await page.locator('#panel-files .tree-item', { hasText: 'Gamma' }).click();
  await expect(page.locator('.tab.active')).toContainText('Gamma');
  await page.reload();
  await expect(page.locator('.tab.active')).toContainText('Gamma');
  expect(await carbon.editorText()).toBe('= Gamma\n');
});

test('recent folders are listed on the start screen', async ({ carbon, page }) => {
  await carbon.boot({ files: NOTES, store: { recent: JSON.stringify([{ kind: 'folder', path: '/notes' }]) } });
  const item = page.getByRole('button', { name: /notes/ }).first();
  await expect(item).toBeVisible();
  await item.click();
  await expect(page.locator('#panel-files .tree-item')).toHaveCount(3);
});

test('the window title follows the note', async ({ carbon }) => {
  await carbon.boot({ files: NOTES, folder: '/notes' });
  await expect.poll(() => carbon.fake((t) => t.windowTitle)).toMatch(/Alpha/);
});
