/**
 * Browser performance metrics (Chromium, `pnpm perf:e2e`). Results →
 * perf/results/browser.json, checked against perf/budgets.json.
 *
 * Latencies are measured in the page: from the input event's timestamp to the
 * second animation frame after it (≈ the next paint containing the change).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from './fixtures';
import { note } from '../tests/support/corpus';
import { record, summarize, type Metric } from '../tests/support/perf';

const HERE: string = (import.meta as any).dirname ?? __dirname;
const showcase = readFileSync(resolve(HERE, '../examples/showcase.typ'), 'utf8');
const results: Record<string, Metric> = {};
test.describe.configure({ mode: 'serial' });
test.afterAll(() => record('browser', results));

/** Installed before the app: input → paint latencies and long tasks. */
const probe = () => {
  const w = window as any;
  w.__lat = [] as number[];
  w.__long = [] as number[];
  addEventListener(
    'keydown',
    (e) => {
      const t = e.timeStamp;
      requestAnimationFrame(() => requestAnimationFrame(() => w.__lat.push(performance.now() - t)));
    },
    true,
  );
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__long.push(e.duration))).observe({ type: 'longtask', buffered: true });
  } catch {
    /* not supported */
  }
};

test('boot: editor visible and Typst ready', async ({ carbon, page }) => {
  await page.addInitScript(probe);
  await carbon.boot({ files: { '/n/a.typ': note(20_000) }, folder: '/n', waitForTypst: false });
  results['boot to editor'] = summarize([await page.evaluate(() => performance.now())], 'ms');
  await expect(page.locator('#status-typst')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  results['boot to typst ready'] = summarize([await page.evaluate(() => performance.now())], 'ms');
  const nav = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd };
  });
  results['domcontentloaded'] = summarize([nav.dcl], 'ms');
});

test('typing latency in a 200 KB note', async ({ carbon, page }) => {
  await page.addInitScript(probe);
  await carbon.boot({ files: { '/n/big.typ': note(200_000) }, folder: '/n' });
  await page.locator('.cm-line').nth(3).click();
  await page.evaluate(() => (((window as any).__lat = []), ((window as any).__long = [])));
  await page.keyboard.type('the quick brown fox jumps over the lazy dog '.repeat(2), { delay: 30 });
  await page.waitForTimeout(300);
  const { lat, long } = await page.evaluate(() => ({ lat: (window as any).__lat, long: (window as any).__long }));
  results['keystroke to paint 200KB'] = summarize(lat, 'ms');
  results['long tasks while typing'] = summarize([long.length], 'count');
  results['long task time while typing'] = summarize([long.reduce((a: number, b: number) => a + b, 0)], 'ms');
});

test('math: typed equation to rendered SVG', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': 'start\n' }, folder: '/n' });
  await page.locator('.cm-content').click();
  await carbon.press('Mod+End');
  const samples: number[] = [];
  for (let i = 0; i < 6; i++) {
    const before = await page.locator('.cb-math-inline svg').count();
    await page.keyboard.type(`\n\n$x_${i}^2 + ${i}$`);
    const t0 = Date.now();
    await page.keyboard.press('Enter'); // cursor leaves the equation → it renders
    await expect(page.locator('.cb-math-inline svg')).toHaveCount(before + 1);
    samples.push(Date.now() - t0);
  }
  results['math render after typing'] = summarize(samples, 'ms');
});

test('switching notes and page preview', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': note(50_000), '/n/b.typ': showcase }, folder: '/n' });
  const sw: number[] = [];
  for (let i = 0; i < 8; i++) {
    const target = i % 2 ? 'a' : 'b';
    const t0 = Date.now();
    await page.locator('#panel-files .tree-item', { hasText: new RegExp(`^${target}$`) }).click();
    await expect(page.locator('.tab.active')).toContainText(target);
    await expect(page.locator('.cm-line').first()).toBeVisible();
    sw.push(Date.now() - t0);
  }
  results['note switch'] = summarize(sw, 'ms');

  await page.locator('#panel-files .tree-item', { hasText: /^b$/ }).click();
  await expect(page.locator('.tab.active')).toContainText('b');
  const pv: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    await carbon.press('Mod+e');
    await expect(page.locator('.paper').first()).toBeVisible();
    pv.push(Date.now() - t0);
    await carbon.press('Mod+e');
    await expect(page.locator('.cm-content')).toBeVisible();
  }
  results['page preview showcase'] = summarize(pv, 'ms');

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const m = Object.fromEntries(metrics.map((x: { name: string; value: number }) => [x.name, x.value]));
  results['js heap used'] = summarize([m.JSHeapUsedSize / 1024 / 1024], 'MB');
  results['dom nodes'] = summarize([m.Nodes], 'count');
});
