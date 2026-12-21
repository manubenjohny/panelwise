#!/usr/bin/env node
/**
 * Desktop icon generator for Panelwise.
 *
 * Source of truth: `assets/panelwise-icon.svg` (the same drawing as `apps/web/public/app-icon.svg`).
 * Uses `tauri icon` to rasterise it, then copies the files the desktop bundle uses:
 *   apps/desktop/src-tauri/icons/{32x32.png, 128x128.png, 128x128@2x.png, icon.png, icon.icns, icon.ico}
 *
 * Usage: node scripts/generate-icons.mjs
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svgPath = path.join(repoRoot, 'assets', 'panelwise-icon.svg');
const outDir = path.join(repoRoot, 'apps', 'desktop', 'src-tauri', 'icons');
const FILES = ['32x32.png', '128x128.png', '128x128@2x.png', 'icon.png', 'icon.icns', 'icon.ico'];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panelwise-icons-'));
try {
  execFileSync('npx', ['tauri', 'icon', svgPath, '-o', tmpDir], {
    cwd: path.join(repoRoot, 'apps', 'desktop'),
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  fs.mkdirSync(outDir, { recursive: true });
  for (const name of FILES) {
    fs.copyFileSync(path.join(tmpDir, name), path.join(outDir, name));
    console.log(`wrote ${path.relative(repoRoot, path.join(outDir, name))}`);
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
