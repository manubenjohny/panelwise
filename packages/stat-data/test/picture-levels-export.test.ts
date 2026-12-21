import { describe, expect, it } from 'vitest';
import { createEmptySceneDocument, getOrCreateLayer, type SceneDocument, type SceneImageNode } from '@sigcurve/stat-core';
import { exportSceneToPdf } from '../src/export/pdf.js';
import { exportSceneToEps } from '../src/export/eps.js';
import { exportSceneToSvg } from '../src/export/svg.js';
import { bakeSceneImageLevels, encodeRgbaToPng, rasterizeScene } from '../src/export/raster.js';
import { bytesToBase64, decodePng, parseDataUri } from '../src/image/index.js';

/** 2×1 grey picture: levels 64 and 192. */
function greyPng(): string {
  const rgba = new Uint8Array([64, 64, 64, 255, 192, 192, 192, 255]);
  return `data:image/png;base64,${bytesToBase64(encodeRgbaToPng(2, 1, rgba, 72))}`;
}

function scene(levels?: SceneImageNode['levels']): SceneDocument {
  const doc = createEmptySceneDocument(20, 10);
  getOrCreateLayer(doc, 'data-points').nodes.push({
    kind: 'image',
    id: 'img',
    x: 0,
    y: 0,
    width: 20,
    height: 10,
    href: greyPng(),
    mimeType: 'image/png',
    pixelWidth: 2,
    pixelHeight: 1,
    ...(levels ? { levels } : {}),
  });
  return doc;
}

const imageOf = (doc: SceneDocument) => doc.layers.flatMap((l) => l.nodes).find((n) => n.kind === 'image') as SceneImageNode;

describe('linear picture levels in exported files', () => {
  it('applies the levels to the pixels and drops the filter', () => {
    const doc = scene({ black: 0.25, white: 0.75 });
    const baked = bakeSceneImageLevels(doc);
    const node = imageOf(baked);
    expect(node.levels).toBeUndefined();
    expect(node.href).not.toBe(imageOf(doc).href);
    const px = decodePng(parseDataUri(node.href)!.bytes).rgba;
    // 64 → black point → 0; 192 → just above white point → 255.
    expect([px[0], px[4]]).toEqual([0, 255]);
    // Pictures without levels are left alone.
    const plain = scene();
    expect(bakeSceneImageLevels(plain)).toBe(plain);
  });

  it('inverts', () => {
    const node = imageOf(bakeSceneImageLevels(scene({ black: 0, white: 1, invert: true })));
    const px = decodePng(parseDataUri(node.href)!.bytes).rgba;
    expect([px[0], px[4]]).toEqual([191, 63]);
  });

  it('PNG, PDF, EPS and SVG exports carry the adjusted picture', () => {
    const doc = scene({ black: 0.25, white: 0.75 });
    const img = rasterizeScene(doc, { dpi: 72, supersample: 1 });
    // Left half of the page is the left pixel (black after levels), right half white.
    const at = (x: number) => img.rgba[(Math.floor(img.height / 2) * img.width + x) * 4];
    expect(at(2)).toBeLessThan(10);
    expect(at(img.width - 3)).toBeGreaterThan(245);
    expect(exportSceneToPdf(doc).length).toBeGreaterThan(200);
    expect(exportSceneToEps(doc)).toContain('image');
    const svg = exportSceneToSvg(doc);
    expect(svg).not.toContain('feComponentTransfer');
    expect(svg).toContain('data:image/png;base64,');
  });
});
