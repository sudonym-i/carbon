/**
 * Long-document measurements: a ~200-page note with figures (images, tables,
 * equations), cross-references and an outline.
 *
 * Two paths matter:
 *  - typing in the editor: snippets compile on their own, the document never does;
 *  - the page preview (⌘E): compiles the whole document, so here an edit that
 *    moves page breaks (near the top) may cost more than one that does not (near the end).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { record, summarize } from '../tests/support/perf';

const HERE: string = (import.meta as any).dirname ?? __dirname;
const png = readFileSync(resolve(HERE, '../assets/favicon.png'));
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const prose = (i: number, ref: number) =>
  `Paragraph ${i} explores how incremental layout behaves when a long report keeps growing. ` +
  `Each sentence adds a little more text so the page fills up the way real writing does, with *strong* words, ` +
  `_emphasis_, inline math $a_${i} + b^2$ and a reference to @fig${ref} now and then. `.repeat(3);

function longDoc(sections: number): string {
  let out = '#set page(paper: "a4")\n#set heading(numbering: "1.1")\n#set math.equation(numbering: "(1)")\n\n#outline()\n\n';
  for (let s = 0; s < sections; s++) {
    out += `= Chapter ${s}\n\n`;
    for (let p = 0; p < 6; p++) out += prose(s * 10 + p, s) + '\n\n';
    const kind = s % 3;
    if (kind === 0) out += `#figure(image("img/fig.png", width: 60%), caption: [Figure ${s}]) <fig${s}>\n\n`;
    else if (kind === 1) out += `#figure(table(columns: 4, ..range(16).map(x => [${s}.#x])), caption: [Table ${s}]) <fig${s}>\n\n`;
    else out += `#figure($ integral_0^${s} f(x) dif x = sum_(k=1)^${s + 2} k^2 $, caption: [Eq ${s}]) <fig${s}>\n\n`;
    for (let p = 6; p < 9; p++) out += prose(s * 10 + p, s) + '\n\n';
  }
  return out;
}

const probe = () => {
  const w = window as any;
  w.__lat = [];
  addEventListener('keydown', (e) => {
    const t = e.timeStamp;
    requestAnimationFrame(() => requestAnimationFrame(() => w.__lat.push(performance.now() - t)));
  }, true);
};
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
const stats = (xs: number[]) => ({ n: xs.length, median: +pct(xs, 0.5).toFixed(1), p95: +pct(xs, 0.95).toFixed(1), max: +Math.max(...xs).toFixed(1) });

async function typeAndMeasure(page: Page, text: string) {
  await page.evaluate(() => ((window as any).__lat = []));
  await page.keyboard.type(text, { delay: 30 });
  await page.waitForTimeout(400);
  return stats(await page.evaluate(() => (window as any).__lat));
}

/** Cursor at the end of the second paragraph (via CodeMirror's view on .cm-content). */
const toTop = (page: Page) =>
  page.evaluate(() => {
    const view = ((document.querySelector(".cm-content") as any).cmTile ?? (document.querySelector(".cm-content") as any).cmView).view;
    const doc: string = view.state.doc.toString();
    const at = doc.indexOf('\n', doc.indexOf('Paragraph 1 explores'));
    view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
    view.focus();
  });

/** ⌘E until the first page is visible; returns ms and the page count. */
async function openPreview(page: Page, press: (k: string) => Promise<void>) {
  const t0 = Date.now();
  await press('Mod+e');
  await expect(page.locator('.paper').first()).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('#reading .busy')).toHaveCount(0);
  const ms = Date.now() - t0;
  return { ms, pages: await page.locator('.paper').count() };
}

test('200-page note: typing and preview after edits', async ({ carbon, page }) => {
  await page.addInitScript(probe);
  const doc = longDoc(Number(process.env.LONGDOC_SECTIONS) || 90);
  await carbon.boot({ files: { '/n/long.typ': doc, '/n/img/fig.png': png }, folder: '/n' });
  const out: Record<string, unknown> = { chars: doc.length };
  const phrase = 'the quick brown fox jumps over the lazy dog ';

  // Typing near the top (inside a paragraph, figures and outline around), and near the end.
  await page.locator('.cm-content').click();
  await toTop(page);
  out['type near top'] = await typeAndMeasure(page, phrase.repeat(2));
  await carbon.press('Mod+End');
  out['type at end'] = await typeAndMeasure(page, phrase.repeat(2));
  // Inside an equation figure: the widget re-renders as its source changes.
  await carbon.press('Mod+Home');

  // Preview: first open (cold), reopen unchanged (cached), then after edits.
  const cold = await openPreview(page, carbon.press);
  out['preview cold'] = cold;
  console.log('so far', JSON.stringify(out));
  await carbon.press('Mod+e');
  out['preview reopen unchanged'] = await openPreview(page, carbon.press);
  const after = async (where: 'top' | 'end', text: string) => {
    await carbon.press('Mod+e');
    await expect(page.locator('.cm-content')).toBeVisible();
    if (where === 'top') {
      await toTop(page);
    } else await carbon.press('Mod+End');
    await page.keyboard.type(text);
    return openPreview(page, carbon.press);
  };
  const samples: Record<string, number[]> = { 'small edit at end': [], 'small edit near top': [], 'page-shifting edit near top': [] };
  let pagesAfter = 0;
  for (let i = 0; i < 3; i++) {
    samples['small edit at end'].push((await after('end', ` x${i}`)).ms);
    samples['small edit near top'].push((await after('top', ` y${i}`)).ms);
    const r = await after('top', '\n\n' + 'Extra line that pushes every page break after it. '.repeat(12) + '\n\n');
    samples['page-shifting edit near top'].push(r.ms);
    console.log('round', i, JSON.stringify(samples), r.pages);
    pagesAfter = r.pages;
  }
  for (const [k, v] of Object.entries(samples)) out[`preview after ${k}`] = stats(v);
  out['pages at end'] = pagesAfter;
  console.log(JSON.stringify(out, null, 2));
  record(test.info().project.name === 'perf' ? 'browser' : 'webkit', {
    '200 pages: preview cold': summarize([cold.ms], 'ms'),
    ...Object.fromEntries(Object.entries(samples).map(([k, v]) => [`200 pages: preview after ${k}`, summarize(v, 'ms')])),
  });
  expect(cold.pages).toBeGreaterThan(150);
});
