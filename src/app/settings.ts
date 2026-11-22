/**
 * Folder-wide Typst settings: the core `#set` rules as a form. Stored in
 * `.carbon/typst.json` inside an open folder (in app storage when a single
 * file is open), and applied before every note's own rules.
 */
import { icons } from '../icons';
import { countSet, emptySettings, Field, Section, sections, toPreamble, TypstSettings } from '../typst/settings';
import { checkTypst, setDefaults } from '../typst/render';
import { FolderVault, Vault } from '../vault';
import { h, icon } from './dom';
import { focusEditor } from './notes';
import { refreshStyle } from './reading';
import { signal, store, vault } from './state';
import { setDocSize } from './textSize';
import { toast } from './ui';
import { pythonPane } from './pythonSettings';

const FILE = '.carbon/typst.json';
/** Where the app kept settings before it was renamed to Carbon; still read. */
const LEGACY_FILE = '.typemd/typst.json';
const KEY = 'typst-settings';

export const typstSettings = signal<TypstSettings>(emptySettings());

function parse(raw: string | null): TypstSettings {
  try {
    const v = JSON.parse(raw || 'null');
    if (v && typeof v === 'object') return { values: v.values ?? {}, custom: typeof v.custom === 'string' ? v.custom : '' };
  } catch {
    /* corrupt: start over */
  }
  return emptySettings();
}

async function load(v: Vault | null): Promise<TypstSettings> {
  if (!v) return emptySettings();
  if (v instanceof FolderVault) return parse(await v.read(FILE).catch(() => v.read(LEGACY_FILE)).catch(() => null));
  return parse(store.get(KEY));
}

let saveTimer: number | undefined;
function save(s: TypstSettings) {
  clearTimeout(saveTimer);
  const v = vault.get();
  if (!v) return;
  saveTimer = window.setTimeout(async () => {
    const json = JSON.stringify(s, null, 2);
    try {
      if (v instanceof FolderVault) await v.write(FILE, json + '\n');
      else store.set(KEY, json);
    } catch (e) {
      toast(String((e as Error)?.message ?? e), { kind: 'error', title: 'Could not save Typst settings' });
    }
  }, 300);
}

function apply(s: TypstSettings) {
  setDefaults({ preview: toPreamble(s, 'preview'), export: toPreamble(s, 'export') });
  setDocSize(s.values['text.size']);
  refreshStyle();
}

function update(fn: (s: TypstSettings) => TypstSettings) {
  const next = fn(typstSettings.get());
  typstSettings.set(next);
  save(next);
}

export function initSettings() {
  typstSettings.subscribe(apply);
  const reload = async (v: Vault | null) => typstSettings.set(await load(v));
  vault.subscribe(reload);
  reload(vault.get());
}

// ---------------------------------------------------------------- dialog

const keyOf = (sec: Section, f: Field) => `${sec.id}.${f.key}`;
const valueOf = (sec: Section, f: Field) => typstSettings.get().values[keyOf(sec, f)];

function setValue(sec: Section, f: Field, v: string | boolean | undefined) {
  update((s) => {
    const values = { ...s.values };
    const k = keyOf(sec, f);
    if (v === undefined || v === '') delete values[k];
    else values[k] = v;
    return { ...s, values };
  });
}

const PDF_ONLY_TITLE = 'Only applies to exported PDFs. The editor preview keeps following the app theme.';
const pdfTag = () => h('span', { class: 'set-tag', title: PDF_ONLY_TITLE }, 'PDF only');

/** A segmented control; `value` is compared with `===`. */
function segmented<T>(opts: [string, T][], value: T, onPick: (v: T) => void, labelledBy?: string, label?: string): HTMLElement {
  const group = h('div', { class: 'set-seg', role: 'radiogroup', 'aria-labelledby': labelledBy, 'aria-label': label });
  const buttons = opts.map(([text, v]) =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': String(value === v), tabindex: value === v ? '0' : '-1', class: value === v ? 'on' : '', onclick: () => pick(v) }, text),
  );
  function pick(v: T, focus = false) {
    opts.forEach(([, ov], i) => {
      const on = ov === v;
      buttons[i].classList.toggle('on', on);
      buttons[i].setAttribute('aria-checked', String(on));
      buttons[i].tabIndex = on ? 0 : -1;
      if (on && focus) buttons[i].focus();
    });
    onPick(v);
  }
  // Arrow keys move between options, like native radios.
  group.addEventListener('keydown', (e) => {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    pick(opts[(i + d + opts.length) % opts.length][1], true);
  });
  group.append(...buttons);
  return group;
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const fullHex = (s: string) => (s.length === 4 ? '#' + [...s.slice(1)].map((c) => c + c).join('') : s).toLowerCase();

function control(id: string, sec: Section, f: Field, commit: (v: string | boolean | undefined) => void): HTMLElement {
  const cur = valueOf(sec, f);

  if (f.type === 'bool') {
    return segmented<boolean | undefined>(
      [
        ['Default', undefined],
        ['On', true],
        ['Off', false],
      ],
      typeof cur === 'boolean' ? cur : undefined,
      commit,
      `${id}-label`,
    );
  }

  if (f.type === 'select') {
    const sel = h(
      'select',
      { id, class: 'set-input set-select', onchange: () => commit(sel.value || undefined) },
      h('option', { value: '' }, 'Default'),
      ...f.options!.map(([v, label]) => h('option', { value: v }, label)),
    );
    sel.value = typeof cur === 'string' ? cur : '';
    return sel;
  }

  if (f.type === 'color') {
    const hex = typeof cur === 'string' && HEX.test(cur) ? fullHex(cur) : '#000000';
    const swatch = h('input', { type: 'color', class: 'set-color', value: hex, 'aria-label': `${f.label} picker`, tabindex: '-1' }) as HTMLInputElement;
    const text = h('input', { id, class: 'set-input mono', type: 'text', spellcheck: 'false', autocomplete: 'off', maxlength: '7', placeholder: 'Default' }) as HTMLInputElement;
    text.value = typeof cur === 'string' ? cur : '';
    const wrap = h('div', { class: 'set-color-row' + (cur === undefined ? ' unset' : '') }, swatch, text);
    swatch.addEventListener('input', () => {
      text.value = swatch.value;
      wrap.classList.remove('unset');
      commit(swatch.value);
    });
    text.addEventListener('input', () => {
      const v = text.value.trim();
      if (!v) {
        wrap.classList.add('unset');
        commit(undefined);
      } else if (HEX.test(v)) {
        swatch.value = fullHex(v);
        wrap.classList.remove('unset');
        commit(v);
      }
    });
    text.addEventListener('blur', () => {
      // Put back the stored value if what was typed isn't a color.
      const v = valueOf(sec, f);
      text.value = typeof v === 'string' ? v : '';
    });
    return wrap;
  }

  const mono = f.type !== 'string' && f.type !== 'list' && f.type !== 'font';
  const input = h('input', {
    id,
    class: 'set-input' + (mono ? ' mono' : ''),
    type: 'text',
    inputmode: f.type === 'int' ? 'numeric' : undefined,
    spellcheck: 'false',
    autocomplete: 'off',
    placeholder: f.placeholder ?? (f.type === 'pattern' ? 'none' : 'Default'),
    list: f.suggest ? `${id}-list` : undefined,
  }) as HTMLInputElement;
  input.value = typeof cur === 'string' ? cur : '';
  input.addEventListener('input', () => commit(input.value.trim() || undefined));
  if (!f.suggest) return input;
  return h('div', { class: 'set-combo' }, input, h('datalist', { id: `${id}-list` }, ...f.suggest.map((s) => h('option', { value: s }))));
}

/** Compile one field's `#set` rule alone, so an invalid value is pinned to its row. */
const fieldTimers = new WeakMap<HTMLElement, number>();
function validateField(sec: Section, f: Field, row: HTMLElement, err: HTMLElement, delay = 400) {
  clearTimeout(fieldTimers.get(row));
  const k = keyOf(sec, f);
  const v = typstSettings.get().values[k];
  const show = (msg: string | null) => {
    row.classList.toggle('invalid', !!msg);
    err.hidden = !msg;
    err.textContent = msg ?? '';
    row.querySelectorAll('input:not([type=color]),select').forEach((el) => (msg ? el.setAttribute('aria-invalid', 'true') : el.removeAttribute('aria-invalid')));
  };
  if (v === undefined || f.type === 'bool' || f.type === 'select') return show(null);
  fieldTimers.set(
    row,
    window.setTimeout(async () => {
      const res = await checkTypst(`${toPreamble({ values: { [k]: v }, custom: '' }, 'export')}\n= Heading\nText $x$`);
      if (typstSettings.get().values[k] !== v || !row.isConnected) return;
      show('error' in res ? res.error.split('\n')[0] : null);
    }, delay),
  );
}

interface RowCtx {
  changed: () => void;
  /** Mark export-only fields; off when the whole section is export-only. */
  tagPdf: boolean;
}

function fieldRow(sec: Section, f: Field, ctx: RowCtx): HTMLElement {
  const id = `set-${sec.id}-${f.key.replace(/\W/g, '-')}`;
  const err = h('div', { class: 'set-err', id: `${id}-err`, hidden: true, 'aria-live': 'polite' });
  const reset = h('button', { type: 'button', class: 'icon-btn tiny set-row-reset', title: 'Reset to default', 'aria-label': `Reset ${f.label} to default`, html: icons.reset }) as HTMLButtonElement;
  const row = h('div', { class: 'set-row', 'data-key': keyOf(sec, f) });

  const sync = () => {
    const on = valueOf(sec, f) !== undefined;
    row.classList.toggle('is-set', on);
    reset.disabled = !on;
  };
  const commit = (v: string | boolean | undefined) => {
    setValue(sec, f, v);
    sync();
    ctx.changed();
    validateField(sec, f, row, err);
  };
  let ctl = control(id, sec, f, commit);
  ctl.querySelectorAll('input:not([type=color]),select').forEach((el) => el.setAttribute('aria-describedby', err.id));
  if (ctl.matches('input,select')) ctl.setAttribute('aria-describedby', err.id);

  reset.addEventListener('click', () => {
    commit(undefined);
    const fresh = control(id, sec, f, commit);
    ctl.replaceWith(fresh);
    ctl = fresh;
    (fresh.matches('input,select') ? fresh : fresh.querySelector<HTMLElement>('input:not([type=color]),select,button[tabindex="0"]'))?.focus();
  });

  const labelText = [f.label, ctx.tagPdf && f.exportOnly ? pdfTag() : null];
  const label = f.type === 'bool' ? h('span', { class: 'set-label', id: `${id}-label` }, ...labelText) : h('label', { class: 'set-label', for: id }, ...labelText);
  row.append(h('div', { class: 'set-label-col' }, label, f.hint ? h('div', { class: 'set-hint' }, f.hint) : null, err), h('div', { class: 'set-control' }, ctl), reset);
  sync();
  validateField(sec, f, row, err, 0);
  return row;
}

/** A titled group of rows. */
function card(title: string | null, ...children: (Node | null)[]): HTMLElement {
  return h('section', { class: 'set-card' }, title ? h('h4', { class: 'set-card-title' }, title) : null, h('div', { class: 'set-card-body' }, ...children));
}

/** Fields of a section split into cards by their `group`, keeping order. */
function sectionCards(sec: Section, fields: Field[], ctx: RowCtx): HTMLElement[] {
  const groups = new Map<string, Field[]>();
  for (const f of fields) {
    const g = f.group ?? '';
    groups.set(g, [...(groups.get(g) ?? []), f]);
  }
  return [...groups].map(([g, fs]) => card(g || null, ...fs.map((f) => fieldRow(sec, f, ctx))));
}

/** Compile each section on its own to find the one with the invalid value. */
async function locateError(s: TypstSettings): Promise<Section | 'custom' | null> {
  for (const sec of sections) {
    if (!countSet(s, sec)) continue;
    const values = Object.fromEntries(Object.entries(s.values).filter(([k]) => k.startsWith(`${sec.id}.`)));
    const res = await checkTypst(`${toPreamble({ values, custom: '' }, 'export')}\n= Heading\nText`);
    if ('error' in res) return sec;
  }
  return s.custom.trim() ? 'custom' : null;
}

type Pane = Section | 'custom' | 'code' | 'python';

const NAV_GROUPS: Section['group'][] = ['Layout', 'Structure', 'Elements'];

/** Panes that aren't form sections, with words they can be searched by. */
const EXTRA_PANES: { pane: Exclude<Pane, Section>; title: string; words: string; blurb: string }[] = [
  { pane: 'custom', title: 'Custom rules', words: 'custom rules show import function typst code', blurb: 'Show rules, imports and anything else the form doesn’t cover.' },
  { pane: 'code', title: 'Generated code', words: 'generated code preamble copy set rules', blurb: 'The #set rules these settings produce.' },
  { pane: 'python', title: 'Python', words: 'python interpreter packages pip venv install requirements', blurb: 'Interpreter and packages for ```python blocks.' },
];

/** `'packages'` opens the Python pane with the package field focused. */
export function openSettings(initial?: 'python' | 'packages') {
  if (!vault.get() || document.querySelector('.settings-dialog')) return;
  const saved = initial ? 'python' : store.get('settings-pane');
  let pane: Pane = saved === 'python' || saved === 'custom' || saved === 'code' ? saved : (sections.find((s) => s.id === saved) ?? sections[0]);
  let query = '';
  let codeMode: 'export' | 'preview' = 'export';

  const search = h('input', {
    type: 'search',
    class: 'set-search-input',
    placeholder: 'Search settings',
    'aria-label': 'Search settings',
    spellcheck: 'false',
    autocomplete: 'off',
  }) as HTMLInputElement;
  const nav = h('nav', { class: 'set-nav', 'aria-label': 'Settings sections' });
  const body = h('div', { class: 'set-body' });
  const status = h('div', { class: 'set-status', role: 'status', 'aria-live': 'polite' });

  const paneId = (p: Pane) => (typeof p === 'string' ? p : p.id);

  function go(p: Pane) {
    pane = p;
    store.set('settings-pane', paneId(p));
    if (query) {
      query = '';
      search.value = '';
    }
    renderNav();
    renderPane();
  }

  function renderNav() {
    const s = typstSettings.get();
    const item = (p: Pane, label: string, badge?: number, ic?: string) => {
      const active = !query && paneId(p) === paneId(pane);
      return h(
        'button',
        { type: 'button', class: 'set-nav-item' + (active ? ' active' : ''), 'aria-current': active ? 'page' : undefined, onclick: () => go(p) },
        ic ? icon(ic) : null,
        h('span', { class: 'set-nav-label' }, label),
        badge ? h('span', { class: 'set-badge', title: `${badge} changed from the default`, 'aria-label': `${badge} set` }, String(badge)) : null,
      );
    };
    const heading = (t: string) => h('div', { class: 'set-nav-group', role: 'presentation' }, t);
    nav.replaceChildren(
      ...NAV_GROUPS.flatMap((g) => [heading(g), ...sections.filter((sec) => sec.group === g).map((sec) => item(sec, sec.title, countSet(s, sec)))]),
      heading('Advanced'),
      item('custom', 'Custom rules', s.custom.trim() ? 1 : 0, icons.compose),
      item('code', 'Generated code', undefined, icons.file),
      heading('Environment'),
      item('python', 'Python', undefined, icons.python),
    );
  }

  const ctx: RowCtx = { changed: () => changed(), tagPdf: true };

  function paneHead(title: string, blurb: string | null, ...extra: (Node | null)[]) {
    return h(
      'div',
      { class: 'set-pane-head' },
      h('div', { class: 'set-pane-titles' }, h('h3', { class: 'set-title' }, title), blurb ? h('p', { class: 'set-blurb' }, blurb) : null),
      extra.some(Boolean) ? h('div', { class: 'set-pane-actions' }, ...extra) : null,
    );
  }

  function renderSearch() {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (text: string) => terms.every((t) => text.toLowerCase().includes(t));
    const out: HTMLElement[] = [];
    let found = 0;
    for (const sec of sections) {
      const fields = sec.fields.filter((f) => hit(`${sec.title} ${f.group ?? ''} ${f.label} ${f.key} ${f.hint ?? ''} ${sec.target}`));
      if (!fields.length) continue;
      found += fields.length;
      out.push(
        h(
          'section',
          { class: 'set-card' },
          h('button', { type: 'button', class: 'set-card-title set-card-link', onclick: () => go(sec) }, sec.title, icon(icons.chevron)),
          h('div', { class: 'set-card-body' }, ...fields.map((f) => fieldRow(sec, f, ctx))),
        ),
      );
    }
    for (const x of EXTRA_PANES) {
      if (!hit(`${x.title} ${x.words}`)) continue;
      out.push(
        h(
          'button',
          { type: 'button', class: 'set-card set-jump', onclick: () => go(x.pane) },
          h('span', { class: 'set-jump-text' }, h('span', { class: 'set-label' }, x.title), h('span', { class: 'set-hint' }, x.blurb)),
          icon(icons.chevron),
        ),
      );
    }
    const blurb = out.length ? (found ? `${found} setting${found === 1 ? '' : 's'} match “${query}”.` : null) : `Nothing matches “${query}”. Try a Typst parameter name, like leading or inset.`;
    body.replaceChildren(paneHead('Search', blurb), ...out);
  }

  function renderPane() {
    body.scrollTop = 0;
    // The Typst check says nothing about Python.
    status.hidden = !query && pane === 'python';
    if (query) return renderSearch();

    if (pane === 'custom') {
      const ta = h('textarea', {
        class: 'set-textarea',
        spellcheck: 'false',
        'aria-label': 'Custom rules',
        placeholder: '#show heading: set text(fill: navy)\n#show link: underline\n#import "@preview/…"',
      }) as HTMLTextAreaElement;
      ta.value = typstSettings.get().custom;
      ta.addEventListener('input', () => {
        update((s) => ({ ...s, custom: ta.value }));
        changed();
      });
      // Tab indents instead of leaving the field; Esc then Tab still moves focus.
      let escaped = false;
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') escaped = true;
        if (e.key !== 'Tab' || e.shiftKey || escaped) return;
        e.preventDefault();
        document.execCommand('insertText', false, '  ');
      });
      ta.addEventListener('blur', () => (escaped = false));
      body.replaceChildren(
        paneHead('Custom rules', 'Typst added after the generated rules: show rules, imports, functions. Used for previews and export.'),
        h('div', { class: 'set-code-card set-custom' }, h('div', { class: 'set-code-bar' }, h('span', {}, 'custom.typ'), h('span', { class: 'set-code-meta' }, 'Typst')), ta),
      );
      return;
    }

    if (pane === 'python') {
      body.replaceChildren(...pythonPane());
      return;
    }

    if (pane === 'code') {
      const pre = h('pre', { class: 'set-code' });
      const meta = h('span', { class: 'set-code-meta' });
      const copy = h('button', { type: 'button', class: 'text-btn small' }, icon(icons.copy), 'Copy') as HTMLButtonElement;
      const fill = () => {
        const code = toPreamble(typstSettings.get(), codeMode);
        const n = code ? code.split('\n').filter((l) => l.startsWith('#set ')).length : 0;
        pre.textContent = code || '// Nothing set yet — Typst defaults apply.';
        pre.classList.toggle('empty', !code);
        meta.textContent = n ? `${n} rule${n === 1 ? '' : 's'}` : '';
        copy.disabled = !code;
      };
      copy.addEventListener('click', async () => {
        await navigator.clipboard.writeText(toPreamble(typstSettings.get(), codeMode));
        toast('Paste them at the top of a note to make it self-contained.', { kind: 'success', title: 'Rules copied' });
      });
      fill();
      const modes = segmented<'export' | 'preview'>(
        [
          ['PDF export', 'export'],
          ['Editor preview', 'preview'],
        ],
        codeMode,
        (m) => {
          codeMode = m;
          fill();
        },
        undefined,
        'Show rules for',
      );
      body.replaceChildren(
        paneHead('Generated code', 'What these settings add to the top of every note in the folder.'),
        h('div', { class: 'set-code-card' }, h('div', { class: 'set-code-bar' }, modes, meta, h('span', { class: 'spacer' }), copy), pre),
        h('p', { class: 'set-footnote' }, 'The editor preview leaves out page setup, text size and color so notes keep following the app theme.'),
      );
      return;
    }

    const sec = pane;
    const allPdf = sec.fields.every((f) => f.exportOnly);
    const resetBtn = h(
      'button',
      {
        type: 'button',
        class: 'text-btn small set-reset-section',
        disabled: !countSet(typstSettings.get(), sec),
        onclick: () => {
          update((s) => ({ ...s, values: Object.fromEntries(Object.entries(s.values).filter(([k]) => !k.startsWith(`${sec.id}.`))) }));
          changed();
          renderPane();
          toast(`${sec.title} is back to Typst’s defaults.`, { kind: 'success', title: 'Section reset' });
        },
      },
      icon(icons.reset),
      'Reset section',
    );
    body.replaceChildren(
      h(
        'div',
        { class: 'set-pane-head' },
        h(
          'div',
          { class: 'set-pane-titles' },
          h('h3', { class: 'set-title' }, sec.title, allPdf ? pdfTag() : null),
          h('p', { class: 'set-blurb' }, sec.blurb ?? '', sec.blurb ? ' ' : '', h('code', { class: 'set-target' }, sec.target ? `#set ${sec.target}(…)` : 'various #set rules')),
        ),
        h('div', { class: 'set-pane-actions' }, resetBtn),
      ),
      ...sectionCards(sec, sec.fields, { ...ctx, tagPdf: !allPdf }),
    );
  }

  // Compile the export preamble to catch invalid values (e.g. a typo in a length).
  let checkTimer: number | undefined;
  let checkSeq = 0;
  function changed() {
    renderNav();
    const reset = body.querySelector<HTMLButtonElement>('.set-reset-section');
    if (reset && typeof pane !== 'string') reset.disabled = !countSet(typstSettings.get(), pane);
    clearTimeout(checkTimer);
    status.className = 'set-status';
    status.replaceChildren(h('span', { class: 'set-dot' }), h('span', {}, 'Checking…'));
    checkTimer = window.setTimeout(async () => {
      const seq = ++checkSeq;
      const s = typstSettings.get();
      const pre = toPreamble(s, 'export');
      const res = await checkTypst(`${pre}\n= Heading\nText $x$`);
      if (seq !== checkSeq) return;
      if ('svg' in res) {
        const n = countSet(s);
        status.className = 'set-status ok';
        status.replaceChildren(icon(icons.check), h('span', {}, pre ? `${n ? `${n} setting${n === 1 ? '' : 's'}` : 'Custom rules'} applied to every note` : 'Using Typst’s defaults'));
      } else {
        const where = await locateError(s);
        if (seq !== checkSeq) return;
        const name = where === 'custom' ? 'Custom rules' : where?.title;
        status.className = 'set-status bad';
        status.replaceChildren(icon(icons.alert), h('span', { class: 'set-status-msg', title: res.error }, `${name ? `${name}: ` : ''}${res.error.split('\n')[0]}`));
        if (where && (query || paneId(where) !== paneId(pane))) status.append(h('button', { type: 'button', class: 'text-btn small', onclick: () => go(where) }, 'Show'));
      }
    }, 450);
  }

  search.addEventListener('input', () => {
    query = search.value.trim();
    renderNav();
    renderPane();
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && search.value) {
      e.preventDefault();
      e.stopPropagation();
      search.value = '';
      query = '';
      renderNav();
      renderPane();
    } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
      // Jump into the first result.
      const first = body.querySelector<HTMLElement>('input,select,.set-seg button[tabindex="0"],.set-jump');
      if (first) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  const vaultName = vault.get()?.name ?? '';
  const dlg = h(
    'dialog',
    { class: 'dialog settings-dialog', 'aria-labelledby': 'set-dlg-title' },
    h(
      'aside',
      { class: 'set-side' },
      h(
        'div',
        { class: 'set-side-head' },
        h('h2', { class: 'set-dlg-title', id: 'set-dlg-title' }, 'Settings'),
        h('p', { class: 'set-sub', title: `Defaults for every note in “${vaultName}”. A note's own #set rules still win.` }, icon(icons.folder), h('span', {}, vaultName)),
      ),
      h('label', { class: 'set-search' }, icon(icons.search), search),
      nav,
    ),
    h(
      'div',
      { class: 'set-main' },
      h('button', { type: 'button', class: 'icon-btn set-close', 'aria-label': 'Close settings', title: 'Close (Esc)', html: icons.x, onclick: () => dlg.close() }),
      body,
      h('footer', { class: 'set-foot' }, status, h('button', { type: 'button', class: 'btn btn-primary', onclick: () => dlg.close() }, 'Done')),
    ),
  );
  dlg.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      search.focus();
      search.select();
    }
  });
  dlg.addEventListener('close', () => {
    dlg.remove();
    focusEditor();
  });
  dlg.addEventListener('mousedown', (e) => {
    if (e.target === dlg) dlg.close();
  });
  renderNav();
  renderPane();
  changed();
  document.body.append(dlg);
  dlg.showModal();
  const first = initial === 'packages' ? body.querySelector<HTMLElement>('#set-pip') : initial === 'python' ? body.querySelector<HTMLElement>('#set-python') : null;
  (first ?? search).focus();
}
