/**
 * A fake Tauri backend for running Carbon's web UI without the Rust shell.
 *
 * `installFakeTauri(window)` defines `window.__TAURI_INTERNALS__` the way the
 * Tauri webview does, so every `@tauri-apps/*` call in the app reaches the
 * handlers here: an in-memory filesystem, scripted dialogs, an event bus and
 * fake Python kernels. It is used by the Vitest integration tests and, bundled
 * into one script, by the Playwright E2E tests (see e2e/fixtures.ts).
 *
 * Unknown commands throw and are recorded in `unknown`, so the fake cannot
 * silently fall behind the app.
 */
import { FakeFs, norm } from './fs';
import { FakeKernels } from './kernel';

export { FakeFs, FakeKernels, norm };
export { defaultExec, TINY_PNG, TINY_SVG } from './kernel';
export type { Done, ExecContext, ExecHandler, KernelOutput } from './kernel';

type Callback = (data: unknown) => void;

export interface FakeTauri {
  fs: FakeFs;
  kernel: FakeKernels;
  /** Answers for the next `open()` dialogs, in order; `null` = cancelled. Empty queue = cancelled. */
  dialog: { open: (string | string[] | null)[]; save: (string | null)[]; asked: { kind: 'open' | 'save'; options: unknown }[] };
  /** Paths the OS "opened" the app with (`boot`, `take_opened_paths`). */
  openedPaths: string[];
  /** URLs / paths sent to the opener plugin. */
  opened: { cmd: string; args: unknown }[];
  /** Paths moved to the system trash. */
  trashed: string[];
  /** What was in the files moved there. */
  trashedTexts: string[];
  /** Make moving to the trash fail, as on a drive without one. */
  trashFails: boolean;
  /** Makes commands fail, as a full disk or a missing permission does: the error, or nothing to go on. Tauri rejects with strings. */
  fail: ((cmd: string, path: string) => string | undefined | false) | null;
  /** Makes commands take a while, as on a network drive. */
  delay: ((cmd: string) => Promise<unknown> | undefined) | null;
  /** Answers to `save-before-quit`: whether Carbon may quit. */
  quits: boolean[];
  windowTitle: string;
  windowTheme: string | null;
  /** Every command the app invoked, in order. */
  calls: { cmd: string; args: unknown }[];
  /** Commands the fake does not implement. */
  unknown: string[];
  /** Emit a Tauri event to the app's listeners. */
  emit(event: string, payload: unknown): void;
  /** Number of listeners per event. */
  listenerCount(event: string): number;
}

const COMMANDS_WITH_BODY = new Set(['plugin:fs|write_text_file', 'plugin:fs|write_file']);

export function createFakeTauri(win: any): FakeTauri {
  const callbacks = new Map<number, Callback>();
  const listeners = new Map<string, number[]>();
  const channels = new Map<number, number>(); // channel id → next message index
  let nextCb = 1;

  const runCallback = (id: number, data: unknown) => callbacks.get(id)?.(data);
  const sendToChannel = (channel: { id: number }, message: unknown) => {
    const index = channels.get(channel.id) ?? 0;
    channels.set(channel.id, index + 1);
    runCallback(channel.id, { index, message });
  };

  const fake: FakeTauri = {
    fs: new FakeFs(),
    kernel: null as unknown as FakeKernels,
    dialog: { open: [], save: [], asked: [] },
    openedPaths: [],
    opened: [],
    trashed: [],
    trashedTexts: [],
    trashFails: false,
    fail: null,
    delay: null,
    quits: [],
    windowTitle: '',
    windowTheme: null,
    calls: [],
    unknown: [],
    emit(event, payload) {
      for (const id of [...(listeners.get(event) ?? [])]) runCallback(id, { event, id, payload });
    },
    listenerCount: (event) => listeners.get(event)?.length ?? 0,
  };
  fake.kernel = new FakeKernels((e, p) => fake.emit(e, p));

  async function invoke(cmd: string, args: any = {}, options?: any): Promise<unknown> {
    fake.calls.push({ cmd, args });
    const fs = fake.fs;
    const waiting = fake.delay?.(cmd);
    if (waiting) await waiting;
    const error = fake.fail?.(cmd, options?.headers?.path ? decodeURIComponent(options.headers.path) : (args?.path ?? args?.from ?? ''));
    if (error) throw error;
    if (cmd.startsWith('plugin:fs|')) {
      const op = cmd.slice('plugin:fs|'.length);
      const opts = COMMANDS_WITH_BODY.has(cmd) ? JSON.parse(options?.headers?.options ?? 'null') : args.options;
      const path = COMMANDS_WITH_BODY.has(cmd) ? decodeURIComponent(options.headers.path) : args.path;
      switch (op) {
        case 'read_text_file':
        case 'read_file':
          return new Uint8Array(fs.read(path));
        case 'write_text_file':
        case 'write_file':
          if (opts?.append && fs.exists(path)) {
            const old = fs.read(path);
            const merged = new Uint8Array(old.length + args.length);
            merged.set(old);
            merged.set(args, old.length);
            fs.write(path, merged);
          } else fs.write(path, args as Uint8Array);
          return null;
        case 'exists':
          return fs.exists(path);
        case 'mkdir':
          fs.mkdir(path, !!opts?.recursive);
          return null;
        case 'read_dir':
          return fs.readDir(path);
        case 'remove':
          fs.remove(path, !!opts?.recursive);
          return null;
        case 'stat':
        case 'lstat':
          return fs.stat(path);
      }
    }
    switch (cmd) {
      case 'plugin:resources|close':
        fake.fs.unwatch(args.rid);
        return null;
      case 'plugin:event|listen': {
        const list = listeners.get(args.event) ?? [];
        list.push(args.handler);
        listeners.set(args.event, list);
        return args.handler;
      }
      case 'plugin:event|unlisten': {
        const list = listeners.get(args.event);
        if (list) listeners.set(args.event, list.filter((id) => id !== args.eventId));
        return null;
      }
      case 'plugin:event|emit':
      case 'plugin:event|emit_to':
        fake.emit(args.event, args.payload);
        return null;
      case 'plugin:dialog|open':
        fake.dialog.asked.push({ kind: 'open', options: args.options });
        return fake.dialog.open.length ? fake.dialog.open.shift() : null;
      case 'plugin:dialog|save':
        fake.dialog.asked.push({ kind: 'save', options: args.options });
        return fake.dialog.save.length ? fake.dialog.save.shift() : null;
      case 'plugin:opener|open_url':
      case 'plugin:opener|open_path':
      case 'plugin:opener|reveal_item_in_dir':
        fake.opened.push({ cmd, args });
        return null;
      case 'plugin:window|set_title':
        fake.windowTitle = args.value;
        return null;
      case 'plugin:window|set_theme':
        fake.windowTheme = args.value ?? null;
        return null;
      case 'plugin:window|theme':
        return fake.windowTheme ?? 'light';
      case 'open_folder':
        if (!fake.fs.isDir(args.path)) throw new Error(`Not a folder: ${args.path}`);
        fake.opened.push({ cmd, args });
        return null;
      case 'trash_path':
        if (fake.trashFails) throw new Error('Could not move it to the trash: no trash here');
        fake.trashedTexts.push(...fs.under(args.path).map((p) => fs.readText(p)));
        fs.remove(args.path, true);
        fake.trashed.push(args.path);
        return null;
      case 'rename_item':
        if (fs.exists(args.to) && !fs.isSame(args.from, args.to)) throw `Something is already at ${args.to}`;
        fs.mkdir(args.to.slice(0, args.to.lastIndexOf('/')), true);
        fs.rename(args.from, args.to);
        return null;
      case 'write_note':
        if (options.headers.new && fs.exists(decodeURIComponent(options.headers.path))) throw 'Could not write the note: File exists (os error 17)';
        fs.write(decodeURIComponent(options.headers.path), args as Uint8Array);
        return null;
      case 'finish_quit':
        fake.quits.push(args.quit);
        return null;
      case 'launch_milestones':
        return null;
      case 'scan_folder':
        return fs.scan(args.path);
      case 'watch_path': {
        const channel = args.onChange;
        return fs.watch([args.path], args.recursive, args.delayMs, (e) => sendToChannel(channel, [e]));
      }
      case 'boot': {
        const opened = fake.openedPaths.map((path) => ({ path, kind: fs.isDir(path) ? 'folder' : 'file' }));
        fake.openedPaths = [];
        const last = args.last;
        if (opened.length || !last || !fs.exists(last.path)) return { opened, last: null };
        const text = (path: string) => (fs.exists(path) ? fs.readText(path) : null);
        // As it is on disk, or not at all: the frontend reads it again to say what is wrong.
        const noteAt = (file: string, path: string) => {
          try {
            return { path, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.read(file)) };
          } catch {
            return null;
          }
        };
        if (last.kind === 'file') return { opened, last: { listing: null, settings: null, note: noteAt(last.path, last.path.split('/').pop()) } };
        const listing = fs.scan(last.path);
        const note = last.notes.find((n: string) => listing.files.includes(n));
        return { opened, last: { listing, settings: text(`${last.path}/.carbon/typst.json`), note: note ? noteAt(`${last.path}/${note}`, note) : null } };
      }
      case 'take_opened_paths': {
        const p = fake.openedPaths;
        fake.openedPaths = [];
        return p;
      }
      case 'python_check':
      case 'pip_run':
      case 'pip_list':
      case 'kernel_start':
      case 'kernel_exec':
      case 'kernel_input':
      case 'kernel_interrupt':
      case 'kernel_shutdown':
      case 'kernel_shutdown_all':
        return fake.kernel.handle(cmd, args);
    }
    fake.unknown.push(cmd);
    throw new Error(`fake tauri: unknown command ${cmd}`);
  }

  win.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback(cb: Callback, once = false) {
      const id = nextCb++;
      callbacks.set(id, (data) => {
        if (once) callbacks.delete(id);
        cb?.(data);
      });
      return id;
    },
    unregisterCallback: (id: number) => callbacks.delete(id),
    runCallback,
    callbacks,
    convertFileSrc: (p: string, protocol = 'asset') => `${protocol}://localhost/${encodeURIComponent(p)}`,
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
    plugins: {},
  };
  win.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener(_event: string, id: number) {
      callbacks.delete(id);
    },
  };
  return fake;
}

export function uninstallFakeTauri(win: any) {
  delete win.__TAURI_INTERNALS__;
  delete win.__TAURI_EVENT_PLUGIN_INTERNALS__;
}
