import { test as base } from '@playwright/test';

export const test = base.extend<{ picker: void }>({
  // Playwright answers Firefox's file picker by first cancelling it, which a user cannot do.
  picker: [
    async ({ context, browserName }, use) => {
      if (browserName === 'firefox') await context.addInitScript(() => addEventListener('cancel', (e) => (e.target as HTMLInputElement).type === 'file' && e.stopImmediatePropagation(), true));
      await use();
    },
    { auto: true },
  ],
});
