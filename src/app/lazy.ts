/**
 * A module loaded on first use and kept out of the startup bundle. `prefetch`
 * fetches it once the app is idle, so opening the UI later has no wait.
 */
import { toast } from './ui';

export interface Lazy<T> {
  /** The module, loading it if needed. */
  get(): Promise<T>;
  /** The module if it has loaded, for synchronous use. */
  now(): T | undefined;
  /** Load it in the background once the app has settled. */
  prefetch(): void;
}

export function lazy<T>(load: () => Promise<T>, what: string): Lazy<T> {
  let pending: Promise<T> | null = null;
  let value: T | undefined;
  // A failed load (e.g. a chunk the webview couldn't read) is retried next time.
  const fetch = () =>
    (pending ??= load().then(
      (m) => (value = m),
      (e) => {
        pending = null;
        throw e;
      },
    ));
  const get = () =>
    fetch().catch((e) => {
      toast(String((e as Error)?.message ?? e), { kind: 'error', title: `Could not load ${what}` });
      throw e;
    });
  return {
    get,
    now: () => value,
    prefetch: () => whenIdle(() => void fetch().catch(() => undefined)),
  };
}

/** After boot work is done: a short delay, then the next idle period. */
function whenIdle(fn: () => void) {
  window.setTimeout(() => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(fn, { timeout: 4000 });
    else fn();
  }, 1500);
}
