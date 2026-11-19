import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: {
    // typst.ts loads its wasm modules at runtime; don't pre-bundle them.
    exclude: ['@myriaddreamin/typst-ts-web-compiler', '@myriaddreamin/typst-ts-renderer'],
  },
});
