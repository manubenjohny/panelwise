import { defineConfig } from '@playwright/test';

// E2E_PORT lets several test runs (one per spec file) work side by side.
const port = Number(process.env.E2E_PORT ?? 4173);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e',
  use: {
    baseURL,
    browserName: 'chromium',
    viewport: { width: 1920, height: 1080 },
    locale: 'en-US',
  },
  webServer: {
    command: `npm exec --offline -w @sigcurve/web -- vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
  },
});
