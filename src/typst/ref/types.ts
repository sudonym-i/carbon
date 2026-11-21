/** Shape of the offline Typst reference (Typst 0.14). */

export type RefKind = 'markup' | 'math' | 'code' | 'function' | 'type' | 'recipe' | 'package';

export interface RefEntry {
  /** What the user would search for: `#table`, `$ x^2 $`, `*strong*`… */
  name: string;
  kind: RefKind;
  category: string;
  /** Signature or syntax line. */
  sig?: string;
  desc: string;
  /** Parameters, `name: type = default — note` (the `= default` part is optional). */
  params?: string[];
  /** Methods and fields, `name(args) — note`. */
  methods?: string[];
  /** Gotchas and tips. */
  notes?: string[];
  /** A self-contained example; every one compiles (`pnpm check:typst`). */
  example: string;
  /** Extra search terms (synonyms, LaTeX / Markdown / Word names). */
  tags?: string;
  /** Names of related entries (exact `name`s). */
  see?: string[];
  /** Path under https://typst.app/docs/ (or a full URL) for the full documentation. */
  doc?: string;
  /** `false` skips the rendered preview (whole-page templates, slides). */
  preview?: boolean;
}

/** Browse order of categories, with a one-line blurb for each. */
export const categories: { id: string; blurb: string }[] = [
  { id: 'Markup', blurb: 'Headings, emphasis, lists, links — the text syntax' },
  { id: 'Math syntax', blurb: 'Writing equations between dollar signs' },
  { id: 'Code syntax', blurb: 'Hash expressions, set/show rules, variables, loops' },
  { id: 'Text', blurb: 'Fonts, sizes, decorations, raw code' },
  { id: 'Structure', blurb: 'Document elements: headings, figures, tables, citations' },
  { id: 'Layout', blurb: 'Pages, spacing, alignment, grids, columns, placement' },
  { id: 'Visualize', blurb: 'Shapes, images, colors, strokes, gradients' },
  { id: 'Math', blurb: 'Math functions: fractions, matrices, accents, fonts' },
  { id: 'Scripting', blurb: 'Standard library functions: calc, eval, assert…' },
  { id: 'Types', blurb: 'Values and their methods: str, array, dictionary…' },
  { id: 'Introspection', blurb: 'Counters, state, queries, locations' },
  { id: 'Data', blurb: 'Loading CSV, JSON, YAML, TOML, XML and files' },
  { id: 'Packages', blurb: 'Libraries from Typst Universe: how to import, which to use' },
  { id: 'Recipes', blurb: 'How to do common things, step by step' },
  { id: 'From LaTeX', blurb: 'LaTeX and Markdown habits, translated' },
];

export const DOCS = 'https://typst.app/docs/';
