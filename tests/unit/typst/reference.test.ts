import { describe, expect, it } from 'vitest';
import { categories, docUrl, entryByName, reference, searchReference, searchSymbols, symbols } from '../../../src/typst/reference';

describe('reference data', () => {
  it('names are unique and every entry has an example and a known category', () => {
    const cats = new Set(categories.map((c) => c.id));
    const seen = new Set<string>();
    for (const e of reference) {
      expect(seen.has(e.name), `duplicate ${e.name}`).toBe(false);
      seen.add(e.name);
      expect(cats.has(e.category), `${e.name}: ${e.category}`).toBe(true);
      expect(e.example.trim(), e.name).not.toBe('');
    }
  });
  it('see-also links resolve', () => {
    for (const e of reference) for (const s of e.see ?? []) expect(entryByName(s), `${e.name} → ${s}`).toBeDefined();
  });
  it('symbols have unique names', () => {
    expect(new Set(symbols.map((s) => s.name)).size).toBe(symbols.length);
  });
  it('docUrl handles relative and absolute docs', () => {
    expect(docUrl({ ...reference[0], doc: 'reference/model/table/' })).toBe('https://typst.app/docs/reference/model/table/');
    expect(docUrl({ ...reference[0], doc: 'https://example.org/x' })).toBe('https://example.org/x');
    expect(docUrl({ ...reference[0], doc: undefined })).toBeNull();
  });
});

describe('searchReference', () => {
  it('empty query returns browse order up to the limit', () => {
    expect(searchReference('', 5)).toEqual(reference.slice(0, 5));
  });
  it('literal names rank first', () => {
    expect(searchReference('#table')[0].name).toBe('#table');
  });
  it('finds by tag / synonym', () => {
    const names = searchReference('table of contents', 5).map((e) => e.name);
    expect(names.some((n) => /outline/i.test(n))).toBe(true);
  });
  it('stems plurals', () => {
    // "headings" stems to "heading", so the #heading entry is found near the top.
    expect(searchReference('headings', 5).map((e) => e.name)).toContain('#heading');
  });
  it('symbol-only queries match names literally', () => {
    for (const e of searchReference('$')) expect(e.name.includes('$') || (e.sig ?? '').includes('$')).toBe(true);
  });
  it('nonsense finds nothing; limit applies', () => {
    expect(searchReference('qqzzxxyy')).toEqual([]);
    expect(searchReference('text', 3)).toHaveLength(3);
  });
});

describe('searchSymbols', () => {
  it('matches glyph, name, LaTeX and shorthand', () => {
    expect(searchSymbols('→')[0].char).toBe('→');
    expect(searchSymbols('alpha')[0].name).toBe('alpha');
    const leq = searchSymbols('\\leq')[0];
    expect(leq.latex).toBe('\\leq');
    expect(searchSymbols('=>')[0].short).toBe('=>');
  });
  it('empty returns all up to limit', () => {
    expect(searchSymbols('', 4)).toHaveLength(4);
  });
});
