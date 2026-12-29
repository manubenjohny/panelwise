import { defineConfig } from '@playwright/test';

// E2E_PORT lets several test runs (one per spec file) work side by side. E2E_DIST serves a web
// build from another folder (made with `vite build --outDir`), so a run can test its own build
// while the usual one is being rebuilt.
const port = Number(process.env.E2E_PORT ?? 4173);
const baseURL = `http://127.0.0.1:${port}`;
const dist = process.env.E2E_DIST ? ` --outDir "${process.env.E2E_DIST}"` : '';

export default defineConfig({
  testDir: './e2e',
  // On a shared test machine a step now and then misses its moment (a key press that lands before
  // the field is ready, a progress window that is gone before it is looked at). There a failed
  // test is tried again, up to twice, and reported as flaky if it then passes; a real fault fails
  // every time. On a desk nothing is tried again.
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL,
    browserName: 'chromium',
    viewport: { width: 1920, height: 1080 },
    locale: 'en-US',
  },
  webServer: {
    command: `npm exec --offline -w @sigcurve/web -- vite preview --host 127.0.0.1 --port ${port} --strictPort${dist}`,
    url: baseURL,
    reuseExistingServer: false,
  },
});
