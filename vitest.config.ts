import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

/** Heavy or timing-sensitive tests: kept out of `pnpm test` and CI. */
const SLOW = '**/*.slow.test.ts';
const integration = {
  environment: 'happy-dom' as const,
  setupFiles: ['tests/support/integration-setup.ts'],
  testTimeout: 15000,
};

/**
 * Test projects:
 *  - unit:        pure modules, node (DOM-dependent files opt in with `@vitest-environment happy-dom`)
 *  - integration: the real app modules in happy-dom, behind the fake Tauri backend (tests/support/fakeTauri)
 *  - unit-slow, integration-slow: `*.slow.test.ts`, the same setups for tests that are CPU-heavy or race
 *                 the wall clock; run before each commit (.githooks/pre-commit), not in CI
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
        // What notes can be lost in, and what must not lose ground.
        thresholds: {
          lines: 75,
          'src/app/notes.ts': { lines: 93, branches: 75 },
          'src/app/settings.ts': { lines: 93 },
          'src/app/state.ts': { lines: 93 },
          'src/vault.ts': { lines: 88 },
          'src/typst/parse.ts': { lines: 95 },
          'src/typst/settings.ts': { lines: 95 },
          'src/python/cells.ts': { lines: 92 },
          'src/python/run.ts': { lines: 88 },
        },
      },
      projects: [
        { extends: true, test: { name: 'unit', include: ['tests/unit/**/*.test.ts'], exclude: [SLOW], environment: 'node' } },
        { extends: true, test: { name: 'unit-slow', include: ['tests/unit/**/*.slow.test.ts'], environment: 'node', testTimeout: 60000 } },
        { extends: true, test: { name: 'integration', include: ['tests/integration/**/*.test.ts'], exclude: [SLOW], ...integration } },
        { extends: true, test: { name: 'integration-slow', include: ['tests/integration/**/*.slow.test.ts'], ...integration } },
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
