/** Real compiler timings (wasm in node). Results → perf/results/typst.json */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, it } from 'vitest';
import * as render from '../../src/typst/render';
import { templatePreamble, templateById } from '../../src/typst/templates';
import { useLocalWasm } from '../support/typst-wasm';
import { note } from '../support/corpus';
import { record, summarize, time, type Metric } from '../support/perf';

const HERE: string = (import.meta as any).dirname ?? __dirname;
useLocalWasm();
const style = { color: '#222222', size: 16, width: 600 };
const showcase = readFileSync(resolve(HERE, '../../examples/showcase.typ'), 'utf8');
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const results: Record<string, Metric> = {};
afterAll(() => record('typst', results));

let n = 0;
/** Unique source each time, so the render cache does not hide the compile. */
const fresh = (src: string) => `${src} // ${n++}`;

describe('typst', () => {
  it('compiler cold start (first math render, incl. wasm init + fonts)', async () => {
    const t0 = performance.now();
    await render.renderMath('$x$', style, '');
    results['cold start'] = summarize([performance.now() - t0], 'ms');
  });
  it('inline math (warm)', async () => {
    results['math inline'] = summarize(await time(() => render.renderMath(fresh('$x^2 + y^2 = z^2$'), style, ''), 20), 'ms');
  });
  it('display math (warm)', async () => {
    results['math display'] = summarize(await time(() => render.renderMath(fresh('$ sum_(k=1)^n k = (n(n+1))/2 $'), style, ''), 20), 'ms');
  });
  it('table block (warm)', async () => {
    const table = '#table(columns: 4, ..range(40).map(i => [#i]))';
    results['block table'] = summarize(await time(() => render.renderBlock(fresh(table), style, ''), 15), 'ms');
  });
  it('cached render', async () => {
    await render.renderMath('$cached$', style, '');
    results['math cached'] = summarize(await time(() => render.renderMath('$cached$', style, ''), 50), 'ms');
  });
  it('page preview of showcase.typ (article)', async () => {
    render.setAssetLoader(async () => PNG);
    const tpl = templatePreamble(templateById('article'), 'showcase');
    let pages = 0;
    results['pages showcase'] = summarize(
      await time(async () => {
        const r = await render.renderPages(fresh(showcase), tpl);
        if ('svg' in r) pages = (r.svg.match(/class="typst-page"/g) ?? []).length;
      }, 5),
      'ms',
    );
    results['pages showcase count'] = summarize([pages], 'pages');
  });
  it('math with a long note preamble (warm)', async () => {
    // Every snippet is compiled with the note's rules in front of it.
    const preamble = Array.from({ length: 40 }, (_, i) => `#let v${i} = ${i}\n#set text(lang: "en")`).join('\n') + '\n#show heading: set text(weight: "bold")';
    results['math with 40-rule preamble'] = summarize(await time(() => render.renderMath(fresh('$x^2 + y^2 = z^2$'), style, preamble), 20), 'ms');
  });
  it('opening a math-heavy note: 30 equations + 10 tables, serial', async () => {
    // What the render queue does when a note's viewport fills with uncached widgets
    // (note open, theme toggle, zoom, window resize all invalidate every widget).
    const jobs: Promise<unknown>[] = [];
    const t0 = performance.now();
    for (let i = 0; i < 30; i++) jobs.push(render.renderMath(fresh(`$ integral_0^${i} f(x) dif x = sum_(j=1)^${i} j^2 $`), style, '#set math.equation(numbering: "(1)")'));
    for (let i = 0; i < 10; i++) jobs.push(render.renderBlock(fresh(`#table(columns: 3)[${i}][b][c]`), style, ''));
    await Promise.all(jobs);
    results['40 widgets cold, serial'] = summarize([performance.now() - t0], 'ms');
  });
  it('SVG size of rendered snippets', async () => {
    const m = await render.renderMath(fresh('$x^2 + y^2 = z^2$'), style, '');
    const b = await render.renderBlock(fresh('#table(columns: 4, ..range(40).map(i => [#i]))'), style, '');
    results['svg size inline math'] = summarize(['svg' in m ? m.svg.length / 1024 : 0], 'KB');
    results['svg size table block'] = summarize(['svg' in b ? b.svg.length / 1024 : 0], 'KB');
  });
  it('page preview of a 20-page document', async () => {
    const tpl = templatePreamble(templateById('article'), 'long');
    const long = note(60_000); // unique labels, unlike repeating showcase.typ
    let pages = 0;
    let size = 0;
    let error = '';
    results['pages long doc'] = summarize(
      await time(async () => {
        const r = await render.renderPages(fresh(long), tpl);
        if ('error' in r) error = r.error;
        if ('svg' in r) (pages = (r.svg.match(/class="typst-page"/g) ?? []).length), (size = r.svg.length / 1024);
      }, 3),
      'ms',
    );
    if (!pages) throw new Error(error);
    results['pages long doc count'] = summarize([pages], 'pages');
    results['pages long doc svg size'] = summarize([size], 'KB');
  });
  it('PDF export of showcase.typ', async () => {
    let size = 0;
    results['pdf showcase'] = summarize(
      await time(async () => {
        size = (await render.exportPdf(fresh(showcase), '')).length;
      }, 5),
      'ms',
    );
    results['pdf showcase size'] = summarize([size / 1024], 'KB');
    render.setAssetLoader(null);
  });
});
