import { describe, expect, it } from 'vitest';
import { countSet, emptySettings, sections, toPreamble, type Field, type TypstSettings } from '../../../src/typst/settings';
import { templateById, templatePreamble, templates } from '../../../src/typst/templates';

const allFields = sections.flatMap((s) => s.fields.map((f) => ({ sec: s, f })));
const find = (pred: (f: Field) => boolean) => allFields.find(({ f }) => pred(f))!;
const key = (x: { sec: { id: string }; f: Field }) => `${x.sec.id}.${x.f.key}`;
const with_ = (values: TypstSettings['values'], custom = ''): TypstSettings => ({ values, custom });

describe('settings schema', () => {
  it('has unique section ids and field keys', () => {
    expect(new Set(sections.map((s) => s.id)).size).toBe(sections.length);
    for (const s of sections) expect(new Set(s.fields.map((f) => f.key)).size, s.id).toBe(s.fields.length);
  });
  it('select fields have options', () => {
    for (const { f } of allFields) if (f.type === 'select') expect(f.options?.length, f.key).toBeGreaterThan(0);
  });
});

describe('toPreamble', () => {
  it('is empty for empty settings', () => {
    expect(toPreamble(emptySettings(), 'export')).toBe('');
    expect(countSet(emptySettings())).toBe(0);
  });

  it('quotes strings, fonts and lists; wraps colors and content', () => {
    const font = find((f) => f.type === 'font');
    const color = find((f) => f.type === 'color');
    const out = toPreamble(with_({ [key(font)]: 'Libertinus Serif, DejaVu Sans', [key(color)]: '#336699' }), 'export');
    expect(out).toContain('("Libertinus Serif", "DejaVu Sans")');
    expect(out).toContain('rgb("#336699")');
  });

  it('a single font is a plain string; quotes are escaped', () => {
    const font = find((f) => f.type === 'font');
    expect(toPreamble(with_({ [key(font)]: 'My "Font"' }), 'export')).toContain('"My \\"Font\\""');
  });

  it('bools are tri-state', () => {
    const b = find((f) => f.type === 'bool');
    expect(toPreamble(with_({ [key(b)]: false }), 'export')).toContain(`${b.f.key.split('.').pop()}: false`);
    expect(countSet(with_({ [key(b)]: false }))).toBe(1);
  });

  it('preview mode drops export-only fields', () => {
    const exportOnly = allFields.filter(({ f }) => f.exportOnly);
    expect(exportOnly.length).toBeGreaterThan(0);
    const values = Object.fromEntries(exportOnly.map((x) => [key(x), x.f.type === 'bool' ? true : x.f.type === 'color' ? '#000000' : '1cm']));
    expect(toPreamble(with_(values), 'preview')).toBe('');
    expect(toPreamble(with_(values), 'export')).not.toBe('');
  });

  it('dotted keys collapse into a dictionary', () => {
    const dotted = allFields.filter(({ f }) => f.key.includes('.') && f.type === 'length');
    const sameSec = dotted.filter((x) => x.sec.id === dotted[0].sec.id).slice(0, 2);
    if (sameSec.length < 2) return;
    const out = toPreamble(with_(Object.fromEntries(sameSec.map((x) => [key(x), '1cm']))), 'export');
    const outer = sameSec[0].f.key.split('.')[0];
    expect(out).toMatch(new RegExp(`${outer}: \\(.+: 1cm, .+: 1cm\\)`));
  });

  it('appends custom rules last', () => {
    const out = toPreamble(with_({}, '  #show heading: smallcaps  '), 'preview');
    expect(out).toBe('#show heading: smallcaps');
  });

  it('every rule line is a #set rule', () => {
    const values = Object.fromEntries(allFields.map((x) => [key(x), x.f.type === 'bool' ? true : 'x']));
    for (const line of toPreamble(with_(values), 'export').split('\n')) expect(line).toMatch(/^#set [\w.]+\(.*\)$/);
  });
});

describe('templates', () => {
  it('ids are unique and lookup falls back to the first', () => {
    expect(new Set(templates.map((t) => t.id)).size).toBe(templates.length);
    expect(templateById('nope')).toBe(templates[0]);
    expect(templateById('article').id).toBe('article');
  });
  it('preamble defines the note name, escaped', () => {
    const t = templates.find((x) => x.code)!;
    expect(templatePreamble(t, 'My "note"')).toMatch(/^#let carbon-note = "My \\"note\\""\n/);
    expect(templatePreamble(templateById('plain'), 'x')).toBe('');
  });
});
