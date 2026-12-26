/**
 * No sequence of actions loses text. Random ones run against the app: typing,
 * switching, creating, renaming, moving, deleting, other programs changing the
 * same files, saves that fail, slow disks, changing folders, quitting.
 *
 * Every piece of text typed, and the text every file starts with, is unique.
 * In the end each must be in exactly one file (or in the trash), unless another
 * program overwrote or deleted it, or the user left after being told that it
 * could not be saved. Typing in a note wins over what another program does to
 * it at the same moment.
 *
 *   CARBON_RUNS=10000 pnpm test:slow safety    # longer than the default
 *   CARBON_REPLAY='[[…],[…]]' pnpm test:slow safety    # one counterexample again, with what the app asked of the disk
 */
import fc from 'fast-check';
import { afterEach, expect, it, vi } from 'vitest';
import { bootApp, type App } from '../support/app';

const RUNS = Number(process.env.CARBON_RUNS) || 300;
const FULL = 'No space left on device (os error 28)';

const NFC = 'é';
const NFD = NFC.normalize('NFD');
const name = fc.constantFrom('a', 'A', 'b', 'B', NFC, NFD, 'Untitled', 'untitled', 'new');
const dir = fc.constantFrom('', 'sub/', 'Sub/', 'other/');
/** Picks one of the notes there are at that moment. */
const nth = fc.nat(20);

const op = fc.oneof(
  { weight: 6, arbitrary: fc.record({ do: fc.constant('type' as const) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('open' as const), nth }) },
  fc.record({ do: fc.constant('newTab' as const) }),
  fc.record({ do: fc.constant('closeTab' as const) }),
  fc.record({ do: fc.constant('newNote' as const) }),
  fc.record({ do: fc.constant('create' as const), dir, name }),
  fc.record({ do: fc.constant('createIn' as const), dir, name }),
  { weight: 3, arbitrary: fc.record({ do: fc.constant('rename' as const), name }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('move' as const), nth, dir }) },
  fc.record({ do: fc.constant('moveFolder' as const), dir }),
  fc.record({ do: fc.constant('delete' as const), nth }),
  fc.record({ do: fc.constant('deleteFolder' as const) }),
  { weight: 2, arbitrary: fc.record({ do: fc.constant('outsideWrite' as const), nth }) },
  fc.record({ do: fc.constant('outsideDelete' as const), nth }),
  fc.record({ do: fc.constant('outsideCreate' as const), dir, name }),
  { weight: 2, arbitrary: fc.record({ do: fc.constant('full' as const), on: fc.boolean() }) },
  fc.record({ do: fc.constant('blur' as const) }),
  fc.record({ do: fc.constant('switch' as const) }),
  fc.record({ do: fc.constant('quit' as const) }),
);
type Op = typeof op extends fc.Arbitrary<infer T> ? T : never;
/** How long until the next action: at once, before the last one is done, or after everything settled. */
const step = fc.record({ op, then: fc.constantFrom(0, 0, 5, 50, 450, 1000) });

let app: App;
let run = 0;
let mark = 0;
const unique = () => `⟦${++mark}⟧`;
const marks = (text: string) => text.match(/⟦\d+⟧/g) ?? [];

afterEach(() => vi.useRealTimers());

async function play(steps: { op: Op; then: number }[], delays: number[]) {
  const { fake, notes, state } = app;
  const root = `/run${++run}`;
  /** Texts that must be somewhere in the end. */
  const kept = new Set<string>();
  const seed = () => {
    const m = unique();
    kept.add(m);
    return `${m}\n`;
  };
  fake.fail = fake.delay = null;
  // Everything looks through all of it: thousands of old folders would add up.
  await notes.loadVault(null);
  fake.fs.files.clear();
  fake.fs.dirs.clear();
  fake.fs.dirs.add('/');
  fake.calls.length = 0;
  localStorage.clear();
  fake.fs.seed({ [`${root}/x/a.typ`]: seed(), [`${root}/x/b.typ`]: seed(), [`${root}/x/${NFD}.typ`]: seed(), [`${root}/x/sub/a.typ`]: seed(), [`${root}/x/sub/c.typ`]: seed(), [`${root}/y/a.typ`]: seed(), [`${root}/y/untitled.typ`]: seed() });
  const { FolderVault } = await import('../../src/vault');
  await notes.loadVault(new FolderVault(`${root}/x`));
  fake.trashedTexts.length = 0;
  let call = 0;
  fake.delay = () => {
    const ms = delays.length ? delays[call++ % delays.length] : 0;
    return ms ? new Promise((r) => setTimeout(r, ms)) : undefined;
  };

  const vaultRoot = () => state.vault.get()!.root;
  const texts = () => fake.fs.under(root).map((p) => fake.fs.readText(p));
  const onDisk = () => new Set([...texts(), ...fake.trashedTexts].flatMap(marks));
  const missing = () => {
    const saved = onDisk();
    return [...kept].filter((m) => !saved.has(m));
  };
  /** Folders are picked in the file tree: one that is there, or the top. */
  const folder = (dir: string) => state.folders.get().map((f) => `${f}/`).find((f) => f.toLowerCase() === dir.toLowerCase()) ?? '';
  const pick = (n: number) => state.files.get()[n % (state.files.get().length || 1)];
  /** Another program is about to replace or delete the file: what is in it now is its doing. */
  const release = (path: string) => {
    for (const p of fake.fs.under(path)) for (const m of marks(fake.fs.readText(p))) kept.delete(m);
  };
  /** The user deletes `path`: to the trash, but for edits a full disk did not take. */
  const confirm = async (path: string, job: Promise<unknown>) => {
    const open = missing();
    const abs = `${vaultRoot()}/${path}`;
    const before = fake.trashed.length;
    deleting++;
    await Promise.resolve();
    document.querySelector('dialog')?.close('ok');
    await job;
    deleting--;
    // By what went to the trash: another note may have the name by now.
    if (everFull && fake.trashed.indexOf(abs, before) >= 0) for (const m of open) if (!onDisk().has(m)) kept.delete(m);
  };

  const act = async (o: Op): Promise<unknown> => {
    switch (o.do) {
      case 'type': {
        if (!state.current.get() || deleting) return;
        const m = unique();
        kept.add(m);
        typedAt.set(m, Date.now());
        return app.type(m);
      }
      case 'open':
        return pick(o.nth) && notes.openNote(pick(o.nth));
      case 'newTab':
        return notes.newTab();
      case 'closeTab':
        return notes.closeTab();
      case 'newNote':
        return notes.newNote();
      case 'create':
        return notes.createNote(o.dir + o.name);
      case 'createIn':
        return notes.createNoteIn(folder(o.dir), o.name);
      case 'rename':
        return notes.renameCurrent(o.name);
      case 'move':
        return pick(o.nth) && notes.moveItem(pick(o.nth), folder(o.dir));
      case 'moveFolder':
        return notes.moveItem('sub', folder(o.dir));
      case 'delete':
        return pick(o.nth) && confirm(pick(o.nth), notes.deleteNote(pick(o.nth)));
      case 'deleteFolder':
        return confirm('sub', notes.deleteFolder('sub'));
      case 'outsideWrite': {
        const path = pick(o.nth) && `${vaultRoot()}/${pick(o.nth)}`;
        if (!path || !fake.fs.exists(path)) return;
        release(path);
        return fake.fs.externalWrite(path, 'theirs\n');
      }
      case 'outsideDelete': {
        const path = pick(o.nth) && `${vaultRoot()}/${pick(o.nth)}`;
        if (!path || !fake.fs.exists(path)) return;
        release(path);
        return fake.fs.externalRemove(path);
      }
      case 'outsideCreate': {
        const path = `${vaultRoot()}/${o.dir}${o.name}.typ`;
        if (!fake.fs.isDir(`${vaultRoot()}/${o.dir}`) || fake.fs.exists(path)) return;
        const m = unique();
        // In place of a note that is open here, it counts as an outside edit of that one.
        if (!state.tabs.get().some((t) => t.path?.normalize('NFC').toLowerCase() === `${o.dir}${o.name}.typ`.normalize('NFC').toLowerCase())) kept.add(m);
        return fake.fs.externalWrite(path, m);
      }
      case 'full':
        everFull ||= o.on;
        fake.fail = o.on ? (cmd) => cmd === 'write_note' && FULL : null;
        return;
      case 'blur':
        return window.dispatchEvent(new Event('blur'));
      case 'switch': {
        const to = new FolderVault(vaultRoot().endsWith('/x') ? `${root}/y` : `${root}/x`);
        return notes.loadVault(to).then(
          (switched) => {
            // Whatever else is not on disk now has to turn up in the end.
            if (switched) for (const m of missing()) if (told.has(m)) kept.delete(m);
          },
          (e) => {
            expect(String(e)).toMatch(/could not be saved/);
            missing().forEach((m) => told.add(m));
          },
        );
      }
      case 'quit': {
        const before = new Set(kept);
        if (await notes.saveBeforeQuit()) {
          // Also what was typed while it saved, but not at the very moment it was done.
          const lost = missing().filter((m) => !told.has(m) && (before.has(m) || typedAt.get(m)! < Date.now()));
          expect(lost, 'lost by quitting').toEqual([]);
        } else missing().forEach((m) => told.add(m));
      }
    }
  };

  /** Texts that were not saved when the user was told so. */
  const told = new Set<string>();
  const typedAt = new Map<string, number>();
  let everFull = false;
  let deleting = 0;
  const jobs: Promise<unknown>[] = [];
  const failures: unknown[] = [];
  for (const { op, then } of steps) {
    jobs.push(act(op).catch((e) => failures.push(e)));
    if (then) await vi.advanceTimersByTimeAsync(then);
  }
  fake.fail = null;
  await vi.advanceTimersByTimeAsync(20_000);
  await Promise.all(jobs);
  if (failures.length) throw failures[0];
  await notes.flushSave();

  const all = texts().flatMap(marks);
  expect(missing(), 'lost').toEqual([]);
  expect(all.filter((m, i) => all.indexOf(m) !== i), 'in two files').toEqual([]);
  expect(state.saveStatus.get()).not.toBe('Save failed');
  // Nothing half-done left behind for the next run.
  document.querySelectorAll('dialog').forEach((d) => d.remove());
  document.querySelector('#toasts')!.replaceChildren();
}

it(`no sequence of actions loses text (${RUNS} sequences)`, { timeout: 60_000 + RUNS * 200 }, async () => {
  app = await bootApp({ folder: '/start', files: { '/start/a.typ': '' } });
  vi.useFakeTimers();
  if (process.env.CARBON_REPLAY) {
    const [steps, delays] = JSON.parse(process.env.CARBON_REPLAY);
    await play(steps, delays).finally(() => {
      for (const { cmd, args } of app.fake.calls) console.log(cmd, args instanceof Uint8Array ? JSON.stringify(new TextDecoder().decode(args)) : JSON.stringify(args));
    });
    return;
  }
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 14 }), fc.array(fc.constantFrom(0, 0, 3, 30, 200), { maxLength: 6 }), play),
    { numRuns: RUNS, seed: Number(process.env.CARBON_SEED) || undefined, endOnFailure: false },
  );
});
