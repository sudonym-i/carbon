import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tarGz } from '../../support/tar';

type Pkgs = typeof import('../../../src/typst/packages');
let pkgs: Pkgs;
let fetchMock: ReturnType<typeof vi.fn>;
let registry: Record<string, Uint8Array>;

beforeEach(async () => {
  // Fresh module state (in-memory archive map) and a fresh IndexedDB per test.
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  registry = {};
  fetchMock = vi.fn(async (url: string) => {
    const key = url.replace('https://packages.typst.org/preview/', '').replace('.tar.gz', '');
    const body = registry[key];
    return body ? new Response(body as BlobPart) : new Response('not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  pkgs = await import('../../../src/typst/packages');
});
afterEach(() => vi.unstubAllGlobals());

describe('prefetchPackages', () => {
  it('does nothing without @preview imports', async () => {
    await pkgs.prefetchPackages('#set text(red)');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('downloads imports and their transitive dependencies once', async () => {
    registry['a-1.0.0'] = await tarGz({ 'lib.typ': '#import "@preview/b:2.0.0": *' });
    registry['b-2.0.0'] = await tarGz({ 'lib.typ': '#let b = 1' });
    await Promise.all([pkgs.prefetchPackages('#import "@preview/a:1.0.0": *'), pkgs.prefetchPackages('#import "@preview/a:1.0.0"')]);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      'https://packages.typst.org/preview/a-1.0.0.tar.gz',
      'https://packages.typst.org/preview/b-2.0.0.tar.gz',
    ]);
    await pkgs.prefetchPackages('#import "@preview/a:1.0.0"');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await pkgs.cachedPackages()).toEqual(['b-2.0.0', 'a-1.0.0']);
  });

  it('serves from IndexedDB after a restart (offline)', async () => {
    registry['c-0.1.0'] = await tarGz({ 'lib.typ': '' });
    await pkgs.prefetchPackages('@preview/c:0.1.0');
    await new Promise((r) => setTimeout(r, 20)); // let the IDB put settle
    vi.resetModules();
    fetchMock.mockImplementation(async () => {
      throw new TypeError('offline');
    });
    const fresh: Pkgs = await import('../../../src/typst/packages');
    await fresh.prefetchPackages('@preview/c:0.1.0');
    expect(await fresh.cachedPackages()).toContain('c-0.1.0');
  });

  it('missing packages and network errors do not throw', async () => {
    await expect(pkgs.prefetchPackages('@preview/nope:1.0.0')).resolves.toBeUndefined();
    fetchMock.mockRejectedValue(new TypeError('offline'));
    await expect(pkgs.prefetchPackages('@preview/other:1.0.0')).resolves.toBeUndefined();
  });

  it('tries again after a dropped connection or a server error, also for dependencies', async () => {
    registry['a-1.0.0'] = await tarGz({ 'lib.typ': '#import "@preview/b:2.0.0": *' });
    registry['b-2.0.0'] = await tarGz({ 'lib.typ': '' });
    const real = fetchMock.getMockImplementation() as (url: string) => Promise<Response>;
    const failures = [() => Promise.reject(new TypeError('reset')), () => Promise.resolve(new Response('', { status: 503 }))];
    fetchMock.mockImplementation((url: string) => (url.includes('/b-') && failures.shift()?.()) || real(url));
    await pkgs.prefetchPackages('@preview/a:1.0.0');
    expect(await pkgs.cachedPackages()).toEqual(['b-2.0.0', 'a-1.0.0']);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('does not try again for a package that does not exist, or when offline', async () => {
    await pkgs.prefetchPackages('@preview/nope:1.0.0');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.stubGlobal('navigator', { onLine: false });
    fetchMock.mockRejectedValue(new TypeError('offline'));
    await pkgs.prefetchPackages('@preview/other:1.0.0');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a corrupt archive is kept but yields no dependencies', async () => {
    registry['bad-1.0.0'] = new Uint8Array([1, 2, 3]);
    await pkgs.prefetchPackages('@preview/bad:1.0.0');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('packageHint', () => {
  it('explains not-found errors online and offline', () => {
    vi.stubGlobal('navigator', { onLine: true });
    expect(pkgs.packageHint('package not found (searched for @preview/x:1.0.0)')).toMatch(/exact version/);
    vi.stubGlobal('navigator', { onLine: false });
    expect(pkgs.packageHint('failed to download package')).toMatch(/offline/);
  });
  it('explains missing versions', () => {
    expect(pkgs.packageHint('package specification is missing version')).toMatch(/full form/);
  });
  it('says nothing for other errors', () => {
    expect(pkgs.packageHint('unknown variable: x')).toBe('');
  });
});
