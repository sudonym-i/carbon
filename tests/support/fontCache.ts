/**
 * typst.ts downloads its fonts from jsDelivr on first use. Tests route those
 * requests through `.cache/typst-fonts/` (write-through), so after one online
 * run they work offline and CI can cache the folder.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Directory of this file (ESM; vitest may also provide __dirname).
const HERE: string = (import.meta as any).dirname ?? __dirname;

export const FONT_HOST = /^https:\/\/cdn\.jsdelivr\.net\/gh\/typst\/typst-assets@[^/]+\/files\/fonts\//;
export const FONT_DIR = resolve(HERE, '../../.cache/typst-fonts');

export const fontFile = (url: string) => resolve(FONT_DIR, url.replace(FONT_HOST, '').replace(/[^\w.-]/g, '_'));

/** Cached bytes for a font URL, downloading (and storing) them on a miss. */
export async function cachedFont(url: string, fetchImpl: typeof fetch = fetch): Promise<Uint8Array | null> {
  const file = fontFile(url);
  if (existsSync(file)) return readFileSync(file);
  const res = await fetchImpl(url);
  if (!res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  mkdirSync(FONT_DIR, { recursive: true });
  writeFileSync(file, bytes);
  return bytes;
}

/** Patch global fetch (node) so font requests go through the cache. */
export function installFontCache() {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (FONT_HOST.test(url)) {
      const bytes = await cachedFont(url, real);
      return bytes ? new Response(bytes as BlobPart) : new Response(null, { status: 404 });
    }
    return real(input, init);
  }) as typeof fetch;
}
