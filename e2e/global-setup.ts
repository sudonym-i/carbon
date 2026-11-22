/** Bundle the fake Tauri backend into one browser script before the E2E run. */
import { build } from 'vite';
import { resolve } from 'node:path';

// Directory of this file (ESM; vitest may also provide __dirname).
const HERE: string = (import.meta as any).dirname ?? __dirname;

export default async function globalSetup() {
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      lib: { entry: resolve(HERE, '../tests/support/fakeTauri/browser.ts'), formats: ['iife'], name: 'carbonFakeTauri', fileName: () => '.fake-tauri.js' },
      outDir: HERE,
      emptyOutDir: false,
      minify: false,
      write: true,
    },
  });
}
