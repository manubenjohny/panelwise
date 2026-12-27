import { afterEach, describe, expect, it, vi } from 'vitest';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { createDefaultLayoutSpec, createEmptyWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core';
import {
  isProjectPackageBytes,
  packWorkspace,
  packWorkspaceAsync,
  projectAssetPath,
  readProjectBytes,
  safeReadProjectBytes,
  safeReadProjectBytesAsync,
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

describe('packages written and read beside the window', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A project with a drawing large enough to be compressed, a name outside ASCII and an empty picture. */
  const large = () => {
    const ws = project();
    const text = Array.from({ length: 4000 }, (_, i) => `<path d="M${i} ${(i * 7919) % 997}"/>`).join('');
    return {
      ...ws,
      name: 'Größe Δ',
      assets: [...ws.assets!, { id: 'big', name: 'Δ.svg', mimeType: 'image/svg+xml', data: Buffer.from(text).toString('base64') }, { id: 'gone', name: 'gone.png', mimeType: 'image/png', data: '' }],
    } as SigCurveWorkspace;
  };

  it('holds the same files as the plain way, readable by any zip program', async () => {
    const ws = large();
    const beside = await packWorkspaceAsync(ws, { stripComputedSnapshot: true });
    const plain = packWorkspace(ws, { stripComputedSnapshot: true });
    expect(Object.entries(unzipSync(beside))).toEqual(Object.entries(unzipSync(plain)));
    expect(beside.length).toBeLessThan(plain.length * 1.05);
    // Same project, same file; "mimetype" first and uncompressed, as the format asks.
    expect(await packWorkspaceAsync(ws, { stripComputedSnapshot: true })).toEqual(beside);
    expect(strFromU8(beside.subarray(30, 38))).toBe('mimetype');
    expect(strFromU8(beside.subarray(38, 38 + 28))).toBe('application/vnd.sigcurve+zip');
  });

  it('writes right checksums and sizes', async () => {
    const zlib = await import('node:zlib');
    const bytes = await packWorkspaceAsync(large());
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    let at = v.getUint32(bytes.length - 6, true);
    let files = 0;
    for (; v.getUint32(at, true) === 0x02014b50; files++) {
      const start = v.getUint32(at + 42, true);
      for (const [a, b] of [[4, 6], [6, 8], [8, 10], [14, 16], [18, 20], [22, 24]]) expect(v.getUint16(start + a!, true)).toBe(v.getUint16(at + b!, true));
      const from = start + 30 + v.getUint16(start + 26, true);
      const body = bytes.subarray(from, from + v.getUint32(at + 20, true));
      const full = v.getUint16(at + 10, true) === 8 ? zlib.inflateRawSync(body) : body;
      expect(full.length).toBe(v.getUint32(at + 24, true));
      expect(zlib.crc32(full)).toBe(v.getUint32(at + 16, true));
      at += 46 + v.getUint16(at + 28, true);
    }
    expect(files).toBe(5);
    expect(v.getUint16(bytes.length - 12, true)).toBe(5);
    expect(at).toBe(bytes.length - 22);
  });

  it('opens what either way wrote, and says the same about missing and broken files', async () => {
    const ws = large();
    for (const bytes of [packWorkspace(ws), await packWorkspaceAsync(ws)]) {
      expect(await safeReadProjectBytesAsync(bytes)).toEqual(safeReadProjectBytes(bytes));
      const back = await safeReadProjectBytesAsync(bytes);
      expect(back.success && back.data.assets!.map((a) => a.data)).toEqual(ws.assets!.map((a) => a.data));
      expect(back.success && back.missingAssets).toEqual(['gone.png']);
      for (const cut of [10, 200, bytes.length - 30, bytes.length - 5]) {
        expect((await safeReadProjectBytesAsync(bytes.slice(0, cut))).success).toBe(safeReadProjectBytes(bytes.slice(0, cut)).success);
      }
    }
    expect((await safeReadProjectBytesAsync(strToU8('{nope'))).success).toBe(false);
    expect((await safeReadProjectBytesAsync(zipSync({ 'other.txt': strToU8('x') }))).success).toBe(false);
    const json = strToU8(serializeWorkspace(createEmptyWorkspace({ id: 'j', name: 'Text' })));
    expect(await safeReadProjectBytesAsync(json)).toEqual(safeReadProjectBytes(json));
  });

  it('falls back to the plain way where the browser has no compression of its own, or it fails', async () => {
    const ws = large();
    const plain = packWorkspace(ws);
    vi.stubGlobal('CompressionStream', undefined);
    vi.stubGlobal('DecompressionStream', undefined);
    expect(await packWorkspaceAsync(ws)).toEqual(plain);
    expect((await safeReadProjectBytesAsync(plain)).success).toBe(true);
    const broken = class {
      constructor() {
        throw new Error('no');
      }
    };
    vi.stubGlobal('CompressionStream', broken);
    vi.stubGlobal('DecompressionStream', broken);
    expect(await packWorkspaceAsync(ws)).toEqual(plain);
    expect((await safeReadProjectBytesAsync(plain)).success).toBe(true);
  });
});
