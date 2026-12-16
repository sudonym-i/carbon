import { describe, expect, it } from 'vitest';
import { fuzzy, rank } from '../../../src/app/fuzzy';

const names = (list: string[], q: string) => rank(list, q, (s) => [s.split('/').pop()!, s]);

describe('fuzzy', () => {
  it('matches letters in order, and nothing else', () => {
    expect(fuzzy('gma', 'Gamma')!.hits).toEqual([0, 2, 4]);
    expect(fuzzy('agg', 'Gamma')).toBeNull();
    expect(fuzzy('', 'Gamma')!.hits).toEqual([]);
  });

  it('points at the query as typed, at the start of a word if it can', () => {
    expect(fuzzy('set', 'Reset set')!.hits).toEqual([6, 7, 8]);
    expect(fuzzy('set', 'Reset')!.hits).toEqual([2, 3, 4]);
  });
});

describe('rank', () => {
  it('whole name, then start, word start, inside, scattered', () => {
    expect(names(['n-o-t-e', 'keynote', 'my note', 'notebook', 'note'], 'note')).toEqual(['note', 'notebook', 'my note', 'keynote', 'n-o-t-e']);
  });

  it('a match in the name beats one in the folder', () => {
    expect(names(['math/week', 'x/math'], 'math')).toEqual(['x/math', 'math/week']);
  });

  it('without a query everything stays, in order', () => {
    expect(names(['b', 'a'], '')).toEqual(['b', 'a']);
  });
});
