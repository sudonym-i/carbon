/**
 * Offline Typst reference (Typst 0.14): syntax, the standard library, value
 * types and their methods, symbols, recipes, LaTeX/Markdown translations and
 * Typst Universe packages. Powers the lookup panel. Every `example` compiles on
 * its own (checked by `pnpm check:typst`).
 */
import { data, introspection } from './ref/introspection.ts';
import { foundations } from './ref/foundations.ts';
import { layout } from './ref/layout.ts';
import { math } from './ref/math.ts';
import { model } from './ref/model.ts';
import { recipesAll } from './ref/recipes.ts';
import { symbols, type Sym } from './ref/symbols.ts';
import { syntax } from './ref/syntax.ts';
import { text } from './ref/text.ts';
import { categories, DOCS, type RefEntry } from './ref/types.ts';
import { universe } from './ref/universe.ts';
import { visualize } from './ref/visualize.ts';

export type { RefEntry, RefKind } from './ref/types.ts';
export type { Sym } from './ref/symbols.ts';
export { categories } from './ref/types.ts';
export { symbols, symbolGroups } from './ref/symbols.ts';

const all = [...syntax, ...text, ...model, ...layout, ...visualize, ...math, ...foundations, ...introspection, ...data, ...universe, ...recipesAll];

const order = new Map(categories.map((c, i) => [c.id, i]));
/** Every entry, in browse order (by category, then as written). */
export const reference: RefEntry[] = all
  .map((e, i) => ({ e, i }))
  .sort((a, b) => (order.get(a.e.category) ?? 99) - (order.get(b.e.category) ?? 99) || a.i - b.i)
  .map((x) => x.e);

const byName = new Map(reference.map((e) => [e.name, e]));
/** Look an entry up by its exact name (for "see also" links). */
export const entryByName = (name: string) => byName.get(name);

/** Full URL of an entry's online documentation. */
export const docUrl = (e: RefEntry) => (e.doc ? (/^https?:/.test(e.doc) ? e.doc : DOCS + e.doc) : null);

const STOP = new Set('a an the and or of to in on for with without my me i we you it is are be how do does can could should would what which make makes making use using want get set into from by at as this that so like way'.split(' '));

/** Crude English stemmer, applied to a fixed point so "headings", "heading" and "head" agree. */
function stem(w: string): string {
  for (;;) {
    if (w.length <= 4) return w;
    const next = w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1').replace(/(ing|ed|e)$/, '');
    if (next === w) return w;
    w = next;
  }
}

const tokens = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !STOP.has(w))
    .map(stem);

interface Indexed {
  e: RefEntry;
  name: Set<string>;
  nameText: string;
  tags: Set<string>;
  tagText: string;
  body: Set<string>;
}
let index: Indexed[] | null = null;
const getIndex = () =>
  (index ??= reference.map((e) => ({
    e,
    name: new Set(tokens(e.name)),
    nameText: e.name.toLowerCase(),
    tags: new Set(tokens(`${e.tags ?? ''} ${e.category}`)),
    tagText: ` ${(e.tags ?? '').toLowerCase()} `,
    body: new Set(tokens(`${e.desc} ${(e.params ?? []).join(' ')} ${(e.methods ?? []).join(' ')} ${(e.notes ?? []).join(' ')} ${e.sig ?? ''}`)),
  })));

/** Rank entries for a query: name hits first, then tags, then descriptions. */
export function searchReference(query: string, limit = Infinity): RefEntry[] {
  const raw = query.trim().toLowerCase();
  if (!raw) return reference.slice(0, limit);
  const words = tokens(query);
  // Symbols only ("$", "#", "*"): match entry names and signatures literally.
  if (!words.length) return reference.filter((e) => e.name.toLowerCase().includes(raw) || (e.sig ?? '').includes(raw)).slice(0, limit);
  // 2- and 3-word runs of the query, to catch multi-word tags like "table of contents".
  const plain = raw.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ');
  const phrases: string[] = [];
  for (let n = 2; n <= 3; n++) for (let i = 0; i + n <= plain.length; i++) phrases.push(` ${plain.slice(i, i + n).join(' ')} `);
  const scored = getIndex().map((ix) => {
    let score = 0;
    let hits = 0;
    for (const w of words) {
      let hit = false;
      if (ix.name.has(w)) (score += 10), (hit = true);
      else if ([...ix.name].some((n) => n.startsWith(w))) (score += 5), (hit = true);
      if (ix.tags.has(w)) (score += 4), (hit = true);
      if (ix.body.has(w)) (score += 1.5), (hit = true);
      if (hit) hits++;
    }
    // Entries matching every word of a multi-word query come first.
    if (words.length > 1 && hits === words.length) score += 6;
    // Typing the literal name ("#tab", "@preview/cetz") ranks that entry first.
    if (ix.nameText.startsWith(raw) || ix.nameText.replace(/^[#@]|^@preview\//, '').startsWith(raw)) score += 20;
    // A whole multi-word tag ("table of contents") is a strong signal.
    if (phrases.some((p) => ix.tagText.includes(p))) score += 15;
    return { e: ix.e, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.e);
}

/** Symbols matching a name (`arrow`), a glyph (`→`), a LaTeX command (`\leq`) or a shorthand (`=>`). */
export function searchSymbols(query: string, limit = Infinity): Sym[] {
  const q = query.trim();
  if (!q) return symbols.slice(0, limit);
  const lq = q.toLowerCase().replace(/^\\/, '');
  const scored = symbols.map((s) => {
    let score = 0;
    const name = s.name.toLowerCase();
    if (s.char === q || s.short === q) score = 100;
    else if (name === lq || s.latex.replace(/^\\/, '').toLowerCase() === lq) score = 90;
    else if (name.startsWith(lq)) score = 60 - name.length / 10;
    else if (name.split('.').some((p) => p.startsWith(lq))) score = 40;
    else if (lq.length > 2 && s.latex.toLowerCase().includes(lq)) score = 30;
    else if (lq.length > 2 && s.group.toLowerCase().startsWith(lq)) score = 10;
    return { s, score };
  });
  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.s);
}

/** Compact text form of an entry, e.g. for a language model's context. */
export function entryForPrompt(e: RefEntry): string {
  return [
    `## ${e.name}${e.sig ? ` — ${e.sig}` : ''}`,
    e.desc,
    ...(e.params ?? []).map((p) => `- ${p}`),
    ...(e.methods ?? []).map((m) => `- .${m}`),
    ...(e.notes ?? []).map((n) => `Note: ${n}`),
    'Example:',
    '```typst',
    e.example,
    '```',
  ].join('\n');
}
