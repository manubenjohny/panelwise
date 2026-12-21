/**
 * Shared set-up for Panelwise's browser tests.
 *
 * `test` is Playwright's test with one guard added: a test fails if the page logs an error, throws,
 * or asks for anything outside the app's own server (fonts, scripts, analytics: Panelwise works
 * offline). The helpers below drive Panelwise's own controls: the menu bar, sample projects and the
 * navigator.
 */
import { test as base, expect, type Locator, type Page } from '@playwright/test';

export { expect };
export type { Locator, Page };

interface TestOptions {
  allowGitHubReleaseApi: boolean;
}

export const test = base.extend<TestOptions>({
  allowGitHubReleaseApi: [false, { option: true }],
  page: async ({ page, baseURL, allowGitHubReleaseApi }, use) => {
    const errors: string[] = [];

    const attachErrorListeners = (p: Page) => {
      p.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
      p.on('console', (msg) => {
        if (msg.type() === 'error') {
          errors.push(`console.error: ${msg.text()}`);
        }
      });
    };

    attachErrorListeners(page);
    page.context().on('page', attachErrorListeners);

    // Localhost desktop/MCP live bridge is optional; never connect to a developer's live session.
    await page.context().routeWebSocket('ws://127.0.0.1:47841/**', (socket) => socket.close());

    // Enforce zero external CDN / font / script / analytics network requests.
    await page.context().route(/^https?:\/\//, (route) => {
      const url = route.request().url();
      if (baseURL && new URL(url).origin === new URL(baseURL).origin) {
        return route.continue();
      }
      if (
        allowGitHubReleaseApi &&
        url === 'https://api.github.com/repos/manubenjohny/panelwise/releases/latest'
      ) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            tag_name: 'v1.0.0',
            assets: [
              {
                name: 'Panelwise-macOS.dmg',
                size: 25_500_000,
                browser_download_url:
                  'https://github.com/manubenjohny/panelwise/releases/download/v1.0.0/Panelwise-macOS.dmg',
              },
              {
                name: 'Panelwise-Windows-Setup.exe',
                size: 9_500_000,
                browser_download_url:
                  'https://github.com/manubenjohny/panelwise/releases/download/v1.0.0/Panelwise-Windows-Setup.exe',
              },
              {
                name: 'Panelwise-Linux-x64.deb',
                size: 14_000_000,
                browser_download_url:
                  'https://github.com/manubenjohny/panelwise/releases/download/v1.0.0/Panelwise-Linux-x64.deb',
              },
              {
                name: 'Panelwise-Linux-arm64.deb',
                size: 14_100_000,
                browser_download_url:
                  'https://github.com/manubenjohny/panelwise/releases/download/v1.0.0/Panelwise-Linux-arm64.deb',
              },
            ],
          }),
        });
      }
      errors.push(`External request blocked: ${url}`);
      return route.abort();
    });

    await use(page);
    expect(errors, 'Expected zero console errors, page errors, and external CDN requests').toEqual([]);
  },
});

/** Waits until the background recalculation has finished (the status bar says so). */
export async function waitForDagSettled(page: Page) {
  await expect(page.getByTestId('status-bar')).toHaveAttribute('data-computing', 'false');
}

/**
 * Opens one of Panelwise's sample projects (File ▸ Open Example) by its id, through the app's
 * `?fixture=` start-up option, and waits for it to calculate. Extra query options (for example
 * `{ plot: 'plot-ic50' }` to start on a graph) are passed along.
 */
export async function openSample(page: Page, sampleId: string, extra: Record<string, string> = {}) {
  const params = new URLSearchParams({ fixture: sampleId, ...extra });
  await page.goto(`/?${params.toString()}`);
  await waitForDagSettled(page);
}

/**
 * Clicks a menu-bar item: `clickMenu(page, 'File', 'Export Graph', 'SVG (editable vector)')`.
 * The first name is the menu (File, Edit, View, Insert, Analysis, Window, Help), the rest are item
 * labels, submenus in between. Labels match exactly, so include a trailing "…".
 */
export async function clickMenu(page: Page, menu: string, ...path: string[]) {
  const bar = page.getByTestId('menu-bar');
  await bar.getByTestId(`menu-${menu.toLowerCase()}`).click();
  for (const label of path) {
    const item = bar
      .locator('.pm-menu [role="menuitem"]')
      .filter({ has: page.locator('.pm-label', { hasText: new RegExp(`^${escapeRegExp(label)}$`) }) });
    await item.last().click();
  }
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The SVG of the graph or figure on the page. */
export function sceneSvg(page: Page): Locator {
  return page.getByTestId('paper-sheet').locator('svg.sc-scene-svg').first();
}
