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
  show heading: set block(above: 1.4em, below: 0.9em)
  show heading.where(level: 1): it => block(above: 1.6em, below: 1em, width: 100%, align(center, smallcaps(it)))
  show heading.where(level: 2): it => block(above: 1.4em, below: 0.9em, emph(it))
  set math.equation(numbering: "(1)")
  set figure(placement: auto)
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
  show heading: set block(above: 1.3em, below: 0.9em)
  show heading.where(level: 2): set text(size: 24pt, fill: luma(70))
  doc
}
#show: carbon-template`,
  },
  {
    id: 'poster',
    name: 'Poster',
    desc: 'A1, three columns, very large type; the note name is the title.',
    code: `#let carbon-template(doc) = {
  set page(
    paper: "a1",
    columns: 3,
    margin: (x: 3cm, top: 14.5cm, bottom: 3cm),
    header-ascent: 2.5cm,
    header: context if counter(page).get().first() == 1 {
      set text(font: "Libertinus Serif")
      block(width: 100%, height: 9cm, fill: rgb("#b43f4b"), inset: (x: 2.5cm), radius: 6pt, align(horizon, text(size: 88pt, fill: white, carbon-note)))
    },
  )
  set columns(gutter: 2.2cm)
  set text(font: "Libertinus Serif", size: 30pt)
  set par(justify: true, leading: 0.6em, spacing: 1em)
  show heading.where(level: 1): it => block(width: 100%, above: 1.4em, below: 0.8em)[
    #set text(size: 52pt, weight: "regular")
    #it.body
    #v(-0.4em) #line(length: 100%, stroke: 3pt + rgb("#b43f4b"))
  ]
  show heading: set block(above: 1.3em, below: 1.1em)
  show heading.where(level: 2): set text(size: 38pt)
  show heading.where(level: 2): set block(above: 1.2em, below: 0.8em)
  set figure(gap: 0.8em)
  doc
}
#show: carbon-template`,
  },
  {
    id: 'book',
    name: 'Book',
    desc: 'A5 with mirrored margins; contents page, chapters on odd pages.',
    code: `#let carbon-template(doc) = {
  set page(
    paper: "a5",
    margin: (inside: 2.2cm, outside: 1.6cm, top: 2cm, bottom: 2.2cm),
    header: context {
      let p = here().page()
      if p > 2 and query(heading.where(level: 1)).all(h => h.location().page() != p) {
        let before = query(heading.where(level: 1).before(here()))
        set text(size: 8pt, fill: luma(110))
        let title = if before.len() > 0 { smallcaps(before.last().body) } else { smallcaps(carbon-note) }
        if calc.even(p) [#counter(page).display() #h(1fr) #smallcaps(carbon-note)] else [#title #h(1fr) #counter(page).display()]
      }
    },
  )
  set text(font: "Libertinus Serif", size: 10.5pt)
  set par(justify: true, leading: 0.62em, spacing: 0.62em, first-line-indent: 1.2em)
  set heading(numbering: "1.1")
  show heading.where(level: 1): it => {
    pagebreak(to: "odd", weak: true)
    v(3.2cm)
    block(width: 100%, below: 2em)[
      #set par(first-line-indent: 0pt)
      #if it.numbering != none [
        #set text(size: 10pt, fill: rgb("#b43f4b"), tracking: 0.12em)
        #smallcaps[Chapter #counter(heading).display("1")]
        #v(0.2em)
      ]
      #set text(size: 22pt, weight: "regular")
      #it.body
    ]
  }
  show heading: set block(above: 1.5em, below: 0.9em)
  show heading.where(level: 2): set text(size: 12pt)
  show heading.where(level: 2): set block(above: 1.6em, below: 0.9em)
  {
    set par(first-line-indent: 0pt)
    v(3.2cm)
    text(size: 22pt, carbon-note)
    v(1.5em)
    outline(title: none, indent: auto)
  }
  doc
}
#show: carbon-template`,
  },
  {
    id: 'worksheet',
    name: 'Worksheet',
    desc: 'Name and date under the title; each second-level heading is a question with answer lines.',
    code: `#let carbon-template(doc) = {
  let open = state("carbon-answer", false)
  let answer = context if open.get() {
    block(breakable: false, above: 0.4em, below: 1.2em, {
      for _ in range(5) {
        v(0.85cm)
        line(length: 100%, stroke: 0.4pt + luma(175))
      }
    })
  }
  let question = counter("carbon-question")
  set page(
    paper: "a4",
    margin: (x: 2.2cm, y: 2.2cm),
    footer: context [
      #set text(size: 8.5pt, fill: luma(130))
      #carbon-note #h(1fr) #counter(page).display("1 / 1", both: true)
    ],
  )
  set text(font: "Libertinus Serif", size: 11.5pt)
  set par(leading: 0.62em, spacing: 0.9em)
  // Headings keep with what follows, which here would chain every question and
  // its answer lines to the next, pushing them all onto a new page.
  show heading: set block(sticky: false, above: 1.4em, below: 0.9em)
  show heading.where(level: 1): it => {
    answer
    open.update(false)
    block(width: 100%, below: 1.4em)[
      #set text(size: 20pt, weight: "regular")
      #it.body
      #if query(heading.where(level: 1)).first().location() == it.location() [
      #metadata("name-date") <carbon-name-date>
      #v(-0.3em)
      #set text(size: 11pt, fill: luma(80))
      #grid(columns: (auto, 1fr, 1.2em, auto, 4cm), column-gutter: 0.4em, align: bottom,
        [Name], line(length: 100%, stroke: 0.4pt), [], [Date], line(length: 100%, stroke: 0.4pt))
      ]
    ]
  }
  show heading.where(level: 2): it => {
    answer
    question.step()
    open.update(true)
    block(above: 1.4em, below: 1em, sticky: true)[
      #set text(size: 12pt)
      #text(fill: rgb("#b43f4b"), context question.display()). #h(0.3em) #it.body
    ]
  }
  doc
  answer
}
#show: carbon-template`,
  },
  {
    id: 'flashcards',
    name: 'Flashcards',
    desc: '5 × 3 in cards: each top-level heading is a front, what follows its back.',
    code: `#let carbon-template(doc) = {
  let card = counter("carbon-card")
  set page(
    width: 5in,
    height: 3in,
    margin: (x: 0.45in, y: 0.4in),
    footer: context [
      #set text(size: 7pt, fill: luma(140))
      #carbon-note #h(1fr) #context if card.get().first() > 0 { card.display() }
    ],
  )
  set text(font: "Libertinus Serif", size: 12pt)
  set par(leading: 0.55em, spacing: 0.75em)
  show heading.where(level: 1): it => {
    card.step()
    pagebreak(weak: true)
    block(width: 100%, height: 1fr, align(center + horizon, text(size: 20pt, weight: "regular", it.body)))
    pagebreak()
  }
  show heading: set block(above: 1.2em, below: 1em)
  show heading.where(level: 2): set text(size: 13pt)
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
