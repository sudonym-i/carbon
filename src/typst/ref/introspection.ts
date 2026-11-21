/** Introspection and data loading. */
import type { RefEntry } from './types.ts';

const I = 'reference/introspection/';
const D = 'reference/data-loading/';

export const introspection: RefEntry[] = [
  {
    name: '#context', kind: 'code', category: 'Introspection', sig: '#context expr',
    desc: 'Context gives an expression access to where it ends up in the document and the active styles: counters, state, `here()`, `query`, `measure`, and set-rule values like `text.lang`. The result is content, computed during layout.',
    notes: ['A `context` block cannot return a value usable by code outside it — keep the logic inside.'],
    example: '#set text(size: 12pt)\n#context [The text size is #text.size, the language #text.lang, page #here().page().]',
    tags: 'context location counter state query here styles get', see: ['#counter', '#state', '#query', '#here / #locate'], doc: 'reference/context/',
  },
  {
    name: '#counter', kind: 'function', category: 'Introspection', sig: 'counter(page | heading | figure | math.equation | "key")',
    desc: 'Read or change counters: built-in ones for pages, headings, figures, equations and footnotes, or your own (named by a string or label).',
    methods: ['get() — current value as an array (needs context)', 'display(numbering, both: false) — formatted (needs context)', 'at(selector or location) / final() — value elsewhere or at the end', 'step(level: 1)', 'update(n or n => n + 1)'],
    example: '#let c = counter("tip")\n#let tip(body) = [#c.step() *Tip #context c.display():* #body \\ ]\n#tip[One] #tip[Two]\n#counter(heading).update(4)\n#set heading(numbering: "1.")\n= Starts at five\nPage #context counter(page).display() of #context counter(page).final().first()',
    tags: 'count page number step update reset setcounter numbering', see: ['#context', 'Page numbers'], doc: I + 'counter/',
  },
  {
    name: '#state', kind: 'function', category: 'Introspection', sig: 'state(key, init)',
    desc: 'A value that changes over the course of the document, like a variable that respects layout order. Update it in the flow; read it with context.',
    methods: ['get() — needs context', 'update(value or old => new)', 'at(selector) / final()'],
    example: '#let total = state("total", 0)\n#let add(n) = total.update(t => t + n)\nCosts: 3 #add(3), 5 #add(5).\nTotal: #context total.get(); final: #context total.final()',
    tags: 'variable global mutable accumulate', see: ['#context', '#counter'], doc: I + 'state/',
  },
  {
    name: '#query', kind: 'function', category: 'Introspection', sig: 'query(selector)  — needs context',
    desc: 'Find all elements matching a selector anywhere in the document — for custom outlines, running headers, lists of TODOs.',
    example: '#context {\n  let hs = query(heading)\n  [Headings: #hs.map(h => h.body).join(", ")]\n}\n= Alpha\n= Beta',
    tags: 'find search elements list collect', see: ['selector', '#context', '#metadata'], doc: I + 'query/',
  },
  {
    name: '#here / #locate', kind: 'function', category: 'Introspection', sig: 'here()  /  locate(selector)  — need context',
    desc: '`here()` is the current location; `locate` finds the location of a unique element (e.g. a label). Locations have `page()`, `position()` and `page-numbering()`.',
    example: '= Target <target>\n#context [This is page #here().page(); the target is on page #locate(<target>).page() at y = #locate(<target>).position().y.]',
    tags: 'location position page where', see: ['#context'], doc: I + 'here/',
  },
  {
    name: '#metadata', kind: 'function', category: 'Introspection', sig: 'metadata(value) <label>',
    desc: 'Invisible element carrying any value; find it again with `query`. Useful for passing data between parts of a template.',
    example: '#metadata("v1.2") <version>\n#context query(<version>).first().value',
    tags: 'data hidden store marker', see: ['#query'], doc: I + 'metadata/',
  },
];

export const data: RefEntry[] = [
  {
    name: '#read', kind: 'function', category: 'Data', sig: 'read(path, encoding: "utf8")',
    desc: 'Read a file from the vault as a string (or as bytes with `encoding: none`). Paths are relative to the note.',
    example: '// #let text = read("notes.txt")\n// #raw(read("main.rs"), lang: "rust", block: true)\n#let src = "fn main() {}"\n#raw(src, lang: "rust", block: true)',
    tags: 'file load text include input', see: ['#csv / #json / #yaml / #toml / #xml'], doc: D + 'read/',
  },
  {
    name: '#csv / #json / #yaml / #toml / #xml', kind: 'function', category: 'Data', sig: 'csv(path)  json(path)  yaml(path)  toml(path)  xml(path)  cbor(path)',
    desc: 'Load structured data from a file path or `bytes`: CSV gives an array of rows (arrays of strings; `row-type: dictionary` for header keys), JSON/YAML/TOML give dictionaries and arrays, XML gives a tree of `(tag, attrs, children)`.',
    params: ['csv delimiter: str = ","', 'csv row-type: array | dictionary', 'source: str | bytes — a path, or data in memory via bytes("…")'],
    example: '// #let rows = csv("data.csv")\n#let rows = csv(bytes("name,qty\\napple,3\\npear,5"))\n#table(columns: 2, ..rows.flatten())\n#let cfg = json(bytes("{\\"title\\": \\"Report\\", \\"tags\\": [1, 2]}"))\n#cfg.title — #cfg.tags.len() tags · #yaml(bytes("a: 1\\nb: [x, y]")).b.at(1)',
    tags: 'data file load csv json yaml toml xml cbor spreadsheet import parse', see: ['Table from CSV', '#read'], doc: D + 'csv/',
  },
];
