import { defineConfig } from 'vite';

// Served to the Tauri webview (see src-tauri/tauri.conf.json): fixed port, and
// keep Rust output on screen.
export default defineConfig({
  clearScreen: false,
  optimizeDeps: {
    // typst.ts loads its wasm modules at runtime; don't pre-bundle them.
    exclude: ['@myriaddreamin/typst-ts-web-compiler', '@myriaddreamin/typst-ts-renderer'],
  },
  server: {
    port: 5173,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
});
