/**
 * Built-in document templates for page preview and PDF export.
 *
 * A Typst template is just a function that takes the document's content and
 * wraps it in set / show rules (`#show: template`). Each one here only uses
 * fonts bundled with typst.ts (Libertinus Serif, New Computer Modern, DejaVu
 * Sans Mono) so it renders the same everywhere. `carbon-note` (the note's
 * name) is defined before the template runs, for running headers.
 *
 * Templates come before the folder's Typst settings and the note's own rules,
 * so both still override them.
 */

export interface Template {
  id: string;
  name: string;
  desc: string;
  /** Typst that defines and applies the template; empty for none. */
  code: string;
}

export const templates: Template[] = [
  {
    id: 'plain',
    name: 'Plain',
    desc: 'Typst defaults plus your folder settings.',
    code: '',
  },
  {
    id: 'article',
    name: 'Article',
    desc: 'A4, Computer Modern, numbered sections, justified.',
    code: `#let carbon-template(doc) = {
  set page(paper: "a4", margin: (x: 2.5cm, y: 2.8cm), numbering: "1")
  set text(font: "New Computer Modern", size: 11pt)
  set par(justify: true, leading: 0.62em, spacing: 0.9em, first-line-indent: 1.2em)
  set heading(numbering: "1.1")
  show heading: set block(above: 1.6em, below: 0.9em)
  show heading.where(level: 1): set text(size: 13pt)
  set math.equation(numbering: "(1)")
  doc
}
#show: carbon-template`,
  },
  {
    id: 'report',
    name: 'Report',
    desc: 'Running header, large ruled chapters, page x of y.',
    code: `#let carbon-template(doc) = {
  set page(
    paper: "a4",
    margin: (x: 2.4cm, top: 3cm, bottom: 2.6cm),
    header: context if counter(page).get().first() > 1 [
      #set text(size: 8.5pt, fill: luma(110))
      #smallcaps(carbon-note) #h(1fr) #counter(page).display("1 / 1", both: true)
      #v(-0.5em) #line(length: 100%, stroke: 0.4pt + luma(180))
    ],
  )
  set text(font: "Libertinus Serif", size: 11.5pt)
  set par(justify: true, leading: 0.68em, spacing: 1.1em)
  set heading(numbering: "1.1")
  show heading.where(level: 1): it => {
    v(1.2em)
    block(width: 100%, below: 1.2em)[
      #set text(size: 20pt, weight: "regular")
      #if it.numbering != none [#text(fill: rgb("#b43f4b"), counter(heading).display()) #h(0.4em)]
      #it.body
      #v(-0.35em) #line(length: 100%, stroke: 0.6pt)
    ]
  }
  show heading.where(level: 2): set text(size: 13pt)
  doc
}
#show: carbon-template`,
  },
  {
    id: 'paper',
    name: 'Two-column paper',
    desc: 'US Letter, two columns, compact academic style.',
    code: `#let carbon-template(doc) = {
  set page(paper: "us-letter", margin: (x: 1.8cm, y: 2.2cm), columns: 2, numbering: "1")
  set columns(gutter: 0.8cm)
  set text(font: "New Computer Modern", size: 10pt)
  set par(justify: true, leading: 0.55em, spacing: 0.75em, first-line-indent: 1em)
  set heading(numbering: "I.A.")
  show heading: set text(size: 10pt, weight: "regular")
  show heading.where(level: 1): it => block(above: 1.4em, below: 0.8em, width: 100%, align(center, smallcaps(it)))
  show heading.where(level: 2): it => block(above: 1.1em, below: 0.6em, emph(it))
  set math.equation(numbering: "(1)")
  set figure(placement: auto)
  doc
}
#show: carbon-template`,
  },
  {
    id: 'compact',
    name: 'Compact notes',
    desc: 'A5, small type, tight spacing — for printing notes.',
    code: `#let carbon-template(doc) = {
  set page(
    paper: "a5",
    margin: (x: 1.4cm, y: 1.6cm),
    footer: context [
      #set text(size: 7.5pt, fill: luma(120))
      #carbon-note #h(1fr) #counter(page).display()
    ],
  )
  set text(font: "Libertinus Serif", size: 9.5pt)
  set par(leading: 0.55em, spacing: 0.8em)
  show heading: set block(above: 1.1em, below: 0.6em)
  show heading.where(level: 1): set text(size: 13pt)
  show heading.where(level: 2): set text(size: 11pt)
  set list(indent: 0.4em)
  set enum(indent: 0.4em)
  doc
}
#show: carbon-template`,
  },
  {
    id: 'slides',
    name: 'Slides',
    desc: '16:9, large type; each top-level heading starts a slide.',
    code: `#let carbon-template(doc) = {
  set page(
    paper: "presentation-16-9",
    margin: (x: 2.2cm, top: 1.8cm, bottom: 1.6cm),
    footer: context [
      #set text(size: 11pt, fill: luma(130))
      #carbon-note #h(1fr) #counter(page).display()
    ],
  )
  set text(font: "Libertinus Serif", size: 22pt)
  set par(leading: 0.6em, spacing: 0.9em)
  show heading.where(level: 1): it => {
    pagebreak(weak: true)
    block(below: 0.8em)[
      #set text(size: 32pt)
      #it.body
      #v(-0.4em) #line(length: 3cm, stroke: 2.5pt + rgb("#b43f4b"))
    ]
  }
  show heading.where(level: 2): set text(size: 24pt, fill: luma(70))
  doc
}
#show: carbon-template`,
  },
  {
    id: 'manuscript',
    name: 'Manuscript',
    desc: 'Typewriter face, double spaced, generous margins.',
    code: `#let carbon-template(doc) = {
  set page(
    paper: "us-letter",
    margin: 1in,
    header: context [
      #set text(size: 10pt)
      #h(1fr) #carbon-note / #counter(page).display()
    ],
  )
  set text(font: "DejaVu Sans Mono", size: 10.5pt)
  set par(leading: 1.3em, spacing: 1.3em, first-line-indent: 2em)
  show heading: set text(size: 10.5pt, weight: "bold")
  show heading: set block(above: 2em, below: 1.3em)
  show heading.where(level: 1): it => align(center, upper(it))
  doc
}
#show: carbon-template`,
  },
];

export const templateById = (id: string) => templates.find((t) => t.id === id) ?? templates[0];

const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** The Typst that sets up `template` for a note named `note`. */
export function templatePreamble(template: Template, note: string): string {
  return template.code ? `#let carbon-note = ${quote(note)}\n${template.code}` : '';
}
