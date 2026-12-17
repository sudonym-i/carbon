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
  // The document takes the room back gradually too.
  await page.waitForFunction(() => document.querySelector('.app')!.getAnimations().length === 0);
  // Long enough for a slow machine to draw a frame on the way.
  await page.evaluate(() => document.documentElement.style.setProperty('--dur', '500ms'));
  const seen = await frames(page, open, () => document.querySelector('.workspace')!.getBoundingClientRect().right, 1000);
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

const tree = { '/n/a.typ': '= A\n', '/n/sub/b.typ': '= B\n', '/n/sub/c.typ': '= C\n', '/n/sub/d.typ': '= D\n' };

test('palette: closing fades it, while the editor already has the focus', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  await carbon.press('Mod+p');
  await expect(page.locator('#palette-input')).toBeFocused();
  await page.waitForTimeout(250);
  // Long enough for a slow machine to draw a frame of it.
  await page.evaluate(() => document.documentElement.style.setProperty('--dur-exit', '300ms'));
  const seen = await frames(
    page,
    () => document.querySelector('#palette-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    () => {
      const el = document.querySelector('#palette')!;
      return { hidden: el.classList.contains('hidden'), opacity: Number(getComputedStyle(el).opacity), inEditor: !!document.activeElement?.closest('.cm-editor') };
    },
    800,
  );
  expect(seen.slice(1).every((f) => f.inEditor)).toBe(true);
  expect(seen.some((f) => !f.hidden && f.opacity < 1)).toBe(true);
  expect(seen.at(-1)!.hidden).toBe(true);
  // Reopened while it fades: it stays.
  await carbon.press('Mod+p');
  await page.keyboard.press('Escape');
  await carbon.press('Mod+p');
  await page.waitForTimeout(500);
  await expect(page.locator('#palette')).toBeVisible();
  await expect(page.locator('#palette-input')).toBeFocused();
  await page.keyboard.type('zoom');
  await expect(page.locator('.palette-item').first()).toContainText('Zoom');
});

test('folders: slide open and shut, and turn around midway', async ({ carbon, page }) => {
  await carbon.boot({ files: tree, folder: '/n' });
  const click = () => document.querySelector<HTMLElement>('[data-dir="sub"]')!.click();
  const height = () => document.querySelector('[data-children="sub"]')!.getBoundingClientRect().height;
  const shut = await frames(page, click, height);
  expect(shut.at(-1)).toBe(0);
  expect(shut.some((x) => x > 1 && x < shut[0] - 1)).toBe(true);
  for (let i = 1; i < shut.length; i++) expect(shut[i]).toBeLessThanOrEqual(shut[i - 1] + 0.5);
  const turned = await page.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('[data-dir="sub"]')!;
    const height = () => document.querySelector('[data-children="sub"]')!.getBoundingClientRect().height;
    el.click();
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    const before = height();
    el.click();
    return { before, after: height() };
  });
  expect(Math.abs(turned.after - turned.before)).toBeLessThan(2);
  await expect.poll(() => page.evaluate(height)).toBe(0);
});

test('sidebar tabs: the highlight slides across', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  const seen = await frames(
    page,
    () => document.querySelector<HTMLElement>('[data-tab="outline"]')!.click(),
    () => getComputedStyle(document.querySelector('.segmented')!, '::before').translate,
  );
  expect(new Set(seen).size).toBeGreaterThan(3);
});

test('tabs: a closed tab gives its space back gradually', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n', store: { 'tabs:/n': JSON.stringify({ paths: ['a.typ', 'b.typ'], active: 1 }) } });
  const seen = await frames(
    page,
    () => document.querySelector<HTMLElement>('.tab .tab-close')!.click(),
    () => [...document.querySelectorAll('.tab')].at(-1)!.getBoundingClientRect().left,
  );
  for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeLessThanOrEqual(seen[i - 1] + 0.5);
  expect(seen.some((x) => x < seen[0] - 1 && x > seen.at(-1)! + 1)).toBe(true);
  await expect(page.locator('.tab')).toHaveCount(1);
});

test('dialog: the answer does not wait for the fade', async ({ carbon, page }) => {
  await carbon.boot({ files, folder: '/n' });
  await carbon.press('Mod+p');
  await page.locator('#palette-input').fill('delete current');
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.waitForTimeout(250);
  // Long enough for a slow machine to draw a frame of it.
  await page.evaluate(() => document.documentElement.style.setProperty('--dur-exit', '300ms'));
  const seen = await frames(
    page,
    () => document.querySelector<HTMLElement>('dialog .btn-danger')!.click(),
    () => {
      const d = document.querySelector('dialog');
      return { there: !!d, open: !!d?.open, top: d ? Math.round(d.getBoundingClientRect().top) : null };
    },
    800,
  );
  const fading = seen.filter((f) => f.there && !f.open);
  expect(fading.length).toBeGreaterThan(0);
  expect(Math.abs(fading[0].top! - seen[0].top!)).toBeLessThanOrEqual(4); // fades where it was
  expect(seen.at(-1)!.there).toBe(false);
  await expect.poll(() => carbon.fake((t) => t.exists('/n/a.typ'))).toBe(false);
});

test('reduced motion: everything changes at once', async ({ carbon, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await carbon.boot({ files: tree, folder: '/n' });
  const now = await page.evaluate(() => {
    document.querySelector<HTMLElement>('[data-dir="sub"]')!.click();
    const folder = document.querySelector('[data-children="sub"]')!.getBoundingClientRect().height;
    document.querySelector<HTMLElement>('[data-action="palette"]')!.click();
    document.querySelector('#palette-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return { folder, palette: document.querySelector('#palette')!.classList.contains('hidden') };
  });
  expect(now).toEqual({ folder: 0, palette: true });
});
