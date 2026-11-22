/** Hot paths that run on every keystroke or search. Results → perf/results/core.json */
import { afterAll, describe, it } from 'vitest';
import { collectPreamble, parse } from '../../src/typst/parse';
import { buildOutput, findCells } from '../../src/python/cells';
import { searchReference, searchSymbols } from '../../src/typst/reference';
import { sections, toPreamble } from '../../src/typst/settings';
import { note } from '../support/corpus';
import { benchmark, record, summarize, type Metric } from '../support/perf';

const results: Record<string, Metric> = {};
const bench = (name: string, fn: () => unknown) => it(name, () => void (results[name] = summarize(benchmark(fn), 'ms')));
afterAll(() => record('core', results));

const small = note(2_000);
const medium = note(20_000);
const large = note(200_000);

describe('core', () => {
  bench('parse 2KB', () => parse(small));
  bench('parse 20KB', () => parse(medium));
  bench('parse 200KB', () => parse(large));
  const nodes = parse(medium);
  bench('collectPreamble 20KB', () => collectPreamble(medium, nodes));
  bench('findCells 20KB', () => findCells(medium, nodes));
  bench('searchReference word', () => searchReference('table'));
  bench('searchReference phrase', () => searchReference('how to make a table of contents'));
  bench('searchSymbols', () => searchSymbols('arrow'));
  const values = Object.fromEntries(sections.flatMap((s) => s.fields.map((f) => [`${s.id}.${f.key}`, f.type === 'bool' ? true : '1cm'])));
  bench('toPreamble all fields', () => toPreamble({ values, custom: '' }, 'export'));
  const text = 'line of output\n'.repeat(5000);
  bench('buildOutput 5000 lines', () => buildOutput('0123abcd', 1, [{ kind: 'text', text }]));
});
