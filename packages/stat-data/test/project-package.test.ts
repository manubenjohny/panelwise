import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { createDefaultLayoutSpec, createEmptyWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core';
import {
  isProjectPackageBytes,
  packWorkspace,
  projectAssetPath,
  readProjectBytes,
  safeReadProjectBytes,
  serializeWorkspace,
  workspaceNeedsPackage,
} from '../src/index.js';

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
const SVG_B64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="5" height="5"/></svg>').toString('base64');

function project(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Paper' });
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 183, heightMm: 120 });
  layout.panels = [
    { id: 'img', plotId: '', xMm: 4, yMm: 4, widthMm: 40, heightMm: 30, content: { kind: 'image', assetId: 'a-img', fit: 'cover' } },
    { id: 'dia', plotId: '', xMm: 50, yMm: 4, widthMm: 40, heightMm: 30, content: { kind: 'diagram', assetId: 'a-svg' } },
  ];
  return {
    ...ws,
    layouts: [layout],
    assets: [
      { id: 'a-img', name: 'cells.png', mimeType: 'image/png', widthPx: 2, heightPx: 1, data: PNG_B64 },
      { id: 'a-svg', name: 'schematic.svg', mimeType: 'image/svg+xml', data: SVG_B64 },
    ],
  };
}

describe('.sigcurve project package', () => {
  it('stores workspace.json without asset bytes and each asset as its own file', () => {
    const bytes = packWorkspace(project());
    expect(isProjectPackageBytes(bytes)).toBe(true);
    const files = unzipSync(bytes);
    expect(strFromU8(files.mimetype)).toBe('application/vnd.sigcurve+zip');
    const json = JSON.parse(strFromU8(files['workspace.json']));
    expect(json.assets.every((a: { data: string }) => a.data === '')).toBe(true);
    expect(files[projectAssetPath({ id: 'a-img', mimeType: 'image/png' })]).toEqual(new Uint8Array(Buffer.from(PNG_B64, 'base64')));
    expect(Object.keys(files)).toContain('assets/a-svg.svg');
  });

  it('round-trips the whole project', () => {
    const ws = project();
    const back = readProjectBytes(packWorkspace(ws));
    expect(back.format).toBe('package');
    expect(back.missingAssets).toEqual([]);
    expect(back.workspace.assets?.map((a) => a.data)).toEqual([PNG_B64, SVG_B64]);
    expect(back.workspace.layouts[0].panels[0].content).toEqual({ kind: 'image', assetId: 'a-img', fit: 'cover' });
    // Same content as the canonical JSON of the original.
    const strip = (w: SigCurveWorkspace) =>
      serializeWorkspace({ ...w, assets: w.assets?.map(({ byteLength: _b, ...a }) => a) });
    expect(strip(back.workspace)).toBe(strip(ws));
  });

  it('still opens legacy .sigcurve.json text', () => {
    const ws = createEmptyWorkspace({ id: 'old', name: 'Old project' });
    const text = new TextEncoder().encode(serializeWorkspace(ws));
    const back = readProjectBytes(text);
    expect(back.format).toBe('json');
    expect(back.workspace.name).toBe('Old project');
    expect(workspaceNeedsPackage(ws)).toBe(false);
    expect(workspaceNeedsPackage(project())).toBe(true);
  });

  it('reports missing asset files and rejects broken input without throwing', () => {
    const ws = project();
    const bytes = packWorkspace({ ...ws, assets: [...ws.assets!, { id: 'gone', name: 'gone.png', mimeType: 'image/png', data: '' }] });
    expect(readProjectBytes(bytes).missingAssets).toEqual(['gone.png']);
    const bad = safeReadProjectBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]));
    expect(bad.success).toBe(false);
    expect(safeReadProjectBytes(new TextEncoder().encode('{nope')).success).toBe(false);
  });
});
