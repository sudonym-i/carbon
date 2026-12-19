/**
 * Every export template, run on notes with everything a note can hold: math
 * (inline, numbered, referenced), images of every shape (bare, sized, in
 * figures, inline), tables, code, lists, quotes and footnotes.
 *
 * Layout facts Typst knows itself (where a heading landed, how headings are
 * numbered) are checked inside the document with `assert`, which turns a
 * broken rule into a compile error naming it. Image sizes are read from the
 * rendered pages.
 */
import 'fake-indexeddb/auto';
import { useLocalWasm } from '../support/typst-wasm';
import { crc32, deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import * as render from '../../src/typst/render';
import { templateById, templatePreamble, templates } from '../../src/typst/templates';

useLocalWasm();

/** A solid gray PNG of `w` × `h` pixels (no DPI, like most screenshots). */
function png(w: number, h: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 0, 0, 0, 0], 8); // 8-bit grayscale
  const rows = Buffer.alloc((w + 1) * h, 0x80);
  for (let y = 0; y < h; y++) rows[y * (w + 1)] = 0; // filter: none
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}

const IMAGES: Record<string, Uint8Array> = {
  'square.png': png(1024, 1024),
  'wide.png': png(1600, 400),
  'tall.png': png(400, 1200),
  'small.png': png(48, 48),
};
const useImages = () => render.setAssetLoader(async (path) => {
  const data = IMAGES[path.split('/').pop()!];
  if (!data) throw new Error(`no such image: ${path}`);
  return data;
});
afterEach(() => render.setAssetLoader(null));

const lorem = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. ';

/** A note with every kind of content, in two top-level sections. */
const RICH = `#set math.equation(numbering: "(1)")

= Introduction

Text with *strong*, _emphasis_, \`inline code\`, a #link("https://typst.app")[link], inline math $e^(i pi) + 1 = 0$, a footnote#footnote[At the foot of the page.] and a reference to @eq-sum.

${lorem.repeat(2)}

== Math

$ sum_(k=1)^n k = (n(n+1))/2 $ <eq-sum>

$ integral_0^infinity e^(-x^2) dif x = sqrt(pi)/2 $

A matrix $mat(1, 2; 3, 4)$ and cases:

$ f(x) = cases(x^2 &"if" x >= 0, -x &"otherwise") $

== Lists

- First bullet
- A second bullet long enough to wrap onto a second line in a narrow column or on a card
  - Nested bullet
+ Numbered one
+ Numbered two
/ Term: A definition.

== Images

#image("square.png")

#figure(image("wide.png"), caption: [A wide figure.]) <fig-wide>

#image("tall.png")

#image("tall.png", width: 2cm)

An inline icon #box(image("small.png", height: 1em)) in a line. See @fig-wide.

= Tables and code

#figure(table(columns: 3, [*A*], [*B*], [*C*], [1], [2], [3]), caption: [A table.]) <tab>

\`\`\`python
def fib(n):
    return n if n < 2 else fib(n - 1) + fib(n - 2)
\`\`\`

#quote(block: true)[A block quote.]

=== A third-level heading

See @tab. ${lorem}
`;

/** Every page of the exported document, as SVG, with each page's size. */
async function pages(src: string, templateId: string, note = 'Note') {
  const r = await render.openPages(src, templatePreamble(templateById(templateId), note), []);
  if ('error' in r) throw new Error(r.error);
  const rest = await render.renderPages(r.id, r.sizes.map((_, i) => i));
  if (!rest) throw new Error('document closed');
  return r.sizes.map((size, i) => ({ ...size, svg: rest.svgs[i] }));
}

/** The raster images on a page: width and height in pt. */
const imagesOn = (svg: string) => [...svg.matchAll(/<image class="typst-image" width="([\d.]+)" height="([\d.]+)"/g)].map((m) => ({ w: +m[1], h: +m[2] }));

/** Compiles `src` with the template; resolves with the error, or '' when it compiled. */
async function compileError(src: string, templateId: string): Promise<string> {
  const r = await render.openPages(src, templatePreamble(templateById(templateId), 'Note'), []);
  return 'error' in r ? r.error : '';
}

describe('the templates', () => {
  it('are the distinct ones, in picker order', () => {
    expect(templates.map((t) => t.id)).toEqual(['plain', 'paper', 'slides', 'poster', 'book', 'worksheet', 'flashcards']);
    expect(new Set(templates.map((t) => t.name)).size).toBe(templates.length);
  });

  describe.each(templates.map((t) => [t.id] as const))('%s', (id) => {
    it('exports the rich note to a PDF', async () => {
      useImages();
      const pdf = await render.exportPdf(RICH, templatePreamble(templateById(id), 'Note'));
      expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
    });

    it('keeps bare images within 40% of the page height, without shrinking them to slivers', async () => {
      useImages();
      const all = await pages(RICH, id);
      const found = all.flatMap((p) => imagesOn(p.svg).map((img) => ({ ...img, page: p })));
      // square, wide, tall, sized tall, inline icon
      expect(found).toHaveLength(5);
      const [square, wide, tall, sized, icon] = found;
      for (const { w, h, page } of [square, wide, tall]) {
        expect(h, `${w}×${h} image on a ${page.width}×${page.height} page`).toBeLessThanOrEqual(page.height * 0.4 + 0.5);
        expect(w).toBeLessThanOrEqual(page.width);
      }
      // Aspect ratios survive the cap.
      expect(square.w / square.h).toBeCloseTo(1, 2);
      expect(wide.w / wide.h).toBeCloseTo(4, 2);
      expect(tall.w / tall.h).toBeCloseTo(1 / 3, 2);
      // A large image low on a page goes whole to the next, never squeezed into what is left.
      for (const big of [square, wide, tall]) expect(Math.max(big.w, big.h), 'large image shrunk to a sliver').toBeGreaterThan(big.page.height * 0.12);
      // Sizes given in the note are kept.
      expect(sized.w).toBeCloseTo(56.69, 1); // 2cm
      expect(icon.h).toBeLessThan(40); // 1em of body text
    });

    it('resolves references to equations, figures and tables', async () => {
      useImages();
      // A reference that does not resolve is a compile error.
      expect(await compileError(RICH, id)).toBe('');
    });

    it('handles an empty note and a note without headings', async () => {
      expect(await compileError('', id)).toBe('');
      expect(await compileError(`${lorem.repeat(3)}\n\n$ x^2 $`, id)).toBe('');
    });

    it('survives the note overriding its rules', async () => {
      useImages();
      const own = '#set text(size: 14pt)\n#set heading(numbering: "1.a")\n#set par(justify: true)\n#set image(width: 50%)\n';
      expect(await compileError(own + RICH, id)).toBe('');
    });
  });
});

describe('template layout', () => {
  /** Typst that fails the compile, with `msg`, unless `cond` holds. */
  const check = (cond: string, msg: string) => `\n#context assert(${cond}, message: ${JSON.stringify(msg)})\n`;
  const h1 = 'query(heading.where(level: 1))';
  const startsPage = 'h => h.location().position().y < 4cm';

  it('slides: every top-level heading starts a slide', async () => {
    useImages();
    expect(await compileError(RICH + check(`${h1}.all(${startsPage})`, 'heading mid-slide'), 'slides')).toBe('');
    expect(await compileError(RICH + check(`${h1}.map(h => h.location().page()).dedup().len() == ${h1}.len()`, 'two headings on one slide'), 'slides')).toBe('');
  });

  it('book: chapters start on odd pages after a contents page', async () => {
    useImages();
    const src = RICH + check(`${h1}.all(h => calc.odd(h.location().page()) and h.location().page() > 1)`, 'chapter on an even page') + check('query(outline).len() == 1', 'no contents');
    expect(await compileError(src, 'book')).toBe('');
  });

  it('flashcards: each top-level heading is a card front of its own, and cards are counted, not headings', async () => {
    useImages();
    const src =
      RICH +
      check(`${h1}.all(h => h.location().position().y > 1cm)`, 'front not centered') +
      check('query(heading).all(h => h.numbering == none)', 'headings numbered') +
      check(`counter("carbon-card").final().first() == ${h1}.len()`, 'card count');
    expect(await compileError(src, 'flashcards')).toBe('');
    // Front, then back: each heading has a page to itself.
    const all = await pages('= One\n\nBack one.\n\n= Two\n\nBack two.', 'flashcards');
    expect(all).toHaveLength(4);
  });

  it('worksheet: name and date under the first title only, questions numbered in order', async () => {
    const src = '= Quiz\n\nIntro.\n\n== One?\n\n== Two?\n\n= Part two\n\n== Three?' +
      check('query(<carbon-name-date>).len() == 1', 'name and date repeated') +
      check('counter("carbon-question").final().first() == 3', 'question count');
    expect(await compileError(src, 'worksheet')).toBe('');
  });

  it('worksheet: questions are not all pushed onto the next page', async () => {
    // An intro paragraph, then questions that chain onto one another if headings keep with what follows.
    const src = '= Quiz\n\nAnswer every question.\n\n' + Array.from({ length: 4 }, (_, i) => `== Question ${i + 1}?`).join('\n\n');
    const all = await pages(src, 'worksheet');
    // Four questions with five answer lines each fit on two A4 pages.
    expect(all.length).toBeLessThanOrEqual(2);
    expect(await compileError(src + check(`query(heading.where(level: 2)).first().location().page() == 1`, 'first question moved off page 1'), 'worksheet')).toBe('');
  });

  it('poster: the rich note fits one A1 sheet', async () => {
    useImages();
    const all = await pages(RICH, 'poster');
    expect(all).toHaveLength(1);
    expect(all[0].width).toBeCloseTo(1683.8, 0); // A1: 594mm
  });

  it('two-column paper: the rich note fits two pages', async () => {
    useImages();
    expect((await pages(RICH, 'paper')).length).toBeLessThanOrEqual(2);
  });
});

/**
 * Text lines on each page, in order: baseline and font size in pt. Lines are
 * runs of text on one baseline; the size is the largest on the line.
 */
function textLines(svg: string) {
  const stack: [number, number][] = [];
  let x = 0;
  let y = 0;
  const out: { y: number; size: number }[] = [];
  for (const m of svg.matchAll(/<g\b([^>]*)>|<\/g>/g)) {
    if (m[0] === '</g>') {
      const prev = stack.pop();
      if (prev) [x, y] = prev;
      continue;
    }
    stack.push([x, y]);
    const t = /transform="translate\(([-\d.]+),([-\d.]+)\)"/.exec(m[1]);
    if (t) (x += +t[1]), (y += +t[2]);
    const s = /class="typst-text"[^>]*transform="scale\(([\d.]+)/.exec(m[1]);
    if (!s) continue;
    const size = +s[1] * 1000;
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - y) < 0.5) last.size = Math.max(last.size, size);
    else out.push({ y, size });
  }
  return out;
}

describe('space around headings', () => {
  /**
   * Each heading is followed by two one-line paragraphs, so the space under
   * a heading can be compared with the space between paragraphs. White space
   * is measured from a line's baseline to the cap height of the next (0.7em
   * of Libertinus and New Computer Modern).
   */
  const DOC = '= Title\n\nAlpha.\n\nBeta.\n\n== Section\n\nGamma.\n\nDelta.\n\n=== Subsection\n\nEpsilon.\n\nZeta.';
  const CAP = 0.7;

  it.each(templates.filter((t) => t.id !== 'plain').map((t) => [t.id] as const))('%s: headings stand clear of the text under them', async (id) => {
    const all = await pages(DOC, id);
    // The last six lines of body and headings: section, gamma, delta, subsection, epsilon, zeta.
    // Leave out running headers and footers (page numbers, the note name).
    const lines = all.flatMap((p, page) => textLines(p.svg).filter((l) => l.y > p.height * 0.08 && l.y < p.height * 0.88).map((l) => ({ ...l, page })));
    const body = lines[lines.length - 1].size;
    const main = lines.filter((l) => l.size >= body * 0.95).slice(-6);
    expect(main).toHaveLength(6);
    const [h2, gamma, delta, h3, epsilon, zeta] = main;
    const gap = (a: { y: number; page: number }, b: { y: number; size: number; page: number }) => (a.page === b.page ? b.y - a.y - CAP * b.size : Infinity);
    const between = Math.min(gap(gamma, delta), gap(epsilon, zeta));
    for (const [name, h, next] of [['level 2', h2, gamma], ['level 3', h3, epsilon]] as const) {
      const below = gap(h, next);
      if (below === Infinity) continue; // heading at a page foot, text on the next page
      expect(below, `${name}: space below (${below.toFixed(1)}pt) vs between paragraphs (${between.toFixed(1)}pt)`).toBeGreaterThanOrEqual(between - 0.5);
      expect(below / body, `${name}: space below in em of body text`).toBeGreaterThanOrEqual(0.75);
    }
    expect(gap(delta, h3), 'a heading sits nearer its own text than the text before it').toBeGreaterThan(gap(h3, epsilon));
  });
});

describe('gaps beside headings, whatever the neighbour', () => {
  /** Text lines on the last page, without running headers and footers. */
  async function lastPage(src: string, id: string) {
    const all = await pages(src, id);
    const p = all[all.length - 1];
    return textLines(p.svg).filter((l) => l.y > p.height * 0.06 && l.y < p.height * 0.88);
  }
  /** White space from the baseline of line `a` to the cap height of line `b`. */
  const gap = (a: { y: number }, b: { y: number; size: number }) => b.y - 0.7 * b.size - a.y;
  const NEIGHBOURS: Record<string, string> = {
    paragraph: 'Next.',
    list: '- Next',
    enum: '+ Next',
    quote: '#quote(block: true)[Next.]',
    equation: '$ N $',
    box: '#block[Next.]',
    // Code text and table cells sit a little inside their block (about 0.4em): allowed for below.
    code: '```\nNext\n```',
    table: '#table(stroke: none)[Next]',
  };
  const PADDED = new Set(['code', 'table']);

  it.each(templates.map((t) => [t.id] as const))('%s: the space under a heading is the same for every kind of block after it', async (id) => {
    const L = await lastPage('Before.\n\n== Head\n\nNext.', id);
    const base = gap(L[L.length - 2], L[L.length - 1]);
    const body = L[L.length - 1].size;
    for (const [name, src] of Object.entries(NEIGHBOURS)) {
      const M = await lastPage(`Before.\n\n== Head\n\n${src}`, id);
      const below = gap(M[M.length - 2], M[M.length - 1]);
      if (PADDED.has(name)) {
        expect(below, `${name} after a heading`).toBeGreaterThanOrEqual(base - 1);
        expect(below, `${name} after a heading`).toBeLessThanOrEqual(base + 0.5 * body);
      } else expect(Math.abs(below - base), `${name} after a heading: ${below.toFixed(1)} vs ${base.toFixed(1)}`).toBeLessThanOrEqual(1);
    }
  });

  it.each(templates.map((t) => [t.id] as const))('%s: inline math broken into rows starts as far under a heading as text does', async (id) => {
    const L = await lastPage('Before.\n\n== Head\n\nNext.', id);
    const base = gap(L[L.length - 2], L[L.length - 1]);
    const M = await lastPage('Before.\n\n== Head\n\n$N \\\nM \\\nO$', id);
    const below = gap(M[M.length - 4], M[M.length - 3]);
    expect(Math.abs(below - base), `first row after a heading: ${below.toFixed(1)} vs ${base.toFixed(1)}`).toBeLessThanOrEqual(1);
  });

  it.each(templates.map((t) => [t.id] as const))('%s: the space above a heading is the same for every kind of block before it', async (id) => {
    const L = await lastPage('Before.\n\n== Head\n\nAfter.', id);
    const base = gap(L[L.length - 3], L[L.length - 2]);
    for (const [name, src] of Object.entries(NEIGHBOURS)) {
      const M = await lastPage(`${src}\n\n== Head\n\nAfter.`, id);
      const above = gap(M[M.length - 3], M[M.length - 2]);
      // A table's last row sits a cell's padding above its bottom edge.
      if (name === 'table') expect(above, `${name} before a heading`).toBeLessThanOrEqual(base + 6);
      else expect(Math.abs(above - base), `${name} before a heading: ${above.toFixed(1)} vs ${base.toFixed(1)}`).toBeLessThanOrEqual(1);
    }
  });

  it.each(templates.map((t) => [t.id] as const))('%s: a heading has more space above it than paragraphs have between them', async (id) => {
    const P = await lastPage('One.\n\nTwo.', id);
    const between = gap(P[P.length - 2], P[P.length - 1]);
    const L = await lastPage('Before.\n\n== Head\n\nAfter.', id);
    expect(gap(L[L.length - 3], L[L.length - 2])).toBeGreaterThan(between);
  });

  it.each(templates.map((t) => [t.id] as const))('%s: a heading that wraps keeps its lines close', async (id) => {
    const L = await lastPage(`Before.\n\n== ${'Words that wrap '.repeat(12)}\n\nAfter.`, id);
    // The heading's lines: between the paragraph before and the one after.
    const at = L.length - 2;
    let start = at;
    while (start > 0 && Math.abs(L[start - 1].size - L[at].size) < 0.1 && L[start].y - L[start - 1].y < L[at].size * 1.6) start--;
    const lines = L.slice(start, at + 1);
    expect(lines.length, 'heading lines').toBeGreaterThanOrEqual(2);
    for (let i = 1; i < lines.length; i++) expect((lines[i].y - lines[i - 1].y) / lines[i].size, 'line pitch in em').toBeLessThanOrEqual(1.35);
  });

  it.each(templates.map((t) => [t.id] as const))('%s: quotes and code stand apart from the paragraphs around them', async (id) => {
    for (const src of ['#quote(block: true)[Quoted.]', '```\ncode\n```']) {
      const L = await lastPage(`Before.\n\n${src}\n\nAfter.`, id);
      const [before, block, after] = L.slice(-3);
      const body = after.size;
      expect(gap(before, block) / body, `${src} after a paragraph`).toBeGreaterThanOrEqual(0.9);
      expect(gap(block, after) / body, `${src} before a paragraph`).toBeGreaterThanOrEqual(0.9);
    }
  });
});

describe('image size rule', () => {
  const page = '#set page(width: 10cm, height: 10cm, margin: 1cm)\n';
  const sizes = async (body: string) => {
    useImages();
    const r = await render.openPages(page + body, '', []);
    if ('error' in r) throw new Error(r.error);
    const all = await render.renderPages(r.id, r.sizes.map((_, i) => i));
    return Object.values(all!.svgs).flatMap(imagesOn);
  };
  const limit = 283.46 * 0.4; // 40% of 10cm

  it('caps a bare image at 40% of the page height', async () => {
    const [img] = await sizes('#image("tall.png")');
    expect(img.h).toBeCloseTo(limit, 0);
  });

  it('caps images inside figures', async () => {
    const [img] = await sizes('#figure(image("tall.png"), caption: [c])');
    expect(img.h).toBeCloseTo(limit, 0);
  });

  it('leaves images smaller than the cap alone', async () => {
    const [img] = await sizes('#image("wide.png")');
    expect(img.w).toBeCloseTo(226.77, 0); // full text width, 8cm
    expect(img.h).toBeCloseTo(226.77 / 4, 0);
  });

  it('keeps a width or height given in the note, or by a set rule', async () => {
    expect((await sizes('#image("tall.png", width: 3cm)'))[0].w).toBeCloseTo(85.04, 1);
    expect((await sizes('#image("tall.png", height: 7cm)'))[0].h).toBeCloseTo(198.43, 1);
    expect((await sizes('#set image(width: 3cm)\n#image("tall.png")'))[0].w).toBeCloseTo(85.04, 1);
  });

  it('moves a capped image low on a page to the next page whole', async () => {
    const [img] = await sizes(`${'Line.\\\n'.repeat(12)}\n#image("tall.png")`);
    expect(img.h).toBeCloseTo(limit, 0);
  });

  it('does not touch images in the editor, where pages have no height', async () => {
    useImages();
    const r = await render.renderBlock('#image("tall.png")', { color: '#222222', size: 16, width: 600 }, '');
    if ('error' in r) throw new Error(r.error);
    const [img] = imagesOn(r.svg);
    // Natural size: 400 × 1200 px at 72 dpi.
    expect(img.w).toBeCloseTo(400, 0);
    expect(img.h).toBeCloseTo(1200, 0);
  });
});
