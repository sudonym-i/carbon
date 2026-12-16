/**
 * Animations, frame by frame: no frame may show something that is neither the
 * state before, the state after, nor on the way from one to the other.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** Run `act` in the page, then read `probe` in every frame for `ms`. */
const frames = <T>(page: Page, act: () => void, probe: () => T, ms = 400): Promise<T[]> =>
  page.evaluate(
    async ([act, probe, ms]) => {
      const read = new Function(`return (${probe})()`);
      const out = [read()];
      new Function(`(${act})()`)();
      const end = performance.now() + (ms as number);
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        out.push(read());
      }
      return out;
    },
    [act.toString(), probe.toString(), ms] as const,
  );

const files = { '/n/a.typ': '= A\n\nSome text and $a/b$.\n', '/n/b.typ': '= B\n' };
const toggleSidebar = () => document.querySelector<HTMLElement>('[data-action="toggle-sidebar"]')!.click();

test('sidebar: slides with its contents, and the tabs move one way', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  const probe = () => ({
    width: document.querySelector('.sidebar')!.getBoundingClientRect().width,
    contents: getComputedStyle(document.querySelector('.sidebar-inner')!).visibility,
    tab: document.querySelector('.tab')!.getBoundingClientRect().left,
    toolbar: document.querySelector('.tabs')!.getBoundingClientRect().left - document.querySelector('.workspace')!.getBoundingClientRect().left,
  });
  const hide = await frames(page, toggleSidebar, probe);
  expect(hide[0].toolbar).toBe(8); // the hidden button takes no space
  expect(hide.at(-1)).toMatchObject({ width: 0, contents: 'hidden' });
  for (const f of hide) if (f.width > 1) expect(f.contents).toBe('visible');
  for (let i = 1; i < hide.length; i++) expect(hide[i].tab).toBeLessThanOrEqual(hide[i - 1].tab + 0.5);
  const show = await frames(page, toggleSidebar, probe);
  for (let i = 1; i < show.length; i++) expect(show[i].tab).toBeGreaterThanOrEqual(show[i - 1].tab - 0.5);
  expect(show.at(-1)).toEqual(hide[0]);
});

test('sidebar: does not flash over the document when the window gets narrow', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  await page.evaluate(toggleSidebar);
  await page.waitForTimeout(300);
  const seen = frames(page, () => {}, () => ({ narrow: innerWidth <= 720, right: document.querySelector('.sidebar')!.getBoundingClientRect().right }), 900);
  await page.waitForTimeout(150);
  await page.setViewportSize({ width: 600, height: 700 });
  const narrow = (await seen).filter((f) => f.narrow);
  expect(narrow.length).toBeGreaterThan(0);
  for (const f of narrow) expect(f.right).toBeLessThanOrEqual(0);
});

test('lookup: the document makes room gradually', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  const open = () => document.querySelector<HTMLElement>('[data-action="lookup"]')!.click();
  await page.evaluate(open); // loads the drawer
  await expect(page.locator('#lookup')).toBeVisible();
  await page.evaluate(open);
  const seen = await frames(page, open, () => document.querySelector('.workspace')!.getBoundingClientRect().right);
  const [from, to] = [seen[0], seen.at(-1)!];
  expect(to).toBeLessThan(from);
  expect(seen.some((x) => x < from - 1 && x > to + 1)).toBe(true);
});

test('theme: text and background change in the same frame', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n', theme: 'dark' });
  const seen = await frames(
    page,
    () => document.querySelector<HTMLElement>('[data-action="theme"]')!.click(),
    () => [getComputedStyle(document.querySelector('.sidebar')!).backgroundColor, getComputedStyle(document.querySelector('.tab.active')!).color].join(),
  );
  expect(new Set(seen).size).toBe(2);
});

test('preview: opening does not dim the desk, and known thumbnails show at once', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  const seen = await frames(
    page,
    () => document.querySelector<HTMLElement>('[data-action="reading"]')!.click(),
    () => getComputedStyle(document.querySelector('.reading-body')!).opacity,
    800,
  );
  expect(new Set(seen)).toEqual(new Set(['1']));

  const picker = () => document.querySelector<HTMLElement>('.reading-template')!.click();
  await page.evaluate(picker);
  await expect(page.locator('.tpl-thumb svg').first()).toBeVisible();
  await expect(page.locator('.tpl-thumb.loading')).toHaveCount(0);
  await page.evaluate(picker);
  const loading = await frames(page, picker, () => document.querySelectorAll('.tpl-thumb.loading').length);
  expect(Math.max(...loading)).toBe(0);
});
