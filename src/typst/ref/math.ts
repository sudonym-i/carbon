/** Math functions (typst.app/docs/reference/math). */
import type { RefEntry } from './types.ts';

const D = 'reference/math/';
const C = 'Math';

export const math: RefEntry[] = [
  {
    name: '#math.equation', kind: 'function', category: C, sig: 'math.equation(block, numbering, number-align, supplement, alt)[body]',
    desc: 'The element behind `$...$`. Set rules on it number equations, change the math font or spacing; show rules style them.',
    params: ['numbering: none | str | function — "(1)", "(1.1)"', 'number-align: alignment = end + horizon', 'supplement: auto | content — "Equation" for @refs', 'block: bool — display vs inline'],
    example: '#set math.equation(numbering: "(1)")\n$ E = m c^2 $ <einstein>\nSee @einstein. #show math.equation: set text(font: "New Computer Modern Math")\n$ a^2 $',
    tags: 'equation numbering display math font tag eqref', see: ['Numbered equations', '$ math $'], doc: D + 'equation/',
  },
  {
    name: 'frac / binom', kind: 'math', category: C, sig: 'frac(num, denom, style)  /  binom(n, k)',
    desc: '`frac` is the function form of `a / b`; `style: "skewed"` or `"horizontal"` gives ⁄-style fractions. `binom` makes binomial coefficients (more lower arguments give multinomials).',
    example: '$ frac(a + b, 2), quad frac(1, 2, style: "skewed"), quad binom(n, k), quad binom(n, k_1, k_2) $',
    tags: 'fraction divide choose binomial dfrac tfrac', see: ['Fractions'], doc: D + 'frac/',
  },
  {
    name: 'attach / limits / scripts', kind: 'math', category: C, sig: 'attach(base, t, b, tl, bl, tr, br)  limits(base)  scripts(base)',
    desc: '`attach` puts content at all six positions around a base (top-left for isotopes, etc.). `limits` forces attachments above/below (like `\\limits`), `scripts` forces them to the side.',
    example: '$ attach(upright("Pu"), tl: 239, bl: 94), quad limits(A)_x^y, quad scripts(sum)_(i=0)^n, quad attach(X, t: alpha, b: beta, tr: 1, br: 2) $',
    tags: 'subscript superscript isotope limits prescript sideset', see: ['Sub- and superscripts'], doc: D + 'attach/',
  },
  {
    name: 'mat / vec', kind: 'math', category: C, sig: 'mat(delim, align, augment, gap, ..rows)  /  vec(delim, align, gap, ..children)',
    desc: 'Matrices: `,` separates columns and `;` rows; `..` (`dots.h`), `dots.v` and `dots.down` fill in. `augment` draws separator lines. `delim` changes the brackets.',
    params: ['delim: none | str | array = ("(", ")") — "[", "{", "|", "||", none', 'augment: int | dictionary — `(vline: 2)` or `(hline: 1, vline: 1)`', 'align: alignment = center', 'gap / row-gap / column-gap: relative'],
    example: '$ A = mat(1, 2; 3, 4), quad B = mat(delim: "[", a, dots.h, b; dots.v, dots.down, dots.v; c, dots.h, d),\n  quad mat(augment: #2, 1, 0, 1; 0, 1, 2), quad v = vec(x, y, z) $',
    tags: 'matrix vector pmatrix bmatrix array determinant augmented', see: ['Function calls in math'], doc: D + 'mat/',
  },
  {
    name: 'cases', kind: 'math', category: C, sig: 'cases(delim, reverse, gap, ..children)',
    desc: 'Piecewise definitions with a brace. Use `&` to align the conditions.',
    example: '$ f(x) = cases(\n  1 &"if" x > 0,\n  0 &"if" x = 0,\n  -1 &"otherwise",\n) $',
    tags: 'piecewise brace conditional', doc: D + 'cases/',
  },
  {
    name: 'sqrt / root', kind: 'math', category: C, sig: 'sqrt(x)  /  root(n, x)',
    desc: 'Square roots and n-th roots.',
    example: '$ sqrt(2), quad sqrt(x^2 + y^2), quad root(3, 27), quad root(n, x) $',
    tags: 'radical square root cube nth', doc: D + 'roots/',
  },
  {
    name: 'Accents', kind: 'math', category: C, sig: 'hat(x)  tilde(x)  bar(x)  dot(x)  dot.double(x)  arrow(v)  accent(x, ˘)',
    desc: 'Accents over a base: `grave acute hat tilde macron breve dot dot.double dot.triple dot.quad circle acute.double caron arrow arrow.l arrow.l.r harpoon harpoon.lt`. Or `accent(base, symbol)` with any symbol.',
    example: '$ hat(x), tilde(y), macron(z), dot(x), dot.double(x), arrow(v), breve(u), caron(c), circle(a), accent(a, ˘), hat(A B) $',
    tags: 'hat bar tilde dot ddot vec overrightarrow widehat accent', see: ['overline / underbrace'], doc: D + 'accent/',
  },
  {
    name: 'overline / underbrace', kind: 'math', category: C, sig: 'overline  underline  overbrace  underbrace  overbracket  underbracket  overparen  underparen  overshell  undershell',
    desc: 'Lines, braces, brackets and parentheses over or under an expression, with an optional annotation.',
    example: '$ overline(z), underline(x y), underbrace(1 + 2 + dots.c + n, "n terms"), overbrace(a + b, "sum"), overbracket(x y, 2) $',
    tags: 'overline underline brace bracket annotation overbrace underbrace', see: ['Accents'], doc: D + 'underover/',
  },
  {
    name: 'lr / abs / norm', kind: 'math', category: C, sig: 'lr(..)  mid(..)  abs(x)  norm(x)  floor(x)  ceil(x)  round(x)',
    desc: 'Brackets that scale to their content. `lr` makes any pair (or unmatched delimiters) scale, with an optional `size`; `mid` scales a separator inside. Shortcuts for absolute value, norm, floor, ceiling, rounding.',
    example: '$ lr([ sum_(i=1)^n x_i ]), quad lr(( a/b ), size: #150%), quad lr({ x mid(|) x > 0 }), quad abs(x), norm(v), floor(x/2), ceil(y) $',
    tags: 'parentheses brackets left right big bigl absolute norm floor ceiling', see: ['Delimiters & grouping'], doc: D + 'lr/',
  },
  {
    name: 'Math fonts & styles', kind: 'math', category: C, sig: 'upright  italic  bold  serif  sans  mono  frak  bb  cal  scr',
    desc: 'Change the style of letters: weight and slant (`upright`, `italic`, `bold`) and alphabet variants: `bb` blackboard bold, `cal` calligraphic, `scr` script, `frak` Fraktur, `sans`, `mono`, `serif`. Double letters `RR NN ZZ QQ CC` are shortcuts for `bb`.',
    example: '$ bold(v), upright(d), italic(1), cal(L), scr(L), bb(R), RR, NN, frak(g), sans(A), mono(x) $',
    tags: 'mathbb mathcal mathscr mathbf mathrm mathfrak mathsf mathtt blackboard boldsymbol', doc: D + 'styles/',
  },
  {
    name: 'display / inline / script', kind: 'math', category: C, sig: 'display(x)  inline(x)  script(x)  sscript(x)',
    desc: 'Force a math size: display (as in block equations), inline, script (subscripts) or script-script.',
    example: 'Inline $sum_(i=1)^n i$ vs $display(sum_(i=1)^n i)$, and $script(x) sscript(x)$.',
    tags: 'displaystyle textstyle scriptstyle size', doc: D + 'sizes/',
  },
  {
    name: 'op', kind: 'math', category: C, sig: 'op(text, limits: false)',
    desc: 'A text operator like `sin` with correct spacing. With `limits: true`, attachments go below/above in display math.',
    example: '$ op("rank") A, quad op("argmax", limits: #true)_(x in X) f(x), quad op("tr") M $',
    tags: 'operatorname DeclareMathOperator operator function name', see: ['Predefined operators', 'Text in math'], doc: D + 'op/',
  },
  {
    name: 'Predefined operators', kind: 'math', category: C, sig: 'sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh exp log ln lg lim liminf limsup max min sup inf det dim ker hom deg gcd lcm arg mod Pr tr id im',
    desc: 'Common operators are already defined and set upright with correct spacing; `lim`, `max`, `min`, `sup`, `inf`, `det`, `liminf`, `limsup`, `Pr` take limits below in display math.',
    example: '$ sin^2 x + cos^2 x = 1, quad lim_(n -> oo) (1 + 1/n)^n = e, quad max_(i) x_i, quad log_2 n, quad gcd(a, b) $',
    tags: 'sin cos log lim max min trigonometric functions', see: ['op'], doc: D + 'op/',
  },
  {
    name: 'Big operators', kind: 'math', category: C, sig: 'sum  product  integral  integral.double  integral.cont  union.big  inter.big  plus.big',
    desc: 'Large operators; limits attach with `_` and `^` (below/above in display math). `dif` gives an upright d for differentials.',
    example: '$ sum_(i=0)^n i, quad product_(k=1)^n k, quad integral_0^1 x dif x, quad integral.double_A f, quad integral.cont_C F dot dif r, quad union.big_(i in I) A_i $',
    tags: 'integral sum product int iint oint bigcup bigcap prod', see: ['Greek & symbols'], doc: D + 'attach/',
  },
  {
    name: 'cancel', kind: 'math', category: C, sig: 'cancel(body, length, inverted, cross, angle, stroke)',
    desc: 'Strike out part of an equation with a diagonal line or a cross.',
    example: '$ (cancel(3) x) / cancel(3) = x, quad cancel(a, cross: #true), quad cancel(b, stroke: #red) $',
    tags: 'cancel strike crossout cancelto', doc: D + 'cancel/',
  },
  {
    name: 'stretch / class / primes', kind: 'math', category: C, sig: 'stretch(symbol, size)  /  class(kind, body)  /  primes(n)',
    desc: '`stretch` stretches a glyph (arrows, braces) to a size or over/under content. `class` changes how a symbol is spaced: "normal", "binary", "relation", "large", "opening", "closing", "fence", "punctuation", "unary", "vary".',
    example: '$ A stretch(->, size: #200%)^"long" B, quad a class("relation", ~) b, quad f^(primes(#4)) $',
    tags: 'xrightarrow extensible arrow spacing mathrel mathbin', doc: D + 'stretch/',
  },
];
