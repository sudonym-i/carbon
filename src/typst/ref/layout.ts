/** Layout (typst.app/docs/reference/layout). */
import type { RefEntry } from './types.ts';

const L = 'reference/layout/';
const C = 'Layout';

export const layout: RefEntry[] = [
  {
    name: '#page', kind: 'function', category: C, sig: '#set page(paper, width, height, margin, columns, numbering, header, footer, …)',
    desc: 'Page setup, used as `#set page(...)` at the top of the document; `#page[...]` makes a single page with other settings. Affects the page preview and PDF export.',
    params: [
      'paper: str = "a4" — "a4", "a5", "us-letter", "us-legal", "presentation-16-9", "presentation-4-3"…',
      'width / height: auto | length — `height: auto` grows to fit the content',
      'flipped: bool = false — landscape',
      'margin: auto | relative | dictionary — `2cm` or `(x: 2cm, y: 3cm)`, `(top:, bottom:, left:, right:)`, `(inside:, outside:)`, `(rest:)`',
      'binding: auto | left | right — for inside/outside margins',
      'columns: int = 1',
      'fill: none | auto | color — background color',
      'numbering: none | str | function — "1", "1 / 1", "i", "— 1 —"',
      'number-align: alignment = center + bottom',
      'header / footer: auto | none | content — use `context` to read the page number',
      'header-ascent / footer-descent: relative = 30%',
      'background / foreground: none | content — watermarks, page frames',
    ],
    example: '#set page(paper: "a6", margin: (x: 1cm, y: 1.5cm), numbering: "1 / 1", header: align(right)[_Draft_])\nA small page.',
    tags: 'paper size margins landscape header footer page numbers geometry a4 letter background watermark', see: ['Page numbers', 'Headers and footers', 'Landscape page', '#pagebreak'], doc: L + 'page/',
  },
  {
    name: '#pagebreak', kind: 'function', category: C, sig: 'pagebreak(weak: false, to: none)',
    desc: 'Starts a new page. `weak: true` skips the break if the page is already empty; `to: "odd"` / `"even"` adds a blank page if needed.',
    example: 'Page one\n#pagebreak()\nPage two\n#pagebreak(weak: true)\nStill page two',
    tags: 'new page break newpage clearpage', doc: L + 'pagebreak/',
  },
  {
    name: '#align', kind: 'function', category: C, sig: 'align(alignment)[body]',
    desc: 'Aligns content horizontally (`left`, `center`, `right`, `start`, `end`) and/or vertically (`top`, `horizon`, `bottom`). Combine with `+`. Also a set rule: `#set align(center)`.',
    example: '#align(center)[Centered]\n#align(right)[Right]\n#block(height: 40pt, width: 100%, stroke: 0.5pt, align(center + horizon)[Middle])',
    tags: 'center right left alignment centering flushright vertical', see: ['alignment', '#place'], doc: L + 'align/',
  },
  {
    name: '#h / #v', kind: 'function', category: C, sig: 'h(amount, weak: false)  /  v(amount, weak: false)',
    desc: 'Horizontal and vertical spacing. Lengths, percentages and fractions (`1fr`) — fractions share the remaining space, which pushes things apart. `weak` spacing collapses at line/page starts.',
    example: 'Left #h(1fr) Right\n\nA #h(2cm) B #h(1fr) C #h(2fr) D\n#v(1em)\nBelow, after 1em.',
    tags: 'space spacing gap hfill vfill vspace hspace skip fill', see: ['Spacing in math', 'Lengths & units'], doc: L + 'h/',
  },
  {
    name: '#block', kind: 'function', category: C, sig: 'block(width, height, breakable, fill, stroke, radius, inset, outset, spacing, above, below, clip, sticky)[body]',
    desc: 'A block-level container: a paragraph-like box that can have a background, border and padding, and breaks across pages by default.',
    params: ['width / height: auto | relative | fraction', 'breakable: bool = true', 'fill: none | color', 'stroke: none | stroke | dictionary — per side: (left: 2pt + blue)', 'radius: relative | dictionary', 'inset: relative | dictionary — inner padding', 'outset: relative | dictionary', 'spacing / above / below: length — space around the block', 'clip: bool = false', 'sticky: bool = false — keep with the next block'],
    example: '#block(fill: luma(235), inset: 10pt, radius: 4pt, width: 100%)[A callout box.]\n#block(stroke: (left: 3pt + blue), inset: (left: 8pt, y: 4pt))[A quote bar.]',
    tags: 'container div box callout padding background border frame', see: ['#box', 'Callout box'], doc: L + 'block/',
  },
  {
    name: '#box', kind: 'function', category: C, sig: 'box(width, height, baseline, fill, stroke, radius, inset, outset, clip)[body]',
    desc: 'An inline container that sits in a line of text. `width: 1fr` fills the rest of the line.',
    example: 'Inline #box(fill: yellow, inset: 2pt, radius: 2pt)[box] in text. #box(width: 1fr, stroke: (bottom: 0.5pt))[]',
    tags: 'inline span container mbox fbox', see: ['#block'], doc: L + 'box/',
  },
  {
    name: '#stack', kind: 'function', category: C, sig: 'stack(dir: ttb, spacing: none, ..children)',
    desc: 'Arrange items in one direction: `ttb` (top to bottom), `btt`, `ltr`, `rtl`. Children can be spacing values too.',
    example: '#stack(dir: ltr, spacing: 6pt, rect(width: 20pt), rect(width: 30pt), 1fr, rect(width: 40pt))',
    tags: 'row column flex hbox vbox', see: ['#grid', 'angle / direction'], doc: L + 'stack/',
  },
  {
    name: '#grid', kind: 'function', category: C, sig: 'grid(columns, rows, gutter, align, fill, stroke, inset, ..cells)',
    desc: 'Arrange content in a grid. Same parameters as `table` but no strokes or inset by default — use it for layout. `grid.cell`, `grid.header`, `grid.hline` work like their table counterparts.',
    params: ['columns: int | array — `(1fr, 2fr)`, `(auto, 1fr)`, `3`', 'rows: auto | array', 'gutter / column-gutter / row-gutter: length', 'align: alignment | array | function'],
    example: '#grid(\n  columns: (1fr, 2fr), gutter: 8pt,\n  rect(width: 100%)[Left], rect(width: 100%)[Right, twice as wide],\n  grid.cell(colspan: 2, rect(width: 100%)[Spanning]),\n)',
    tags: 'layout columns side by side two column minipage', see: ['#table', '#columns / #colbreak', 'Side-by-side figures'], doc: L + 'grid/',
  },
  {
    name: '#columns / #colbreak', kind: 'function', category: C, sig: 'columns(count: 2, gutter: 4%)[body]  /  colbreak(weak)',
    desc: 'Flow content into columns; `colbreak` jumps to the next column. For a whole document prefer `#set page(columns: 2)` so floats can span both columns.',
    example: '#columns(2, gutter: 12pt)[#lorem(20) #colbreak() Second column.]',
    tags: 'two column multicolumn newspaper multicols twocolumn', see: ['Two-column document'], doc: L + 'columns/',
  },
  {
    name: '#pad', kind: 'function', category: C, sig: 'pad(left, top, right, bottom, x, y, rest)[body]',
    desc: 'Add space around content.',
    example: '#pad(x: 2em, y: 4pt)[Indented on both sides.]',
    tags: 'padding indent margin quote', doc: L + 'pad/',
  },
  {
    name: '#place', kind: 'function', category: C, sig: 'place(alignment, scope, float, clearance, dx, dy)[body]',
    desc: 'Place content at a position relative to its container without affecting the layout. `float: true` moves it to the top/bottom of the page and makes text flow around it; `scope: "parent"` spans all columns. `place.flush()` places pending floats.',
    params: ['alignment: auto | alignment = start', 'float: bool = false', 'scope: "column" | "parent"', 'clearance: length = 1.5em', 'dx / dy: relative — offsets'],
    example: '#rect(width: 100%, height: 40pt)\n#place(top + right, dx: -4pt, dy: 4pt)[Corner]\n#place(bottom + center, float: true)[Floating note]',
    tags: 'absolute position float overlay overlap layer', see: ['#align', '#move / #rotate / #scale / #skew'], doc: L + 'place/',
  },
  {
    name: '#move / #rotate / #scale / #skew', kind: 'function', category: C, sig: 'move(dx, dy)  rotate(angle, origin, reflow)  scale(factor, x, y, reflow)  skew(ax, ay)',
    desc: 'Transform content. By default the layout is not affected; `reflow: true` makes rotated/scaled content take up its new size.',
    example: '#rotate(10deg)[Tilted] #scale(x: 150%)[Wide] #move(dy: 3pt)[low] #skew(ax: -12deg)[Slanted] #rotate(90deg, reflow: true)[Up]',
    tags: 'transform rotate translate scale skew flip mirror rotatebox scalebox', doc: L + 'rotate/',
  },
  {
    name: '#hide', kind: 'function', category: C, sig: 'hide[body]',
    desc: 'Hide content while keeping the space it takes up.',
    example: 'Visible #hide[invisible] visible.',
    tags: 'phantom invisible hidden placeholder', doc: L + 'hide/',
  },
  {
    name: '#repeat', kind: 'function', category: C, sig: 'repeat(gap, justify)[body]',
    desc: 'Repeat content to fill the available space — leader dots, dashes, rules.',
    example: 'Chapter 1 #box(width: 1fr, repeat(gap: 2pt)[.]) 3\n\nName: #box(width: 1fr, repeat[\\_])',
    tags: 'dots leader fill dotfill', doc: L + 'repeat/',
  },
  {
    name: '#layout', kind: 'function', category: C, sig: 'layout(size => …)',
    desc: 'Gives access to the size of the containing region (`size.width`, `size.height`) to adapt content to it.',
    example: '#layout(size => [This area is #calc.round(size.width.pt()) pt wide.])',
    tags: 'container size width responsive', see: ['#measure'], doc: L + 'layout/',
  },
  {
    name: '#measure', kind: 'function', category: C, sig: 'measure(content, width, height)  — needs context',
    desc: 'Measure the size of content before placing it. Returns `(width:, height:)`. Must be used inside `context`.',
    example: '#context {\n  let size = measure([Hello, world])\n  [The text is #calc.round(size.width.pt(), digits: 1) pt wide.]\n}',
    tags: 'size width height dimensions settowidth', see: ['#context', '#layout'], doc: L + 'measure/',
  },
  {
    name: 'Lengths & units', kind: 'type', category: C, sig: '12pt  1.5cm  10mm  1in  2em  50%  1fr  2pt + 50%',
    desc: 'Absolute lengths (`pt`, `mm`, `cm`, `in`), relative to the font size (`em`), ratios (`%` of the container) and fractions (`fr` of the remaining space). Lengths and ratios add up to `relative` values.',
    methods: ['length.pt() / .mm() / .cm() / .inches() — convert to a number', 'length.abs / .em — the parts of a length', 'length.to-absolute() — resolve em (needs context)', 'relative.ratio / .length'],
    example: '#rect(width: 2cm) #rect(width: 4em) #rect(width: 20%) #rect(width: 50% - 1cm)\n#(1in).mm() mm per inch',
    tags: 'units size length em pt cm mm inch percent fraction ratio relative', see: ['#h / #v'], doc: L + 'length/',
  },
  {
    name: 'alignment', kind: 'type', category: C, sig: 'left center right start end  top horizon bottom',
    desc: 'Alignment values: horizontal ones combine with vertical ones with `+` (`right + bottom`). `start`/`end` follow the text direction.',
    methods: ['.x / .y — the horizontal / vertical part', '.axis() — "horizontal" or "vertical"', '.inv() — the opposite'],
    example: '#align(right + bottom, block(height: 30pt, width: 100%, stroke: 0.5pt)[corner])',
    tags: 'align center left right top bottom middle', see: ['#align'], doc: L + 'alignment/',
  },
  {
    name: 'angle / direction', kind: 'type', category: C, sig: '45deg  1.2rad  /  ltr rtl ttb btt',
    desc: 'Angles in degrees or radians, for rotation and gradients. Directions for `stack`, `grid` and text.',
    methods: ['angle.deg() / .rad()', 'direction.axis() / .start() / .end() / .inv()'],
    example: '#rotate(45deg)[↗] #calc.round((90deg).rad(), digits: 3) rad · #stack(dir: rtl, [A], [B], [C])',
    tags: 'degree radian rotation direction', doc: L + 'angle/',
  },
];
