/**
 * Schema for the vault-wide Typst settings: the core `#set` rules with typed
 * fields, and conversion of the stored values into a Typst preamble.
 *
 * Values are stored as the user typed them (strings / booleans); unset fields
 * are omitted so Typst's own defaults apply.
 */

export type FieldType =
  | 'length' // Typst expression: 2cm, 1em, 50%, auto…
  | 'number' // plain number
  | 'int'
  | 'bool' // tri-state: unset / true / false
  | 'select' // options are Typst literals
  | 'string' // quoted as a Typst string
  | 'pattern' // numbering pattern: string with suggestions, or none
  | 'font' // comma-separated list of font names
  | 'list' // comma-separated list of strings
  | 'color'
  | 'content'; // Typst markup, wrapped in [ ]

export interface Field {
  /** Parameter name; `margin.x` style keys collapse into a dictionary. */
  key: string;
  label: string;
  type: FieldType;
  /** For select: [Typst literal, label]. */
  options?: [string, string][];
  /** For pattern / string: suggestions shown in a datalist. */
  suggest?: string[];
  placeholder?: string;
  hint?: string;
  /** Only applies to exported documents, not to in-editor previews. */
  exportOnly?: boolean;
  /** Sub-heading the field is listed under inside its section. */
  group?: string;
}

export interface Section {
  id: string;
  title: string;
  /** Element the set rule targets, e.g. `page`, `math.equation`. */
  target: string;
  /** Sidebar group the section is listed under. */
  group: 'Layout' | 'Structure' | 'Elements';
  blurb?: string;
  fields: Field[];
}

const paper = ['a4', 'a5', 'a6', 'a3', 'us-letter', 'us-legal', 'us-executive', 'iso-b5', 'presentation-16-9', 'presentation-4-3'];
const alignOpts: [string, string][] = [
  ['left', 'Left'],
  ['center', 'Center'],
  ['right', 'Right'],
  ['start', 'Start'],
  ['end', 'End'],
];
const placeOpts: [string, string][] = [
  ['center + bottom', 'Bottom center'],
  ['right + bottom', 'Bottom right'],
  ['left + bottom', 'Bottom left'],
  ['center + top', 'Top center'],
  ['right + top', 'Top right'],
];

export const sections: Section[] = [
  {
    id: 'document',
    title: 'Document',
    target: 'document',
    group: 'Layout',
    blurb: 'Metadata embedded in exported PDFs.',
    fields: [
      { key: 'title', label: 'Title', type: 'string', exportOnly: true },
      { key: 'author', label: 'Authors', type: 'list', placeholder: 'Ada Lovelace, Charles Babbage', exportOnly: true },
      { key: 'description', label: 'Description', type: 'string', exportOnly: true },
      { key: 'keywords', label: 'Keywords', type: 'list', placeholder: 'typst, notes', exportOnly: true },
    ],
  },
  {
    id: 'page',
    title: 'Page',
    target: 'page',
    group: 'Layout',
    blurb: 'Paper, margins and page furniture.',
    fields: [
      { key: 'paper', label: 'Paper', type: 'select', options: paper.map((p) => [`"${p}"`, p]), exportOnly: true, group: 'Size' },
      { key: 'flipped', label: 'Landscape', type: 'bool', exportOnly: true, group: 'Size' },
      { key: 'width', label: 'Width', type: 'length', placeholder: '21cm or auto', exportOnly: true, group: 'Size' },
      { key: 'height', label: 'Height', type: 'length', placeholder: '29.7cm or auto', exportOnly: true, group: 'Size' },
      { key: 'margin', label: 'All sides', type: 'length', placeholder: '2.5cm', exportOnly: true, group: 'Margins' },
      { key: 'margin.x', label: 'Left & right', type: 'length', placeholder: '2cm', exportOnly: true, group: 'Margins' },
      { key: 'margin.y', label: 'Top & bottom', type: 'length', placeholder: '3cm', exportOnly: true, group: 'Margins' },
      { key: 'margin.inside', label: 'Inside', type: 'length', hint: 'Toward the binding, for two-sided printing', exportOnly: true, group: 'Margins' },
      { key: 'margin.outside', label: 'Outside', type: 'length', exportOnly: true, group: 'Margins' },
      { key: 'binding', label: 'Binding', type: 'select', options: [ ['left', 'Left'], ['right', 'Right'], ], exportOnly: true, group: 'Margins' },
      { key: 'columns', label: 'Columns', type: 'int', placeholder: '1', exportOnly: true, group: 'Layout' },
      { key: 'fill', label: 'Background', type: 'color', exportOnly: true, group: 'Layout' },
      { key: 'numbering', label: 'Format', type: 'pattern', suggest: ['1', '1 / 1', '— 1 —', 'i', 'I', 'a'], exportOnly: true, group: 'Page numbers' },
      { key: 'number-align', label: 'Position', type: 'select', options: placeOpts, exportOnly: true, group: 'Page numbers' },
      { key: 'header', label: 'Header', type: 'content', placeholder: 'My report #h(1fr) Draft', exportOnly: true, group: 'Header & footer' },
      { key: 'footer', label: 'Footer', type: 'content', hint: 'Replaces the page number when set', exportOnly: true, group: 'Header & footer' },
    ],
  },
  {
    id: 'text',
    title: 'Text',
    target: 'text',
    group: 'Layout',
    fields: [
      { key: 'font', label: 'Font', type: 'font', placeholder: 'Libertinus Serif, New Computer Modern', hint: 'Comma-separated fallbacks', suggest: ['Libertinus Serif', 'New Computer Modern', 'DejaVu Sans Mono'], group: 'Font' },
      { key: 'size', label: 'Size', type: 'length', placeholder: '11pt', hint: 'Also scales the editor text', exportOnly: true, group: 'Font' },
      { key: 'fill', label: 'Color', type: 'color', exportOnly: true, group: 'Font' },
      {
        key: 'weight',
        label: 'Weight',
        type: 'select',
        group: 'Font',
        options: ['thin', 'extralight', 'light', 'regular', 'medium', 'semibold', 'bold', 'extrabold', 'black'].map((w) => [`"${w}"`, w]),
      },
      { key: 'style', label: 'Style', type: 'select', options: [ ['"normal"', 'normal'], ['"italic"', 'italic'], ['"oblique"', 'oblique'], ], group: 'Font' },
      { key: 'lang', label: 'Language', type: 'string', placeholder: 'en', suggest: ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'sv', 'da', 'fi', 'pl', 'cs', 'ru', 'uk', 'el', 'tr', 'ar', 'he', 'zh', 'ja', 'ko'], hint: 'Hyphenation, quotes and supplements', group: 'Language' },
      { key: 'region', label: 'Region', type: 'string', placeholder: 'US', suggest: ['US', 'GB', 'DE', 'AT', 'CH', 'FR', 'CA'], group: 'Language' },
      { key: 'hyphenate', label: 'Hyphenate', type: 'bool', group: 'Language' },
      { key: 'tracking', label: 'Letter spacing', type: 'length', placeholder: '0pt', group: 'Spacing' },
      { key: 'spacing', label: 'Word spacing', type: 'length', placeholder: '100%', group: 'Spacing' },
      { key: 'top-edge', label: 'Top edge', type: 'select', options: [ ['"cap-height"', 'cap-height'], ['"ascender"', 'ascender'], ['"x-height"', 'x-height'], ['"bounds"', 'bounds'], ], group: 'Spacing' },
      { key: 'bottom-edge', label: 'Bottom edge', type: 'select', options: [ ['"baseline"', 'baseline'], ['"descender"', 'descender'], ['"bounds"', 'bounds'], ], group: 'Spacing' },
      { key: 'number-type', label: 'Numerals', type: 'select', options: [ ['"lining"', 'lining'], ['"old-style"', 'old-style'], ], group: 'Typography' },
      { key: 'number-width', label: 'Numeral width', type: 'select', options: [ ['"proportional"', 'proportional'], ['"tabular"', 'tabular'], ], group: 'Typography' },
      { key: 'ligatures', label: 'Ligatures', type: 'bool', group: 'Typography' },
      { key: 'slashed-zero', label: 'Slashed zero', type: 'bool', group: 'Typography' },
      { key: 'fractions', label: 'Fractions', type: 'bool', group: 'Typography' },
      { key: 'overhang', label: 'Overhang', type: 'bool', hint: 'Hang punctuation into the margin', group: 'Typography' },
      { key: 'fallback', label: 'Font fallback', type: 'bool', group: 'Typography' },
    ],
  },
  {
    id: 'par',
    title: 'Paragraph',
    target: 'par',
    group: 'Layout',
    fields: [
      { key: 'justify', label: 'Justify', type: 'bool' },
      { key: 'leading', label: 'Line spacing', type: 'length', placeholder: '0.97em', hint: 'Space between lines' },
      { key: 'spacing', label: 'Paragraph spacing', type: 'length', placeholder: '1.9em' },
      { key: 'first-line-indent', label: 'First-line indent', type: 'length', placeholder: '1em' },
      { key: 'hanging-indent', label: 'Hanging indent', type: 'length', placeholder: '0pt' },
      { key: 'linebreaks', label: 'Line breaking', type: 'select', options: [ ['"simple"', 'simple'], ['"optimized"', 'optimized'], ] },
    ],
  },
  {
    id: 'heading',
    title: 'Headings',
    target: 'heading',
    group: 'Structure',
    fields: [
      { key: 'numbering', label: 'Numbering', type: 'pattern', suggest: ['1.', '1.1', '1.1.', '1.a', 'I.', 'A.', 'I.1'] },
      { key: 'supplement', label: 'Supplement', type: 'content', placeholder: 'Section', hint: 'Shown by @references' },
      { key: 'outlined', label: 'In outline', type: 'bool' },
      { key: 'bookmarked', label: 'PDF bookmarks', type: 'bool' },
      { key: 'hanging-indent', label: 'Hanging indent', type: 'length', placeholder: 'auto' },
    ],
  },
  {
    id: 'list',
    title: 'Bullet lists',
    target: 'list',
    group: 'Structure',
    fields: [
      { key: 'marker', label: 'Marker', type: 'content', placeholder: '•', hint: 'e.g. – or ▸', group: 'Marker' },
      { key: 'tight', label: 'Tight', type: 'bool', group: 'Spacing' },
      { key: 'indent', label: 'Indent', type: 'length', placeholder: '0pt', group: 'Spacing' },
      { key: 'body-indent', label: 'Body indent', type: 'length', placeholder: '0.5em', group: 'Spacing' },
      { key: 'spacing', label: 'Item spacing', type: 'length', placeholder: 'auto', group: 'Spacing' },
    ],
  },
  {
    id: 'enum',
    title: 'Numbered lists',
    target: 'enum',
    group: 'Structure',
    fields: [
      { key: 'numbering', label: 'Numbering', type: 'pattern', suggest: ['1.', '1)', 'a)', 'a.', 'i.', 'I.', '(1)', '1.a.'], group: 'Numbering' },
      { key: 'full', label: 'Full numbering', type: 'bool', hint: 'Show parent numbers too (1.a.)', group: 'Numbering' },
      { key: 'tight', label: 'Tight', type: 'bool', group: 'Spacing' },
      { key: 'indent', label: 'Indent', type: 'length', placeholder: '0pt', group: 'Spacing' },
      { key: 'body-indent', label: 'Body indent', type: 'length', placeholder: '0.5em', group: 'Spacing' },
      { key: 'spacing', label: 'Item spacing', type: 'length', placeholder: 'auto', group: 'Spacing' },
      { key: 'number-align', label: 'Number align', type: 'select', options: alignOpts, group: 'Numbering' },
    ],
  },
  {
    id: 'terms',
    title: 'Term lists',
    target: 'terms',
    group: 'Structure',
    fields: [
      { key: 'separator', label: 'Separator', type: 'content', placeholder: ': ' },
      { key: 'tight', label: 'Tight', type: 'bool' },
      { key: 'indent', label: 'Indent', type: 'length' },
      { key: 'hanging-indent', label: 'Hanging indent', type: 'length', placeholder: '2em' },
      { key: 'spacing', label: 'Item spacing', type: 'length' },
    ],
  },
  {
    id: 'equation',
    title: 'Equations',
    target: 'math.equation',
    group: 'Elements',
    fields: [
      { key: 'numbering', label: 'Numbering', type: 'pattern', suggest: ['(1)', '(1.1)', '[1]', '1'], hint: 'Numbers display equations' },
      { key: 'number-align', label: 'Number align', type: 'select', options: [ ['end + horizon', 'Right'], ['start + horizon', 'Left'], ['end + bottom', 'Right, bottom'], ] },
      { key: 'supplement', label: 'Supplement', type: 'content', placeholder: 'Equation' },
    ],
  },
  {
    id: 'mat',
    title: 'Matrices & vectors',
    target: 'math.mat',
    group: 'Elements',
    fields: [
      { key: 'delim', label: 'Matrix brackets', type: 'select', options: [ ['"("', '( )'], ['"["', '[ ]'], ['"{"', '{ }'], ['"|"', '| |'], ['"||"', '‖ ‖'], ['none', 'none'], ] },
      { key: 'gap', label: 'Gap', type: 'length', placeholder: '0.5em' },
    ],
  },
  {
    id: 'figure',
    title: 'Figures',
    target: 'figure',
    group: 'Elements',
    fields: [
      { key: 'numbering', label: 'Numbering', type: 'pattern', suggest: ['1', 'I', 'a', '1.1'] },
      { key: 'placement', label: 'Placement', type: 'select', options: [ ['none', 'In place'], ['auto', 'Auto (top / bottom)'], ['top', 'Top'], ['bottom', 'Bottom'], ] },
      { key: 'gap', label: 'Caption gap', type: 'length', placeholder: '0.65em' },
      { key: 'supplement', label: 'Supplement', type: 'content', placeholder: 'Figure' },
      { key: 'outlined', label: 'In outline', type: 'bool' },
    ],
  },
  {
    id: 'caption',
    title: 'Captions',
    target: 'figure.caption',
    group: 'Elements',
    fields: [
      { key: 'position', label: 'Position', type: 'select', options: [ ['bottom', 'Below'], ['top', 'Above'], ] },
      { key: 'separator', label: 'Separator', type: 'content', placeholder: ': ' },
    ],
  },
  {
    id: 'table',
    title: 'Tables',
    target: 'table',
    group: 'Elements',
    fields: [
      { key: 'inset', label: 'Cell padding', type: 'length', placeholder: '5pt' },
      { key: 'stroke', label: 'Borders', type: 'length', placeholder: '0.5pt + gray, or none', hint: 'Any Typst stroke' },
      { key: 'align', label: 'Align', type: 'select', options: [...alignOpts, ['horizon', 'Vertically centered'], ['center + horizon', 'Centered']] },
      { key: 'fill', label: 'Fill', type: 'color' },
      { key: 'gutter', label: 'Gutter', type: 'length', placeholder: '0pt' },
    ],
  },
  {
    id: 'block',
    title: 'Blocks',
    target: 'block',
    group: 'Elements',
    blurb: 'Spacing around block elements (paragraphs, headings, figures…).',
    fields: [
      { key: 'spacing', label: 'Spacing', type: 'length', placeholder: '1.2em' },
      { key: 'above', label: 'Above', type: 'length' },
      { key: 'below', label: 'Below', type: 'length' },
    ],
  },
  {
    id: 'outline',
    title: 'Outline',
    target: 'outline',
    group: 'Structure',
    blurb: 'Table of contents created with #outline().',
    fields: [
      { key: 'title', label: 'Title', type: 'content', placeholder: 'Contents' },
      { key: 'depth', label: 'Depth', type: 'int', placeholder: 'all' },
      { key: 'indent', label: 'Indent', type: 'length', placeholder: 'auto' },
    ],
  },
  {
    id: 'misc',
    title: 'Other elements',
    target: '',
    group: 'Elements',
    fields: [
      { key: 'footnote.numbering', label: 'Footnote numbering', type: 'pattern', suggest: ['1', '*', 'a', 'i'] },
      { key: 'quote.block', label: 'Block quotes', type: 'bool' },
      { key: 'smartquote.enabled', label: 'Smart quotes', type: 'bool' },
      { key: 'columns.gutter', label: 'Column gutter', type: 'length', placeholder: '4%' },
      { key: 'raw.tab-size', label: 'Code tab size', type: 'int', placeholder: '2' },
      { key: 'strong.delta', label: 'Bold weight delta', type: 'int', placeholder: '300' },
      { key: 'bibliography.style', label: 'Citation style', type: 'select', options: ['ieee', 'apa', 'chicago-author-date', 'chicago-notes', 'mla', 'harvard-cite-them-right', 'vancouver', 'nature', 'american-physics-society'].map((s) => [`"${s}"`, s]) },
    ],
  },
];

export type Values = Record<string, string | boolean>;

/** All settings of a vault: field values keyed `section.key`, plus free-form rules. */
export interface TypstSettings {
  values: Values;
  /** Extra Typst (show rules, imports, anything not covered by the form). */
  custom: string;
}

export const emptySettings = (): TypstSettings => ({ values: {}, custom: '' });

const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const splitList = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/** A field value as a Typst expression, or null if unset. */
export function fieldExpr(f: Field, v: string | boolean | undefined): string | null {
  if (v === undefined || v === '') return null;
  if (f.type === 'bool') return v ? 'true' : 'false';
  const s = String(v).trim();
  if (!s) return null;
  switch (f.type) {
    case 'string':
      return quote(s);
    case 'pattern':
      return s === 'none' ? 'none' : quote(s);
    case 'font':
    case 'list': {
      const items = splitList(s);
      return items.length === 1 ? quote(items[0]) : `(${items.map(quote).join(', ')})`;
    }
    case 'color':
      return `rgb(${quote(s)})`;
    case 'content':
      return s === 'none' ? 'none' : `[${s}]`;
    default:
      return s; // length, number, int, select: already Typst
  }
}

/**
 * Build `#set` rules from the settings.
 * `mode: 'preview'` skips export-only fields (page setup, text size and
 * color) so in-editor rendering keeps following the editor's theme.
 */
export function toPreamble(settings: TypstSettings, mode: 'preview' | 'export'): string {
  const rules: string[] = [];
  for (const sec of sections) {
    // target → param → expr (or nested dict for `a.b` keys)
    const byTarget = new Map<string, Map<string, string | Map<string, string>>>();
    for (const f of sec.fields) {
      if (mode === 'preview' && f.exportOnly) continue;
      const expr = fieldExpr(f, settings.values[`${sec.id}.${f.key}`]);
      if (expr === null) continue;
      let target = sec.target;
      let key = f.key;
      if (!target) {
        // `footnote.numbering` style keys in the "other" section.
        const i = key.lastIndexOf('.');
        target = key.slice(0, i);
        key = key.slice(i + 1);
      }
      const params = byTarget.get(target) ?? new Map();
      byTarget.set(target, params);
      const dot = key.indexOf('.');
      if (dot > 0) {
        const outer = key.slice(0, dot);
        const prev = params.get(outer);
        const dict = prev instanceof Map ? prev : new Map<string, string>(typeof prev === 'string' ? [['rest', prev]] : []);
        dict.set(key.slice(dot + 1), expr);
        params.set(outer, dict);
      } else {
        const prev = params.get(key);
        if (prev instanceof Map) prev.set('rest', expr);
        else params.set(key, expr);
      }
    }
    for (const [target, params] of byTarget) {
      const args = [...params].map(([k, v]) => `${k}: ${v instanceof Map ? `(${[...v].map(([dk, dv]) => `${dk}: ${dv}`).join(', ')})` : v}`);
      rules.push(`#set ${target}(${args.join(', ')})`);
    }
  }
  const custom = settings.custom.trim();
  if (custom) rules.push(custom);
  return rules.join('\n');
}

/** Number of fields that are set (for badges). */
export const countSet = (settings: TypstSettings, sec?: Section) =>
  (sec ? [sec] : sections).reduce((n, s) => n + s.fields.filter((f) => fieldExpr(f, settings.values[`${s.id}.${f.key}`]) !== null).length, 0);
