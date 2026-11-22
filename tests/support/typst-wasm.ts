/**
 * Point typst.ts at the wasm files on disk (in node there is no URL to fetch).
 * Call `useLocalWasm()` after importing src/typst/render (which sets `?url`
 * options of its own) and before the first compile.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { $typst } from '@myriaddreamin/typst.ts/contrib/snippet';
import { installFontCache } from './fontCache';

// Directory of this file (ESM; vitest may also provide __dirname).
const HERE: string = (import.meta as any).dirname ?? __dirname;

const root = resolve(HERE, '../..');
const compiler = readFileSync(resolve(root, 'node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm'));
const renderer = readFileSync(resolve(root, 'node_modules/@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm'));
export function useLocalWasm() {
  installFontCache();
  $typst.setCompilerInitOptions({ getModule: () => compiler });
  $typst.setRendererInitOptions({ getModule: () => renderer });
}
