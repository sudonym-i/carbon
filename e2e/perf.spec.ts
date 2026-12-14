/**
 * Browser performance metrics (Chromium, `pnpm perf:e2e`). Results →
 * perf/results/browser.json, checked against perf/budgets.json.
 *
 * Latencies are measured in the page: from the input event's timestamp to the
 * second animation frame after it (≈ the next paint containing the change).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { bootPage, expect, test } from './fixtures';
import { mathNote, note } from '../tests/support/corpus';
import { record, summarize, type Metric } from '../tests/support/perf';

const HERE: string = (import.meta as any).dirname ?? __dirname;
const showcase = readFileSync(resolve(HERE, '../examples/showcase.typ'), 'utf8');
const results: Record<string, Metric> = {};
test.describe.configure({ mode: 'serial' });
test.afterAll(({ browserName }) => record(browserName === 'webkit' ? 'webkit' : 'browser', results));
/** Tests that need Chrome DevTools Protocol metrics only run in Chromium. */
const chromiumOnly = () => test.skip(test.info().project.name !== 'perf', 'needs CDP');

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

/** Cumulative main-thread time (CDP Performance domain), in ms. Diff two reads for a span. */
async function cpuMeter(page: Page) {
  if (test.info().project.name !== 'perf') return null;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  return async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const m = Object.fromEntries(metrics.map((x: { name: string; value: number }) => [x.name, x.value]));
    return { script: m.ScriptDuration * 1000, layout: m.LayoutDuration * 1000, style: m.RecalcStyleDuration * 1000, task: m.TaskDuration * 1000, nodes: m.Nodes };
  };
}

/** In the page: run `act`, then wait (polling each frame) until no Typst widget is still loading. Returns ms. */
const untilRendered = (page: Page, act: string) =>
  page.evaluate(async (act) => {
    const t0 = performance.now();
    new Function(act)();
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    await frame();
    while (document.querySelector('.cm-content .cb-loading') || !document.querySelector('.cm-content .cb-math svg')) await frame();
    return performance.now() - t0;
  }, act);

/** Launches per boot metric: one launch is too noisy to compare. */
const BOOTS = 10;

test('boot: shell, note, first equation, Typst ready', async ({ browser }) => {
  const marks: Record<string, number[]> = { shell: [], note: [], equation: [], typst: [] };
  const dcl: number[] = [];
  for (let i = 0; i < BOOTS; i++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await bootPage(page, { files: { '/n/a.typ': note(20_000) }, folder: '/n' });
    const got = await page.evaluate(() => ({
      marks: performance.getEntriesByType('mark').filter((m) => m.name.startsWith('carbon:')).map((m) => [m.name.slice(7), m.startTime] as const),
      dcl: (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).domContentLoadedEventEnd,
    }));
    for (const [k, t] of got.marks) marks[k]?.push(t);
    dcl.push(got.dcl);
    await context.close();
  }
  results['boot to shell'] = summarize(marks.shell, 'ms');
  results['boot to editor'] = summarize(marks.note, 'ms');
  results['boot to first equation'] = summarize(marks.equation, 'ms');
  results['boot to typst ready'] = summarize(marks.typst, 'ms');
  // The next launch shows the same note from what this one rendered.
  const context = await browser.newContext();
  const page = await context.newPage();
  await bootPage(page, { files: { '/n/a.typ': note(20_000) }, folder: '/n' });
  await page.waitForTimeout(6000); // written once rendering has paused
  const again: number[] = [];
  for (let i = 0; i < BOOTS; i++) {
    await page.reload();
    await expect(page.locator('#status-typst')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
    again.push(await page.evaluate(() => performance.getEntriesByName('carbon:equation')[0].startTime));
  }
  await context.close();
  results['next boot to first equation'] = summarize(again, 'ms');
  results['domcontentloaded'] = summarize(dcl, 'ms');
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
  chromiumOnly();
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

test('typing: main-thread cost per keystroke in a 200 KB note', async ({ carbon, page }) => {
  chromiumOnly();
  await carbon.boot({ files: { '/n/big.typ': note(200_000) }, folder: '/n' });
  await page.locator('.cm-line').nth(3).click();
  const cpu = (await cpuMeter(page))!;
  const text = 'the quick brown fox jumps over the lazy dog '.repeat(2);
  await page.waitForTimeout(300);
  const a = await cpu();
  await page.keyboard.type(text, { delay: 30 });
  await page.waitForTimeout(500); // let the autosave fire too
  const b = await cpu();
  const n = text.length;
  results['keystroke script time 200KB'] = summarize([(b.script - a.script) / n], 'ms');
  results['keystroke layout+style time 200KB'] = summarize([(b.layout - a.layout + b.style - a.style) / n], 'ms');
  results['keystroke task time 200KB'] = summarize([(b.task - a.task) / n], 'ms');
});

test('math-heavy note: open, theme toggle, scroll', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': 'start\n', '/n/math.typ': mathNote(60) }, folder: '/n' });
  // Open: every visible equation and table is an uncached compile.
  results['open math-heavy note to rendered'] = summarize(
    [await untilRendered(page, `[...document.querySelectorAll('#panel-files .tree-item')].find((b) => b.textContent.trim() === 'math').click()`)],
    'ms',
  );
  results['widgets in viewport'] = summarize([await page.locator('.cm-content .cb-math, .cm-content .cb-block').count()], 'count');
  results['dom nodes math-heavy note'] = summarize([await page.evaluate(() => document.querySelectorAll('*').length)], 'count');

  // Theme toggle (also zoom, window resize, lookup dock): every widget re-renders in the new color.
  const toggles: number[] = [];
  for (let i = 0; i < 3; i++) toggles.push(await untilRendered(page, `document.querySelector('[data-action="theme"]').click()`));
  results['theme toggle to re-rendered'] = summarize(toggles, 'ms');

  // Scroll to the end and back: widgets are rebuilt as they enter the viewport.
  await page.evaluate(() => {
    const w = window as any;
    w.__frames = [];
    let last = performance.now();
    const tick = (t: number) => {
      w.__frames.push(t - last);
      last = t;
      if (w.__frames.length < 100000) w.__raf = requestAnimationFrame(tick);
    };
    w.__raf = requestAnimationFrame(tick);
  });
  const cpu = await cpuMeter(page);
  const a = await cpu?.();
  await page.locator('.cm-scroller').hover();
  for (let i = 0; i < 40; i++) (await page.mouse.wheel(0, 600), await page.waitForTimeout(16));
  for (let i = 0; i < 40; i++) (await page.mouse.wheel(0, -600), await page.waitForTimeout(16));
  await page.waitForTimeout(300);
  const b = await cpu?.();
  const frames: number[] = await page.evaluate(() => (cancelAnimationFrame((window as any).__raf), (window as any).__frames.slice(1)));
  results['scroll frame time math-heavy'] = summarize(frames, 'ms');
  results['scroll frames over 50ms'] = summarize([frames.filter((f) => f > 50).length], 'count');
  if (a && b) results['scroll script time math-heavy'] = summarize([b.script - a.script], 'ms');
});

test('page preview: long note and DOM left behind', async ({ carbon, page }) => {
  await page.addInitScript(probe);
  await carbon.boot({ files: { '/n/long.typ': note(60_000) }, folder: '/n' });
  await page.evaluate(() => ((window as any).__long = []));
  const nodes = () => page.evaluate(() => document.getElementsByTagName('*').length);
  const before = await nodes();
  const samples: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    await carbon.press('Mod+e');
    await expect(page.locator('.paper').nth(10)).toBeVisible();
    samples.push(Date.now() - t0);
    if (i === 0) {
      results['dom elements preview long note'] = summarize([await nodes()], 'count');
      results['preview pages'] = summarize([await page.locator('.paper').count()], 'pages');
    }
    await carbon.press('Mod+e');
    await expect(page.locator('.cm-content')).toBeVisible();
  }
  results['page preview long note'] = summarize(samples, 'ms');
  // Longest main-thread block while previewing (the compiler runs in a worker; SVG insertion does not).
  const long: number[] = await page.evaluate(() => (window as any).__long);
  if (test.info().project.name === 'perf') results['longest task during preview'] = summarize([Math.max(0, ...long)], 'ms');
  // Back in the editor: what the closed preview leaves in the document (should be ~0).
  results['dom elements kept after closing preview'] = summarize([(await nodes()) - before], 'count');
});

test('template picker: all thumbnails rendered', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/b.typ': showcase }, folder: '/n' });
  await carbon.press('Mod+e');
  await expect(page.locator('.paper').first()).toBeVisible();
  const t0 = Date.now();
  await page.locator('.reading-template').click();
  await expect(page.locator('.tpl-thumb').first()).toBeVisible();
  await expect(page.locator('.tpl-thumb.loading')).toHaveCount(0, { timeout: 30_000 });
  results['template thumbnails'] = summarize([Date.now() - t0], 'ms');
});

test('boot: what the first launch downloads', async ({ carbon, page }) => {
  // Network responses, not the page's resource timings: the Typst worker's
  // downloads (wasm, fonts) do not show up in the page's timeline.
  const got: { url: string; size: number }[] = [];
  page.on('response', (r) => {
    if (/\.(wasm|otf|ttf)(\?|$)/.test(r.url())) r.body().then((b) => got.push({ url: r.url(), size: b.length }), () => undefined);
  });
  await carbon.boot({ files: { '/n/a.typ': 'hello $x$' }, folder: '/n' });
  await page.waitForTimeout(100); // response bodies of requests finished by now
  const res = await page.evaluate(() =>
    (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).map((r) => ({ name: r.name, size: r.decodedBodySize || r.encodedBodySize, end: r.responseEnd })),
  );
  const fonts = got.filter((r) => /\.(otf|ttf)(\?|$)/.test(r.url) && !/[?&]import/.test(r.url)); // not Vite's `?import&url` shims
  const wasm = got.filter((r) => /\.wasm(\?|$)/.test(r.url) && !/[?&]import/.test(r.url));
  results['typst fonts loaded at boot'] = summarize([fonts.reduce((a, r) => a + r.size, 0) / 1024], 'KB');
  results['typst font files at boot'] = summarize([fonts.length], 'count');
  results['wasm loaded at boot'] = summarize([wasm.reduce((a, r) => a + r.size, 0) / 1024], 'KB');
  results['js modules at boot'] = summarize([res.filter((r) => /\.(ts|js)(\?|$)/.test(r.name)).length], 'count');
});
