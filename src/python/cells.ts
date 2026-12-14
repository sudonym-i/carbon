/**
 * Python cells in a note: fenced ```python raw blocks, each optionally followed
 * by a generated output region that Carbon writes after a run:
 *
 *     // carbon:output 3f9a1c2e [7]
 *     #block(…, { raw("…", block: true) … })
 *     // carbon:end
 *
 * The region is plain Typst, so the note renders the same with the Typst CLI.
 * `3f9a1c2e` hashes the code the output came from, to spot stale outputs.
 */
import { type Node, parse } from '../typst/parse';

export interface Output {
  /** Start of the `// carbon:output` line and end of the `// carbon:end` line. */
  from: number;
  to: number;
  hash: string;
  count: number | null;
  /** The Typst between the two marker lines. */
  inner: string;
}

export interface Cell {
  from: number;
  /** End of the closing fence. */
  to: number;
  lang: string;
  code: string;
  hash: string;
  output: Output | null;
}

export const isPython = (lang: string) => lang === 'python' || lang === 'py';

/** FNV-1a, as 8 hex digits. */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const HEAD_RE = /^[ \t]*\n\/\/ carbon:output ([0-9a-f]{8})(?: \[(\d+)\])?[^\n]*\n/;
const END = '// carbon:end';

/** Whether an output region starts after a cell ending at `at` (within the next 200 characters), complete or not. */
export const startsOutput = (text: string, at: number) => HEAD_RE.test(text.slice(at, at + 200));

function outputAfter(text: string, at: number): Output | null {
  const m = HEAD_RE.exec(text.slice(at, at + 200));
  if (!m) return null;
  const from = at + m[0].indexOf('//');
  const innerFrom = at + m[0].length;
  let end = innerFrom;
  // The end marker on a line of its own.
  for (;;) {
    const k = text.indexOf(END, end);
    if (k < 0) return null;
    if (k === 0 || text[k - 1] === '\n') {
      end = k;
      break;
    }
    end = k + END.length;
  }
  const lineEnd = text.indexOf('\n', end);
  return {
    from,
    to: lineEnd < 0 ? text.length : lineEnd,
    hash: m[1],
    count: m[2] ? Number(m[2]) : null,
    inner: text.slice(innerFrom, Math.max(innerFrom, end - 1)),
  };
}

export function findCells(text: string, nodes: Node[] = parse(text)): Cell[] {
  const out: Cell[] = [];
  for (const nd of nodes) {
    if (nd.type !== 'codeblock' || !isPython(nd.lang) || nd.closeFrom >= nd.to) continue;
    const code = text
      .slice(nd.openTo, nd.closeFrom)
      .replace(/^[^\n]*\n?/, '')
      .replace(/\n[ \t]*$/, '');
    out.push({ from: nd.from, to: nd.to, lang: nd.lang, code, hash: hash(code), output: outputAfter(text, nd.to) });
  }
  return out;
}

/** The cell the position is in (its code or its output). */
export function cellAt(cells: Cell[], pos: number): Cell | undefined {
  return cells.find((c) => pos >= c.from && pos <= (c.output?.to ?? c.to));
}

// ---------------------------------------------------------------- writing outputs

/** One output of a run, already turned into a Typst code expression. */
export type Part = { kind: 'text' | 'result' | 'error'; text: string } | { kind: 'image'; expr: string };

const MAX_LINES = 400;
const MAX_CHARS = 30000;

/** A Typst string literal. */
export function typstString(s: string): string {
  return (
    '"' +
    s
      .replace(/[\\"]/g, '\\$&')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t')
      .replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`) +
    '"'
  );
}

/**
 * Text as a terminal would show it: a carriage return goes back to the start
 * of the line (progress bars), and colour codes are dropped.
 */
export function collapseCR(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => {
        if (!line.includes('\r')) return line;
        const parts = line.split('\r');
        // `\rtext` overwrites; a trailing `\r` alone keeps what was there.
        for (let i = parts.length - 1; i >= 0; i--) if (parts[i]) return parts[i];
        return '';
      })
      .join('\n')
  );
}

function clip(text: string): string {
  text = collapseCR(text).replace(/\n+$/, '');
  const lines = text.split('\n');
  let cut = lines.length > MAX_LINES ? lines.slice(0, MAX_LINES).join('\n') : text;
  if (cut.length > MAX_CHARS) cut = cut.slice(0, MAX_CHARS);
  return cut.length < text.length ? `${cut}\n… output truncated (${lines.length} lines)` : text;
}

/** The generated region for a run's outputs, or '' when there are none. */
export function buildOutput(codeHash: string, count: number, parts: Part[]): string {
  const body: string[] = [];
  for (const p of parts) {
    if (p.kind === 'image') body.push(`  ${p.expr}`);
    else if (p.text.trim()) {
      const raw = `raw(${typstString(clip(p.text))}, block: true)`;
      body.push(p.kind === 'error' ? `  { set text(fill: rgb("#d4553f")); ${raw} }` : `  ${raw}`);
    }
  }
  if (!body.length) return '';
  return [
    `// carbon:output ${codeHash} [${count}]`,
    `#block(width: 100%, inset: (left: 10pt, y: 4pt), stroke: (left: 1.5pt + luma(55%)), {`,
    ...body,
    `})`,
    END,
  ].join('\n');
}

/** Natural width of an SVG in pt, from its root `width` attribute. */
export function svgWidth(svg: string): number | null {
  const m = /<svg\b[^>]*?\swidth="([\d.]+)(pt|px)?"/.exec(svg);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return m[2] === 'pt' ? n : n * 0.75;
}

/** Natural width of a PNG in pt (at 96 dpi), from its header. */
export function pngWidth(bytes: Uint8Array): number | null {
  if (bytes.length < 24) return null;
  const w = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
  return w > 0 ? w * 0.75 : null;
}

/** An image at its natural size, shrunk to fit the available width. */
export function imageExpr(source: string, width: number | null, format?: string): string {
  const fmt = format ? `, format: "${format}"` : '';
  if (!width) return `image(${source}${fmt}, width: 100%)`;
  return `layout(s => image(${source}${fmt}, width: calc.min(s.width, ${Math.round(width * 10) / 10}pt)))`;
}
