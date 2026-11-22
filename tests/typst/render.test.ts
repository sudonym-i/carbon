import 'fake-indexeddb/auto';
import { networkRequests, useLocalWasm } from '../support/typst-wasm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as render from '../../src/typst/render';
import { templatePreamble, templates } from '../../src/typst/templates';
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
    expect(render.bundledFonts.map((u) => u.split('/').pop())).toEqual(
      expect.arrayContaining(['LibertinusSerif-Regular.otf', 'NewCMMath-Regular.otf', 'NewCM10-Regular.otf', 'DejaVuSansMono.ttf']),
    );
    expect(render.bundledFonts).toHaveLength(17);
    // Text in each family renders with real glyphs (an empty font set renders nothing).
    for (const font of ['Libertinus Serif', 'New Computer Modern', 'DejaVu Sans Mono']) {
      const svg = svgOf(await render.renderBlock(`#text(font: "${font}", fallback: false)[Hello]`, style, ''));
      expect(svg, font).toMatch(/<path|<use/);
    }
    expect(networkRequests).toEqual([]);
  });

  it('renders inline math to SVG', async () => {
    const svg = svgOf(await render.renderMath('$x^2 + y^2$', style, ''));
    expect(svg).toMatch(/^<svg/);
    expect(svg).not.toContain('<foreignObject'); // selection layer stripped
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

  it('the perf corpus is valid Typst', async () => {
    const r = await render.renderPages(note(5_000), '');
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
    const r = await render.renderPages(showcase, templatePreamble(t, 'showcase'));
    render.setAssetLoader(null);
    expect('error' in r ? r.error : '').toBe('');
  });
});
