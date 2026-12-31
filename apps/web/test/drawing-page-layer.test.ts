/**
 * The drawing page lies over the figure and under every window, menu and message of the program. With the page on
 * top, "Save changes?" (asked when a project is opened or dropped while the page is open) could not be seen.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sheet = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/styles/${name}.css`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

/** The stacking level of the rule that the selector opens. */
function level(css: string, selector: string): number {
  const at = css.search(new RegExp(`(^|\\n)${selector.replace(/[.\\-]/g, '\\$&')} \\{`));
  if (at < 0) throw new Error(`no rule for ${selector}`);
  const found = /z-index:\s*(\d+)/.exec(css.slice(at, css.indexOf('}', at)));
  if (!found) throw new Error(`no stacking level in the rule for ${selector}`);
  return Number(found[1]);
}

describe('where the drawing page lies', () => {
  const page = level(sheet('illustration-page'), '.ilp-page');
  const studio = sheet('studio');
  const shell = sheet('app-shell');

  it('is under the windows, menus and messages of the program', () => {
    for (const above of ['.sc-modal-backdrop', '.sc-popover-menu', '.sc-context-menu', '.sc-cmdk-backdrop', '.sc-toast-stack']) {
      expect(level(studio, above), above).toBeGreaterThan(page);
    }
    // its own windows (My library, the molecule and topology windows), its menus and its color boxes
    for (const above of ['.pw-backdrop', '.pm-menu', '.pr-popover']) expect(level(shell, above), above).toBeGreaterThan(page);
  });

  it('is over the bars and drawers of the figure behind it', () => {
    for (const below of ['.sc-toolbar', '.sc-float-bar', '.sc-drawer-backdrop', '.sc-drag-badge']) {
      expect(level(studio, below), below).toBeLessThan(page);
    }
    // drawers and side-panel boxes that set their level in the page itself go up to 55
    expect(page).toBeGreaterThan(55);
  });
});
