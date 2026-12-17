/**
 * The app under load: big folders, previews after an edit, figures that take
 * long to compile, chatty Python cells. Counts (IPC calls, compiles, bytes)
 * do not depend on the machine, so CI checks them strictly (perf-report.mjs).
 */
import type { Page } from '@playwright/test';
import { bootPage, expect, test } from './fixtures';
import { mathNote, note } from '../tests/support/corpus';
import { record, summarize, type Metric } from '../tests/support/perf';

const results: Record<string, Metric> = {};
test.describe.configure({ mode: 'serial' });
test.afterAll(({ browserName }) => record(browserName === 'webkit' ? 'webkit' : 'browser', results));

/** Installed before the app: counts what goes to and comes from the Typst workers. */
const workerProbe = () => {
  const w = window as any;
  w.__compiles = 0;
  w.__fromWorker = 0;
  const size = (v: any): number =>
    typeof v === 'string' ? v.length : ArrayBuffer.isView(v) ? v.byteLength : v && typeof v === 'object' ? Object.values(v).reduce((a: number, x) => a + size(x), 0) : 8;
  const post = Worker.prototype.postMessage;
  const seen = new WeakSet<Worker>();
  Worker.prototype.postMessage = function (this: Worker, msg: any, ...rest: any[]) {
    if (/compile|preview|thumb/.test(msg?.op ?? '')) w.__compiles++;
    if (!seen.has(this)) {
      seen.add(this);
      this.addEventListener('message', (e) => (w.__fromWorker += size(e.data)));
    }
    return (post as any).call(this, msg, ...rest);
  };
};

const calls = (page: Page) => page.evaluate(() => (window as any).__carbonTest.calls.length as number);

test('autosave in a folder with 2,000 notes', async ({ carbon, page }) => {
  const files: Record<string, string> = {};
  for (let d = 0; d < 200; d++) for (let i = 0; i < 10; i++) files[`/n/dir${d}/note${i}.typ`] = `= Note ${i}\n`;
  files['/n/a.typ'] = 'start\n';
  const before = Date.now();
  await carbon.boot({ files, folder: '/n' });
  results['open 2000-note folder'] = summarize([Date.now() - before], 'ms');
  results['ipc calls at launch, 200 folders'] = summarize([await calls(page)], 'count');
  await page.locator('#panel-files .tree-item', { hasText: /^a$/ }).click();
  await page.locator('.cm-content').click();
  await page.waitForTimeout(800);
  const counts: number[] = [];
  for (let i = 0; i < 3; i++) {
    const n = await calls(page);
    await page.keyboard.type(`edit ${i} `);
    await carbon.waitForFile('/n/a.typ', (t) => t.includes(`edit ${i} `));
    await page.waitForTimeout(800); // the watcher reports our own write
    counts.push((await calls(page)) - n);
  }
  results['ipc calls per autosave, 200 folders'] = summarize(counts, 'count');
});

test('opening a math-heavy note: compiles', async ({ carbon, page }) => {
  await page.addInitScript(workerProbe);
  await carbon.boot({ files: { '/n/a.typ': 'start\n', '/n/math.typ': mathNote(60) }, folder: '/n' });
  const n = await page.evaluate(() => (window as any).__compiles);
  await page.locator('#panel-files .tree-item', { hasText: /^math$/ }).click();
  await expect(page.locator('.cm-content .cb-math svg').first()).toBeVisible();
  await page.waitForTimeout(500);
  results['compiles per math note open'] = summarize([(await page.evaluate(() => (window as any).__compiles)) - n], 'count');
});

test('the first use of fonts that are not loaded at launch', async ({ browser }) => {
  const ms: number[] = [];
  for (let i = 0; i < 8; i++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await bootPage(page, { files: { '/n/a.typ': 'start\n', '/n/fonts.typ': '#rect[*bold* _italic_ *_both_* `mono`]\n\nend\n' }, folder: '/n' });
    ms.push(
      await page.evaluate(async () => {
        const t0 = performance.now();
        [...document.querySelectorAll<HTMLElement>('#panel-files .tree-item')].find((e) => e.textContent?.trim() === 'fonts')!.click();
        while (!document.querySelector('.cm-content .cb-block svg')) await new Promise((r) => requestAnimationFrame(r));
        return performance.now() - t0;
      }),
    );
    await context.close();
  }
  results['first use of four more fonts'] = summarize(ms, 'ms');
});

test('page preview after an edit', async ({ carbon, page }) => {
  await page.addInitScript(workerProbe);
  await carbon.boot({ files: { '/n/long.typ': note(60_000) }, folder: '/n' });
  await page.locator('.cm-line').nth(6).click();
  await carbon.press('Mod+e');
  await expect(page.locator('.paper svg').first()).toBeVisible();
  const ms: number[] = [];
  const kb: number[] = [];
  for (let i = 0; i < 5; i++) {
    await carbon.press('Mod+e');
    await expect(page.locator('.cm-content')).toBeVisible();
    await page.keyboard.type(`w${i} `);
    await page.waitForTimeout(700);
    const sample = await page.evaluate(async () => {
      const w = window as any;
      const bytes = w.__fromWorker;
      const t0 = performance.now();
      (document.querySelector('[data-action="reading"]') as HTMLElement).click();
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      do await frame();
      while (!document.querySelector('.paper svg') || document.querySelector('.reading-body.busy'));
      const took = performance.now() - t0;
      await new Promise((r) => setTimeout(r, 200));
      return { took, kb: (w.__fromWorker - bytes) / 1024 };
    });
    ms.push(sample.took);
    kb.push(sample.kb);
  }
  results['page preview after edit'] = summarize(ms, 'ms');
  results['page preview after edit, data from worker'] = summarize(kb, 'KB');
});

test('typing in a figure that compiles slowly', async ({ carbon, page }) => {
  await page.addInitScript(workerProbe);
  const slow = '#rect[#{ let x = 0; for i in range(400000) { x += i } } label ]';
  await carbon.boot({ files: { '/n/a.typ': `start\n\n${slow}\n\nend\n` }, folder: '/n' });
  await expect(page.locator('.cm-content .cb-block svg')).toBeVisible();
  await page.evaluate((at) => {
    const el = document.querySelector('.cm-content') as any;
    const view = (el.cmTile ?? el.cmView).view;
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf(at) + at.length } });
    view.focus();
  }, 'label');
  const n = await page.evaluate(() => (window as any).__compiles);
  await page.keyboard.type('abcdefghijklmnopqrst', { delay: 30 });
  const t0 = Date.now();
  await page.waitForFunction(() => {
    const el = document.querySelector('.cm-content .cb-preview');
    return el && el.querySelector('svg') && !el.classList.contains('cb-loading');
  });
  // Settled: no compile still running for an older version.
  await page.waitForFunction(() => {
    const w = window as any;
    if (w.__last !== w.__fromWorker) ((w.__last = w.__fromWorker), (w.__since = performance.now()));
    return performance.now() - w.__since > 600;
  }, undefined, { polling: 50 });
  results['slow figure: last key to settled'] = summarize([Date.now() - t0 - 600], 'ms');
  results['slow figure: compiles for 20 keys'] = summarize([(await page.evaluate(() => (window as any).__compiles)) - n], 'count');
});

test('a Python cell printing 10,000 lines', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': 'start\n\n```python\nprint("x")\n```\n\nend\n' }, folder: '/n' });
  await carbon.fake((t) => {
    t.kernel.onExec = async (_code: string, ctx: any) => {
      for (let i = 0; i < 10_000; i++) {
        ctx.stream(`line ${i}\n`);
        if (i % 100 === 99) await new Promise((r) => setTimeout(r, 0));
      }
      return { ok: true, outputs: [{ kind: 'text', text: 'done\n' }] };
    };
  });
  const ms = await page.evaluate(async () => {
    const t0 = performance.now();
    (document.querySelector('.cb-cell-run') as HTMLElement).click();
    while (!document.querySelector('.cb-output svg')) await new Promise((r) => requestAnimationFrame(r));
    return performance.now() - t0;
  });
  results['python cell, 10000 lines'] = summarize([ms], 'ms');
});
