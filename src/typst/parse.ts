/**
 * A small, forgiving scanner for Typst markup.
 *
 * It does not try to be a full Typst parser (the real one lives in the
 * compiler). It only finds the constructs the live-preview editor needs to
 * style, hide or render, and it never throws on malformed input.
 */

export type Node =
  | { type: 'heading'; from: number; to: number; level: number; markTo: number }
  | { type: 'strong' | 'emph'; from: number; to: number }
  | { type: 'raw'; from: number; to: number; ticks: number }
  | { type: 'codeblock'; from: number; to: number; lang: string; openTo: number; closeFrom: number }
  | { type: 'math'; from: number; to: number; display: boolean }
  | { type: 'comment'; from: number; to: number }
  | { type: 'link'; from: number; to: number }
  | { type: 'label'; from: number; to: number }
  | { type: 'ref'; from: number; to: number }
  | { type: 'list'; from: number; to: number; kind: 'bullet' | 'enum' }
  | { type: 'term'; from: number; markTo: number; termTo: number; to: number }
  | { type: 'code'; from: number; to: number; kind: 'rule' | 'block' | 'inline' }
  | { type: 'escape'; from: number; to: number }
  | { type: 'linebreak'; from: number; to: number };

const RULE_KEYWORDS = new Set(['set', 'show', 'let', 'import', 'include']);
const STATEMENT_KEYWORDS = new Set(['if', 'for', 'while', 'context', 'return', 'break', 'continue']);

const isAlnum = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
const isIdentStart = (c: string | undefined) => !!c && /[\p{L}_]/u.test(c);
const isIdentChar = (c: string | undefined) => !!c && /[\p{L}\p{N}_-]/u.test(c);
const isSpace = (c: string | undefined) => c === ' ' || c === '\t';

export function parse(text: string): Node[] {
  const { nodes, dangling } = scan(text, 0, Infinity, null);
  danglingOf.set(nodes, dangling);
  return nodes;
}

/**
 * Per parse result: positions of `$` and backtick openers that found no closer.
 * They scan to the end of the text, so an edit anywhere after them can give
 * them one; `reparse` uses this to know when it must start from the top.
 */
const danglingOf = new WeakMap<Node[], number[]>();

const byPosition = (a: Node, b: Node) => a.from - b.from || b.to - a.to;

/**
 * Scan from `start` (0, or a newline that begins a paragraph break). With
 * `canStop`, the scan ends at the first paragraph break at or after `stopFrom`
 * that `canStop` accepts; `end` is where it stopped.
 */
function scan(text: string, start: number, stopFrom: number, canStop: ((pos: number) => boolean) | null): { nodes: Node[]; end: number; dangling: number[] } {
  const nodes: Node[] = [];
  const dangling: number[] = [];
  const n = text.length;
  let i = start;

  // Open emphasis markers within the current paragraph.
  let strongOpen = -1;
  let emphOpen = -1;
  const resetInline = () => {
    strongOpen = -1;
    emphOpen = -1;
  };

  const lineStartOf = (pos: number) => text.lastIndexOf('\n', pos - 1) + 1;
  const lineEndOf = (pos: number) => {
    const e = text.indexOf('\n', pos);
    return e < 0 ? n : e;
  };
  /** True when only whitespace precedes `pos` on its line. */
  const atLineStart = (pos: number) => {
    for (let k = pos - 1; k >= 0; k--) {
      const c = text[k];
      if (c === '\n') return true;
      if (!isSpace(c)) return false;
    }
    return true;
  };

  /** Skip a string literal starting at `pos` (which must be a `"`). */
  const skipString = (pos: number) => {
    let k = pos + 1;
    while (k < n && text[k] !== '"' && text[k] !== '\n') k += text[k] === '\\' ? 2 : 1;
    return Math.min(n, k + 1);
  };

  /** Skip a balanced bracket group starting at `pos`. */
  const skipGroup = (pos: number): number => {
    const open = text[pos];
    let depth = 0;
    let k = pos;
    while (k < n) {
      const c = text[k];
      if (c === '"' && open !== '[') {
        k = skipString(k);
        continue;
      }
      if (c === '\\') {
        k += 2;
        continue;
      }
      if (c === '/' && text[k + 1] === '/' && open !== '[') {
        k = lineEndOf(k);
        continue;
      }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') {
        depth--;
        if (depth === 0) return k + 1;
      }
      k++;
    }
    return n;
  };

  /** Parse a `#` code expression starting at `pos` (the `#`). Returns its end. */
  const skipCode = (pos: number): { end: number; keyword: string } => {
    let k = pos + 1;
    const c = text[k];
    if (c === '(' || c === '[' || c === '{') return { end: skipGroup(k), keyword: '' };
    if (c === '"') return { end: skipString(k), keyword: '' };
    if (!isIdentStart(c)) return { end: pos, keyword: '' };
    const identStart = k;
    while (k < n && isIdentChar(text[k])) k++;
    const keyword = text.slice(identStart, k);

    if (RULE_KEYWORDS.has(keyword) || STATEMENT_KEYWORDS.has(keyword)) {
      // Keyword statements run to the end of the line, plus any groups
      // that open on it and continue onto following lines.
      while (k < n && text[k] !== '\n') {
        const ch = text[k];
        if (ch === '(' || ch === '[' || ch === '{') k = skipGroup(k);
        else if (ch === '"') k = skipString(k);
        else if (ch === '/' && text[k + 1] === '/') break;
        else k++;
      }
      // `else` branches continue an `if` statement.
      return { end: k, keyword };
    }

    // Identifier chain: foo.bar(...)[...]...
    for (;;) {
      const ch = text[k];
      if (ch === '(' || ch === '[') {
        k = skipGroup(k);
      } else if (ch === '.' && isIdentStart(text[k + 1])) {
        k++;
        while (k < n && isIdentChar(text[k])) k++;
      } else break;
    }
    // A trailing `-` is not part of an identifier in markup (`#a-` → `#a` + `-`).
    while (k > identStart && text[k - 1] === '-') k--;
    return { end: k, keyword };
  };

  while (i < n) {
    const c = text[i];

    // Paragraph breaks reset unclosed inline markup.
    if (c === '\n') {
      const next = lineEndOf(i + 1);
      if (text.slice(i + 1, next).trim() === '') {
        resetInline();
        if (canStop && i >= stopFrom && canStop(i)) return { nodes: nodes.sort(byPosition), end: i, dangling };
      }
      i++;
      continue;
    }

    const lineStart = atLineStart(i);

    // ---- Block-level constructs at line start ----
    if (lineStart) {
      // Headings: `= Title`
      if (c === '=') {
        let k = i;
        while (text[k] === '=') k++;
        if (isSpace(text[k]) || text[k] === '\n' || k === n) {
          const markTo = isSpace(text[k]) ? k + 1 : k;
          const to = lineEndOf(i);
          nodes.push({ type: 'heading', from: i, to, level: k - i, markTo });
          resetInline();
          i = markTo;
          continue;
        }
      }
      // Bullet / enum lists
      if ((c === '-' || c === '+') && (isSpace(text[i + 1]) || text[i + 1] === '\n')) {
        nodes.push({ type: 'list', from: i, to: i + 1, kind: c === '-' ? 'bullet' : 'enum' });
        i += 1;
        continue;
      }
      const numbered = /^\d+\.(?=[ \t])/.exec(text.slice(i, i + 12));
      if (numbered) {
        nodes.push({ type: 'list', from: i, to: i + numbered[0].length, kind: 'enum' });
        i += numbered[0].length;
        continue;
      }
      // Term lists: `/ Term: description`
      if (c === '/' && isSpace(text[i + 1])) {
        const end = lineEndOf(i);
        const colon = text.indexOf(':', i);
        if (colon > 0 && colon < end) {
          nodes.push({ type: 'term', from: i, markTo: i + 2, termTo: colon, to: colon + 1 });
          i += 2;
          continue;
        }
      }
    }

    // ---- Comments ----
    if (c === '/' && text[i + 1] === '/') {
      const end = lineEndOf(i);
      nodes.push({ type: 'comment', from: i, to: end });
      i = end;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      let depth = 0;
      let k = i;
      while (k < n) {
        if (text[k] === '/' && text[k + 1] === '*') {
          depth++;
          k += 2;
        } else if (text[k] === '*' && text[k + 1] === '/') {
          depth--;
          k += 2;
          if (depth === 0) break;
        } else k++;
      }
      nodes.push({ type: 'comment', from: i, to: k });
      i = k;
      continue;
    }

    // ---- Escapes and line breaks ----
    if (c === '\\') {
      const next = text[i + 1];
      if (next === undefined || next === '\n' || isSpace(next)) {
        nodes.push({ type: 'linebreak', from: i, to: i + 1 });
        i++;
      } else {
        // `\u{1F600}` style unicode escapes
        const uni = /^\\u\{[0-9a-fA-F]+\}/.exec(text.slice(i, i + 12));
        const len = uni ? uni[0].length : 1 + [...text.slice(i + 1, i + 3)][0].length;
        nodes.push({ type: 'escape', from: i, to: i + len });
        i += len;
      }
      continue;
    }

    // ---- Raw text ----
    if (c === '`') {
      let k = i;
      while (text[k] === '`') k++;
      const ticks = k - i;
      if (ticks >= 3) {
        const langMatch = /^[\p{L}\p{N}_+#.-]*/u.exec(text.slice(k, lineEndOf(k)));
        const lang = langMatch ? langMatch[0] : '';
        const fence = '`'.repeat(ticks);
        let close = text.indexOf(fence, k + lang.length);
        while (close >= 0 && text[close + ticks] === '`') close = text.indexOf(fence, close + 1);
        const closeFrom = close < 0 ? n : close;
        const to = close < 0 ? n : close + ticks;
        nodes.push({ type: 'codeblock', from: i, to, lang, openTo: k + lang.length, closeFrom });
        i = to;
        continue;
      }
      if (ticks === 2) {
        i = k; // empty raw
        continue;
      }
      const close = text.indexOf('`', k);
      if (close >= 0) {
        nodes.push({ type: 'raw', from: i, to: close + 1, ticks: 1 });
        i = close + 1;
        continue;
      }
      dangling.push(i);
      i = k;
      continue;
    }

    // ---- Math ----
    if (c === '$') {
      let k = i + 1;
      while (k < n && text[k] !== '$') {
        if (text[k] === '\\') k += 2;
        else if (text[k] === '"') k = skipString(k);
        else k++;
      }
      if (k < n) {
        const inner = text.slice(i + 1, k);
        const display = inner.length > 1 && /^\s/.test(inner) && /\s$/.test(inner);
        nodes.push({ type: 'math', from: i, to: k + 1, display });
        i = k + 1;
        continue;
      }
      dangling.push(i);
      i++;
      continue;
    }

    // ---- Code ----
    if (c === '#') {
      const { end, keyword } = skipCode(i);
      if (end > i + 1) {
        const lineEnd = lineEndOf(end);
        const ownsLines = lineStart && text.slice(end, lineEnd).trim() === '';
        const kind: 'rule' | 'block' | 'inline' =
          RULE_KEYWORDS.has(keyword) || STATEMENT_KEYWORDS.has(keyword)
            ? 'rule'
            : ownsLines
              ? 'block'
              : 'inline';
        nodes.push({ type: 'code', from: i, to: end, kind });
        i = end;
        continue;
      }
      i++;
      continue;
    }

    // ---- Links ----
    if (c === 'h' && /^https?:\/\//.test(text.slice(i, i + 8))) {
      let k = i;
      let parens = 0;
      while (k < n && !/[\s<>"]/.test(text[k])) {
        if (text[k] === '(') parens++;
        if (text[k] === ')') {
          if (parens === 0) break;
          parens--;
        }
        k++;
      }
      while (k > i && /[.,;:!?'\]]/.test(text[k - 1])) k--;
      nodes.push({ type: 'link', from: i, to: k });
      i = k;
      continue;
    }

    // ---- Labels and references ----
    if (c === '<') {
      const m = /^<[\p{L}\p{N}_:.-]+>/u.exec(text.slice(i, i + 200));
      if (m) {
        nodes.push({ type: 'label', from: i, to: i + m[0].length });
        i += m[0].length;
        continue;
      }
    }
    if (c === '@' && !isAlnum(text[i - 1])) {
      const m = /^@[\p{L}\p{N}_:.-]*[\p{L}\p{N}_]/u.exec(text.slice(i, i + 200));
      if (m) {
        nodes.push({ type: 'ref', from: i, to: i + m[0].length });
        i += m[0].length;
        continue;
      }
    }

    // ---- Strong / emphasis (only at word boundaries) ----
    if (c === '*' || c === '_') {
      const prev = text[i - 1];
      const next = text[i + 1];
      const open = c === '*' ? strongOpen : emphOpen;
      if (open >= 0 && !isAlnum(next)) {
        nodes.push({ type: c === '*' ? 'strong' : 'emph', from: open, to: i + 1 });
        if (c === '*') strongOpen = -1;
        else emphOpen = -1;
      } else if (open < 0 && !isAlnum(prev) && next !== undefined && !/\s/.test(next)) {
        if (c === '*') strongOpen = i;
        else emphOpen = i;
      }
      i++;
      continue;
    }

    i++;
  }

  return { nodes: nodes.sort(byPosition), end: n, dangling };
}

/** For each node, the furthest `to` among it and the nodes before it. */
function reachOf(nodes: Node[]): Int32Array {
  const reach = new Int32Array(nodes.length);
  let max = -1;
  for (let k = 0; k < nodes.length; k++) reach[k] = max = Math.max(max, nodes[k].to);
  return reach;
}

/** Whether `pos` lies strictly inside one of `nodes` (sorted by `from`). */
function inside(nodes: Node[], reach: Int32Array, pos: number): boolean {
  // Last node starting before pos.
  let lo = 0;
  let hi = nodes.length - 1;
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (nodes[mid].from < pos) (k = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return k >= 0 && reach[k] > pos;
}

/** A paragraph break: a newline followed by a blank line. Returns the blank line's end, or -1. */
function breakAt(text: string, pos: number): number {
  if (text[pos] !== '\n') return -1;
  let e = text.indexOf('\n', pos + 1);
  if (e < 0) e = text.length;
  return text.slice(pos + 1, e).trim() === '' ? e : -1;
}

/** `nd` moved by `d` (written out per type: much faster than a generic copy for thousands of nodes). */
function shift(nd: Node, d: number): Node {
  const from = nd.from + d;
  const to = nd.to + d;
  switch (nd.type) {
    case 'heading':
      return { type: 'heading', from, to, level: nd.level, markTo: nd.markTo + d };
    case 'raw':
      return { type: 'raw', from, to, ticks: nd.ticks };
    case 'codeblock':
      return { type: 'codeblock', from, to, lang: nd.lang, openTo: nd.openTo + d, closeFrom: nd.closeFrom + d };
    case 'math':
      return { type: 'math', from, to, display: nd.display };
    case 'list':
      return { type: 'list', from, to, kind: nd.kind };
    case 'term':
      return { type: 'term', from, markTo: nd.markTo + d, termTo: nd.termTo + d, to };
    case 'code':
      return { type: 'code', from, to, kind: nd.kind };
    default:
      return { type: nd.type, from, to };
  }
}

/** One edit: `[from, toA)` in the old text became `[from, toB)` in the new text. */
export interface Edit {
  from: number;
  toA: number;
  toB: number;
}

/**
 * Parse `text` after an edit, reusing `prev` (the nodes of `prevText`).
 *
 * The scanner keeps no state across a paragraph break that no node spans, so
 * only the stretch between the last such break before the edit and the first
 * one after it is scanned again; nodes outside it are reused (shifted).
 * Returns the nodes and that rescanned window, in new-text positions.
 */
export function reparse(prevText: string, prev: Node[], edit: Edit, text: string): { nodes: Node[]; from: number; to: number } {
  const delta = edit.toB - edit.toA;
  const reach = reachOf(prev);

  // An unmatched `$` or backtick before the edit scans to the end of the text
  // for its closer; the edit may give it one, so then scan from the top.
  const prevDangling = danglingOf.get(prev);
  let start = 0;
  if (prevDangling && !(prevDangling.length && prevDangling[0] < edit.from)) {
    for (let x = prevText.lastIndexOf('\n', edit.from - 1), steps = 0; x >= 0 && steps < 5000; x = prevText.lastIndexOf('\n', x - 1), steps++) {
      const blankEnd = breakAt(prevText, x);
      if (blankEnd >= 0 && blankEnd < edit.from && !inside(prev, reach, x)) {
        start = x;
        break;
      }
    }
  }

  const { nodes: window, end, dangling } = scan(text, start, edit.toB, (pos) => {
    const old = pos - delta;
    return old >= edit.toA && !inside(prev, reach, old);
  });

  const nodes: Node[] = [];
  for (const nd of prev) {
    if (nd.from >= start) break;
    nodes.push(nd);
  }
  nodes.push(...window);
  if (end < text.length) {
    const oldEnd = end - delta;
    let k = prev.length;
    while (k > 0 && prev[k - 1].from > oldEnd) k--;
    for (; k < prev.length; k++) nodes.push(delta ? shift(prev[k], delta) : prev[k]);
    // The old scan from the same break found the same openers after it.
    for (const d of prevDangling ?? []) if (d > oldEnd) dangling.push(d + delta);
  }
  danglingOf.set(nodes, dangling);
  return { nodes, from: start, to: end };
}

/** All `#set` / `#show` / `#let` / `#import` rules, joined, for rendering snippets. */
export function collectPreamble(text: string, nodes: Node[], before = Infinity): string {
  return nodes
    .filter((nd) => nd.type === 'code' && nd.kind === 'rule' && nd.to <= before)
    .map((nd) => text.slice(nd.from, nd.to))
    .filter((src) => /^#(set|show|let|import)\b/.test(src))
    .join('\n');
}
