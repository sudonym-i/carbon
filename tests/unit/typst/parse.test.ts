import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { collectPreamble, parse, type Node } from '../../../src/typst/parse';

/** [type, source slice] for each node, which reads better than offsets. */
const spans = (text: string) => parse(text).map((n) => [n.type, text.slice(n.from, n.to)]);
const only = (text: string, type: Node['type']) => parse(text).filter((n) => n.type === type);

describe('parse: headings', () => {
  it('finds levels and marker ends', () => {
    const text = '= Title\n== Sub\n=== Deep';
    const hs = only(text, 'heading') as Extract<Node, { type: 'heading' }>[];
    expect(hs.map((h) => [h.level, text.slice(h.from, h.to), text.slice(h.from, h.markTo)])).toEqual([
      [1, '= Title', '= '],
      [2, '== Sub', '== '],
      [3, '=== Deep', '=== '],
    ]);
  });
  it('is not a heading mid-line or without a space', () => {
    expect(only('a = b', 'heading')).toEqual([]);
    expect(only('==no', 'heading')).toEqual([]);
  });
});

describe('parse: inline markup', () => {
  it.each([
    ['a *b* _c_ d', [['strong', '*b*'], ['emph', '_c_']]],
    ['*multi word strong*', [['strong', '*multi word strong*']]],
    ['x*y*z', []], // intra-word stars are not markup
    ['snake_case_name', []],
    ['*unterminated', []],
    ['\\* \\\\', [['escape', '\\*'], ['escape', '\\\\']]],
  ])('%j', (text, expected) => {
    expect(spans(text)).toEqual(expected);
  });

  it('raw with one tick is inline; three ticks is a code block with a language', () => {
    expect(spans('`raw`')).toEqual([['raw', '`raw`']]);
    const text = '```python\nprint(1)\n```';
    const [cb] = parse(text) as Extract<Node, { type: 'codeblock' }>[];
    expect(cb).toMatchObject({ type: 'codeblock', lang: 'python', from: 0, to: text.length });
    expect(text.slice(cb.openTo, cb.closeFrom)).toBe('\nprint(1)\n');
  });

  it('markup inside raw is not parsed', () => {
    expect(spans('`*not strong*`')).toEqual([['raw', '`*not strong*`']]);
    expect(spans('```\n= no heading\n```').map((s) => s[0])).toEqual(['codeblock']);
  });

  it('math: inline vs display', () => {
    const ms = only('$x^2$ and $ y $', 'math') as Extract<Node, { type: 'math' }>[];
    expect(ms.map((m) => m.display)).toEqual([false, true]);
  });

  it('comments, links, labels, references', () => {
    expect(spans('// c\n/* b */ t')).toEqual([['comment', '// c'], ['comment', '/* b */']]);
    expect(spans('see https://x.org/a.')).toEqual([['link', 'https://x.org/a']]); // trailing dot excluded
    expect(spans('<lab> @ref')).toEqual([['label', '<lab>'], ['ref', '@ref']]);
    expect(spans('email@me.com')).toEqual([]);
  });

  it('linebreak backslash', () => {
    expect(spans('a \\\nb')).toEqual([['linebreak', '\\']]);
  });
});

describe('parse: lists', () => {
  it('bullet, enum and term items', () => {
    const text = '- a\n+ b\n1. c\n/ T: d';
    const ns = parse(text);
    expect(ns.filter((n) => n.type === 'list').map((n) => (n as any).kind)).toEqual(['bullet', 'enum', 'enum']);
    const term = ns.find((n) => n.type === 'term') as Extract<Node, { type: 'term' }>;
    expect(text.slice(term.from, term.markTo)).toBe('/ ');
    expect(text.slice(term.markTo, term.termTo)).toBe('T');
  });
});

describe('parse: code', () => {
  it('classifies rules, blocks and statements', () => {
    const text = '#set text(size: 2pt)\n#let f(x) = [x]\n#table(columns: 2)[a][b]\n#{ let x = 1 }';
    expect(parse(text).map((n) => [(n as any).kind, text.slice(n.from, n.to)])).toEqual([
      ['rule', '#set text(size: 2pt)'],
      ['rule', '#let f(x) = [x]'],
      ['block', '#table(columns: 2)[a][b]'],
      ['block', '#{ let x = 1 }'],
    ]);
  });
  it('balances brackets across strings containing brackets', () => {
    expect(spans('#figure("a]b")[c] after')).toEqual([['code', '#figure("a]b")[c]']]);
  });
  it('tolerates unbalanced groups', () => {
    expect(() => parse('#table(columns: 2[a')).not.toThrow();
  });
});

describe('collectPreamble', () => {
  const text = '#set text(red)\n= A\n#show heading: x => x\n$x$\n#import "@preview/a:1.0.0": *\n#let k = 1';
  it('joins set/show/let/import rules in order', () => {
    expect(collectPreamble(text, parse(text))).toBe('#set text(red)\n#show heading: x => x\n#import "@preview/a:1.0.0": *\n#let k = 1');
  });
  it('honours `before`', () => {
    expect(collectPreamble(text, parse(text), text.indexOf('$x$'))).toBe('#set text(red)\n#show heading: x => x');
  });
  it('skips control-flow statements', () => {
    const t = '#if true [a]';
    expect(collectPreamble(t, parse(t))).toBe('');
  });
});

describe('parse: properties', () => {
  // Alphabet biased towards Typst syntax so the fuzzer hits interesting states.
  const typstish = fc.string({
    unit: fc.constantFrom(...'*_`$#=-+/\\<>@[](){}"\n \tab1.:'.split(''), '```', '//', '/*', '*/', 'https://', '#set ', '#let '),
    maxLength: 200,
  });

  it('never throws, keeps ranges in bounds and sorted', () => {
    fc.assert(
      fc.property(typstish, (text) => {
        const nodes = parse(text);
        let prev = -1;
        for (const n of nodes) {
          expect(n.from).toBeGreaterThanOrEqual(0);
          expect(n.to).toBeLessThanOrEqual(text.length);
          expect(n.from).toBeLessThanOrEqual(n.to);
          expect(n.from).toBeGreaterThanOrEqual(prev);
          prev = n.from;
        }
      }),
      { numRuns: 2000 },
    );
  });

  it('is deterministic', () => {
    fc.assert(fc.property(typstish, (text) => {
      expect(parse(text)).toEqual(parse(text));
    }), { numRuns: 300 });
  });

  it('handles arbitrary unicode', () => {
    fc.assert(fc.property(fc.string({ unit: 'grapheme', maxLength: 100 }), (text) => void parse(text)), { numRuns: 500 });
  });

  it('is linear-ish: a 200 KB note parses quickly', () => {
    const big = '= Heading\nSome *strong* and _emph_ with $x^2$ and `raw`.\n#set text(red)\n- item\n'.repeat(2500);
    const t0 = performance.now();
    parse(big);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
