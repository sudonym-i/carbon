import { defineConfig, devices } from '@playwright/test';

/**
 * E2E against the Vite dev server (the web UI, no Tauri shell). The Tauri
 * backend is replaced by tests/support/fakeTauri, injected by e2e/fixtures.ts.
 * Chromium for speed and perf metrics; WebKit because macOS runs Carbon in WKWebView.
 *
 * With `CARBON_PERF=1` (set by `pnpm perf`) the app is the production build in
 * `dist/` instead, since the dev server's unbundled modules say nothing about
 * how fast the real app starts. Run `pnpm build` first.
 */
const PERF = !!process.env.CARBON_PERF;
const PORT = Number(process.env.CARBON_E2E_PORT) || (PERF ? 5175 : 5174);
export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /perf\.spec/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testIgnore: /perf\.spec/ },
    { name: 'perf', use: { ...devices['Desktop Chrome'] }, testMatch: /perf\.spec/, fullyParallel: false },
    // The macOS app runs in WKWebView: boot, typing, preview and render timings in WebKit (perf/results/webkit.json).
    { name: 'perf-webkit', use: { ...devices['Desktop Safari'] }, testMatch: /perf\.spec/, fullyParallel: false },
  ],
  webServer: {
    command: `pnpm ${PERF ? 'preview' : 'dev'} --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
