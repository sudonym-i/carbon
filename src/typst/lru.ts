/**
 * Keeps what was used last, up to a total size. For rendered SVGs, which range
 * from a hundred bytes to megabytes, so counting entries says little.
 */
export class Lru<T> {
  private readonly entries = new Map<string, { value: T; size: number }>();
  private total = 0;

  constructor(readonly limit: number) {}

  get(key: string): T | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    // A Map keeps insertion order: the oldest use comes first.
    this.entries.delete(key);
    this.entries.set(key, e);
    return e.value;
  }

  /** `size` is the value's; the key's is added. One too large to keep is not kept. */
  set(key: string, value: T, size: number) {
    this.delete(key);
    const entry = { value, size: size + key.length };
    this.entries.set(key, entry);
    this.total += entry.size;
    for (const oldest of this.entries.keys()) {
      if (this.total <= this.limit) break;
      this.delete(oldest);
    }
  }

  delete(key: string) {
    this.total -= this.entries.get(key)?.size ?? 0;
    this.entries.delete(key);
  }

  clear() {
    this.entries.clear();
    this.total = 0;
  }
}
