/** Each screen, in light and dark, against the WCAG A and AA rules axe can check. */
import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test, type Carbon } from './fixtures';

const NOTE = `= A heading

Some *strong* and _emphasized_ text, a #link("https://example.com")[link], \`code\` and $x^2$.

- a list
+ a numbered one

\`\`\`python
print("hi")
\`\`\`

$ integral x dif x $

#nope()

end
`;

const command = async (carbon: Carbon, name: string) => {
  await carbon.press('Mod+p');
  await carbon.page.keyboard.type(name);
  await carbon.page.keyboard.press('Enter');
};
const settings = (pane: string) => async (carbon: Carbon, page: Page) => {
  await carbon.press('Mod+,');
  await page.locator('.set-nav-item', { hasText: pane }).click();
  await expect(page.locator('.set-title')).toContainText(pane);
  // What was checked, in its final colors.
  await expect(page.locator('.set-status.ok, .set-python-result.ok').first()).toBeVisible();
};

const SCREENS: Record<string, (carbon: Carbon, page: Page) => Promise<unknown>> = {
  'the start screen': async (carbon) => {
    await command(carbon, 'close folder');
    await expect(carbon.page.locator('#start')).toBeVisible();
  },
  'a note': async (carbon, page) => {
    await page.locator('.cm-line').last().click();
    await expect(page.locator('.cb-error-msg')).toBeVisible();
  },
  'the outline': (_, page) => page.getByRole('tab', { name: 'Outline' }).click(),
  'an empty tab': (_, page) => page.locator('[data-action="new-tab"]').click(),
  'the page preview, with templates': async (carbon, page) => {
    await carbon.fake((t) => t.fs.write('/n/a.typ', new TextEncoder().encode('= Fine\n\nText')));
    await expect(page.locator('.cm-content')).toContainText('Fine');
    await carbon.press('Mod+e');
    await expect(page.locator('.paper svg').first()).toBeVisible();
    await page.locator('.reading-template').click();
    await expect(page.locator('.tpl-picker')).toBeVisible();
  },
  'a note that does not compile, in the preview': async (carbon, page) => {
    await carbon.press('Mod+e');
    await expect(page.locator('.callout-error')).toBeVisible();
  },
  'the quick switcher': (carbon) => carbon.press('Mod+o'),
  'the command palette': (carbon) => carbon.press('Mod+p'),
  'the reference': async (carbon, page) => {
    await carbon.press('Mod+k');
    await page.locator('#lk-search').fill('table');
    await page.locator('.lk-item').first().click();
    await expect(page.locator('.lk-preview svg').first()).toBeVisible();
  },
  'the symbols': async (carbon, page) => {
    await carbon.press('Mod+k');
    await page.getByRole('tab', { name: 'Symbols' }).click();
    await page.locator('.lk-sym').first().hover();
  },
  'settings: a section': settings('Text'),
  'settings: custom rules': settings('Custom rules'),
  'settings: generated code': settings('Generated code'),
  'settings: Python': settings('Python'),
  'settings: search': async (carbon, page) => {
    await carbon.press('Mod+,');
    await page.keyboard.type('font');
    await expect(page.locator('.set-row').first()).toBeVisible();
  },
  'the export dialog': (carbon) => command(carbon, 'export'),
  'the app icons': (carbon) => command(carbon, 'app icon'),
  'the delete question': (carbon) => command(carbon, 'delete current'),
  'finding text': async (carbon, page) => {
    await page.locator('.cm-content').click();
    await carbon.press('Mod+f');
    await page.keyboard.type('text');
  },
  'a message': async (carbon, page) => {
    await command(carbon, 'run cell');
    await expect(page.locator('.toast')).toBeVisible();
  },
};

for (const theme of ['light', 'dark'] as const)
  test.describe(theme, () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } });
    for (const [name, show] of Object.entries(SCREENS))
      test(name, async ({ carbon, page }) => {
        await carbon.boot({ files: { '/n/a.typ': NOTE, '/n/sub/b.typ': '' }, folder: '/n', theme });
        await show(carbon, page);
        const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
        expect(violations.map((v) => `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.slice(0, 6).map((n) => `${n.target.join(' ')} — ${n.failureSummary?.split('\n')[1]?.trim()}`).join('\n  ')}`).join('\n')).toBe('');
      });
  });
