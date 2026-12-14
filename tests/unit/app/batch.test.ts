import { describe, expect, it, vi } from 'vitest';
import { batch, signal } from '../../../src/app/state';

describe('batch', () => {
  it('calls a subscriber to several signals once, with everything set', () => {
    const a = signal(0);
    const b = signal(0);
    const seen: number[][] = [];
    const fn = () => void seen.push([a.get(), b.get()]);
    a.subscribe(fn);
    b.subscribe(fn);
    batch(() => (a.set(1), b.set(2)));
    expect(seen).toEqual([[1, 2]]);
    a.set(3);
    expect(seen).toHaveLength(2);
  });

  it('passes the final value, and nothing when nothing changed', () => {
    const a = signal(0);
    const fn = vi.fn();
    a.subscribe(fn);
    batch(() => (a.set(1), a.set(2)));
    expect(fn.mock.calls).toEqual([[2]]);
    batch(() => a.set(2));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('still notifies when the batch throws, and nested batches end together', () => {
    const a = signal(0);
    const fn = vi.fn();
    a.subscribe(fn);
    expect(() => batch(() => (batch(() => a.set(1)), expect(fn).not.toHaveBeenCalled(), a.set(2), JSON.parse('{')))).toThrow();
    expect(fn.mock.calls).toEqual([[2]]);
  });
});
