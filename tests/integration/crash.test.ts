/** A bug in one part of the app must not cost anyone their text. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootApp, until } from '../support/app';

afterEach(() => vi.unstubAllGlobals());

const broken = () => {
  throw new Error('a bug');
};

describe('when a part of the app crashes', () => {
  it.each(['editorState', 'saveStatus', 'current', 'tabs', 'activeTab', 'files'] as const)('on every change of %s, notes are still opened, typed in and saved', async (name) => {
    const reported = vi.fn();
    vi.stubGlobal('reportError', reported);
    const app = await bootApp({ folder: '/n', files: { '/n/a.typ': 'one', '/n/b.typ': 'two' } });
    // First in line, before the app's own.
    const heard = vi.fn();
    app.state[name].subscribe(broken);
    app.state[name].subscribe(heard);
    app.type(' more');
    await until(() => app.fake.fs.readText('/n/a.typ') === 'one more', { message: 'a.typ to be saved' });
    await app.notes.openNote('b.typ');
    app.type(' more');
    await app.notes.flushSave();
    expect(app.fake.fs.readText('/n/b.typ')).toBe('two more');
    await app.notes.newNote();
    expect(heard).toHaveBeenCalled();
    expect(reported).toHaveBeenCalledWith(new Error('a bug'));
  });
});
