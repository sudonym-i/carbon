/**
 * Obsidian-style "live preview" for Typst.
 *
 * The document stays plain Typst source. Markup characters (`*`, `_`, `=`, …)
 * are hidden and the text is styled, except where the cursor is, where the raw
 * source comes back so it can be edited. Equations and block-level Typst
 * content are rendered by the real Typst compiler (WASM) and swapped in as
 * widgets.
 */
import { openUrl } from '@tauri-apps/plugin-opener';
import { ChangeSet, EditorState, Range, StateEffect, StateField, Text, Transaction } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, showTooltip, Tooltip, TooltipView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view';
import { collectPreamble, Edit, Node, parse, reparse } from '../typst/parse';
import { assetsKey, currentNoteDir, defaultsKey, RenderResult, RenderStyle, renderBlock, renderedBefore, renderMath } from '../typst/render';
import { Lru } from '../typst/lru';
import { milestonePainted } from '../app/launch';
import { icons } from '../icons';
import { Cell, collapseCR, findCells, isPython, startsOutput } from '../python/cells';
import { cellRunner, RunInfo, runs } from '../python/status';

// ---------------------------------------------------------------- render style

let currentStyle: RenderStyle = { color: '#dadada', size: 16, width: 700 };
const styleKey = () => `${currentStyle.color}|${currentStyle.size}|${Math.round(currentStyle.width / 50)}|${defaultsKey()}|${assetsKey()}`;

/** Effect that forces all rendered widgets to re-render (theme / size change). */
export const refreshRender = StateEffect.define<RenderStyle>();

export function readRenderStyle(view: EditorView): RenderStyle {
  const cs = getComputedStyle(view.contentDOM);
  // Hidden (behind the page preview), the editor has no width: keep the last one.
  const width = view.contentDOM.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  return {
    color: toHex(cs.color),
    size: parseFloat(cs.fontSize) || 16,
    width: width > 0 ? width : currentStyle.width,
  };
}

let toHexCtx: CanvasRenderingContext2D | null = null;

/**
 * Any CSS color (including `oklch()`, which computed styles keep as-is) to an
 * sRGB hex string, by painting one pixel and reading it back.
 */
function toHex(color: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  toHexCtx ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!toHexCtx) return '#dadada';
  toHexCtx.clearRect(0, 0, 1, 1);
  toHexCtx.fillStyle = '#dadada';
  toHexCtx.fillStyle = color;
  toHexCtx.fillRect(0, 0, 1, 1);
  const [r, g, b] = toHexCtx.getImageData(0, 0, 1, 1).data;
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- widgets

/**
 * Finished renders, by snippet. CodeMirror destroys widgets that scroll out of
 * the viewport and rebuilds them when they come back. Even a cached render
 * resolves a promise, and that comes after CodeMirror has measured the new
 * DOM. The widget gets measured empty (or as source text), then grows, and
 * the editor moves the scroll position to make up for it. Scrolling up past a
 * Python output or a rendered block would then keep getting pushed back down.
 * Painting from here instead keeps a rebuilt widget at its real height from
 * the start.
 */
const painted = new Lru<RenderResult>(32e6);

/** Errors are not kept: a missing file may turn up later. */
function remember(id: string, res: RenderResult) {
  if ('svg' in res) painted.set(id, res, res.svg.length);
}

/** Identifies one render: what kind, the snippet, its rules and the render style. */
const paintId = (kind: 'math' | 'block', src: string, preamble: string, key: string) => `${kind}\0${currentNoteDir()}\0${key}\0${preamble}\0${src}`;

function paintResult(el: HTMLElement, res: RenderResult, fallback: string) {
  el.classList.remove('cb-loading');
  if ('svg' in res) {
    el.innerHTML = res.svg;
    milestonePainted('equation');
    el.classList.remove('cb-error');
  } else {
    el.classList.add('cb-error');
    el.textContent = '';
    const src = document.createElement('code');
    src.textContent = fallback;
    const msg = document.createElement('div');
    msg.className = 'cb-error-msg';
    msg.textContent = res.error;
    el.append(src, msg);
  }
}

/**
 * Runs one job at a time, and of those asked for meanwhile only the last. While
 * typing in a figure that compiles slower than the keys come, this keeps old
 * versions from queuing up in front of the one on screen.
 */
function latestOnly() {
  type Job = () => Promise<unknown>;
  let busy = false;
  let next: Job | null = null;
  const start = (job: Job) => {
    busy = true;
    const done = () => {
      busy = false;
      const after = next;
      next = null;
      if (after) start(after);
    };
    job().then(done, done);
  };
  return {
    ask: (job: Job) => void (busy ? (next = job) : start(job)),
    drop: () => void (next = null),
    /** Whether a newer job waits for the running one. */
    waiting: () => next !== null,
  };
}

/** What a widget's element should show (a render's id), and its renders on the way. */
const slots = new WeakMap<HTMLElement, { id: string; renders: ReturnType<typeof latestOnly> }>();

interface Render {
  id: string;
  /** What an earlier launch rendered. */
  before?: () => RenderResult | undefined;
  run: () => Promise<RenderResult>;
  paint: (res: RenderResult) => void;
}

/**
 * Show a render in a widget's element, now if there is one; false when it has
 * to compile first. Until then the element stays as it is, or shows the newest
 * older version that compiles in the meantime.
 */
function renderInto(el: HTMLElement, { id, before, run, paint }: Render, view: EditorView): boolean {
  let slot = slots.get(el);
  if (!slot) slots.set(el, (slot = { id, renders: latestOnly() }));
  const { renders } = slot;
  slot.id = id;
  renders.drop();
  const done = painted.get(id) ?? before?.();
  if (done) {
    paint(done);
    return true;
  }
  renders.ask(async () => {
    const res = await run();
    remember(id, res);
    if (slot.id !== id && !(renders.waiting() && 'svg' in res)) return;
    paint(res);
    view.requestMeasure();
  });
  return false;
}

/** A widget left the editor: don't compile what it still waits for. */
function leave(el: HTMLElement) {
  const slot = slots.get(el);
  slot?.renders.drop();
  if (slot) slot.id = '';
}

/** Show an equation or block. Until it has rendered: what the element showed before, or else the source. */
function fill(el: HTMLElement, kind: 'math' | 'block', w: { src: string; preamble: string; key: string }, view: EditorView) {
  const { src, preamble } = w;
  const style = currentStyle;
  const fallback = sourceOf(src);
  const shown = renderInto(
    el,
    {
      id: paintId(kind, src, preamble, w.key),
      before: () => renderedBefore(kind, src, style, preamble),
      run: () => (kind === 'block' ? renderBlock : renderMath)(src, style, preamble),
      paint: (res) => paintResult(el, res, fallback),
    },
    view,
  );
  if (shown || (el.hasChildNodes() && !el.classList.contains('cb-loading'))) return;
  el.classList.add('cb-loading');
  el.textContent = fallback;
}

/** Clicking a rendered widget puts the cursor into its source. */
function selectOnClick(el: HTMLElement, view: EditorView, offset: number) {
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const pos = view.posAtDOM(el);
    view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + offset) } });
    view.focus();
  });
}

/**
 * Typst reports inline equations shorter than they are drawn (by up to 0.7 ×
 * leading above and below) so they do not push lines apart: fractions, limits
 * and the outer rows of a multi-line equation stick out of the SVG. Sets
 * `--ink-top` / `--ink-bottom` on `el` to how far, in px.
 */
function measureInk(el: HTMLElement, svg: SVGSVGElement) {
  const { y, height } = svg.viewBox.baseVal;
  if (!height) return;
  const ink = svg.getBBox();
  const scale = svg.getBoundingClientRect().height / height;
  el.style.setProperty('--ink-top', `${Math.max(0, y - ink.y) * scale}px`);
  el.style.setProperty('--ink-bottom', `${Math.max(0, ink.y + ink.height - y - height) * scale}px`);
}

/**
 * The layout relies on the short box, so it stays as it is, and the hover
 * highlight grows by how far the drawing sticks out. Measured on first hover,
 * so rendering a note never waits for it.
 */
function fitHighlight(el: HTMLElement) {
  let measured: SVGSVGElement | null = null;
  // `mouseover`, not `mouseenter`: the SVG may arrive with the pointer already here.
  el.addEventListener('mouseover', () => {
    const svg = el.querySelector('svg');
    if (!svg || svg === measured) return;
    measured = svg;
    measureInk(el, svg);
  });
}

/** A display equation's source, with `index` numbered equations before it. */
const numberedSource = (src: string, index: number) => `#counter(math.equation).update(${index})\n${src}`;
/** The user's source, without the numbering prefix added for rendering. */
const sourceOf = (src: string) => src.replace(/^#counter\(math\.equation\)\.update\(\d+\)\n/, '');

class MathWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly display: boolean,
    readonly preamble: string,
    readonly key: string,
    readonly block: boolean,
  ) {
    super();
  }
  eq(o: MathWidget) {
    return o.src === this.src && o.display === this.display && o.preamble === this.preamble && o.key === this.key && o.block === this.block;
  }
  toDOM(view: EditorView) {
    const el = document.createElement(this.block ? 'div' : 'span');
    el.className = this.display ? 'cb-math cb-math-display' : 'cb-math cb-math-inline';
    // Block equations are laid out at full width so numbering sits at the margin.
    fill(el, this.block ? 'block' : 'math', this, view);
    selectOnClick(el, view, this.block ? 0 : 1);
    if (!this.display) fitHighlight(el);
    return el;
  }
  /** The same equation with another number or other rules: the old render stays until the new one is ready. */
  updateDOM(el: HTMLElement, view: EditorView, from: MathWidget) {
    if (from.display !== this.display || from.block !== this.block || sourceOf(from.src) !== sourceOf(this.src)) return false;
    fill(el, this.block ? 'block' : 'math', this, view);
    return true;
  }
  destroy(el: HTMLElement) {
    leave(el);
  }
  ignoreEvent() {
    return true;
  }
}

class BlockWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly preamble: string,
    readonly key: string,
    readonly preview: boolean,
  ) {
    super();
  }
  eq(o: BlockWidget) {
    return o.src === this.src && o.preamble === this.preamble && o.key === this.key && o.preview === this.preview;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = this.preview ? 'cb-block cb-preview' : 'cb-block';
    fill(el, 'block', this, view);
    if (!this.preview) selectOnClick(el, view, 0);
    return el;
  }
  /**
   * The old render stays until the new one is ready: below the source being
   * typed in, and for the same source with other rules. Not for any other
   * block, which would show up in the place of this one.
   */
  updateDOM(el: HTMLElement, view: EditorView, from: BlockWidget) {
    if (from.preview !== this.preview || (!this.preview && sourceOf(from.src) !== sourceOf(this.src))) return false;
    fill(el, 'block', this, view);
    return true;
  }
  destroy(el: HTMLElement) {
    leave(el);
  }
  ignoreEvent() {
    return !this.preview;
  }
}

/** A resolved `@label` reference: "Section 2.1", "Figure 3"… ⌘-click jumps to the target. */
class RefWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly text: string,
    /** Whether the note has `<label>`; where it is is looked up on click. */
    readonly found: boolean,
  ) {
    super();
  }
  eq(o: RefWidget) {
    return o.label === this.label && o.text === this.text && o.found === this.found;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = this.found ? 'cb-ref-link' : 'cb-ref cb-ref-missing';
    el.textContent = this.text;
    el.title = this.found ? `@${this.label} · ⌘-click to jump` : `No label <${this.label}> in this note`;
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const target = (e.metaKey || e.ctrlKey) && this.found ? labelTarget(view.state, this.label) : null;
      if (target !== null) {
        const anchor = Math.min(view.state.doc.length, target);
        view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'start', yMargin: 60 }) });
      } else {
        view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, view.posAtDOM(el) + 1) } });
      }
      view.focus();
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** Where `<label>` points in the current note (heading, figure, equation, or the label itself). */
function labelTarget(state: EditorState, label: string): number | null {
  const text = state.doc.toString();
  const nodes = parse(text);
  return resolveLabels(text, nodes, collectPreamble(text, nodes)).get(label)?.pos ?? null;
}

type RefTarget = { pos: number; text: string };

/**
 * Where each `<label>` in the note points, and how Typst would print a
 * reference to it: numbered headings, figures (by kind) and equations.
 * An approximation of Typst's own counters, good for the common cases.
 */
function resolveLabels(text: string, nodes: Node[], preamble: string): Map<string, RefTarget> {
  const numbered = (target: string) => {
    const m = new RegExp(`#set\\s+${target.replace('.', '\\.')}\\s*\\(([^)]*)\\)`).exec(preamble);
    return !!m && /numbering\s*:/.test(m[1]) && !/numbering\s*:\s*none\b/.test(m[1]);
  };
  const headingNumbers = numbered('heading');
  const equationNumbers = numbered('math.equation');

  // What each node ending right before a label would print as.
  const byEnd = new Map<number, RefTarget>();
  const headings: { from: number; to: number; ref: RefTarget }[] = [];
  const counts: number[] = [];
  const figureCounts = new Map<string, number>();
  let equations = 0;
  for (const nd of nodes) {
    if (nd.type === 'heading') {
      counts.length = nd.level;
      for (let i = 0; i < nd.level; i++) counts[i] ??= 0;
      counts[nd.level - 1]++;
      const title = text.slice(nd.markTo, nd.to).replace(/<[^>]+>\s*$/, '').trim();
      headings.push({ from: nd.from, to: nd.to, ref: { pos: nd.from, text: headingNumbers ? `Section ${counts.join('.')}` : title } });
    } else if (nd.type === 'math' && nd.display) {
      equations++;
      byEnd.set(nd.to, { pos: nd.from, text: equationNumbers ? `Equation (${equations})` : 'Equation' });
    } else if (nd.type === 'code' && /^#figure\b/.test(text.slice(nd.from, nd.from + 8))) {
      const src = text.slice(nd.from, nd.to);
      const kind = /^#figure\(\s*table\b/.test(src) || (/\btable\(/.test(src) && !/\bimage\(/.test(src)) ? 'Table' : /^#figure\(\s*(raw\b|```)/.test(src) ? 'Listing' : 'Figure';
      const n = (figureCounts.get(kind) ?? 0) + 1;
      figureCounts.set(kind, n);
      byEnd.set(nd.to, { pos: nd.from, text: `${kind} ${n}` });
    }
  }

  const labels = new Map<string, RefTarget>();
  let hi = 0; // headings and labels both come in document order
  for (const nd of nodes) {
    if (nd.type !== 'label') continue;
    const name = text.slice(nd.from + 1, nd.to - 1);
    while (hi < headings.length && headings[hi].to <= nd.from) hi++;
    const heading = hi < headings.length && headings[hi].from <= nd.from ? headings[hi] : undefined;
    let end = nd.from;
    while (end > 0 && /\s/.test(text[end - 1])) end--;
    const ref = heading?.ref ?? byEnd.get(end) ?? { pos: nd.from, text: name };
    if (!labels.has(name)) labels.set(name, ref);
  }
  return labels;
}

/** `#link("url")` or `#link("url")[body]`. */
const LINK_RE = /^#link\(\s*"((?:[^"\\\n]|\\.)*)"\s*\)(?:\[([\s\S]*)\])?$/;

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cb-bullet';
    el.textContent = '•';
    return el;
  }
}

class NumberWidget extends WidgetType {
  constructor(readonly n: number) {
    super();
  }
  eq(o: NumberWidget) {
    return o.n === this.n;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cb-list-mark';
    el.textContent = `${this.n}.`;
    return el;
  }
}

class LangWidget extends WidgetType {
  constructor(readonly lang: string) {
    super();
  }
  eq(o: LangWidget) {
    return o.lang === this.lang;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cb-code-lang';
    el.textContent = this.lang;
    return el;
  }
}

/** Header of a Python cell: language, run / stop button, execution count. */
/** Timers of the running cells' clocks, by widget element. */
const clocks = new WeakMap<HTMLElement, ReturnType<typeof setInterval>>();

class RunWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly state: RunInfo['state'] | null,
    readonly count: number | null,
    readonly stale: boolean,
    readonly inline: boolean,
    /** The note's first Python cell: it carries the "Run all" button. */
    readonly first: boolean,
    readonly since: number | null,
  ) {
    super();
  }
  eq(o: RunWidget) {
    return o.lang === this.lang && o.state === this.state && o.count === this.count && o.stale === this.stale && o.inline === this.inline && o.first === this.first && o.since === this.since;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'cb-cell-bar' + (this.inline ? ' cb-cell-bar-inline' : '') + (this.state ? ` cb-cell-${this.state}` : '');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cb-cell-run';
    const busy = !!this.state;
    btn.title = this.state === 'stopping' ? 'Stop Python now (clears variables)' : busy ? 'Interrupt (stop the running cell)' : 'Run cell (⇧↩)';
    btn.setAttribute('aria-label', busy ? 'Interrupt cell' : 'Run cell');
    btn.innerHTML = busy ? icons.stop : icons.play;
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const r = cellRunner();
      if (!r) return;
      if (busy) return r.interrupt();
      // The cell starts at the line holding this widget.
      const pos = view.state.doc.lineAt(view.posAtDOM(el)).from;
      const cell = cellsOf(view.state).find((c) => view.state.doc.lineAt(c.from).from === pos);
      if (cell) r.run(view, cell.from);
    });
    const info = document.createElement('span');
    info.className = 'cb-cell-info';
    if (this.state === 'running') this.showElapsed(el, info);
    else if (this.state === 'stopping') info.textContent = 'stopping…';
    else if (this.state === 'queued') info.textContent = 'queued';
    else if (this.count !== null) info.textContent = this.stale ? `[${this.count}] · edited` : `[${this.count}]`;
    const lang = document.createElement('span');
    lang.className = 'cb-cell-lang';
    lang.textContent = this.lang;
    if (this.first) el.append(runAllButton(view));
    el.append(btn, info, lang);
    return el;
  }
  /** From the first second on, how long the cell has been running. */
  private showElapsed(el: HTMLElement, info: HTMLElement) {
    const tick = () => {
      const s = Math.floor((Date.now() - (this.since ?? Date.now())) / 1000);
      info.textContent = s < 1 ? 'running…' : `running ${s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`}`;
    };
    tick();
    clocks.set(el, setInterval(tick, 1000));
  }
  destroy(el: HTMLElement) {
    clearInterval(clocks.get(el));
  }
  ignoreEvent() {
    return true;
  }
}

function runAllButton(view: EditorView): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cb-run-all';
  btn.title = 'Run all cells (⌘⇧↩)';
  btn.innerHTML = `${icons.playAll}<span>Run all</span>`;
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    cellRunner()?.runAll(view);
  });
  return btn;
}

/** A cell's generated output region, rendered. */
class OutputWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly preamble: string,
    readonly key: string,
    readonly stale: boolean,
  ) {
    super();
  }
  eq(o: OutputWidget) {
    return o.src === this.src && o.preamble === this.preamble && o.key === this.key && o.stale === this.stale;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    selectOnClick(el, view, 0);
    this.paint(el, view);
    return el;
  }
  /** Reuse the block when the output changes, so the old render stays until the new one is ready. */
  updateDOM(el: HTMLElement, view: EditorView) {
    this.paint(el, view);
    return true;
  }
  private paint(el: HTMLElement, view: EditorView) {
    el.className = 'cb-block cb-output' + (this.stale ? ' cb-output-stale' : '');
    el.title = this.stale ? 'The cell changed since this output was produced' : '';
    const style = currentStyle;
    const id = paintId('block', this.src, this.preamble, this.key);
    renderInto(el, { id, run: () => renderBlock(this.src, style, this.preamble), paint: (res) => this.show(el, res) }, view);
  }
  destroy(el: HTMLElement) {
    leave(el);
  }
  private show(el: HTMLElement, res: RenderResult) {
    if ('svg' in res) {
      el.classList.remove('cb-error');
      el.innerHTML = res.svg;
    } else {
      el.classList.add('cb-error');
      const msg = document.createElement('div');
      msg.className = 'cb-error-msg';
      msg.textContent = res.error;
      el.replaceChildren(msg);
    }
  }
  ignoreEvent() {
    return true;
  }
}

/**
 * A running cell's live output, until it is written into the note, plus a
 * field to answer `input()` when the cell asks for a line.
 */
class StreamWidget extends WidgetType {
  constructor(
    readonly runId: string,
    readonly text: string,
    readonly prompt: RunInfo['prompt'],
  ) {
    super();
  }
  eq(o: StreamWidget) {
    return o.runId === this.runId && o.text === this.text && o.prompt?.text === this.prompt?.text && o.prompt?.password === this.prompt?.password;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'cb-cell-stream';
    this.showText(el);
    this.showPrompt(el, view);
    return el;
  }
  /** Output comes in many times a second: keep the element, with where it is scrolled to and what is typed in it. */
  updateDOM(el: HTMLElement, view: EditorView, from: StreamWidget) {
    if (from.runId !== this.runId) return false;
    if (from.text !== this.text) this.showText(el);
    const input = el.querySelector('input');
    const asksTheSame = !!input && !input.disabled && from.prompt?.text === this.prompt?.text && from.prompt?.password === this.prompt?.password;
    if (!asksTheSame) {
      input?.parentElement!.remove();
      this.showPrompt(el, view);
    }
    return true;
  }
  private showText(el: HTMLElement) {
    let pre = el.querySelector('pre');
    if (!this.text) return pre?.remove();
    if (!pre) el.prepend((pre = document.createElement('pre')));
    pre.textContent = collapseCR(this.text);
  }
  private showPrompt(el: HTMLElement, view: EditorView) {
    if (this.prompt) {
      const row = document.createElement('label');
      row.className = 'cb-cell-input';
      const label = document.createElement('span');
      label.textContent = this.prompt.text || 'Input';
      const input = document.createElement('input');
      input.type = this.prompt.password ? 'password' : 'text';
      input.spellcheck = false;
      input.autocomplete = 'off';
      input.placeholder = 'Type and press Return · Esc ends input';
      const send = (value: string | null) => {
        input.disabled = true;
        cellRunner()?.reply(this.runId, value);
        view.focus();
      };
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.isComposing) (e.preventDefault(), send(input.value));
        else if (e.key === 'Escape') (e.preventDefault(), send(null));
      });
      row.append(label, input);
      el.append(row);
      requestAnimationFrame(() => input.focus());
    }
  }
  ignoreEvent() {
    return true;
  }
}

// ---------------------------------------------------------------- decorations

const hide = Decoration.replace({});
const mark = (cls: string) => Decoration.mark({ class: cls });
/** Like `mark`, for what is not prose: the spellchecker leaves it alone. */
const source = (cls: string) => Decoration.mark({ class: cls, attributes: { spellcheck: 'false' } });
const line = (cls: string) => Decoration.line({ class: cls });
const bullet = Decoration.replace({ widget: new BulletWidget() });

const markerMark = mark('cb-marker');

/** Note-wide facts the decorations depend on, computed once per document (and run state). */
interface Analysis {
  text: string;
  nodes: Node[];
  /** Rules (#set, #show, #let, #import) that apply to every rendered snippet. */
  preamble: string;
  cells: Cell[];
  cellByFrom: Map<number, Cell>;
  outputByFrom: Map<number, Cell>;
  runByPos: Map<number, RunInfo>;
  /** Auto-numbering of `+` items, by node position. */
  enumNumbers: Map<number, number>;
  /** How `@label` prints for each label in the note; null when the note has no references. */
  refTexts: Map<string, string> | null;
}

function runsByPos(state: EditorState): Map<number, RunInfo> {
  const runByPos = new Map<number, RunInfo>();
  for (const r of state.field(runs, false) ?? []) {
    const prev = runByPos.get(r.pos);
    // Several runs of one cell queued: show the one furthest along.
    if (!prev || (prev.state === 'queued' && r.state !== 'queued')) runByPos.set(r.pos, r);
  }
  return runByPos;
}

function analyze(state: EditorState, text: string, nodes: Node[]): Analysis {
  const doc = state.doc;
  const preamble = collectPreamble(text, nodes);
  const cells = findCells(text, nodes);

  // Consecutive `+` items at the same indent count up.
  const enumNumbers = new Map<number, number>();
  const counters = new Map<number, { n: number; line: number }>();
  let hasRefs = false;
  for (const nd of nodes) {
    if (nd.type === 'ref') hasRefs = true;
    if (nd.type !== 'list' || nd.kind !== 'enum' || text[nd.from] !== '+') continue;
    const l = doc.lineAt(nd.from);
    const indent = nd.from - l.from;
    const prev = counters.get(indent);
    let continues = !!prev;
    if (prev) {
      for (let ln = prev.line + 1; ln < l.number && continues; ln++) {
        const t = doc.line(ln).text;
        if (t.trim() === '') continue;
        const ind = t.length - t.trimStart().length;
        if (ind <= indent && !t.trimStart().startsWith('+ ')) continues = false;
      }
    }
    const n = continues ? prev!.n + 1 : 1;
    counters.set(indent, { n, line: l.number });
    for (const k of counters.keys()) if (k > indent) counters.delete(k);
    enumNumbers.set(nd.from, n);
  }

  let refTexts: Map<string, string> | null = null;
  if (hasRefs) {
    refTexts = new Map();
    for (const [name, t] of resolveLabels(text, nodes, preamble)) refTexts.set(name, t.text);
  }

  return {
    text,
    nodes,
    preamble,
    ...byPosition(cells),
    runByPos: runsByPos(state),
    enumNumbers,
    refTexts,
  };
}

/** Nodes that others in the note depend on: numbering, references and rules. */
const isContext = (nd: Node) => nd.type === 'heading' || (nd.type === 'list' && nd.kind === 'enum') || nd.type === 'code' || (nd.type === 'math' && nd.display);

/** Nodes that depend on what is around them: labels, and cells with the output after them. */
const isLinked = (nd: Node) => nd.type === 'label' || nd.type === 'codeblock';

/** What matters to list numbering about a line: whether it is blank, its indent, and whether it is an item. */
function lineRole(t: string): string {
  const rest = t.trimStart();
  return rest === '' ? '' : `${t.length - rest.length}${rest.startsWith('+ ') ? '+' : ''}`;
}

/**
 * The analysis after an edit that changes nothing note-wide, such as typing in
 * a paragraph: the old one with its positions moved. Null when it takes a full
 * `analyze` to tell. `from`..`to` is what the parser scanned again.
 */
function analyzeEdit(prev: Analysis, before: Text, after: Text, edit: Edit, r: { nodes: Node[]; from: number; to: number }, text: string): Analysis | null {
  const { from, toA, toB } = edit;
  const delta = toB - toA;
  // One line stays one line, and means the same to the lists around it.
  const oldLine = before.lineAt(from);
  const newLine = after.lineAt(from);
  if (toA > oldLine.to || toB > newLine.to || lineRole(oldLine.text) !== lineRole(newLine.text)) return null;
  const move = (pos: number) => (pos >= toA ? pos + delta : pos);
  // In the stretch scanned again, what the rest depends on is the same as before.
  const oldEnd = r.to - delta;
  let o = firstNodeFrom(prev.nodes, r.from);
  let n = firstNodeFrom(r.nodes, r.from);
  for (; ; o++, n++) {
    while (o < prev.nodes.length && prev.nodes[o].from <= oldEnd && !isContext(prev.nodes[o])) if (isLinked(prev.nodes[o++])) return null;
    while (n < r.nodes.length && r.nodes[n].from <= r.to && !isContext(r.nodes[n])) {
      const nd = r.nodes[n++];
      if (isLinked(nd) || (nd.type === 'ref' && !prev.refTexts)) return null;
    }
    const a = prev.nodes[o];
    const b = r.nodes[n];
    const inA = !!a && a.from <= oldEnd;
    if (inA !== (!!b && b.from <= r.to)) return null;
    if (!inA) break;
    if (a.type !== b.type || move(a.from) !== b.from || move(a.to) !== b.to || prev.text.slice(a.from, a.to) !== text.slice(b.from, b.to)) return null;
  }
  // A label belongs to what comes right before it, which may be in that stretch.
  if (r.nodes[n]?.type === 'label') return null;
  // The edit is not in a cell's output either. One without an end may reach anywhere.
  const cells: Cell[] = [];
  for (const c of prev.cells) {
    if (c.output ? c.from <= toA && c.output.to >= from : c.to <= toA && from <= c.to + 200) return null;
    if (!c.output && startsOutput(text, move(c.to))) return null;
    cells.push(c.from < from ? c : { ...c, from: move(c.from), to: move(c.to), output: c.output && { ...c.output, from: move(c.output.from), to: move(c.output.to) } });
  }
  const enumNumbers = new Map<number, number>();
  for (const [pos, n] of prev.enumNumbers) enumNumbers.set(move(pos), n);
  return { ...prev, ...byPosition(cells), text, nodes: r.nodes, enumNumbers };
}

const byPosition = (cells: Cell[]) => ({
  cells,
  cellByFrom: new Map(cells.map((c) => [c.from, c])),
  outputByFrom: new Map(cells.filter((c) => c.output).map((c) => [c.output!.from, c])),
});

/** Index of the first node starting at or after `pos`. */
function firstNodeFrom(nodes: Node[], pos: number): number {
  let lo = 0;
  let hi = nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (nodes[mid].from < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

type Span = [number, number];

/** Whether [from, to) covers whole lines (ignoring surrounding whitespace and a label). */
function ownsLines(doc: Text, from: number, to: number): boolean {
  return doc.sliceString(doc.lineAt(from).from, from).trim() === '' && /^\s*(<[\p{L}\p{N}_:.-]+>)?\s*$/u.test(doc.sliceString(to, doc.lineAt(to).to));
}

/**
 * Whether a node can become a block widget (and so change the note's height):
 * rendered equations and code, and a running Python cell's live output.
 */
const mayBeBlock = (nd: Node, runs: Map<number, RunInfo>) =>
  (nd.type === 'math' && nd.display) || (nd.type === 'code' && nd.kind === 'block') || (nd.type === 'codeblock' && runs.size > 0);

/**
 * Decorations for the nodes starting in [from, to]. Callers pass ranges made
 * of whole lines that contain every node overlapping them (see `expand`), so
 * each node's decorations stay inside the range. `eqStart` is the number of
 * display equations numbered before `from`; numbered ones are added to `counted`.
 *
 * Only nodes starting in `shown` (sorted, around the viewport) get all their
 * decorations. Elsewhere only what changes the note's height is built —
 * rendered equations and blocks, cell outputs, a running cell's live output —
 * so CodeMirror's height estimates for off-screen text, and so scrolling,
 * stay the same. The view extends `shown` as the user scrolls.
 */
function decorateRange(state: EditorState, an: Analysis, preamble: string, shown: readonly Span[], key: string, from: number, to: number, eqStart: number, out: Range<Decoration>[], counted: number[]) {
  const doc = state.doc;
  const { text, nodes, cells, cellByFrom, outputByFrom, runByPos, enumNumbers } = an;
  const sel = state.selection.ranges;
  let si = 0; // first shown span that may contain the current node

  const touches = (from: number, to: number) => sel.some((r) => r.from <= to && r.to >= from);
  /** Mark decorations may not be empty (an unclosed ``` at the end, `#link("")`, `/ : d`). */
  const markRange = (m: Decoration, from: number, to: number) => {
    if (to > from) out.push(m.range(from, to));
  };
  const lineSpan = (from: number, to: number): [number, number] => [doc.lineAt(from).from, doc.lineAt(to).to];
  const touchesLines = (from: number, to: number) => {
    const [a, b] = lineSpan(from, to);
    return touches(a, b);
  };
  const eachLine = (from: number, to: number, f: (l: { from: number; number: number }, first: boolean, last: boolean) => void) => {
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    for (let ln = first; ln <= last; ln++) f(doc.line(ln), ln === first, ln === last);
  };

  let skipUntil = -1; // nodes inside a replaced block are not decorated
  let equationIndex = eqStart; // display equations numbered so far
  for (let ni = firstNodeFrom(nodes, from); ni < nodes.length && nodes[ni].from <= to; ni++) {
    const nd = nodes[ni];
    if (nd.from < skipUntil) continue;
    const owner = outputByFrom.get(nd.from);
    if (owner) {
      const o = owner.output!;
      const stale = o.hash !== owner.hash;
      if (!touchesLines(o.from, o.to)) {
        const [a, b] = lineSpan(o.from, o.to);
        out.push(Decoration.replace({ widget: new OutputWidget(o.inner, preamble, key, stale), block: true }).range(a, b));
        skipUntil = b;
        continue;
      }
      eachLine(o.from, o.to, (l) => out.push(line('cb-output-src').range(l.from)));
    }
    while (si < shown.length && shown[si][1] < nd.from) si++;
    const full = si < shown.length && shown[si][0] <= nd.from;
    if (!full && !mayBeBlock(nd, runByPos)) continue;
    switch (nd.type) {
      case 'heading': {
        out.push(line(`cb-h cb-h${Math.min(nd.level, 6)}`).range(doc.lineAt(nd.from).from));
        if (nd.to > nd.from) {
          const active = touches(nd.from, nd.to);
          out.push((active ? markerMark : hide).range(nd.from, nd.markTo));
        }
        break;
      }
      case 'strong':
      case 'emph': {
        const cls = nd.type === 'strong' ? 'cb-strong' : 'cb-emph';
        out.push(mark(cls).range(nd.from, nd.to));
        const active = touches(nd.from, nd.to);
        out.push((active ? markerMark : hide).range(nd.from, nd.from + 1));
        out.push((active ? markerMark : hide).range(nd.to - 1, nd.to));
        break;
      }
      case 'raw': {
        const active = touches(nd.from, nd.to);
        out.push(source('cb-inline-code').range(nd.from, nd.to));
        if (!active && nd.to - nd.from > 2) {
          out.push(hide.range(nd.from, nd.from + 1));
          out.push(hide.range(nd.to - 1, nd.to));
        }
        break;
      }
      case 'codeblock': {
        const active = touchesLines(nd.from, nd.to);
        const cell = isPython(nd.lang) ? cellByFrom.get(nd.from) : undefined;
        const run = cell && runByPos.get(cell.from);
        const runWidget = (inline: boolean) =>
          new RunWidget(nd.lang, run?.state ?? null, cell?.output?.count ?? null, !!cell?.output && cell.output.hash !== cell.hash, inline, cell === cells[0], run?.since ?? null);
        if (cell) {
          if (active) out.push(Decoration.widget({ widget: runWidget(true), side: 1 }).range(doc.lineAt(nd.from).to));
          if (run && (run.stream || run.prompt)) {
            const at = doc.lineAt(cell.output?.to ?? cell.to).to;
            out.push(Decoration.widget({ widget: new StreamWidget(run.id, run.stream, run.prompt), block: true, side: 2 }).range(at));
          }
        }
        if (!full) break;
        eachLine(nd.from, nd.to, (l, first, last) => {
          let cls = 'cb-codeblock';
          if (first) cls += ' cb-codeblock-first';
          if (last) cls += ' cb-codeblock-last';
          out.push(line(cls).range(l.from));
        });
        markRange(source('cb-codeblock-text'), nd.openTo, nd.closeFrom);
        if (active) {
          out.push(source('cb-marker').range(nd.from, nd.openTo));
          if (nd.closeFrom < nd.to) out.push(markerMark.range(nd.closeFrom, nd.to));
        } else {
          out.push(Decoration.replace({ widget: cell ? runWidget(false) : new LangWidget(nd.lang) }).range(nd.from, nd.openTo));
          if (nd.closeFrom < nd.to) out.push(hide.range(nd.closeFrom, nd.to));
        }
        break;
      }
      case 'math': {
        // Continue equation numbering across separately rendered snippets.
        if (nd.display) counted.push(nd.from);
        const src = nd.display ? numberedSource(text.slice(nd.from, nd.to), equationIndex++) : text.slice(nd.from, nd.to);
        const block = nd.display && ownsLines(doc, nd.from, nd.to);
        const active = block ? touchesLines(nd.from, nd.to) : touches(nd.from, nd.to);
        if (!active) {
          if (block) {
            const [a, b] = lineSpan(nd.from, nd.to);
            out.push(Decoration.replace({ widget: new MathWidget(src, true, preamble, key, true), block: true }).range(a, b));
            skipUntil = b;
          } else {
            if (full) out.push(Decoration.replace({ widget: new MathWidget(src, nd.display, preamble, key, false) }).range(nd.from, nd.to));
            skipUntil = nd.to;
          }
        } else {
          if (full || block) out.push(source('cb-math-src').range(nd.from, nd.to));
          if (block) {
            // Live preview underneath while editing, like Obsidian.
            const b = doc.lineAt(nd.to).to;
            out.push(Decoration.widget({ widget: new BlockWidget(src, preamble, key, true), block: true, side: 1 }).range(b));
          }
        }
        break;
      }
      case 'code': {
        if (nd.kind === 'block') {
          const src = text.slice(nd.from, nd.to);
          const active = touchesLines(nd.from, nd.to);
          if (!active) {
            const [a, b] = lineSpan(nd.from, nd.to);
            out.push(Decoration.replace({ widget: new BlockWidget(src, preamble, key, false), block: true }).range(a, b));
            skipUntil = b;
          } else {
            eachLine(nd.from, nd.to, (l) => out.push(line('cb-code-line').range(l.from)));
            out.push(source('cb-code').range(nd.from, nd.to));
            const b = doc.lineAt(nd.to).to;
            out.push(Decoration.widget({ widget: new BlockWidget(src, preamble, key, true), block: true, side: 1 }).range(b));
          }
        } else if (nd.kind === 'rule') {
          eachLine(nd.from, nd.to, (l) => out.push(line('cb-rule-line').range(l.from)));
          out.push(source('cb-code cb-rule').range(nd.from, nd.to));
        } else {
          const link = LINK_RE.exec(text.slice(nd.from, nd.to));
          if (link && !touches(nd.from, nd.to)) {
            // Show only the link text (or the URL), like the rendered page.
            const href = link[1].replace(/\\(.)/g, '$1');
            const linkMark = Decoration.mark({ class: 'cb-link', attributes: { 'data-href': href, title: `${href} · ⌘-click to open` } });
            if (link[2] !== undefined && link[2].trim() !== '') {
              const bodyFrom = nd.to - 1 - link[2].length;
              out.push(hide.range(nd.from, bodyFrom));
              out.push(linkMark.range(bodyFrom, nd.to - 1));
              out.push(hide.range(nd.to - 1, nd.to));
            } else {
              const urlFrom = text.indexOf('"', nd.from) + 1;
              const urlTo = urlFrom + link[1].length;
              out.push(hide.range(nd.from, urlFrom));
              markRange(linkMark, urlFrom, urlTo);
              out.push(hide.range(urlTo, nd.to));
            }
          } else {
            out.push(source('cb-code').range(nd.from, nd.to));
          }
        }
        break;
      }
      case 'comment':
        out.push(mark('cb-comment').range(nd.from, nd.to));
        break;
      case 'link':
        out.push(Decoration.mark({ class: 'cb-link', attributes: { 'data-href': text.slice(nd.from, nd.to), spellcheck: 'false' } }).range(nd.from, nd.to));
        break;
      case 'label':
        out.push(source('cb-label').range(nd.from, nd.to));
        break;
      case 'ref': {
        if (touches(nd.from, nd.to)) {
          out.push(source('cb-ref').range(nd.from, nd.to));
          break;
        }
        const name = text.slice(nd.from + 1, nd.to);
        const target = an.refTexts?.get(name);
        out.push(Decoration.replace({ widget: new RefWidget(name, target ?? `@${name}`, target !== undefined) }).range(nd.from, nd.to));
        break;
      }
      case 'list': {
        const l = doc.lineAt(nd.from);
        const indent = nd.from - l.from;
        out.push(Decoration.line({ class: 'cb-list-line', attributes: { style: `--indent: ${indent}` } }).range(l.from));
        const active = touches(nd.from, nd.to);
        const num = enumNumbers.get(nd.from);
        if (nd.kind === 'bullet' && !active) out.push(bullet.range(nd.from, nd.to));
        else if (num !== undefined && !active) out.push(Decoration.replace({ widget: new NumberWidget(num) }).range(nd.from, nd.to));
        else out.push(mark('cb-list-mark').range(nd.from, nd.to));
        break;
      }
      case 'term': {
        const active = touches(nd.from, nd.to);
        out.push((active ? markerMark : hide).range(nd.from, nd.markTo));
        markRange(mark('cb-strong'), nd.markTo, nd.termTo);
        if (!active) out.push(hide.range(nd.termTo, nd.to));
        else out.push(markerMark.range(nd.termTo, nd.to));
        break;
      }
      case 'escape':
        if (!touches(nd.from, nd.to)) out.push(hide.range(nd.from, nd.from + 1));
        else out.push(markerMark.range(nd.from, nd.from + 1));
        break;
      case 'linebreak':
        out.push(mark('cb-linebreak').range(nd.from, nd.to));
        break;
    }
  }
}

/** What a decoration pass leaves behind for the next, incremental one. */
interface Model {
  an: Analysis;
  key: string;
  /** Positions of the display equations that were numbered, in order. */
  counted: number[];
  /**
   * The rules rendered snippets use. While the user types in a `#set` line
   * this lags behind `an.preamble`, so visible equations aren't recompiled
   * on every keystroke (see `applyPreamble`).
   */
  preamble: string;
  /** Where nodes get all their decorations (sorted, merged); elsewhere only blocks. */
  shown: Span[];
  /** The viewport with margin, as last reported by the view; null before that. */
  visible: Span | null;
}

/**
 * The decorations and the model they were built from, kept together in the
 * state. (Not a map keyed by the decorations: CodeMirror has one empty set for
 * all, so notes without any would share a model.)
 */
interface Preview {
  deco: DecorationSet;
  model: Model;
}

const modelOf = (state: EditorState): Model => state.field(preview).model;

/** The equation `pos` is inside of (between its `$`s), if any. */
export function mathAt(state: EditorState, pos: number): Extract<Node, { type: 'math' }> | null {
  const { nodes } = modelOf(state).an;
  for (let k = firstNodeFrom(nodes, pos) - 1; k >= 0; k--) {
    const nd = nodes[k];
    if (nd.type === 'math') return nd.to > pos ? nd : null;
  }
  return null;
}

/** Characters decorated around the viewport (or the cursor, before the view reports one). */
const MARGIN = 10_000;
/** How long typing in the note's rules must pause before rendered snippets pick them up. */
const PREAMBLE_DELAY = 400;

/** The view reports what it shows (viewport plus margin), and decorations are extended to cover it. */
const showRange = StateEffect.define<Span>();
/** Rendered snippets take up the note's current rules (typing in them paused). */
const applyPreamble = StateEffect.define<null>();
/** Tests: rebuild from scratch with these shown ranges and rules. */
const rebuildWith = StateEffect.define<{ shown: Span[]; preamble: string }>();

/** Hooks for tests: what a state's decorations were built with, and the effects that change it. */
export const livePreviewTesting = {
  showRange,
  applyPreamble,
  rebuildWith,
  model(state: EditorState): { shown: Span[]; preamble: string; pending: boolean } {
    const m = modelOf(state);
    return { shown: m.shown.map((s): Span => [s[0], s[1]]), preamble: m.preamble, pending: m.preamble !== m.an.preamble };
  },
};

function buildAll(state: EditorState, an: Analysis, preamble: string, shown: Span[], visible: Span | null): Preview {
  const out: Range<Decoration>[] = [];
  const counted: number[] = [];
  const key = styleKey();
  decorateRange(state, an, preamble, shown, key, 0, state.doc.length, 0, out, counted);
  return { deco: Decoration.set(out, true), model: { an, key, counted, preamble, shown, visible } };
}

/** Where to decorate fully after a rebuild: what the view shows, or around the cursor. */
function initialShown(state: EditorState, an: Analysis, visible: Span | null): Span[] {
  const head = state.selection.main.head;
  return expand([visible ?? [head - MARGIN, head + MARGIN]], an, state.doc);
}

/** Parts of `want` not covered by the sorted, merged `have`. */
function uncovered(want: Span, have: readonly Span[]): Span[] {
  const out: Span[] = [];
  let at = want[0];
  for (const [a, b] of have) {
    if (b < at) continue;
    if (a > want[1]) break;
    if (a > at) out.push([at, a - 1]);
    at = Math.max(at, b + 1);
    if (at > want[1]) break;
  }
  if (at <= want[1]) out.push([at, want[1]]);
  return out;
}

function mergeSpans(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  const merged: Span[] = [];
  for (const s of sorted) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1] + 1) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  return merged;
}

/** Whether a selection range is on a line of one of the note's rules (`#set …`). */
function inRule(state: EditorState, an: Analysis): boolean {
  const doc = state.doc;
  for (const nd of an.nodes) {
    if (nd.type !== 'code' || nd.kind !== 'rule') continue;
    const a = doc.lineAt(nd.from).from;
    const b = doc.lineAt(nd.to).to;
    if (state.selection.ranges.some((r) => r.from <= b && r.to >= a)) return true;
  }
  return false;
}

/**
 * Grow ranges until each covers whole lines and every node and Python cell
 * (with its output) that overlaps it, then merge them.
 */
function expand(spans: Span[], an: Analysis, doc: Text): Span[] {
  const { nodes } = an;
  const reach = new Int32Array(nodes.length);
  for (let k = 0, max = -1; k < nodes.length; k++) reach[k] = max = Math.max(max, nodes[k].to);
  const grown = spans.map(([f, t]): Span => {
    let from = doc.lineAt(Math.max(0, Math.min(f, doc.length))).from;
    let to = doc.lineAt(Math.max(0, Math.min(t, doc.length))).to;
    for (let changed = true; changed; ) {
      changed = false;
      const grow = (a: number, b: number) => {
        const la = doc.lineAt(a).from;
        const lb = doc.lineAt(b).to;
        if (la < from) (from = la), (changed = true);
        if (lb > to) (to = lb), (changed = true);
      };
      // Nodes overlapping [from, to]: those starting in it, and earlier ones reaching into it.
      for (let k = firstNodeFrom(nodes, to + 1) - 1; k >= 0 && (nodes[k].from >= from || reach[k] >= from); k--) {
        if (nodes[k].to >= from) grow(nodes[k].from, nodes[k].to);
      }
      for (const c of an.cells) {
        const end = c.output?.to ?? c.to;
        if (c.from <= to && end >= from) grow(c.from, end);
      }
    }
    return [from, to];
  });
  return mergeSpans(grown);
}

/** The overall span of a transaction's changes, as a single edit. */
function editOf(changes: ChangeSet): Edit {
  let from = Infinity;
  let toA = -1;
  let toB = -1;
  changes.iterChangedRanges((fA, tA, _fB, tB) => {
    from = Math.min(from, fA);
    toA = Math.max(toA, tA);
    toB = Math.max(toB, tB);
  });
  return { from, toA, toB };
}

/**
 * Update the decorations for a transaction, rebuilding only what it affects:
 * the text the parser had to rescan, the lines under the old and new
 * selection, cells whose run state changed, and nodes whose note-wide
 * context changed (list numbers, reference texts, the first cell), and text
 * the view newly shows. Anything that affects the whole note (its rules once
 * applied, the render style, equation numbers) rebuilds everything.
 */
function updatePreview(prev: Preview, tr: Transaction, refresh: boolean): Preview {
  const state = tr.state;
  const { deco, model } = prev;
  const runsChanged = tr.startState.field(runs, false) !== state.field(runs, false);

  const dirty: Span[] = [];
  let an = model.an;
  /** Whether numbers, references or cells elsewhere in the note may have changed. */
  let contextChanged = false;
  if (tr.docChanged) {
    const text = state.doc.toString();
    const edit = editOf(tr.changes);
    const r = reparse(model.an.text, model.an.nodes, edit, text);
    const moved = analyzeEdit(model.an, tr.startState.doc, state.doc, edit, r, text);
    contextChanged = !moved;
    an = moved ? { ...moved, runByPos: runsByPos(state) } : analyze(state, text, r.nodes);
    dirty.push([r.from, r.to]);
  } else if (runsChanged) {
    an = { ...an, runByPos: runsByPos(state) };
  }

  const mapSpan = ([a, b]: Span): Span => [tr.changes.mapPos(a, -1), tr.changes.mapPos(b, 1)];
  let visible = model.visible && mapSpan(model.visible);
  let apply = false;
  const clamp = ([a, b]: Span): Span => [Math.max(0, Math.min(a, state.doc.length)), Math.max(0, Math.min(b, state.doc.length))];
  for (const e of tr.effects) {
    if (e.is(rebuildWith)) return buildAll(state, an, e.value.preamble, mergeSpans(e.value.shown.map(clamp)), visible);
    if (e.is(showRange)) visible = clamp(e.value);
    if (e.is(applyPreamble)) apply = true;
  }
  // New rules apply once typing in them pauses (or right away when the edit was elsewhere).
  let preamble = model.preamble;
  if (an.preamble !== preamble && (apply || !inRule(state, an))) preamble = an.preamble;

  const key = styleKey();
  if (refresh || key !== model.key || preamble !== model.preamble) return buildAll(state, an, preamble, initialShown(state, an, visible), visible);

  let shown = tr.docChanged ? model.shown.map(mapSpan) : model.shown;
  if (visible !== model.visible && visible) {
    const missing = uncovered(visible, shown);
    if (missing.length) {
      const grown = expand(missing, an, state.doc);
      shown = mergeSpans([...shown, ...grown]);
      dirty.push(...grown);
    }
  }

  const map = (pos: number) => tr.changes.mapPos(pos, 1);
  for (const r of tr.startState.selection.ranges) dirty.push([map(r.from), map(r.to)]);
  for (const r of state.selection.ranges) dirty.push([r.from, r.to]);
  if (runsChanged) {
    for (const r of tr.startState.field(runs, false) ?? []) dirty.push([map(r.pos), map(r.pos)]);
    for (const r of state.field(runs, false) ?? []) dirty.push([r.pos, r.pos]);
  }
  if (contextChanged) {
    // List numbers that changed.
    const oldNumbers = new Map<number, number>();
    for (const [pos, n] of model.an.enumNumbers) oldNumbers.set(map(pos), n);
    for (const [pos, n] of an.enumNumbers) if (oldNumbers.get(pos) !== n) dirty.push([pos, pos]);
    // References whose text changed.
    const changedRefs = new Set<string>();
    const names = new Set([...(model.an.refTexts?.keys() ?? []), ...(an.refTexts?.keys() ?? [])]);
    for (const name of names) if (model.an.refTexts?.get(name) !== an.refTexts?.get(name)) changedRefs.add(name);
    if (changedRefs.size || (model.an.refTexts === null) !== (an.refTexts === null)) {
      for (const nd of an.nodes) if (nd.type === 'ref' && (an.refTexts === null || model.an.refTexts === null || changedRefs.has(an.text.slice(nd.from + 1, nd.to)))) dirty.push([nd.from, nd.to]);
    }
    // Cell outputs that came, went, or now end elsewhere; the cell shows their run count.
    const regions = (cells: Cell[], at: (pos: number) => number) =>
      new Map(cells.flatMap((c) => (c.output ? [[`${at(c.from)},${at(c.output.from)},${at(c.output.to)}`, [at(c.from), at(c.output.to)] as Span] as const] : [])));
    const oldOutputs = regions(model.an.cells, map);
    const newOutputs = regions(an.cells, (pos) => pos);
    for (const [id, span] of oldOutputs) if (!newOutputs.has(id)) dirty.push(span);
    for (const [id, span] of newOutputs) if (!oldOutputs.has(id)) dirty.push(span);
    // The first cell carries the "Run all" button.
    const oldFirst = model.an.cells[0];
    const newFirst = an.cells[0];
    if ((oldFirst && map(oldFirst.from)) !== newFirst?.from) {
      if (oldFirst) dirty.push([map(oldFirst.from), map(oldFirst.from)]);
      if (newFirst) dirty.push([newFirst.from, newFirst.from]);
    }
  }
  if (!dirty.length) {
    if (!tr.docChanged && an === model.an && preamble === model.preamble && shown === model.shown && visible === model.visible) return prev;
    return { deco: deco.map(tr.changes), model: { ...model, an, preamble, shown, visible } };
  }

  const spans = expand(dirty, an, state.doc);
  const inSpans = (from: number, to: number) => spans.some(([a, b]) => from <= b && to >= a);
  const oldCounted = model.counted.map(map);
  const counted: number[] = [];
  const add: Range<Decoration>[] = [];
  let k = 0;
  for (const [a, b] of spans) {
    // Numbered equations before this span keep their numbers.
    while (k < oldCounted.length && oldCounted[k] < a) counted.push(oldCounted[k++]);
    const before = counted.length;
    decorateRange(state, an, preamble, shown, key, a, b, before, add, counted);
    let old = 0;
    while (k < oldCounted.length && oldCounted[k] <= b) (k++, old++);
    // A numbered equation appeared or went away: every later number changes.
    if (counted.length - before !== old) return buildAll(state, an, preamble, shown, visible);
  }
  while (k < oldCounted.length) counted.push(oldCounted[k++]);

  const next = deco.map(tr.changes).update({
    filter: (from, to) => !inSpans(from, to),
    filterFrom: spans[0][0],
    filterTo: spans[spans.length - 1][1],
    add,
    sort: true,
  });
  return { deco: next, model: { an, key, counted, preamble, shown, visible } };
}

/**
 * Tells the field what the view shows, so text scrolled into view gets
 * decorated, and applies new rules once typing in them pauses. Effects are
 * dispatched from a microtask (views can't dispatch during an update), which
 * still runs before the browser paints.
 */
const previewView = ViewPlugin.fromClass(
  class {
    queued = false;
    destroyed = false;
    timer: ReturnType<typeof setTimeout> | undefined;
    constructor(readonly view: EditorView) {
      this.check();
    }
    update(u: ViewUpdate) {
      this.check();
      const model = modelOf(u.state);
      if (u.docChanged && model.preamble !== model.an.preamble) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          if (this.destroyed) return;
          const m = modelOf(this.view.state);
          if (m.preamble !== m.an.preamble) this.view.dispatch({ effects: applyPreamble.of(null) });
        }, PREAMBLE_DELAY);
      }
    }
    /** Whether the viewport has text that isn't decorated yet. */
    private missing(): Span | null {
      const model = modelOf(this.view.state);
      const { from, to } = this.view.viewport;
      if (!uncovered([from, to], model.shown).length) return null;
      return [Math.max(0, from - MARGIN), Math.min(this.view.state.doc.length, to + MARGIN)];
    }
    private check() {
      if (this.queued || !this.missing()) return;
      this.queued = true;
      queueMicrotask(() => {
        this.queued = false;
        const want = this.destroyed ? null : this.missing();
        if (want) this.view.dispatch({ effects: showRange.of(want) });
      });
    }
    destroy() {
      this.destroyed = true;
      clearTimeout(this.timer);
    }
  },
);

const preview: StateField<Preview> = StateField.define<Preview>({
  create(state) {
    const text = state.doc.toString();
    const an = analyze(state, text, parse(text));
    return buildAll(state, an, an.preamble, initialShown(state, an, null), null);
  },
  update(prev, tr) {
    let refresh = false;
    let ours = false;
    for (const e of tr.effects) {
      if (e.is(refreshRender)) {
        currentStyle = e.value;
        refresh = true;
      } else if (e.is(showRange) || e.is(applyPreamble) || e.is(rebuildWith)) ours = true;
    }
    if (!refresh && !ours && !tr.docChanged && !tr.selection && tr.startState.field(runs, false) === tr.state.field(runs, false)) return prev;
    return updatePreview(prev, tr, refresh);
  },
});

/** The live preview's decorations; brings the rest of the live preview along. */
export const livePreview: StateField<DecorationSet> = StateField.define<DecorationSet>({
  create: (state) => state.field(preview).deco,
  update: (_, tr) => tr.state.field(preview).deco,
  provide: (f) => [preview, EditorView.decorations.from(f), previewView],
});

/** Measure the editor's style for the states built next, without touching the one showing. */
export function measureStyle(view: EditorView) {
  currentStyle = readRenderStyle(view);
}

/**
 * `state` with its widgets in the current style. A note's kept state may have
 * been built in another one (theme, size, width, folder settings); bringing it
 * up to date before it is shown means its widgets are built, and compile, once.
 */
export function inCurrentStyle(state: EditorState): EditorState {
  if (modelOf(state).key === styleKey()) return state;
  return state.update({ effects: refreshRender.of(currentStyle) }).state;
}

/** Re-render the note on screen if the editor's style changed while it was hidden. */
export function catchUpStyle(view: EditorView) {
  measureStyle(view);
  const shown = view.state.field(preview, false);
  if (shown?.model.key !== styleKey()) view.dispatch({ effects: refreshRender.of(currentStyle) });
}

// ---------------------------------------------------------------- inline math preview

/** The inline equation being edited, and its floating preview. */
interface InlineEdit {
  from: number;
  to: number;
  /** What to render: the source with its `$`s, and the rules it uses. */
  src: string;
  preamble: string;
  id: string;
  /** `create` is the same function for as long as the same equation is edited, so its view lives on. */
  tooltip: Tooltip;
}

/** The inline equation whose source is shown because of the main selection, if any. */
function inlineMathAtCursor(state: EditorState): Omit<InlineEdit, 'tooltip'> | null {
  const model = modelOf(state);
  const { from, to } = state.selection.main;
  const { nodes } = model.an;
  for (let k = firstNodeFrom(nodes, from + 1) - 1; k >= 0; k--) {
    const nd = nodes[k];
    if (nd.type !== 'math') continue;
    // Equations on their own lines have their preview in the text (see decorateRange).
    if (nd.to < to || (nd.display && ownsLines(state.doc, nd.from, nd.to))) return null;
    const text = state.sliceDoc(nd.from, nd.to);
    const src = nd.display ? numberedSource(text, Math.max(0, model.counted.indexOf(nd.from))) : text;
    return { from: nd.from, to: nd.to, src, preamble: model.preamble, id: paintId('math', src, model.preamble, styleKey()) };
  }
  return null;
}

/**
 * The preview box. While the equation doesn't compile it keeps showing the
 * last version that did; an error only shows when there is no such version.
 */
function inlinePreviewView(view: EditorView): TooltipView {
  const dom = document.createElement('div');
  dom.className = 'cb-math-tip cb-math-tip-empty';
  let id = '';
  let asked = 0; // renders asked for so far
  let good = 0; // the one shown, if it succeeded
  let blank = 0; // the last one with nothing between the `$`s
  let makeRoom = true;
  let cursorTop: number | null = null; // as of the last measure
  const renders = latestOnly();

  const show = (res: RenderResult | null) => {
    dom.classList.toggle('cb-math-tip-empty', !res);
    dom.classList.toggle('cb-math-tip-error', !!res && 'error' in res);
    dom.style.maxWidth = `${currentStyle.width}px`;
    dom.style.removeProperty('--ink-top');
    dom.style.removeProperty('--ink-bottom');
    if (res && 'svg' in res) {
      dom.innerHTML = res.svg;
      const svg = dom.querySelector('svg');
      if (svg && dom.isConnected) measureInk(dom, svg);
    } else dom.textContent = res ? res.error : '';
    makeRoom = true;
  };
  const refresh = (state: EditorState) => {
    const edit = state.field(inlineMathPreview);
    if (!edit || edit.id === id) return;
    id = edit.id;
    renders.drop();
    const n = ++asked;
    if (/^\$\s*\$$/.test(sourceOf(edit.src))) {
      good = 0;
      blank = n;
      return show(null);
    }
    const done = (res: RenderResult) => {
      if ('svg' in res) {
        // Also when the source has changed since: it is the last version that compiled.
        if (n < good || n < blank) return;
        good = n;
        show(res);
      } else if (!good && n === asked) show(res);
    };
    const ready = painted.get(id);
    if (ready) return done(ready);
    const started = id;
    const style = currentStyle;
    renders.ask(async () => {
      const res = await renderMath(edit.src, style, edit.preamble);
      remember(started, res);
      if (dom.isConnected) done(res);
    });
  };
  return {
    dom,
    resize: false,
    mount: () => refresh(view.state),
    update(u) {
      if (u.docChanged || u.selectionSet) makeRoom = true;
      refresh(u.state);
    },
    /** The whole equation, so the preview is below its last row. */
    getCoords() {
      const edit = view.state.field(inlineMathPreview);
      const a = edit && view.coordsAtPos(edit.from, 1);
      const b = edit && view.coordsAtPos(edit.to, -1);
      cursorTop = view.coordsAtPos(view.state.selection.main.head)?.top ?? null;
      if (!a || !b) return a || b || { left: 0, right: 0, top: -1e4, bottom: -1e4 };
      const wrapped = b.top >= a.bottom;
      const content = view.contentDOM;
      const left = wrapped ? content.getBoundingClientRect().left + parseFloat(getComputedStyle(content).paddingLeft) : a.left;
      return { left, right: Math.max(left, b.right), top: a.top, bottom: b.bottom };
    },
    /** On the last visible lines, scroll to make room below rather than flip above or get cut off. */
    positioned() {
      if (!makeRoom || dom.classList.contains('cb-math-tip-empty')) return;
      makeRoom = false;
      const scroller = view.scrollDOM.getBoundingClientRect();
      const missing = dom.getBoundingClientRect().bottom + 8 - scroller.bottom;
      if (missing > 0 && cursorTop !== null) view.scrollDOM.scrollTop += Math.min(missing, Math.max(0, cursorTop - scroller.top));
    },
  };
}

/** Live preview below an inline equation while the cursor is in it. */
export const inlineMathPreview: StateField<InlineEdit | null> = StateField.define<InlineEdit | null>({
  create: (state) => nextInlineEdit(null, state, null),
  update: (value, tr) => nextInlineEdit(value, tr.state, tr),
  provide: (f) => showTooltip.from(f, (edit) => edit?.tooltip ?? null),
});

function nextInlineEdit(prev: InlineEdit | null, state: EditorState, tr: Transaction | null): InlineEdit | null {
  const edit = inlineMathAtCursor(state);
  if (!edit) return null;
  const same = prev && tr && tr.changes.mapPos(prev.from, 1) === edit.from;
  if (same && prev.from === edit.from && prev.to === edit.to && prev.id === edit.id) return prev;
  // A new `create` gives another equation a preview of its own.
  const create = same ? prev.tooltip.create : (view: EditorView) => inlinePreviewView(view);
  return { ...edit, tooltip: { pos: edit.from, above: false, strictSide: true, create } };
}

/** Cmd/Ctrl-click opens links. */
export const linkClick = EditorView.domEventHandlers({
  mousedown(e) {
    const target = (e.target as HTMLElement).closest('.cb-link') as HTMLElement | null;
    if (target && (e.metaKey || e.ctrlKey)) {
      const href = target.dataset.href;
      if (href) openUrl(href).catch((err) => console.warn('Could not open link', err));
      e.preventDefault();
      return true;
    }
    return false;
  },
});

/** The Python cells of a note, as the live preview found them. */
export function cellsOf(state: EditorState): readonly Cell[] {
  return modelOf(state).an.cells;
}

/** Outline of headings, for the sidebar. */
export function outline(state: EditorState): { level: number; title: string; pos: number }[] {
  const { text, nodes } = modelOf(state).an;
  return nodes
    .filter((n): n is Extract<Node, { type: 'heading' }> => n.type === 'heading')
    .map((h) => ({ level: h.level, title: text.slice(h.markTo, h.to).replace(/<[^>]+>\s*$/, '').trim(), pos: h.from }));
}
