/**
 * Run the real Typst compiler in node: point typst.ts at the wasm files on
 * disk, and serve the app's bundled fonts (Vite asset paths like
 * `/src/typst/fonts/X.otf`) from the repository. Requests to the font CDN
 * throw, so a test fails if the app ever needs it again.
 *
 * Call `useLocalWasm()` after importing src/typst/render (which sets `?url`
 * options of its own) and before the first compile.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { $typst } from '@myriaddreamin/typst.ts/contrib/snippet';

// Directory of this file (ESM; vitest may also provide __dirname).
const HERE: string = (import.meta as any).dirname ?? __dirname;

const root = resolve(HERE, '../..');
const compiler = readFileSync(resolve(root, 'node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm'));
const renderer = readFileSync(resolve(root, 'node_modules/@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm'));

/** URLs the compiler fetched from the network (should stay empty). */
export const networkRequests: string[] = [];

export function useLocalWasm() {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('/')) return new Response(readFileSync(resolve(root, '.' + url.split('?')[0])));
    if (/^https:\/\/cdn\.jsdelivr\.net\//.test(url)) {
      networkRequests.push(url);
      throw new TypeError(`Font CDN request in a test: ${url}`);
    }
    return real(input, init);
  }) as typeof fetch;
  $typst.setCompilerInitOptions({ getModule: () => compiler });
  $typst.setRendererInitOptions({ getModule: () => renderer });
}
