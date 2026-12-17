/**
 * The page preview renders pages one by one from a document it keeps open
 * (src/typst/pages.ts). They must be what typst.ts draws for the whole
 * document, for every template, and after every edit.
 */
import 'fake-indexeddb/auto';
import { useLocalWasm } from '../support/typst-wasm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { $typst } from '@myriaddreamin/typst.ts/contrib/snippet';
import { cleanSvg, mapFile, ROOT, unmapFile } from '../../src/typst/engine';
import { closeDocument, documentOutdated, firstPage, openDocument, renderPages, type OpenDocument } from '../../src/typst/pages';
import { templatePreamble, templates } from '../../src/typst/templates';
import { note } from '../support/corpus';

const HERE: string = (import.meta as any).dirname ?? __dirname;
useLocalWasm();
afterEach(closeDocument);

const showcase = readFileSync(resolve(HERE, '../../examples/showcase.typ'), 'utf8');

const open = async (mainContent: string, want: number[] = []) => {
  const r = await openDocument({ mainContent, dir: '', want });
  if ('error' in r) throw new Error(r.error);
  return r;
};

/** Definitions by id, the way the document resolves references. */
const byId = (markup: string) => new Map([...markup.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g)].map((m) => [m[2], m[0]]));
const inner = (page: string) => page.replace(/^<g[^>]*>/, '').replace(/<\/g>$/, '');

/** Each page in the SVG of the whole document, and everything with an id in it. */
async function whole(mainContent: string) {
  const mainFilePath = `${ROOT}/whole.typ`;
  await $typst.addSource(mainFilePath, mainContent);
  const svg = cleanSvg(await $typst.svg({ mainFilePath, root: ROOT }));
  const starts = [...svg.matchAll(/<g class="typst-page"[^>]*>/g)].map((m) => m.index);
  return { ids: byId(svg), pages: starts.map((at, i) => inner(svg.slice(at, starts[i + 1] ?? svg.lastIndexOf('</svg>')))) };
}

function expectSame(doc: OpenDocument, defs: string, svgs: Record<number, string>, full: Awaited<ReturnType<typeof whole>>) {
  const ids = byId(defs);
  expect(doc.sizes).toHaveLength(full.pages.length);
  full.pages.forEach((page, i) => {
    const mine = inner(svgs[i].replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, ''));
    expect(mine === page, `page ${i + 1}`).toBe(true);
    const own = byId(svgs[i]);
    for (const [, id] of page.matchAll(/(?:href="#|url\(#)([^")]+)/g)) {
      if (full.ids.has(id)) expect(own.get(id) ?? ids.get(id), `#${id} on page ${i + 1}`).toBe(full.ids.get(id));
    }
  });
}

describe('pages rendered one by one', () => {
  const documents = [['a long note', note(30_000)], ...templates.map((t) => [`showcase.typ as ${t.name}`, `${templatePreamble(t, 'T')}\n${showcase}`])];
  it.each(documents)('%s: the same as in the whole document, also after edits', async (_name, src) => {
    const middle = src.indexOf('\n\n', src.length / 2);
    const edits = [src, src.replace('the', 'thee'), `${src.slice(0, middle)}\n\nNew αβγ words.\n\n#pagebreak()${src.slice(middle)}`, src];
    let defs = '';
    for (const [i, text] of edits.entries()) {
      const doc = await open(text, [1, 0]);
      expect(doc.fresh).toBe(i === 0);
      const rest = renderPages(doc.id, doc.sizes.map((_, n) => n).filter((n) => !(n in doc.svgs)))!;
      defs += doc.defs + rest.defs;
      expectSame(doc, defs, { ...doc.svgs, ...rest.svgs }, await whole(text));
    }
  });

  it('pages of different sizes, asked for in groups with gaps', async () => {
    const src = [...Array(9)].map((_, i) => `#page(width: ${[300, 90, 500][i % 3]}pt, height: ${[200, 700, 60][i % 3]}pt, margin: 9pt)[Page ${i} $x^${i}$]`).join('\n');
    const doc = await open(src, [5, 0, 1]);
    const rest = renderPages(doc.id, [8, 2, 3, 4, 2, 7, 99])!;
    const last = renderPages(doc.id, [6])!;
    expect(Object.keys(rest.svgs)).toEqual(['2', '3', '4', '7', '8']);
    expectSame(doc, doc.defs + rest.defs + last.defs, { ...doc.svgs, ...rest.svgs, ...last.svgs }, await whole(src));
  });

  it('an unchanged document is not compiled again; a replaced one is gone', async () => {
    const a = await open('= One');
    expect((await open('= One', [0])).id).toBe(a.id);
    const b = await open('= Two');
    expect(renderPages(a.id, [0])).toBeNull();
    expect(renderPages(b.id, [0])!.svgs[0]).toMatch(/^<svg class="typst-doc"/);
    expect(renderPages(b.id, [7])!.svgs).toEqual({});
  });

  it('recovers from an error, with everything the pages need', async () => {
    expect(await openDocument({ mainContent: '#let x = (', dir: '', want: [0] })).toEqual({ error: expect.stringMatching(/unclosed delimiter/) });
    const a = await open('Good', [0]);
    expect(a.fresh).toBe(true);
    expect(await openDocument({ mainContent: '#nope', dir: '', want: [0] })).toEqual({ error: expect.stringMatching(/unknown variable/) });
    const b = await open('Better', [0]);
    expectSame(b, a.defs + b.defs, b.svgs, await whole('Better'));
  });

  it('follows a changed image', async () => {
    const svg = (color: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="${color}"/></svg>`);
    const src = '#image("pic.svg")';
    await mapFile('pic.svg', svg('red'));
    const a = await open(src, [0]);
    await unmapFile('pic.svg');
    await mapFile('pic.svg', svg('blue'));
    documentOutdated();
    const b = await open(src, [0]);
    expect(b.svgs[0]).not.toBe(a.svgs[0]);
    expectSame(b, a.defs + b.defs, b.svgs, await whole(src));
  });

  it('a first page stands on its own', async () => {
    const src = `${showcase}\n#pagebreak()\nmore`;
    const r = await firstPage({ mainContent: src, dir: '', want: [] });
    if ('error' in r) throw new Error(r.error);
    const full = await whole(src);
    const page = r.svg.slice(r.svg.indexOf('</defs>') + '</defs>'.length).replace(/<\/svg>$/, '');
    expect(inner(page) === full.pages[0]).toBe(true);
    const ids = byId(r.svg);
    for (const [, id] of full.pages[0].matchAll(/(?:href="#|url\(#)([^")]+)/g)) if (full.ids.has(id)) expect(ids.get(id)).toBe(full.ids.get(id));
  });
});
