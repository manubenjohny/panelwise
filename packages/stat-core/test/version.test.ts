import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PANELWISE_VERSION } from '../src/index.js';

describe('PANELWISE_VERSION', () => {
  it('matches the version in package.json, so exports cite the release that made them', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as {
      version: string;
    };
    expect(PANELWISE_VERSION).toBe(pkg.version);
  });
});
