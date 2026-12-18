/** Parser timing: depends on the machine's speed, so it runs before each commit, not in CI. */
import { expect, it } from 'vitest';
import { parse } from '../../../src/typst/parse';

it('parse is linear-ish: a 200 KB note parses quickly', () => {
  const big = '= Heading\nSome *strong* and _emph_ with $x^2$ and `raw`.\n#set text(red)\n- item\n'.repeat(2500);
  const t0 = performance.now();
  parse(big);
  expect(performance.now() - t0).toBeLessThan(1000);
});
