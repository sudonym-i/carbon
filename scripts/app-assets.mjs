/**
 * Prepares what the app embeds, after `pnpm build` (run by `tauri build`):
 *  - dist-app/: the web UI from dist/ without the Typst compiler;
 *  - src-tauri/compiler/: the compiler, packed as small as Brotli can. Tauri's
 *    own packing of assets is about 1 MB larger, and only unpacks once the page
 *    asks. src-tauri/src/compiler.rs starts on it as soon as the app does.
 *
 * Packing takes most of a minute, so it is only done again for another compiler.
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants as z } from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url));
const isCompiler = (f) => /typst_ts_web_compiler_bg[^/]*\.wasm$/.test(f);

const assets = join(root, 'dist/assets');
const found = readdirSync(assets).filter(isCompiler);
if (found.length !== 1) throw new Error(`expected one Typst compiler in dist/assets, found ${found.length}`);

const out = join(root, 'dist-app');
rmSync(out, { recursive: true, force: true });
cpSync(join(root, 'dist'), out, { recursive: true, filter: (f) => !isCompiler(f) });

const wasm = readFileSync(join(assets, found[0]));
const hash = createHash('sha256').update(wasm).digest('hex');
const dir = join(root, 'src-tauri/compiler');
const packed = join(dir, 'compiler.wasm.br');
const from = join(dir, 'packed-from.txt');
if (!existsSync(packed) || !existsSync(from) || readFileSync(from, 'utf8') !== hash) {
  console.log('Packing the Typst compiler…');
  mkdirSync(dir, { recursive: true });
  writeFileSync(packed, brotliCompressSync(wasm, { params: { [z.BROTLI_PARAM_QUALITY]: 11, [z.BROTLI_PARAM_LGWIN]: 24, [z.BROTLI_PARAM_SIZE_HINT]: wasm.length } }));
  writeFileSync(from, hash);
}
