import 'fake-indexeddb/auto';
import { networkRequests, useLocalWasm } from '../support/typst-wasm';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as render from '../../src/typst/render';
import { templatePreamble, templates } from '../../src/typst/templates';
import type { OpenDocument } from '../../src/typst/pages';
import { emptySettings, toPreamble } from '../../src/typst/settings';
import { note } from '../support/corpus';

// Directory of this file (ESM; vitest may also provide __dirname).
const HERE: string = (import.meta as any).dirname ?? __dirname;

useLocalWasm();

const style = { color: '#222222', size: 16, width: 600 };
const showcase = readFileSync(resolve(HERE, '../../examples/showcase.typ'), 'utf8');
// 1×1 red PNG
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

const svgOf = (r: render.RenderResult) => {
  if ('error' in r) throw new Error(r.error);
  return r.svg;
};

describe('real Typst compiler', () => {
  it('uses the bundled fonts, never the font CDN', async () => {
    // Text in each family renders with real glyphs (an empty font set renders nothing).
    for (const font of ['Libertinus Serif', 'New Computer Modern', 'New Computer Modern Math', 'DejaVu Sans Mono']) {
      const svg = svgOf(await render.renderBlock(`#text(font: "${font}", fallback: false)[Hello]`, style, ''));
      expect(svg, font).toMatch(/<path|<use/);
    }
    expect(networkRequests).toEqual([]);
  });

  /**
   * The app bundles exactly the fonts its defaults use: every built-in
   * template, with the common markup, embeds each bundled font somewhere, and
   * nothing else. Adding a template or setting that needs another font (or a
   * font nothing needs) fails here.
   */
  it('bundles exactly the fonts the templates and default markup use', async () => {
    const markup = [
      '= Heading $x^2$\n== Sub',
      'Text *strong* _emph_ *_both_* `raw` *`b`* _`i`_ *_`bi`_*',
      '$x^2$ and $ sum_(k=1)^n k $',
      '```py\nprint(1)\n```',
      '#figure(table(columns: 2)[a][b], caption: [Cap])',
      '#quote[q _t_]\n/ Term: def\n- item\n+ enum',
    ].join('\n\n');
    const embedded = new Set<string>();
    for (const t of templates) {
      const pdf = new TextDecoder('latin1').decode(await render.exportPdf(markup, templatePreamble(t, 'fonts')));
      for (const m of pdf.matchAll(/\/FontName \/(?:[A-Z]{6}\+)?([A-Za-z0-9-]+)/g)) embedded.add(m[1]);
    }
    // What the defaults need: Libertinus Serif (Typst's default and most
    // templates), New Computer Modern (Article, Two-column paper), the math
    // font (Typst uses its Book weight, even in bold headings) and DejaVu Sans
    // Mono (code, and the Manuscript template's bold / italic text).
    const required = [
      'DejaVuSansMono', 'DejaVuSansMono-Bold', 'DejaVuSansMono-BoldOblique', 'DejaVuSansMono-Oblique',
      'LibertinusSerif-Bold', 'LibertinusSerif-BoldItalic', 'LibertinusSerif-Italic', 'LibertinusSerif-Regular',
      'NewCM10-Bold', 'NewCM10-BoldItalic', 'NewCM10-Italic', 'NewCM10-Regular',
      'NewCMMath-Book',
    ];
    const bundled = render.bundledFonts.map((u) => u.split('/').pop()!.split('?')[0].replace(/\.(otf|ttf)$/, ''));
    expect([...embedded].sort(), 'fonts the defaults embed').toEqual(required);
    expect(bundled.sort(), 'fonts in src/typst/fonts').toEqual(required);
  });

  it('fonts/info.json matches the bundled fonts (else run node scripts/font-info.mjs)', async () => {
    const pkg = resolve(HERE, '../../node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/');
    const wasm = await import(resolve(pkg, 'typst_ts_web_compiler.mjs'));
    await wasm.default({ module_or_path: readFileSync(resolve(pkg, 'typst_ts_web_compiler_bg.wasm')) });
    const builder = new wasm.TypstFontResolverBuilder();
    const dir = resolve(HERE, '../../src/typst/fonts');
    const files = readdirSync(dir).filter((f) => /\.(otf|ttf)$/.test(f)).sort();
    const info = JSON.parse(readFileSync(resolve(dir, 'info.json'), 'utf8'));
    expect(Object.keys(info).sort()).toEqual(files);
    for (const f of files) expect(info[f], f).toEqual(JSON.parse(JSON.stringify(builder.get_font_info(new Uint8Array(readFileSync(resolve(dir, f)))))));
  });

  it('renders inline math to SVG', async () => {
    const svg = svgOf(await render.renderMath('$x^2 + y^2$', style, ''));
    expect(svg).toMatch(/^<svg/);
    expect(svg).not.toContain('<foreignObject'); // selection layer stripped
    // Inert script, per-snippet stylesheet and node ids are stripped too.
    expect(svg).not.toMatch(/<script|<style|data-tid=/);
    expect(svg).toMatch(/class="typst-doc"/); // the shared stylesheet's scope
    expect(svg).toMatch(/<use [^>]*href="#g/); // glyphs still reference their defs
  });

  it('editor snippets go before queued page renders, and a newer page render replaces a queued one', async () => {
    const done: string[] = [];
    const track = <T>(name: string, p: Promise<T>) => p.then((r) => (done.push(name), r));
    const first = track('pages 1', render.openPages('= One', '', [0]));
    const second = track('pages 2', render.openPages('= Two', '', [0]));
    const third = track('pages 3', render.openPages('= Three', '', [0]));
    const math = track('math', render.renderMath('$q_1$', style, ''));
    const [, r2, r3] = await Promise.all([first, second, third, math]);
    // Page render 1 was already running; the snippet jumped the queue; 2 never ran.
    expect(done.slice(0, 2)).toEqual(['pages 1', 'math']);
    expect(r2).toBe(r3);
    expect((r3 as OpenDocument).svgs[0]).toMatch(/^<svg/);
  });

  it('caches identical snippets', async () => {
    const a = render.renderMath('$a$', style, '');
    expect(render.renderMath('$a$', style, '')).toBe(a);
  });

  it('returns errors instead of throwing', async () => {
    const r = await render.renderBlock('#unknown-function()', style, '');
    expect(r).toHaveProperty('error');
    expect((r as { error: string }).error).toMatch(/unknown variable/);
  });

  it('renders blocks with the note preamble applied', async () => {
    const svg = svgOf(await render.renderBlock('#table(columns: 2)[a][b]', style, '#let c = 1'));
    expect(svg).toMatch(/^<svg/);
  });

  it('folder defaults bump defaultsKey only when the preview preamble changes', () => {
    const k = render.defaultsKey();
    render.setDefaults({ preview: toPreamble(emptySettings(), 'preview'), export: '' });
    expect(render.defaultsKey()).toBe(k);
    render.setDefaults({ preview: '#set text(red)', export: '' });
    expect(render.defaultsKey()).toBe(k + 1);
    render.setDefaults({ preview: '', export: '' });
  });

  it('resolves images relative to the note and from the folder root', async () => {
    const loaded: string[] = [];
    render.setAssetLoader(async (p) => {
      loaded.push(p);
      if (p === 'assets/pic.png') return PNG;
      throw new Error('missing');
    });
    render.setNoteDir('sub/');
    svgOf(await render.renderBlock('#image("../assets/pic.png", width: 10pt)', style, ''));
    svgOf(await render.renderBlock('#image("/assets/pic.png", width: 11pt)', style, ''));
    expect(loaded).toEqual(['assets/pic.png']); // loaded once
    const missing = await render.renderBlock('#image("nope.png")', style, '');
    expect((missing as { error: string }).error).toMatch(/not found|failed to load/i);
    expect(render.invalidateAsset('assets/pic.png')).toBe(true);
    expect(render.invalidateAsset('never-loaded.png')).toBe(false);
    render.setNoteDir('');
    render.setAssetLoader(null);
  });

  it('the same block shows a changed image, and notes in other folders their own', async () => {
    const square = (color: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="${color}"/></svg>`);
    const vault: Record<string, Uint8Array> = { 'a/p.svg': square('red'), 'b/p.svg': square('blue') };
    render.setAssetLoader(async (p) => vault[p]);
    const draw = async (dir: string) => (render.setNoteDir(dir), svgOf(await render.renderBlock('#image("p.svg")', style, '')));
    const red = await draw('a/');
    const blue = await draw('b/');
    expect(blue).not.toBe(red);
    vault['a/p.svg'] = square('blue');
    render.invalidateAsset('a/p.svg');
    expect(await draw('a/')).toBe(blue);
    render.setNoteDir('');
    render.setAssetLoader(null);
  });

  it('the perf corpus is valid Typst', async () => {
    const r = await render.openPages(note(5_000), '', [0]);
    expect('error' in r ? r.error : '').toBe('');
  });

  it('exports a PDF', async () => {
    const pdf = await render.exportPdf('= Hello\n\nWorld');
    expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe('%PDF-');
  });

  it('export errors throw with a readable message', async () => {
    await expect(render.exportPdf('#let x = ')).rejects.toThrow(/expected/);
  });

  // The showcase uses Python outputs / images; give it an empty loader.
  it.each(templates.map((t) => [t.id, t] as const))('examples/showcase.typ renders with the %s template', async (_id, t) => {
    render.setAssetLoader(async () => PNG);
    const r = await render.openPages(showcase, templatePreamble(t, 'showcase'), []);
    render.setAssetLoader(null);
    expect('error' in r ? r.error : '').toBe('');
  });
});
