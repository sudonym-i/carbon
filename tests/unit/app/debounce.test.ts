import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { debounce } from '../../../src/app/state';

describe('debounce', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs once, after the burst pauses', () => {
    const fn = vi.fn();
    const d = debounce(fn, 100);
    for (let i = 0; i < 5; i++) (d(), vi.advanceTimersByTime(50));
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('still runs every maxWait during a long burst', () => {
    const fn = vi.fn();
    const d = debounce(fn, 100, 300);
    for (let i = 0; i < 20; i++) (d(), vi.advanceTimersByTime(50)); // 1 s of calls 50 ms apart
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(fn.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it('flush runs a pending call now; cancel drops it', () => {
    const fn = vi.fn();
    const d = debounce(fn, 100);
    d.flush();
    expect(fn).not.toHaveBeenCalled(); // nothing pending
    d();
    d.flush();
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1);
    d();
    d.cancel();
    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
