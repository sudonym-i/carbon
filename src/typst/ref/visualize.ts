/** Visualize (typst.app/docs/reference/visualize). */
import type { RefEntry } from './types.ts';

const V = 'reference/visualize/';
const C = 'Visualize';

export const visualize: RefEntry[] = [
  {
    name: '#image', kind: 'function', category: C, sig: 'image(source, format, width, height, alt, fit, scaling, page)',
    desc: 'Embed a PNG, JPG, GIF, WebP, SVG or PDF page. Paths are relative to the note (or the vault root with a leading `/`). Wrap in `figure` for a caption and number.',
    params: ['source: str | bytes — a path, or the raw bytes', 'width / height: auto | relative — set one to keep the aspect ratio', 'fit: "cover" | "contain" | "stretch" = "cover"', 'alt: none | str — alternative text', 'scaling: auto | "smooth" | "pixelated"', 'page: int = 1 — page of a PDF', 'format: auto | "png" | "jpg" | "gif" | "svg" | "pdf" | "webp"'],
    notes: ['Drag an image into the editor to copy it into the vault and insert the call.'],
    example: '// #image("photo.jpg", width: 50%)\n#image(bytes("<svg xmlns=\\"http://www.w3.org/2000/svg\\" width=\\"60\\" height=\\"30\\"><rect width=\\"60\\" height=\\"30\\" rx=\\"6\\" fill=\\"teal\\"/></svg>"), width: 3cm)',
    tags: 'picture photo png jpg svg pdf graphic includegraphics img', see: ['#figure', 'Side-by-side figures'], doc: V + 'image/',
  },
  {
    name: '#rect / #square', kind: 'function', category: C, sig: 'rect(width, height, fill, stroke, radius, inset, outset)[body]  /  square(size, ..)',
    desc: 'Rectangles and squares, optionally containing content (which they then grow to fit).',
    params: ['width / height: auto | relative', 'fill: none | color | gradient | tiling', 'stroke: none | auto | stroke | dictionary — per side', 'radius: relative | dictionary — per corner: (top-left: 4pt)', 'inset: relative | dictionary = 5pt', 'size (square): auto | length'],
    example: '#rect(fill: aqua, radius: 4pt, inset: 6pt)[Inside] #square(size: 20pt, stroke: red) #rect(width: 40pt, height: 20pt, radius: (top-left: 10pt), fill: gradient.linear(red, blue))',
    tags: 'shape box rectangle square frame', doc: V + 'rect/',
  },
  {
    name: '#circle / #ellipse', kind: 'function', category: C, sig: 'circle(radius, width, height, fill, stroke, inset)[body]  /  ellipse(width, height, ..)',
    desc: 'Circles and ellipses, optionally with content.',
    example: '#circle(radius: 10pt, fill: green) #ellipse(width: 40pt, height: 20pt, stroke: blue) #circle(inset: 4pt, stroke: 0.5pt)[A]',
    tags: 'shape round oval dot', doc: V + 'circle/',
  },
  {
    name: '#line', kind: 'function', category: C, sig: 'line(start, end, length, angle, stroke)',
    desc: 'A straight line. `line(length: 100%)` is a horizontal rule; `start`/`end` are `(x, y)` points.',
    example: 'Above\n#line(length: 100%, stroke: 0.5pt)\n#line(start: (0pt, 0pt), end: (60pt, 15pt), stroke: 2pt + red)\n#line(length: 40pt, angle: -30deg)',
    tags: 'rule hr divider separator hrule', doc: V + 'line/',
  },
  {
    name: '#polygon', kind: 'function', category: C, sig: 'polygon(fill, stroke, fill-rule, ..vertices)  /  polygon.regular(size, vertices)',
    desc: 'A closed shape through the given points; `polygon.regular` draws a regular polygon.',
    example: '#polygon(fill: orange, (0pt, 20pt), (10pt, 0pt), (20pt, 20pt)) #polygon.regular(size: 24pt, vertices: 6, fill: teal)',
    tags: 'shape triangle hexagon star', see: ['#curve'], doc: V + 'polygon/',
  },
  {
    name: '#curve', kind: 'function', category: C, sig: 'curve(fill, stroke, fill-rule, ..components)',
    desc: 'Arbitrary paths with straight segments and Bézier curves: `curve.move`, `curve.line`, `curve.quad`, `curve.cubic`, `curve.close`. Points are absolute or `relative: true`.',
    example: '#curve(\n  stroke: 1pt + blue, fill: blue.lighten(80%),\n  curve.move((0pt, 30pt)),\n  curve.cubic((10pt, 0pt), (40pt, 0pt), (50pt, 30pt)),\n  curve.close(),\n)',
    tags: 'path bezier shape svg draw', see: ['@preview/cetz'], doc: V + 'curve/',
  },
  {
    name: 'Colors', kind: 'type', category: C, sig: 'rgb("#ff8800")  rgb(255, 136, 0)  luma(50%)  cmyk(..)  oklch(..)  hsl(..)',
    desc: 'Colors and named colors: `black gray silver white navy blue aqua teal eastern purple fuchsia maroon red orange yellow olive green lime`. Color spaces: `rgb`, `luma`, `cmyk`, `oklab`, `oklch`, `color.linear-rgb`, `color.hsl`, `color.hsv`.',
    methods: ['.lighten(30%) / .darken(30%)', '.saturate(..) / .desaturate(..)', '.transparentize(50%) / .opacify(..)', '.negate() / .rotate(90deg)', 'color.mix(red, blue) — or ((red, 30%), (blue, 70%))', '.to-hex() / .components() / .space()', 'color.map.viridis / .turbo / .magma / .rainbow … — colormaps for gradients'],
    example: '#for c in (rgb("#d97757"), blue.darken(30%), luma(50%), color.mix(red, yellow), teal.transparentize(50%), oklch(70%, 0.15, 150deg)) {\n  box(width: 18pt, height: 12pt, fill: c)\n}',
    tags: 'color colour hex rgb palette cmyk transparent opacity xcolor named', see: ['Gradients', 'Strokes'], doc: V + 'color/',
  },
  {
    name: 'Strokes', kind: 'type', category: C, sig: '1pt  red  1pt + red  (paint, thickness, cap, join, dash, miter-limit)',
    desc: 'Lines and borders. A length, a color, both added, or a dictionary for full control.',
    params: ['paint: color | gradient | tiling', 'thickness: length', 'cap: "butt" | "round" | "square"', 'join: "miter" | "round" | "bevel"', 'dash: "solid" | "dotted" | "densely-dotted" | "loosely-dotted" | "dashed" | "densely-dashed" | "loosely-dashed" | "dash-dotted" | array of lengths'],
    example: '#rect(stroke: (paint: blue, thickness: 1.5pt, dash: "dashed"))[Dashed]\n#line(length: 60pt, stroke: (thickness: 3pt, cap: "round", dash: "dotted"))\n#rect(stroke: (bottom: 2pt + red, rest: 0.5pt))[Sides]',
    tags: 'border outline dash thickness dotted dashed line style', doc: V + 'stroke/',
  },
  {
    name: 'Gradients', kind: 'type', category: C, sig: 'gradient.linear(..stops, angle, dir)  gradient.radial(..)  gradient.conic(..)',
    desc: 'Linear, radial and conic gradients usable anywhere a fill or paint is accepted — even for text. Stops are colors or `(color, 50%)` pairs.',
    methods: ['.sharp(steps) — hard bands', '.repeat(n, mirror: true)', '.sample(t) — the color at a position'],
    example: '#rect(width: 100%, height: 16pt, fill: gradient.linear(..color.map.viridis))\n#circle(radius: 14pt, fill: gradient.radial(white, blue))\n#text(fill: gradient.linear(red, blue), weight: "bold")[Gradient text]',
    tags: 'gradient fill color ramp shading', see: ['Colors'], doc: V + 'gradient/',
  },
  {
    name: '#tiling', kind: 'function', category: C, sig: 'tiling(size, spacing, relative)[body]',
    desc: 'A repeating pattern used as a fill or stroke paint (called `pattern` before Typst 0.13).',
    example: '#let dots = tiling(size: (8pt, 8pt), circle(radius: 1.5pt, fill: gray))\n#rect(width: 100%, height: 30pt, fill: dots)',
    tags: 'pattern hatch texture fill tile', doc: V + 'tiling/',
  },
];
