/**
 * Builds the web version: the same index.html and src/ as the desktop app, with
 * the modules in swaps.ts replaced.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { brotliCompressSync, constants as zlib, gzipSync } from 'node:zlib';
import { defineConfig, mergeConfig, normalizePath, type Plugin } from 'vite';
import shared from '../vite.config.ts';
import { NEW_NOTE_KEYS } from './app/platform.ts';
import { modules, packages } from './swaps.ts';

const root = resolve(import.meta.dirname, '..');
const at = (path: string) => normalizePath(join(root, path));

const swapped = new Map(Object.entries(modules).map(([from, to]) => [at(from), at(to)]));

const swap: Plugin = {
  name: 'carbon-swap',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!importer || !/^\.{1,2}\//.test(source)) return null;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    return (found && swapped.get(found.id.split('?')[0])) ?? null;
  },
};

const page: Plugin = {
  name: 'carbon-page',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => html.replace('/src/main.ts', '/web/main.ts').replaceAll('⌘N', NEW_NOTE_KEYS),
  },
};

/** Compress once here, at the best setting, and not on the server per visit. Takes most of a minute. */
const compress: Plugin = {
  name: 'carbon-compress',
  apply: (_, { mode }) => mode === 'production',
  writeBundle({ dir }) {
    for (const name of readdirSync(dir!, { recursive: true, encoding: 'utf8' })) {
      if (!/\.(html|js|css|wasm|otf|ttf)$/.test(name)) continue;
      const path = join(dir!, name);
      const bytes = readFileSync(path);
      writeFileSync(`${path}.br`, brotliCompressSync(bytes, { params: { [zlib.BROTLI_PARAM_LGWIN]: 24, [zlib.BROTLI_PARAM_SIZE_HINT]: bytes.length } }));
      writeFileSync(`${path}.gz`, gzipSync(bytes, { level: 9 }));
    }
  },
};

/** The policy the server sends, so that previews and tests run under it too. */
const policy = /Content-Security-Policy "(.+)"/.exec(readFileSync(join(import.meta.dirname, 'Caddyfile'), 'utf8'))![1];

export default mergeConfig(
  shared,
  defineConfig({
    root,
    cacheDir: 'node_modules/.vite-web',
    resolve: { alias: Object.entries(packages).map(([find, to]) => ({ find, replacement: at(to) })) },
    plugins: [swap, page, compress],
    build: { outDir: 'web/dist' },
    server: { port: 5183 },
    preview: { port: 5184, strictPort: true, headers: { 'Content-Security-Policy': policy } },
  }),
);
