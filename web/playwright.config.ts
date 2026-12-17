import { defineConfig, devices } from '@playwright/test';

/** The built web version, served with the policy from the Caddyfile. `--mode test` skips compressing it. */
const PORT = 5184;
export default defineConfig({
  testDir: 'e2e',
  outputDir: '../test-results/web',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: 'pnpm exec vite build -c web/vite.config.ts --mode test && pnpm exec vite preview -c web/vite.config.ts',
    cwd: '..',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
