import { describe, expect, it } from 'vitest';
import { baseName, FileVault, FolderVault, fromRef, parentDir, vaultRef } from '../../src/vault';
import { dirOf, displayName, signal } from '../../src/app/state';

describe('path helpers', () => {
  it.each([
    ['/a/b/c.typ', 'c.typ', '/a/b'],
    ['/a/b/', 'b', '/a'],
    ['/a', 'a', '/'],
    ['C:\\Users\\me\\notes', 'notes', 'C:\\Users\\me'],
    ['C:\\notes\\', 'notes', 'C:'],
  ])('%s', (p, base, parent) => {
    expect(baseName(p)).toBe(base);
    expect(parentDir(p)).toBe(parent);
  });

  it('vaults join with the root separator', () => {
    expect(new FolderVault('/notes/').abs('sub/a.typ')).toBe('/notes/sub/a.typ');
    expect(new FolderVault('C:\\notes').abs('sub/a.typ')).toBe('C:\\notes\\sub\\a.typ');
  });

  it('FileVault exposes its folder and name', () => {
    const v = new FileVault('/x/y/Paper.typ');
    expect([v.root, v.file, v.name]).toEqual(['/x/y', 'Paper.typ', 'Paper']);
  });

  it('refs round-trip', () => {
    for (const v of [new FolderVault('/n'), new FileVault('/n/a.typ')]) {
      const back = fromRef(vaultRef(v));
      expect(back.kind).toBe(v.kind);
      expect(vaultRef(back)).toEqual(vaultRef(v));
    }
  });

  it('displayName and dirOf', () => {
    expect(displayName('sub/deep/Note.typ')).toBe('Note');
    expect(dirOf('sub/deep/Note.typ')).toBe('sub/deep/');
    expect(dirOf('Note.typ')).toBe('');
  });
});

describe('signal', () => {
  it('notifies on change only, and unsubscribes', () => {
    const s = signal(1);
    const seen: number[] = [];
    const off = s.subscribe((v) => seen.push(v));
    s.set(1);
    s.set(2);
    s.set(NaN);
    s.set(NaN); // Object.is(NaN, NaN)
    off();
    s.set(3);
    expect(seen).toEqual([2, NaN]);
    expect(s.get()).toBe(3);
  });
});
