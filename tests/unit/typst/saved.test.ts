import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A fresh launch of the app, sharing the database with the earlier ones. */
async function launch(build: string | null = 'build-1') {
  vi.resetModules();
  const saved = await import('../../../src/typst/saved');
  await saved.openSaved(build);
  return saved;
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

describe('renders kept between launches', () => {
  it('come back at the next launch, for the same rules and source only', async () => {
    const a = await launch();
    a.saveSvg('rules', '$x$', '<svg>x</svg>');
    await a.flushSaved();
    const b = await launch();
    expect(b.savedSvg('rules', '$x$')).toBe('<svg>x</svg>');
    expect(b.savedSvg('rules', '$y$')).toBeUndefined();
    expect(b.savedSvg('other rules', '$x$')).toBeUndefined();
  });

  it('do not outlive the build that made them', async () => {
    const a = await launch();
    a.saveSvg('rules', '$x$', 'old');
    await a.flushSaved();
    expect((await launch('build-2')).savedSvg('rules', '$x$')).toBeUndefined();
  });

  it('are not kept when they depend on anything outside the source', async () => {
    const a = await launch();
    a.saveSvg('', '#image("a.png")', 'svg');
    a.saveSvg('#import "@preview/cetz:0.3.4": *', '$x$', 'svg');
    a.saveSvg('', '#datetime.today().display()', 'svg');
    expect(a.savedSvg('', '#image("a.png")')).toBeUndefined();
    expect(a.savedSvg('#import "@preview/cetz:0.3.4": *', '$x$')).toBeUndefined();
    expect(a.savedSvg('', '#datetime.today().display()')).toBeUndefined();
  });

  it('drop the least recently used ones over the size limit', async () => {
    const a = await launch();
    for (let i = 0; i < 40; i++) a.saveSvg('rules', `$${i}$`, 'x'.repeat(50_000));
    a.savedSvg('rules', '$0$'); // used again
    await a.flushSaved();
    const b = await launch();
    expect(b.savedSvg('rules', '$0$')).toBeDefined();
    expect(b.savedSvg('rules', '$1$')).toBeUndefined();
    expect(b.savedSvg('rules', '$39$')).toBeDefined();
  });

  it('nothing is kept without a build to tie it to (the dev server)', async () => {
    const a = await launch(null);
    a.saveSvg('rules', '$x$', 'svg');
    expect(a.savedSvg('rules', '$x$')).toBeUndefined();
  });
});
