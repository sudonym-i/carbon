/**
 * Run the real Typst compiler in node: point typst.ts at the wasm files on
 * disk, and serve the app's bundled fonts (Vite asset paths like
 * `/src/typst/fonts/X.otf`) from the repository. Requests to the font CDN
 * throw, so a test fails if the app ever needs it again.
 *
 * Node has no Worker, so render.ts runs the compiler (src/typst/engine.ts)
 * in-process. This module loads the engine first, which sets `?url` wasm
 * options of its own; `useLocalWasm()` then replaces them. Call it before the
 * first compile.
 *
 * The compiler reads fonts it was given lazily with a synchronous request;
 * a minimal XMLHttpRequest serves those from the repository too.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { $typst } from '@myriaddreamin/typst.ts/contrib/snippet';
import '../../src/typst/engine';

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
  (globalThis as any).XMLHttpRequest ??= class {
    status = 0;
    response: string | null = null;
    private url = '';
    overrideMimeType() {}
    open(_method: string, url: string) {
      this.url = url;
    }
    send() {
      if (!this.url.startsWith('/')) throw new TypeError(`Network request in a test: ${this.url}`);
      this.response = readFileSync(resolve(root, '.' + this.url.split('?')[0])).toString('latin1');
      this.status = 200;
    }
  };
  $typst.setCompilerInitOptions({ getModule: () => compiler });
  $typst.setRendererInitOptions({ getModule: () => renderer });
}
