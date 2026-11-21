/**
 * Packages from Typst Universe (https://typst.app/universe): how to import
 * them, and a curated list of the most useful ones. Versions are the newest
 * that support the bundled compiler (Typst 0.14); every example is compiled
 * by `pnpm check:typst`, which downloads the packages.
 */
import type { RefEntry } from './types.ts';

const U = 'https://typst.app/universe/package/';
const C = 'Packages';

/** A package entry; `group` becomes part of the tags and the description prefix. */
function pkg(name: string, version: string, group: string, desc: string, example: string, extra: Partial<RefEntry> = {}): RefEntry {
  return {
    name: `@preview/${name}`,
    kind: 'package',
    category: C,
    sig: `#import "@preview/${name}:${version}"`,
    desc,
    example,
    doc: U + name,
    ...extra,
    tags: `${group} package library universe ${name} ${extra.tags ?? ''}`,
  };
}

const howto: RefEntry[] = [
  {
    name: 'Using packages',
    kind: 'package',
    category: C,
    sig: '#import "@preview/name:1.2.3": item, other  /  : *  /  as alias',
    desc: 'Packages from Typst Universe are imported by name **and exact version**. Carbon downloads a package the first time a note uses it and keeps it, so it works offline afterwards. Import specific names, everything (`*`), or the module itself (`#import "@preview/cetz:0.5.2"` then `cetz.canvas(..)`).',
    notes: [
      'The version is required: `@preview/cetz` alone is an error. Find the newest one on typst.app/universe.',
      'Put imports at the top of the note; they apply to the whole file.',
      'Packages can depend on other packages — those are downloaded automatically too.',
      'Only `@preview` packages are supported; `@local` packages need the Typst CLI.',
    ],
    example: '#import "@preview/oxifmt:1.0.0": strfmt\n#strfmt("{} has {} apples", "Ada", 12)',
    tags: 'import package library universe install usepackage plugin dependency version download',
    see: ['#import / #include', 'Choosing a package', 'Package templates'],
    doc: 'reference/scripting/#packages',
  },
  {
    name: 'Choosing a package',
    kind: 'package',
    category: C,
    sig: 'drawing · plots · diagrams · math · theorems · code · boxes · tables · slides · templates',
    desc: 'A quick map of the packages below. **Drawing**: `cetz` (like TikZ). **Plots**: `lilaq`, `cetz-plot`. **Diagrams**: `fletcher` (arrows / commutative), `mmdr` (Mermaid), `diagraph` (Graphviz), `chronos` (sequence), `timeliney` (Gantt). **Math & science**: `physica`, `unify`, `zero`, `equate`, `mitex` (LaTeX), `typsium` (chemistry), `quill` (quantum). **Theorems**: `theorion`, `great-theorems`. **Code**: `codly`, `zebraw`, `lovelace`, `algorithmic`. **Boxes**: `showybox`, `gentle-clues`, `note-me`. **Tables**: `tablem`. **Document tools**: `hydra`, `glossarium`, `acrostiche`, `subpar`, `i-figured`, `marginalia`, `dashy-todo`, `wordometer`, `cmarker`, `outrageous`, `numbly`, `droplet`, `cheq`, `tiaoma`. **Slides**: `touying`, `polylux`, `typslides`. **Templates**: `charged-ieee`, `arkheion`, `clean-math-paper`, `ilm`, `modern-cv`, `basic-resume`.',
    example: '#import "@preview/gentle-clues:1.3.3": tip\n#tip(title: "Search")[Type a task like _plot_, _diagram_ or _slides_ in the lookup to find a package.]',
    tags: 'which package recommend best list popular tikz pgfplots beamer siunitx amsthm listings minted tcolorbox glossaries',
    see: ['Using packages'],
    doc: 'https://typst.app/universe/',
  },
  {
    name: 'Package templates',
    kind: 'package',
    category: C,
    sig: '#import "@preview/tpl:1.0.0": conf  /  #show: conf.with(title: [..])',
    desc: 'Template packages export a function you apply to the whole note with an "everything" show rule. Arguments set the title, authors and so on. Put it right after the import, before any content.',
    notes: ['A template sets its own page size and fonts; the Carbon page preview and PDF export show the result.'],
    example: '#import "@preview/arkheion:0.1.2": arkheion\n#show: arkheion.with(\n  title: "A Short Paper",\n  authors: ((name: "Ada Lovelace", email: "ada@example.com", affiliation: "Analytical Society"),),\n  abstract: [We describe an engine.],\n  date: "1843",\n)\n= Introduction\nText.',
    preview: false,
    tags: 'template paper thesis article class documentclass',
    see: ['#show: template', 'Make a template'],
    doc: 'https://typst.app/universe/search/?kind=templates',
  },
];

const list: RefEntry[] = [
  // ---- drawing & plots
  pkg('cetz', '0.5.2', 'drawing', 'Drawing with a canvas API inspired by TikZ: lines, shapes, arcs, marks, anchors, transformations, trees.', '#import "@preview/cetz:0.5.2"\n#cetz.canvas({\n  import cetz.draw: *\n  circle((0, 0), radius: 1, fill: aqua.lighten(60%))\n  line((0, 0), (1, 1), mark: (end: ">"))\n  rect((1.5, -0.5), (3, 0.5))\n  content((2.25, 0), [Box])\n})', { tags: 'tikz draw canvas graphics vector figure picture shapes', see: ['@preview/cetz-plot', '@preview/fletcher'] }),
  pkg('cetz-plot', '0.1.4', 'plots charts', 'Line plots, bar charts and pie charts on a CeTZ canvas (like pgfplots).', '#import "@preview/cetz:0.5.2"\n#import "@preview/cetz-plot:0.1.4": plot\n#cetz.canvas({\n  plot.plot(size: (5, 3), x-tick-step: 1, y-tick-step: 2, {\n    plot.add(domain: (0, 4), x => x * x / 2)\n  })\n})', { tags: 'pgfplots graph function chart axis' }),
  pkg('lilaq', '0.6.0', 'plots charts', 'Scientific data visualization: line, scatter, bar, error bars, colormesh, contour — with a clean, matplotlib-like API.', '#import "@preview/lilaq:0.6.0" as lq\n#lq.diagram(\n  width: 6cm, height: 3.5cm,\n  lq.plot((1, 2, 3, 4), (1, 4, 2, 5), mark: "o", label: [data]),\n  lq.bar((1, 2, 3, 4), (0.5, 1, 1.5, 1)),\n)', { tags: 'matplotlib plot graph scatter bar chart data visualization' }),
  pkg('fletcher', '0.5.8', 'diagrams', 'Diagrams of nodes and arrows: flowcharts, state machines, commutative diagrams. Arrows can be written inside math.', '#import "@preview/fletcher:0.5.8" as fletcher: diagram, node, edge\n#diagram(\n  node((0, 0), [Start], shape: rect),\n  edge("-|>"),\n  node((1, 0), [Work]),\n  edge("-|>", [done]),\n  node((2, 0), [End], shape: circle),\n)', { tags: 'flowchart commutative diagram arrows nodes tikz-cd state machine graph' }),
  pkg('mmdr', '0.2.2', 'diagrams', 'Render Mermaid diagrams (flowcharts, sequence, class, state…) from Mermaid source text.', '#import "@preview/mmdr:0.2.2": mermaid\n#mermaid("graph LR; A[Idea] --> B[Draft]; B --> C[Note];")', { tags: 'mermaid flowchart sequence class diagram markdown' }),
  pkg('diagraph', '0.3.8', 'diagrams', 'Graphviz (DOT language) graphs, with math labels.', '#import "@preview/diagraph:0.3.8": raw-render\n#raw-render(```dot\ndigraph { rankdir=LR; a -> b -> c; a -> c }\n```)', { tags: 'graphviz dot graph tree network' }),
  pkg('chronos', '0.3.0', 'diagrams', 'UML-style sequence diagrams.', '#import "@preview/chronos:0.3.0"\n#chronos.diagram({\n  import chronos: *\n  _par("Alice")\n  _par("Bob")\n  _seq("Alice", "Bob", comment: "Hello")\n  _seq("Bob", "Alice", comment: "Hi", dashed: true)\n})', { tags: 'sequence uml diagram messages' }),
  pkg('timeliney', '0.4.0', 'diagrams', 'Gantt charts and project timelines.', '#import "@preview/timeliney:0.4.0"\n#timeliney.timeline(show-grid: true, {\n  import timeliney: *\n  headerline(group(..range(4).map(n => strong("Q" + str(n + 1)))))\n  taskgroup(title: [*Plan*], {\n    task("Research", (0, 2), style: (stroke: 2pt + gray))\n    task("Write", (1, 4), style: (stroke: 2pt + gray))\n  })\n  milestone(at: 2, style: (stroke: (dash: "dashed")), align(center)[*Draft*])\n})', { tags: 'gantt timeline schedule project plan' }),
  pkg('quill', '0.8.0', 'science', 'Quantum circuit diagrams.', '#import "@preview/quill:0.8.0": *\n#quantum-circuit(\n  lstick($|0〉$), $H$, ctrl(1), 1, [\\ ],\n  lstick($|0〉$), 1, targ(), 1,\n)', { tags: 'quantum circuit qubit physics' }),
  pkg('alchemist', '0.2.0', 'science', 'Skeletal formulas of molecules (like chemfig), built on CeTZ.', '#import "@preview/alchemist:0.2.0": *\n#skeletize({\n  fragment("H_3C")\n  single()\n  fragment("CH_2")\n  single(angle: 1)\n  fragment("OH")\n})', { tags: 'chemistry molecule chemfig skeletal structure' }),

  // ---- math & science
  pkg('physica', '0.9.8', 'math science', 'Math shorthands for science: derivatives (`dv`, `pdv`), vectors, bra-ket, tensors, matrices, `grad`/`div`/`curl`.', '#import "@preview/physica:0.9.8": *\n$ dv(f, x), quad pdv(f, x, y), quad grad f, quad bra(psi) ket(phi), quad tensor(T, -mu, +nu) $', { tags: 'derivative partial physics braket vector calculus' }),
  pkg('unify', '0.8.1', 'math science units', 'Numbers with uncertainties and SI units, like LaTeX siunitx: `num`, `qty`, `numrange`, `qtyrange`.', '#import "@preview/unify:0.8.1": num, qty, qtyrange\n$ num("1.32865+-0.5e-6"), quad qty("9.81", "m/s^2"), quad qtyrange("1e3", "2e3", "Hz") $', { tags: 'siunitx units si number quantity physics' }),
  pkg('zero', '0.7.1', 'math science units', 'Precise number formatting with uncertainties, digit grouping and table column alignment; units via `zi`.', '#import "@preview/zero:0.7.1": num, zi\n#num[1.23456e-10], #num("12345.678") and #zi.m-s[3e8]', { tags: 'siunitx number format units alignment decimal' }),
  pkg('equate', '0.3.3', 'math', 'Better equations: number individual lines of a multi-line equation, sub-numbering (1a, 1b), label lines with `#<label>`.', '#import "@preview/equate:0.3.3": equate\n#show: equate.with(breakable: true, sub-numbering: true)\n#set math.equation(numbering: "(1.1)")\n$ a &= b + c #<first> \\\n  &= d $\nLine @first.', { tags: 'equation numbering align subequations line numbers' }),
  pkg('mitex', '0.2.7', 'math latex', 'Write LaTeX math (and some text mode) and have it converted to Typst — handy when pasting formulas.', '#import "@preview/mitex:0.2.7": mitex, mi\n#mitex(`\\frac{1}{\\sqrt{2\\pi}} \\int_{-\\infty}^{\\infty} e^{-x^2/2}\\, dx = 1`)\nInline: #mi(`\\alpha^2 + \\beta^2`)', { tags: 'latex tex convert paste math formula' }),
  pkg('typsium', '0.3.2', 'science', 'Chemical formulas and reactions, like mhchem: `ce("2H2 + O2 -> 2H2O")`.', '#import "@preview/typsium:0.3.2": ce\n#ce("2H2 + O2 -> 2H2O") and #ce("[Cu(H2O)4]^2+")', { tags: 'chemistry mhchem formula reaction' }),

  // ---- theorems
  pkg('theorion', '0.6.0', 'theorems', 'Theorem, lemma, definition, proof… environments with numbering and several looks (`cosmos.fancy`, `cosmos.rainbow`, `cosmos.clouds`).', '#import "@preview/theorion:0.6.0": *\n#import cosmos.fancy: *\n#show: show-theorion\n#theorem(title: "Euclid")[There are infinitely many primes.] <thm:euclid>\n#proof[Suppose not…]\nBy @thm:euclid.', { tags: 'theorem lemma proof definition amsthm corollary environment math' }),
  pkg('great-theorems', '0.1.2', 'theorems', 'Minimal, configurable theorem blocks (`mathblock`) and `proofblock`.', '#import "@preview/great-theorems:0.1.2": *\n#show: great-theorems-init\n#let theorem = mathblock(blocktitle: "Theorem")\n#let proof = proofblock()\n#theorem[$1 + 1 = 2$.]\n#proof[Obvious.]', { tags: 'theorem proof lemma amsthm environment' }),

  // ---- code
  pkg('codly', '1.3.0', 'code', 'Beautiful code blocks: line numbers, language icons, highlighted ranges, annotations. Pair with `codly-languages` for icons.', '#import "@preview/codly:1.3.0": *\n#import "@preview/codly-languages:0.1.10": *\n#show: codly-init\n#codly(languages: codly-languages)\n```rust\nfn main() {\n    println!("Hello");\n}\n```', { tags: 'code listing line numbers syntax highlight minted listings' }),
  pkg('zebraw', '0.6.3', 'code', 'Lightweight code blocks with line numbers, striped lines, highlighted lines and comments.', '#import "@preview/zebraw:0.6.3": *\n#show: zebraw\n#zebraw(highlight-lines: (2,),\n```python\ndef add(a, b):\n    return a + b\n```)', { tags: 'code listing line numbers highlight striped' }),
  pkg('lovelace', '0.3.1', 'code algorithms', 'Pseudocode written as a numbered list, with indentation guides.', '#import "@preview/lovelace:0.3.1": *\n#pseudocode-list[\n  + *while* not done\n    + do work\n    + *if* tired *then*\n      + rest\n    + *end*\n  + *end*\n]', { tags: 'pseudocode algorithm algorithm2e' }),
  pkg('algorithmic', '1.0.7', 'code algorithms', 'Pseudocode in the style of LaTeX algorithmicx: `Procedure`, `If`, `While`, `Return`, numbered lines.', '#import "@preview/algorithmic:1.0.7"\n#import algorithmic: style-algorithm, algorithm-figure\n#show: style-algorithm\n#algorithm-figure("Max", {\n  import algorithmic: *\n  Procedure("Max", ("A",), {\n    Assign[$m$][$A_1$]\n    For($i = 2, ..., n$, {\n      If($A_i > m$, { Assign[$m$][$A_i$] })\n    })\n    Return[$m$]\n  })\n})', { tags: 'pseudocode algorithm algorithmicx algpseudocode' }),

  // ---- boxes
  pkg('showybox', '2.0.4', 'boxes', 'Highly customizable colored boxes with titles, footers and shadows (like tcolorbox).', '#import "@preview/showybox:2.0.4": showybox\n#showybox(\n  title: "Important",\n  frame: (border-color: blue, title-color: blue.lighten(30%), body-color: blue.lighten(90%)),\n)[Boxes can have a title, a body and a footer.]', { tags: 'tcolorbox box callout frame colored' }),
  pkg('gentle-clues', '1.3.3', 'boxes', 'Ready-made admonitions: `info`, `tip`, `warning`, `error`, `success`, `question`, `example`, `quote`, `task`, `abstract`, `idea`…', '#import "@preview/gentle-clues:1.3.3": *\n#info[Something to know.]\n#warning(title: "Careful")[This is hot.]', { tags: 'admonition callout note warning tip box alert' }),
  pkg('note-me', '0.6.0', 'boxes', 'GitHub-style alerts: `note`, `tip`, `important`, `warning`, `caution`.', '#import "@preview/note-me:0.6.0": *\n#note[Useful information.]\n#caution[Negative consequences.]', { tags: 'github alert admonition callout note' }),

  // ---- tables
  pkg('tablem', '0.3.0', 'tables', 'Write tables in Markdown pipe syntax; `three-line-table` makes booktabs-style tables.', '#import "@preview/tablem:0.3.0": tablem, three-line-table\n#three-line-table[\n  | *Name* | *Score* |\n  | :----: | :-----: |\n  | Ada    | 10      |\n  | Alan   | 9       |\n]', { tags: 'markdown table booktabs three line pipe' }),

  // ---- document tools
  pkg('hydra', '0.6.3', 'document', 'Running headers: shows the current chapter or section in the page header.', '#import "@preview/hydra:0.6.3": hydra\n#set page(height: 6cm, header: context align(right, emph(hydra(1))))\n#set heading(numbering: "1.")\n= Introduction\n#lorem(30)\n= Methods\n#lorem(40)', { tags: 'header running head chapter title fancyhdr' }),
  pkg('glossarium', '0.5.10', 'document', 'Glossaries: define terms once, reference with `gls`/`glspl` (first use is expanded), print a glossary with page back-references.', '#import "@preview/glossarium:0.5.10": make-glossary, register-glossary, print-glossary, gls\n#show: make-glossary\n#let entries = ((key: "cpu", short: "CPU", long: "Central Processing Unit"),)\n#register-glossary(entries)\nThe #gls("cpu") computes. The #gls("cpu") again.\n#print-glossary(entries)', { tags: 'glossary acronym abbreviation glossaries index' }),
  pkg('acrostiche', '0.7.0', 'document', 'Acronyms: expanded on first use, plurals, and a printed index of acronyms.', '#import "@preview/acrostiche:0.7.0": *\n#init-acronyms(("NN": ("Neural Network", "Neural Networks")))\nA #acr("NN"). Another #acr("NN"). Many #acrpl("NN").', { tags: 'acronym abbreviation glossary' }),
  pkg('subpar', '0.2.2', 'figures', 'Sub-figures (a), (b)… in a grid, each referenceable, under one shared caption.', '#import "@preview/subpar:0.2.2"\n#subpar.grid(\n  figure(rect(width: 100%, height: 30pt, fill: aqua), caption: [Left]), <a>,\n  figure(rect(width: 100%, height: 30pt, fill: teal), caption: [Right]), <b>,\n  columns: (1fr, 1fr),\n  caption: [Two panels.],\n  label: <both>,\n)\nSee @a and @both.', { tags: 'subfigure subcaption panels figure grid side by side' }),
  pkg('i-figured', '0.2.4', 'figures', 'Number figures, tables and equations per section: Figure 2.3, (1.4).', '#import "@preview/i-figured:0.2.4"\n#set heading(numbering: "1.")\n#show heading: i-figured.reset-counters\n#show figure: i-figured.show-figure\n= Intro\n#figure(rect(), caption: [First]) <one>\nSee @fig:one.', { tags: 'figure numbering per chapter section equation numbering' }),
  pkg('marginalia', '0.3.1', 'document', 'Margin notes and margin figures, Tufte-style, with smart positioning; `wideblock` spans into the margin.', '#import "@preview/marginalia:0.3.1" as marginalia: note\n#show: marginalia.setup.with(outer: (far: 5mm, width: 25mm, sep: 5mm))\nMain text.#note[A margin note.] More text follows here.', { tags: 'margin note sidenote tufte marginpar' }),
  pkg('dashy-todo', '0.1.3', 'document', 'TODO notes in the margin, connected to the text by a dashed line, with an outline of all TODOs.', '#set page(margin: (x: 3cm))\n#import "@preview/dashy-todo:0.1.3": todo\nA claim that needs a source. #todo[Find a citation]', { tags: 'todo fixme margin note review draft' }),
  pkg('wordometer', '0.1.6', 'document', 'Word and character counts for the document or parts of it.', '#import "@preview/wordometer:0.1.6": word-count, total-words\n#show: word-count\nThis document has #total-words words.', { tags: 'word count statistics characters length' }),
  pkg('cmarker', '0.1.8', 'document', 'Render Markdown (CommonMark) inside Typst — from a string or a `.md` file in the vault.', '#import "@preview/cmarker:0.1.8"\n#cmarker.render("# Hello\\n\\nSome *Markdown* with a [link](https://typst.app).\\n\\n- one\\n- two")', { tags: 'markdown commonmark md convert import' }),
  pkg('outrageous', '0.4.1', 'document', 'Easier styling of table-of-contents entries (bold chapters, fills, spacing).', '#import "@preview/outrageous:0.4.1"\n#show outline.entry: outrageous.show-entry\n#outline()\n= Chapter\n== Section', { tags: 'outline table of contents toc style' }),
  pkg('numbly', '0.1.0', 'document', 'Different numbering formats per heading level with a simple pattern syntax.', '#import "@preview/numbly:0.1.0": numbly\n#set heading(numbering: numbly("Chapter {1:I}.", "{1}.{2}", "{3:a})"))\n= Start\n== Section\n=== Detail', { tags: 'heading numbering levels format chapter' }),
  pkg('droplet', '0.3.1', 'document', 'Drop caps (a large first letter spanning several lines).', '#import "@preview/droplet:0.3.1": dropcap\n#dropcap(height: 2, gap: 4pt)[Once upon a time, #lorem(25)]', { tags: 'drop cap initial lettrine first letter' }),
  pkg('cheq', '0.3.1', 'document', 'Markdown-style checklists: `- [ ]`, `- [x]`, `- [-]` render as checkboxes.', '#import "@preview/cheq:0.3.1": checklist\n#show: checklist\n- [ ] To do\n- [x] Done\n- [-] Cancelled', { tags: 'checklist checkbox todo task list' }),
  pkg('tiaoma', '0.4.0', 'document', 'QR codes and barcodes (EAN, Code 128, Data Matrix, …).', '#import "@preview/tiaoma:0.4.0"\n#tiaoma.qrcode("https://typst.app", width: 2cm)', { tags: 'qr code barcode ean datamatrix' }),
  pkg('oxifmt', '1.0.0', 'scripting', 'Rust-like string formatting: `strfmt("{:.2}", x)`, padding, alignment, thousands separators.', '#import "@preview/oxifmt:1.0.0": strfmt\n#strfmt("{:.3} | {:>8} | {:08.2}", calc.pi, "right", 3.14159)', { tags: 'format string printf sprintf number padding' }),

  // ---- slides
  pkg('touying', '0.7.4', 'slides', 'Presentations with themes (simple, metropolis, university, dewdrop, aqua…), animations (`#pause`, `#meanwhile`) and speaker notes. Headings become slides.', '#import "@preview/touying:0.7.4": *\n#import themes.simple: *\n#show: simple-theme.with(aspect-ratio: "16-9")\n= Title\n== First slide\nHello, Touying!\n#pause\nHello, Typst!', { preview: false, tags: 'slides presentation beamer powerpoint keynote deck' }),
  pkg('polylux', '0.4.0', 'slides', 'Minimal, flexible slides: `#slide[...]`, `#show: later`, `#uncover`, `#only`.', '#import "@preview/polylux:0.4.0": *\n#set page(paper: "presentation-16-9")\n#set text(size: 25pt)\n#slide[\n  = Minimal slides\n  Step one\n  #show: later\n  Step two\n]', { preview: false, tags: 'slides presentation beamer deck' }),
  pkg('typslides', '1.4.0', 'slides', 'Minimalistic slides with color themes and front/title slides.', '#import "@preview/typslides:1.4.0": *\n#show: typslides.with(ratio: "16-9", theme: "bluey")\n#front-slide(title: "My talk", subtitle: [A subtitle], authors: "Ada")\n#slide(title: "First")[Content]', { preview: false, tags: 'slides presentation deck' }),

  // ---- templates
  pkg('charged-ieee', '0.1.4', 'templates', 'IEEE conference paper template (two columns, abstract, index terms).', '#import "@preview/charged-ieee:0.1.4": ieee\n#show: ieee.with(\n  title: [A Paper Title],\n  abstract: [An abstract.],\n  authors: ((name: "Ada Lovelace", organization: [Analytical Society], email: "ada@example.com"),),\n  index-terms: ("Typst", "Typesetting"),\n)\n= Introduction\n#lorem(40)', { preview: false, tags: 'ieee paper conference journal two column article' }),
  pkg('clean-math-paper', '0.2.8', 'templates', 'A clean template for mathematical papers with theorem blocks.', '#import "@preview/clean-math-paper:0.2.8": template\n#show: template.with(\n  title: "On Numbers",\n  authors: ((name: "Ada Lovelace", affiliation-id: 1),),\n  affiliations: ((id: 1, name: "Analytical Society"),),\n  date: datetime.today().display(),\n  abstract: [A short abstract.],\n  keywords: ("numbers",),\n)\n= Introduction\nText.', { preview: false, tags: 'math paper article amsart template' }),
  pkg('ilm', '2.1.1', 'templates', 'Minimal template for non-fiction: class notes, reports, books — title page, table of contents, chapters.', '#import "@preview/ilm:2.1.1": *\n#show: ilm.with(title: [My Notes], authors: "Ada", table-of-contents: none)\n= Chapter\nText.', { preview: false, tags: 'book report notes thesis non-fiction template' }),
  pkg('modern-cv', '0.10.0', 'templates', 'Résumé / CV template in the style of Awesome-CV.', '#import "@preview/modern-cv:0.10.0": *\n#show: resume.with(\n  author: (firstname: "Ada", lastname: "Lovelace", email: "ada@example.com", positions: ("Mathematician",)),\n  profile-picture: none,\n  date: "2025",\n)\n= Experience\n#resume-entry(title: "Analyst", location: "London", date: "1843", description: "Analytical Engine")', { preview: false, tags: 'cv resume curriculum vitae job application' }),
  pkg('basic-resume', '0.2.10', 'templates', 'Simple, ATS-friendly résumé template.', '#import "@preview/basic-resume:0.2.10": *\n#show: resume.with(author: "Ada Lovelace", email: "ada@example.com")\n== Education\n#edu(institution: "Self-taught", location: "London", dates: dates-helper(start-date: "1830", end-date: "1843"), degree: "Mathematics")', { preview: false, tags: 'cv resume job application ats' }),
];

export const universe: RefEntry[] = [...howto, ...list];
