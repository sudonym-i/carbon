import { describe, expect, it } from 'vitest';
import { bootApp } from '../support/app';

describe('boot', () => {
  it('shows the start screen without a last folder', async () => {
    const app = await bootApp();
    expect(app.state.vault.get()).toBeNull();
    expect(app.fake.unknown).toEqual([]);
  });

  it('reopens the last folder and its first note', async () => {
    const app = await bootApp({ folder: '/notes', files: { '/notes/b.typ': '= B', '/notes/a.typ': '= A\n\nHello' } });
    expect(app.state.files.get()).toEqual(['a.typ', 'b.typ']);
    expect(app.state.current.get()).toBe('a.typ');
    expect(app.view().state.doc.toString()).toBe('= A\n\nHello');
    expect(app.fake.unknown).toEqual([]);
  });
});
