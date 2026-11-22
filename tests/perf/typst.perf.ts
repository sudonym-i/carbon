/** Real compiler timings (wasm in node). Results → perf/results/typst.json */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, describe, it } from 'vitest';
import * as render from '../../src/typst/render';
import { templatePreamble, templateById } from '../../src/typst/templates';
import { useLocalWasm } from '../support/typst-wasm';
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
