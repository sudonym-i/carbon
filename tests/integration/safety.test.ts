/**
 * Ways to lose or damage a note that a kinder disk than the real one hides:
 * text that is not UTF-8, Windows line endings.
 */
import { describe, expect, it } from 'vitest';
import { bootApp, until } from '../support/app';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('text as it is on disk', () => {
  const bytes = (...b: number[]) => new Uint8Array(b);
  // “= Café” in Latin-1.
  const latin1 = bytes(0x3d, 0x20, 0x43, 0x61, 0x66, 0xe9);

  it.each(['folder', 'file'] as const)('a note that is not UTF-8 is not opened, and not touched (%s)', async (kind) => {
    const app = await bootApp({ [kind]: kind === 'folder' ? '/n' : '/n/a.typ', files: { '/n/a.typ': latin1 } });
    await until(() => app.toasts().some((t) => /not UTF-8/.test(t)), { message: 'toast' });
    expect(app.state.current.get()).toBeNull();
    await app.notes.flushSave();
    expect([...app.fake.fs.read('/n/a.typ')]).toEqual([...latin1]);
  });

  it.each([
    ['Windows line endings', '= A\r\n\r\ntext\r\n', '= A\n\ntext\n', '= A\r\n\r\ntext\r\nnew\r\nend'],
    ['a byte order mark', '\ufeff= A\n', '= A\n', '\ufeff= A\nnew\nend'],
    ['both', '\ufeff= A\r\n', '= A\n', '\ufeff= A\r\nnew\r\nend'],
    ['plain', '= A\n', '= A\n', '= A\nnew\nend'],
  ])('keeps %s', async (_what, disk, shown, saved) => {
    const raw = (app: Awaited<ReturnType<typeof bootApp>>, p: string) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(app.fake.fs.read(p));
    // Read at launch, and read later.
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': disk, '/n/b.typ': disk } });
    for (const note of ['a.typ', 'b.typ']) {
      await app.notes.openNote(note);
      expect(app.view().state.doc.toString()).toBe(shown);
      app.type('new\nend');
      await app.notes.flushSave();
      expect(raw(app, `/n/${note}`)).toBe(saved);
    }
    // Also under a new name, and after our own write was reported back.
    await wait(20);
    await app.notes.renameCurrent('c');
    app.type('!');
    await app.notes.flushSave();
    expect(raw(app, '/n/c.typ')).toBe(`${saved}!`);
    expect(app.view().state.doc.toString()).toBe(`${shown}new\nend!`);
  });
});
