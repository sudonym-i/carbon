import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

/**
 * Test projects:
 *  - unit:        pure modules, node (DOM-dependent files opt in with `@vitest-environment happy-dom`)
 *  - integration: the real app modules in happy-dom, behind the fake Tauri backend (tests/support/fakeTauri)
 *  - typst:       real Typst compiler (wasm) in node; slower, run with `pnpm test:typst`
 *  - web:         the web version's own modules (web/)
 *  - perf:        timings written to perf/results/*.json, checked by scripts/perf-report.mjs
 */
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      coverage: {
        provider: 'v8',
        include: ['src/**/*.ts'],
        exclude: ['src/typst/ref/**', 'src/icons.ts'],
        reporter: ['text-summary', 'html', 'json-summary'],
        thresholds: {
          'src/typst/parse.ts': { lines: 80 },
          'src/python/cells.ts': { lines: 80 },
          'src/typst/settings.ts': { lines: 80 },
          'src/vault.ts': { lines: 80 },
        },
      },
      projects: [
        { extends: true, test: { name: 'unit', include: ['tests/unit/**/*.test.ts'], environment: 'node' } },
        {
          extends: true,
          test: {
            name: 'integration',
            include: ['tests/integration/**/*.test.ts'],
            environment: 'happy-dom',
            setupFiles: ['tests/support/integration-setup.ts'],
            testTimeout: 15000,
          },
        },
        { extends: true, test: { name: 'typst', include: ['tests/typst/**/*.test.ts'], environment: 'node', testTimeout: 120000, hookTimeout: 120000 } },
        { extends: true, test: { name: 'web', include: ['web/tests/**/*.test.ts'], environment: 'node' } },
        // Performance measurements (`pnpm perf`): one file at a time so timings don't compete.
        {
          extends: true,
          test: { name: 'perf', include: ['tests/perf/**/*.perf.ts'], environment: 'node', testTimeout: 300000, hookTimeout: 120000, fileParallelism: false },
        },
      ],
    },
  }),
);
