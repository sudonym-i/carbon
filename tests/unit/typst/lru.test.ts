import { describe, expect, it } from 'vitest';
import { Lru } from '../../../src/typst/lru';

describe('Lru', () => {
  it('drops what was used longest ago when full', () => {
    const c = new Lru<number>(33); // three entries of 10 + a one-character key
    c.set('a', 1, 10);
    c.set('b', 2, 10);
    c.set('c', 3, 10);
    c.get('a');
    c.set('d', 4, 10);
    expect(['a', 'b', 'c', 'd'].map((k) => c.get(k))).toEqual([1, undefined, 3, 4]);
  });
  it('counts a replaced entry once', () => {
    const c = new Lru<number>(33);
    for (let i = 0; i < 9; i++) c.set('a', i, 10);
    c.set('b', 1, 10);
    expect([c.get('a'), c.get('b')]).toEqual([8, 1]);
  });
  it('does not keep what is larger than everything, nor count what was cleared', () => {
    const c = new Lru<number>(33);
    c.set('a', 1, 100);
    expect(c.get('a')).toBeUndefined();
    c.set('b', 1, 30);
    c.clear();
    c.set('c', 1, 30);
    expect([c.get('b'), c.get('c')]).toEqual([undefined, 1]);
  });
});
