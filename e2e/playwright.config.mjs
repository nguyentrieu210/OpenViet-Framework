import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 30_000,
  retries: 1,
  // Legacy end-to-end fixtures share tenant principals and backup state.
  workers: 1,
  use: {
    baseURL: process.env.OVF_E2E_BASE_URL || 'http://127.0.0.1:4173',
    headless: true,
    viewport: { width: 1360, height: 860 },
  },
});
