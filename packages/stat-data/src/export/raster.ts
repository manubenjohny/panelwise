/**
 * Pure-TypeScript Zero-Native-Dependency Headless SceneGraph Rasterizer
 * + PNG & Baseline TIFF Encoder (`fflate` zlib).
 *
 * Works identically in Browser, Tauri Desktop, CLI, and MCP Server with ZERO
 * Chromium, Cairo, Sharp, or node:zlib native dependencies!
 *
 * Features:
 * - 2× supersampled anti-aliased rendering for crisp publication edges
 * - SDF anti-aliased circles, thick anti-aliased line capsules (square/round/butt caps,
 *   dashed strokes), scanline-filled polygons/rectangles/Bezier paths, Porter-Duff alpha blending
 * - Crisp embedded geometric sans-serif + Greek & math vector-stroke font
 *   (`A-Z`, `a-z`, `0-9`, punctuation, `α β γ δ Δ ε η μ ρ σ χ Ω ± ≤ ≥ × · − °`, superscripts)
 *   supporting arbitrary rotation (e.g., -90° Y-axis titles!)
 * - Standards-compliant PNG encoder with exact `pHYs` DPI metadata chunk
 * - Standards-compliant Baseline TIFF encoder (uncompressed or zlib-deflate) with exact DPI tags
 * - Raster pictures (`image` nodes): decoded once per `href` and render (PNG / JPEG / TIFF via the
 *   built-in codecs), premultiplied bilinear sampling (box-averaged up to 4×4 taps when minifying)
 *   of `sourceRect` into the node rectangle with opacity, clip and anti-aliased edges; a picture
 *   of a pasted drawing that is mirrored, turned or slanted is drawn through its `placement`
 * - Imported vector diagrams (`vector` nodes) via `flattenVectorNode` (`vector-raster.ts`), whose
 *   clip rectangles are registered for the render; the node's clip and any inherited clip are
 *   intersected into its outer clip
 */

import { zlibSync } from 'fflate';
import {
  BASELINE_EM,
  PT_TO_MM,
  SCRIPT_RISE_EM,
  SCRIPT_SCALE,
  textRuns,
  pictureLevelsKey,
  pictureLevelsLut,
  type PathCommand,
  type SceneDocument,
  type SceneImageNode,
  type SceneNode,
  type SceneStyle,
} from '@sigcurve/stat-core';
import { hexToRgb } from '../catalogs/palettes.js';
import { bytesToBase64, decodeImage, parseDataUri, type DecodedImage } from '../image/index.js';
import { sceneImagePlacement } from './pdf.js';
import { encodeRgbaToJpeg } from './jpeg-encode.js';
import { withoutAccent } from './text-runs.js';
import { flattenVectorNode, type ClipShape, type FilledPathNode, type PlacedImageNode } from './vector-raster.js';

export interface RasterizeOptions {
  /** Physical resolution in dots per inch. Default: 150 (300 or 600 for publication export). */
  dpi?: number;
  /** Supersampling factor (1 or 2). Default: 2 for crisp anti-aliased typography & curves. */
  supersample?: 1 | 2;
  /**
   * Cap on the output's longer side in pixels; a larger render is scaled down and its dpi lowered
   * to match. Default 4096 for previews. File exports (`exportSceneToPng` / `exportSceneToTiff`)
   * have no cap: they keep the exact dpi asked for, or fail if the image would be too big.
   */
  maxDimensionPx?: number;
}

/** Largest render (pixels, supersampling included) an export may allocate: about 480 MB of RGBA. */
export const MAX_EXPORT_RENDER_PIXELS = 120_000_000;

export interface RasterImage {
  width: number;
  height: number;
  dpi: number;
  rgba: Uint8Array;
}

// ---------------------------------------------------------------------------
// Crisp Embedded Geometric Vector-Stroke Sans-Serif + Greek/Math Glyph Table
// Normalized glyph box: x in [0, 1], y in [0, 1] where y=0 is top, y=1 is baseline,
// descenders extend to y=1.22. Each glyph is a list of polylines.
// ---------------------------------------------------------------------------

type StrokePolyline = ReadonlyArray<readonly [number, number]>;
interface VectorGlyph {
  advance: number;
  strokes: readonly StrokePolyline[];
}

const GLYPHS: Record<string, VectorGlyph> = {
  ' ': { advance: 0.45, strokes: [] },
  '0': {
    advance: 0.72,
    strokes: [
      [[0.15, 0.16], [0.3, 0.04], [0.55, 0.04], [0.7, 0.16], [0.7, 0.84], [0.55, 0.96], [0.3, 0.96], [0.15, 0.84], [0.15, 0.16]],
    ],
  },
  '1': {
    advance: 0.62,
    strokes: [
      [[0.22, 0.2], [0.44, 0.04], [0.44, 0.96]],
      [[0.2, 0.96], [0.68, 0.96]],
    ],
  },
  '2': {
    advance: 0.72,
    strokes: [
      [[0.14, 0.24], [0.28, 0.05], [0.56, 0.05], [0.7, 0.2], [0.7, 0.36], [0.14, 0.96], [0.72, 0.96]],
    ],
  },
  '3': {
    advance: 0.72,
    strokes: [
      [[0.15, 0.16], [0.3, 0.05], [0.56, 0.05], [0.7, 0.18], [0.7, 0.34], [0.54, 0.47], [0.34, 0.47]],
      [[0.54, 0.47], [0.72, 0.6], [0.72, 0.82], [0.56, 0.96], [0.28, 0.96], [0.14, 0.84]],
    ],
  },
  '4': {
    advance: 0.72,
    strokes: [
      [[0.58, 0.96], [0.58, 0.05], [0.12, 0.68], [0.74, 0.68]],
    ],
  },
  '5': {
    advance: 0.72,
    strokes: [
      [[0.68, 0.05], [0.2, 0.05], [0.16, 0.44], [0.54, 0.42], [0.7, 0.56], [0.7, 0.8], [0.54, 0.96], [0.26, 0.96], [0.14, 0.84]],
    ],
  },
  '6': {
    advance: 0.72,
    strokes: [
      [[0.66, 0.14], [0.52, 0.04], [0.28, 0.04], [0.14, 0.24], [0.14, 0.82], [0.28, 0.96], [0.56, 0.96], [0.7, 0.82], [0.7, 0.58], [0.56, 0.44], [0.28, 0.44], [0.14, 0.58]],
    ],
  },
  '7': {
    advance: 0.7,
    strokes: [
      [[0.14, 0.05], [0.72, 0.05], [0.34, 0.96]],
    ],
  },
  '8': {
    advance: 0.72,
    strokes: [
      [[0.28, 0.47], [0.16, 0.34], [0.16, 0.16], [0.3, 0.04], [0.54, 0.04], [0.68, 0.16], [0.68, 0.34], [0.56, 0.47], [0.28, 0.47], [0.14, 0.6], [0.14, 0.82], [0.28, 0.96], [0.56, 0.96], [0.7, 0.82], [0.7, 0.6], [0.56, 0.47]],
    ],
  },
  '9': {
    advance: 0.72,
    strokes: [
      [[0.7, 0.44], [0.56, 0.56], [0.28, 0.56], [0.14, 0.42], [0.14, 0.18], [0.28, 0.04], [0.56, 0.04], [0.7, 0.18], [0.7, 0.78], [0.54, 0.96], [0.26, 0.96], [0.16, 0.88]],
    ],
  },
  'A': {
    advance: 0.78,
    strokes: [
      [[0.08, 0.96], [0.42, 0.04], [0.76, 0.96]],
      [[0.21, 0.66], [0.63, 0.66]],
    ],
  },
  'B': {
    advance: 0.76,
    strokes: [
      [[0.14, 0.96], [0.14, 0.04], [0.54, 0.04], [0.68, 0.16], [0.68, 0.34], [0.54, 0.47], [0.14, 0.47]],
      [[0.54, 0.47], [0.72, 0.6], [0.72, 0.82], [0.56, 0.96], [0.14, 0.96]],
    ],
  },
  'C': {
    advance: 0.76,
    strokes: [
      [[0.72, 0.2], [0.56, 0.04], [0.3, 0.04], [0.14, 0.22], [0.14, 0.78], [0.3, 0.96], [0.56, 0.96], [0.72, 0.8]],
    ],
  },
  'D': {
    advance: 0.78,
    strokes: [
      [[0.14, 0.96], [0.14, 0.04], [0.48, 0.04], [0.72, 0.24], [0.72, 0.76], [0.48, 0.96], [0.14, 0.96]],
    ],
  },
  'E': {
    advance: 0.72,
    strokes: [
      [[0.68, 0.04], [0.14, 0.04], [0.14, 0.96], [0.68, 0.96]],
      [[0.14, 0.48], [0.58, 0.48]],
    ],
  },
  'F': {
    advance: 0.68,
    strokes: [
      [[0.66, 0.04], [0.14, 0.04], [0.14, 0.96]],
      [[0.14, 0.48], [0.56, 0.48]],
    ],
  },
  'G': {
    advance: 0.8,
    strokes: [
      [[0.72, 0.2], [0.56, 0.04], [0.3, 0.04], [0.14, 0.22], [0.14, 0.78], [0.3, 0.96], [0.58, 0.96], [0.74, 0.8], [0.74, 0.52], [0.46, 0.52]],
    ],
  },
  'H': {
    advance: 0.78,
    strokes: [
      [[0.14, 0.04], [0.14, 0.96]],
      [[0.7, 0.04], [0.7, 0.96]],
      [[0.14, 0.48], [0.7, 0.48]],
    ],
  },
  'I': {
    advance: 0.42,
    strokes: [
      [[0.22, 0.04], [0.22, 0.96]],
      [[0.1, 0.04], [0.34, 0.04]],
      [[0.1, 0.96], [0.34, 0.96]],
    ],
  },
  'J': {
    advance: 0.64,
    strokes: [
      [[0.58, 0.04], [0.58, 0.76], [0.44, 0.96], [0.24, 0.96], [0.12, 0.8]],
    ],
  },
  'K': {
    advance: 0.76,
    strokes: [
      [[0.14, 0.04], [0.14, 0.96]],
      [[0.7, 0.04], [0.14, 0.56]],
      [[0.34, 0.38], [0.72, 0.96]],
    ],
  },
  'L': {
    advance: 0.66,
    strokes: [
      [[0.14, 0.04], [0.14, 0.96], [0.64, 0.96]],
    ],
  },
  'M': {
    advance: 0.9,
    strokes: [
      [[0.12, 0.96], [0.12, 0.04], [0.48, 0.64], [0.84, 0.04], [0.84, 0.96]],
    ],
  },
  'N': {
    advance: 0.78,
    strokes: [
      [[0.14, 0.96], [0.14, 0.04], [0.7, 0.96], [0.7, 0.04]],
    ],
  },
  'O': {
    advance: 0.82,
    strokes: [
      [[0.3, 0.04], [0.56, 0.04], [0.74, 0.22], [0.74, 0.78], [0.56, 0.96], [0.3, 0.96], [0.12, 0.78], [0.12, 0.22], [0.3, 0.04]],
    ],
  },
  'P': {
    advance: 0.74,
    strokes: [
      [[0.14, 0.96], [0.14, 0.04], [0.54, 0.04], [0.7, 0.18], [0.7, 0.38], [0.54, 0.52], [0.14, 0.52]],
    ],
  },
  'Q': {
    advance: 0.82,
    strokes: [
      [[0.3, 0.04], [0.56, 0.04], [0.74, 0.22], [0.74, 0.78], [0.56, 0.96], [0.3, 0.96], [0.12, 0.78], [0.12, 0.22], [0.3, 0.04]],
      [[0.5, 0.74], [0.76, 1.02]],
    ],
  },
  'R': {
    advance: 0.76,
    strokes: [
      [[0.14, 0.96], [0.14, 0.04], [0.54, 0.04], [0.7, 0.18], [0.7, 0.38], [0.54, 0.52], [0.14, 0.52]],
      [[0.46, 0.52], [0.72, 0.96]],
    ],
  },
  'S': {
    advance: 0.74,
    strokes: [
      [[0.68, 0.18], [0.54, 0.04], [0.28, 0.04], [0.14, 0.18], [0.14, 0.34], [0.28, 0.46], [0.56, 0.52], [0.7, 0.64], [0.7, 0.82], [0.56, 0.96], [0.26, 0.96], [0.12, 0.82]],
    ],
  },
  'T': {
    advance: 0.72,
    strokes: [
      [[0.08, 0.04], [0.68, 0.04]],
      [[0.38, 0.04], [0.38, 0.96]],
    ],
  },
  'U': {
    advance: 0.78,
    strokes: [
      [[0.14, 0.04], [0.14, 0.76], [0.3, 0.96], [0.54, 0.96], [0.7, 0.76], [0.7, 0.04]],
    ],
  },
  'V': {
    advance: 0.76,
    strokes: [
      [[0.1, 0.04], [0.4, 0.96], [0.7, 0.04]],
    ],
  },
  'W': {
    advance: 0.94,
    strokes: [
      [[0.08, 0.04], [0.26, 0.96], [0.48, 0.36], [0.7, 0.96], [0.88, 0.04]],
    ],
  },
  'X': {
    advance: 0.74,
    strokes: [
      [[0.12, 0.04], [0.68, 0.96]],
      [[0.68, 0.04], [0.12, 0.96]],
    ],
  },
  'Y': {
    advance: 0.74,
    strokes: [
      [[0.1, 0.04], [0.4, 0.5], [0.7, 0.04]],
      [[0.4, 0.5], [0.4, 0.96]],
    ],
  },
  'Z': {
    advance: 0.72,
    strokes: [
      [[0.12, 0.04], [0.68, 0.04], [0.12, 0.96], [0.68, 0.96]],
    ],
  },
  'a': {
    advance: 0.66,
    strokes: [
      [[0.16, 0.4], [0.3, 0.3], [0.5, 0.3], [0.6, 0.42], [0.6, 0.96]],
      [[0.6, 0.6], [0.26, 0.6], [0.14, 0.72], [0.14, 0.86], [0.26, 0.96], [0.48, 0.96], [0.6, 0.84]],
    ],
  },
  'b': {
    advance: 0.68,
    strokes: [
      [[0.14, 0.04], [0.14, 0.96]],
      [[0.14, 0.46], [0.28, 0.3], [0.5, 0.3], [0.62, 0.46], [0.62, 0.82], [0.5, 0.96], [0.28, 0.96], [0.14, 0.82]],
    ],
  },
  'c': {
    advance: 0.62,
    strokes: [
      [[0.58, 0.44], [0.46, 0.3], [0.26, 0.3], [0.14, 0.46], [0.14, 0.8], [0.26, 0.96], [0.46, 0.96], [0.58, 0.82]],
    ],
  },
  'd': {
    advance: 0.68,
    strokes: [
      [[0.6, 0.04], [0.6, 0.96]],
      [[0.6, 0.46], [0.46, 0.3], [0.26, 0.3], [0.14, 0.46], [0.14, 0.82], [0.26, 0.96], [0.46, 0.96], [0.6, 0.82]],
    ],
  },
  'e': {
    advance: 0.66,
    strokes: [
      [[0.14, 0.62], [0.6, 0.62], [0.6, 0.44], [0.46, 0.3], [0.26, 0.3], [0.14, 0.46], [0.14, 0.82], [0.28, 0.96], [0.5, 0.96], [0.6, 0.86]],
    ],
  },
  'f': {
    advance: 0.46,
    strokes: [
      [[0.44, 0.06], [0.3, 0.06], [0.22, 0.16], [0.22, 0.96]],
      [[0.1, 0.34], [0.4, 0.34]],
    ],
  },
  'g': {
    advance: 0.68,
    strokes: [
      [[0.6, 0.3], [0.6, 1.06], [0.46, 1.2], [0.22, 1.2], [0.14, 1.12]],
      [[0.6, 0.44], [0.46, 0.3], [0.26, 0.3], [0.14, 0.44], [0.14, 0.8], [0.26, 0.94], [0.46, 0.94], [0.6, 0.8]],
    ],
  },
  'h': {
    advance: 0.66,
    strokes: [
      [[0.14, 0.04], [0.14, 0.96]],
      [[0.14, 0.46], [0.28, 0.3], [0.48, 0.3], [0.58, 0.44], [0.58, 0.96]],
    ],
  },
  'i': {
    advance: 0.34,
    strokes: [
      [[0.18, 0.32], [0.18, 0.96]],
      [[0.18, 0.08], [0.18, 0.14]],
    ],
  },
  'j': {
    advance: 0.38,
    strokes: [
      [[0.24, 0.32], [0.24, 1.08], [0.14, 1.2], [0.06, 1.18]],
      [[0.24, 0.08], [0.24, 0.14]],
    ],
  },
  'k': {
    advance: 0.62,
    strokes: [
      [[0.14, 0.04], [0.14, 0.96]],
      [[0.56, 0.3], [0.14, 0.68]],
      [[0.3, 0.54], [0.58, 0.96]],
    ],
  },
  'l': {
    advance: 0.34,
    strokes: [
      [[0.18, 0.04], [0.18, 0.96]],
    ],
  },
  'm': {
    advance: 0.92,
    strokes: [
      [[0.12, 0.96], [0.12, 0.3]],
      [[0.12, 0.44], [0.24, 0.3], [0.4, 0.3], [0.48, 0.44], [0.48, 0.96]],
      [[0.48, 0.44], [0.6, 0.3], [0.76, 0.3], [0.84, 0.44], [0.84, 0.96]],
    ],
  },
  'n': {
    advance: 0.66,
    strokes: [
      [[0.14, 0.96], [0.14, 0.3]],
      [[0.14, 0.44], [0.28, 0.3], [0.48, 0.3], [0.58, 0.44], [0.58, 0.96]],
    ],
  },
  'o': {
    advance: 0.68,
    strokes: [
      [[0.28, 0.3], [0.48, 0.3], [0.62, 0.46], [0.62, 0.8], [0.48, 0.96], [0.28, 0.96], [0.14, 0.8], [0.14, 0.46], [0.28, 0.3]],
    ],
  },
  'p': {
    advance: 0.68,
    strokes: [
      [[0.14, 0.3], [0.14, 1.22]],
      [[0.14, 0.44], [0.28, 0.3], [0.48, 0.3], [0.62, 0.46], [0.62, 0.8], [0.48, 0.96], [0.28, 0.96], [0.14, 0.82]],
    ],
  },
  'q': {
    advance: 0.68,
    strokes: [
      [[0.6, 0.3], [0.6, 1.22]],
      [[0.6, 0.44], [0.46, 0.3], [0.26, 0.3], [0.14, 0.46], [0.14, 0.8], [0.26, 0.96], [0.46, 0.96], [0.6, 0.82]],
    ],
  },
  'r': {
    advance: 0.46,
    strokes: [
      [[0.14, 0.96], [0.14, 0.3]],
      [[0.14, 0.48], [0.28, 0.3], [0.42, 0.3]],
    ],
  },
  's': {
    advance: 0.6,
    strokes: [
      [[0.54, 0.4], [0.44, 0.3], [0.24, 0.3], [0.14, 0.4], [0.14, 0.52], [0.26, 0.6], [0.46, 0.64], [0.56, 0.74], [0.56, 0.86], [0.44, 0.96], [0.22, 0.96], [0.12, 0.86]],
    ],
  },
  't': {
    advance: 0.46,
    strokes: [
      [[0.22, 0.1], [0.22, 0.84], [0.32, 0.96], [0.42, 0.96]],
      [[0.1, 0.34], [0.38, 0.34]],
    ],
  },
  'u': {
    advance: 0.66,
    strokes: [
      [[0.14, 0.3], [0.14, 0.8], [0.26, 0.96], [0.46, 0.96], [0.58, 0.82]],
      [[0.58, 0.3], [0.58, 0.96]],
    ],
  },
  'v': {
    advance: 0.62,
    strokes: [
      [[0.1, 0.3], [0.32, 0.96], [0.54, 0.3]],
    ],
  },
  'w': {
    advance: 0.84,
    strokes: [
      [[0.08, 0.3], [0.24, 0.96], [0.42, 0.46], [0.6, 0.96], [0.76, 0.3]],
    ],
  },
  'x': {
    advance: 0.6,
    strokes: [
      [[0.12, 0.3], [0.52, 0.96]],
      [[0.52, 0.3], [0.12, 0.96]],
    ],
  },
  'y': {
    advance: 0.62,
    strokes: [
      [[0.1, 0.3], [0.34, 0.94]],
      [[0.56, 0.3], [0.24, 1.2], [0.12, 1.2]],
    ],
  },
  'z': {
    advance: 0.58,
    strokes: [
      [[0.12, 0.3], [0.52, 0.3], [0.12, 0.96], [0.52, 0.96]],
    ],
  },
  '.': { advance: 0.34, strokes: [[[0.16, 0.88], [0.16, 0.96]]] },
  ',': { advance: 0.36, strokes: [[[0.18, 0.86], [0.18, 0.96], [0.1, 1.12]]] },
  ':': { advance: 0.36, strokes: [[[0.18, 0.4], [0.18, 0.48]], [[0.18, 0.86], [0.18, 0.94]]] },
  ';': { advance: 0.36, strokes: [[[0.18, 0.4], [0.18, 0.48]], [[0.18, 0.86], [0.18, 0.96], [0.1, 1.12]]] },
  '-': { advance: 0.52, strokes: [[[0.12, 0.56], [0.42, 0.56]]] },
  '−': { advance: 0.58, strokes: [[[0.1, 0.56], [0.5, 0.56]]] },
  '–': { advance: 0.62, strokes: [[[0.08, 0.56], [0.54, 0.56]]] },
  '—': { advance: 0.78, strokes: [[[0.06, 0.56], [0.72, 0.56]]] },
  '+': { advance: 0.66, strokes: [[[0.1, 0.56], [0.56, 0.56]], [[0.33, 0.32], [0.33, 0.8]]] },
  '=': { advance: 0.66, strokes: [[[0.1, 0.44], [0.56, 0.44]], [[0.1, 0.68], [0.56, 0.68]]] },
  '<': { advance: 0.66, strokes: [[[0.56, 0.28], [0.12, 0.56], [0.56, 0.84]]] },
  '>': { advance: 0.66, strokes: [[[0.12, 0.28], [0.56, 0.56], [0.12, 0.84]]] },
  '≤': { advance: 0.66, strokes: [[[0.56, 0.2], [0.12, 0.46], [0.56, 0.72]], [[0.12, 0.88], [0.56, 0.88]]] },
  '≥': { advance: 0.66, strokes: [[[0.12, 0.2], [0.56, 0.46], [0.12, 0.72]], [[0.12, 0.88], [0.56, 0.88]]] },
  '±': { advance: 0.66, strokes: [[[0.1, 0.46], [0.56, 0.46]], [[0.33, 0.22], [0.33, 0.7]], [[0.1, 0.88], [0.56, 0.88]]] },
  '×': { advance: 0.64, strokes: [[[0.14, 0.34], [0.52, 0.74]], [[0.52, 0.34], [0.14, 0.74]]] },
  '·': { advance: 0.36, strokes: [[[0.18, 0.52], [0.18, 0.58]]] },
  '°': { advance: 0.48, strokes: [[[0.14, 0.14], [0.24, 0.04], [0.34, 0.14], [0.24, 0.24], [0.14, 0.14]]] },
  '*': {
    advance: 0.56,
    strokes: [
      [[0.28, 0.12], [0.28, 0.52]],
      [[0.1, 0.22], [0.46, 0.42]],
      [[0.46, 0.22], [0.1, 0.42]],
    ],
  },
  '/': { advance: 0.48, strokes: [[[0.4, 0.04], [0.1, 1.02]]] },
  '%': {
    advance: 0.86,
    strokes: [
      [[0.72, 0.06], [0.16, 0.96]],
      [[0.14, 0.18], [0.24, 0.08], [0.34, 0.18], [0.24, 0.28], [0.14, 0.18]],
      [[0.56, 0.84], [0.66, 0.74], [0.76, 0.84], [0.66, 0.94], [0.56, 0.84]],
    ],
  },
  '(': { advance: 0.44, strokes: [[[0.34, 0.02], [0.16, 0.28], [0.16, 0.8], [0.34, 1.06]]] },
  ')': { advance: 0.44, strokes: [[[0.1, 0.02], [0.28, 0.28], [0.28, 0.8], [0.1, 1.06]]] },
  '[': { advance: 0.44, strokes: [[[0.34, 0.02], [0.14, 0.02], [0.14, 1.06], [0.34, 1.06]]] },
  ']': { advance: 0.44, strokes: [[[0.1, 0.02], [0.3, 0.02], [0.3, 1.06], [0.1, 1.06]]] },
  '_': { advance: 0.64, strokes: [[[0.06, 1.02], [0.58, 1.02]]] },
  '^': { advance: 0.56, strokes: [[[0.12, 0.34], [0.28, 0.08], [0.44, 0.34]]] },
  '#': {
    advance: 0.72,
    strokes: [
      [[0.26, 0.06], [0.18, 0.96]],
      [[0.54, 0.06], [0.46, 0.96]],
      [[0.08, 0.36], [0.66, 0.36]],
      [[0.06, 0.68], [0.64, 0.68]],
    ],
  },
  '!': { advance: 0.34, strokes: [[[0.18, 0.06], [0.18, 0.72]], [[0.18, 0.88], [0.18, 0.96]]] },
  '?': { advance: 0.64, strokes: [[[0.14, 0.24], [0.28, 0.06], [0.48, 0.06], [0.58, 0.2], [0.58, 0.36], [0.34, 0.54], [0.34, 0.72]], [[0.34, 0.88], [0.34, 0.96]]] },
  // Greek letters and mathematical signs
  'ζ': { advance: 0.6, strokes: [[[0.14, 0.06], [0.52, 0.06], [0.26, 0.32], [0.14, 0.62], [0.2, 0.88], [0.44, 0.96], [0.5, 1.08], [0.4, 1.2]]] },
  'θ': { advance: 0.68, strokes: [[[0.34, 0.06], [0.18, 0.2], [0.12, 0.5], [0.18, 0.82], [0.34, 0.96], [0.5, 0.82], [0.56, 0.5], [0.5, 0.2], [0.34, 0.06]], [[0.14, 0.5], [0.54, 0.5]]] },
  'ι': { advance: 0.36, strokes: [[[0.14, 0.32], [0.14, 0.84], [0.22, 0.96], [0.3, 0.94]]] },
  'κ': { advance: 0.62, strokes: [[[0.14, 0.32], [0.14, 0.96]], [[0.52, 0.32], [0.14, 0.66]], [[0.28, 0.56], [0.54, 0.96]]] },
  'λ': { advance: 0.66, strokes: [[[0.1, 0.06], [0.22, 0.08], [0.32, 0.3], [0.56, 0.96]], [[0.34, 0.38], [0.1, 0.96]]] },
  'ν': { advance: 0.62, strokes: [[[0.1, 0.32], [0.3, 0.96], [0.52, 0.32]]] },
  'ξ': { advance: 0.6, strokes: [[[0.48, 0.06], [0.24, 0.1], [0.18, 0.26], [0.28, 0.42], [0.46, 0.44]], [[0.28, 0.42], [0.14, 0.58], [0.14, 0.8], [0.26, 0.94], [0.46, 0.98], [0.5, 1.1], [0.38, 1.2]]] },
  'π': { advance: 0.76, strokes: [[[0.08, 0.34], [0.68, 0.34]], [[0.24, 0.34], [0.2, 0.96]], [[0.52, 0.34], [0.52, 0.84], [0.6, 0.96], [0.68, 0.92]]] },
  'τ': { advance: 0.58, strokes: [[[0.06, 0.34], [0.52, 0.34]], [[0.28, 0.34], [0.28, 0.84], [0.36, 0.96], [0.46, 0.92]]] },
  'φ': { advance: 0.8, strokes: [[[0.26, 0.32], [0.12, 0.48], [0.12, 0.76], [0.26, 0.94], [0.54, 0.94], [0.68, 0.76], [0.68, 0.48], [0.54, 0.32], [0.4, 0.46], [0.4, 1.2]]] },
  'ϕ': { advance: 0.8, strokes: [[[0.4, 0.1], [0.4, 1.2]], [[0.28, 0.34], [0.12, 0.48], [0.12, 0.78], [0.28, 0.94], [0.52, 0.94], [0.68, 0.78], [0.68, 0.48], [0.52, 0.34], [0.28, 0.34]]] },
  'ψ': { advance: 0.8, strokes: [[[0.12, 0.32], [0.14, 0.72], [0.28, 0.92], [0.52, 0.92], [0.66, 0.72], [0.68, 0.32]], [[0.4, 0.18], [0.4, 1.2]]] },
  'Γ': { advance: 0.62, strokes: [[[0.14, 0.96], [0.14, 0.06], [0.56, 0.06]]] },
  'Θ': { advance: 0.82, strokes: [[[0.41, 0.06], [0.18, 0.18], [0.1, 0.5], [0.18, 0.84], [0.41, 0.96], [0.64, 0.84], [0.72, 0.5], [0.64, 0.18], [0.41, 0.06]], [[0.26, 0.5], [0.56, 0.5]]] },
  'Λ': { advance: 0.76, strokes: [[[0.08, 0.96], [0.38, 0.06], [0.68, 0.96]]] },
  'Ξ': { advance: 0.72, strokes: [[[0.12, 0.08], [0.6, 0.08]], [[0.18, 0.5], [0.54, 0.5]], [[0.1, 0.94], [0.62, 0.94]]] },
  'Π': { advance: 0.78, strokes: [[[0.14, 0.96], [0.14, 0.06], [0.64, 0.06], [0.64, 0.96]]] },
  'Σ': { advance: 0.7, strokes: [[[0.6, 0.06], [0.12, 0.06], [0.42, 0.5], [0.1, 0.96], [0.62, 0.96]]] },
  'Φ': { advance: 0.84, strokes: [[[0.42, 0.04], [0.42, 0.98]], [[0.28, 0.22], [0.12, 0.38], [0.12, 0.64], [0.28, 0.8], [0.56, 0.8], [0.72, 0.64], [0.72, 0.38], [0.56, 0.22], [0.28, 0.22]]] },
  'Ψ': { advance: 0.84, strokes: [[[0.1, 0.06], [0.14, 0.46], [0.28, 0.64], [0.56, 0.64], [0.7, 0.46], [0.74, 0.06]], [[0.42, 0.06], [0.42, 0.96]]] },
  '≠': { advance: 0.66, strokes: [[[0.1, 0.44], [0.56, 0.44]], [[0.1, 0.68], [0.56, 0.68]], [[0.46, 0.24], [0.2, 0.88]]] },
  '≈': { advance: 0.68, strokes: [[[0.08, 0.5], [0.22, 0.38], [0.46, 0.54], [0.6, 0.42]], [[0.08, 0.74], [0.22, 0.62], [0.46, 0.78], [0.6, 0.66]]] },
  '∞': { advance: 0.92, strokes: [[[0.46, 0.56], [0.3, 0.38], [0.14, 0.42], [0.1, 0.56], [0.14, 0.7], [0.3, 0.74], [0.62, 0.38], [0.78, 0.42], [0.82, 0.56], [0.78, 0.7], [0.62, 0.74], [0.46, 0.56]]] },
  '√': { advance: 0.76, strokes: [[[0.06, 0.58], [0.18, 0.52], [0.34, 0.96], [0.6, 0.02], [0.72, 0.02]]] },
  '∂': { advance: 0.64, strokes: [[[0.18, 0.14], [0.34, 0.06], [0.48, 0.18], [0.54, 0.5], [0.46, 0.84], [0.28, 0.96], [0.12, 0.8], [0.16, 0.56], [0.32, 0.46], [0.52, 0.56]]] },
  '→': { advance: 0.92, strokes: [[[0.08, 0.56], [0.82, 0.56]], [[0.62, 0.4], [0.82, 0.56], [0.62, 0.72]]] },
  '←': { advance: 0.92, strokes: [[[0.84, 0.56], [0.1, 0.56]], [[0.3, 0.4], [0.1, 0.56], [0.3, 0.72]]] },
  '↑': { advance: 0.6, strokes: [[[0.3, 0.96], [0.3, 0.1]], [[0.14, 0.3], [0.3, 0.1], [0.46, 0.3]]] },
  '↓': { advance: 0.6, strokes: [[[0.3, 0.06], [0.3, 0.94]], [[0.14, 0.74], [0.3, 0.94], [0.46, 0.74]]] },
  '′': { advance: 0.3, strokes: [[[0.2, 0.04], [0.12, 0.28]]] },
  '″': { advance: 0.46, strokes: [[[0.2, 0.04], [0.12, 0.28]], [[0.36, 0.04], [0.28, 0.28]]] },
  'α': {
    advance: 0.72,
    strokes: [
      [[0.64, 0.32], [0.46, 0.76], [0.3, 0.94], [0.16, 0.88], [0.12, 0.64], [0.18, 0.38], [0.34, 0.32], [0.48, 0.46], [0.58, 0.92], [0.66, 0.96]],
    ],
  },
  'β': {
    advance: 0.68,
    strokes: [
      [[0.14, 1.2], [0.14, 0.14], [0.28, 0.04], [0.48, 0.04], [0.58, 0.16], [0.58, 0.32], [0.42, 0.44], [0.26, 0.44]],
      [[0.42, 0.44], [0.62, 0.58], [0.62, 0.8], [0.46, 0.96], [0.24, 0.96], [0.14, 0.86]],
    ],
  },
  'γ': {
    advance: 0.64,
    strokes: [
      [[0.1, 0.32], [0.34, 0.94], [0.34, 1.2]],
      [[0.58, 0.32], [0.34, 0.94]],
    ],
  },
  'δ': {
    advance: 0.66,
    strokes: [
      [[0.54, 0.12], [0.32, 0.06], [0.2, 0.16], [0.26, 0.32], [0.56, 0.52], [0.6, 0.76], [0.46, 0.96], [0.24, 0.96], [0.12, 0.8], [0.14, 0.58], [0.32, 0.46], [0.52, 0.5]],
    ],
  },
  'Δ': {
    advance: 0.78,
    strokes: [
      [[0.08, 0.96], [0.4, 0.06], [0.72, 0.96], [0.08, 0.96]],
    ],
  },
  'ε': {
    advance: 0.6,
    strokes: [
      [[0.52, 0.36], [0.36, 0.3], [0.18, 0.38], [0.16, 0.54], [0.44, 0.6]],
      [[0.22, 0.6], [0.14, 0.76], [0.24, 0.94], [0.46, 0.96], [0.56, 0.88]],
    ],
  },
  'η': {
    advance: 0.68,
    strokes: [
      [[0.14, 0.96], [0.14, 0.3]],
      [[0.14, 0.46], [0.3, 0.3], [0.48, 0.3], [0.58, 0.44], [0.58, 1.2]],
    ],
  },
  'μ': {
    advance: 0.7,
    strokes: [
      [[0.14, 0.3], [0.14, 1.22]],
      [[0.14, 0.78], [0.28, 0.96], [0.46, 0.96], [0.58, 0.8]],
      [[0.58, 0.3], [0.58, 0.96]],
    ],
  },
  'µ': {
    advance: 0.7,
    strokes: [
      [[0.14, 0.3], [0.14, 1.22]],
      [[0.14, 0.78], [0.28, 0.96], [0.46, 0.96], [0.58, 0.8]],
      [[0.58, 0.3], [0.58, 0.96]],
    ],
  },
  'ρ': {
    advance: 0.66,
    strokes: [
      [[0.16, 1.2], [0.16, 0.56], [0.28, 0.32], [0.48, 0.32], [0.6, 0.5], [0.58, 0.8], [0.44, 0.96], [0.24, 0.96], [0.16, 0.8]],
    ],
  },
  'σ': {
    advance: 0.72,
    strokes: [
      [[0.68, 0.32], [0.3, 0.32], [0.14, 0.48], [0.14, 0.8], [0.28, 0.96], [0.48, 0.96], [0.6, 0.78], [0.58, 0.48], [0.44, 0.32]],
    ],
  },
  'χ': {
    advance: 0.66,
    strokes: [
      [[0.12, 0.32], [0.56, 1.18]],
      [[0.56, 0.32], [0.12, 1.18]],
    ],
  },
  'Ω': {
    advance: 0.82,
    strokes: [
      [[0.1, 0.96], [0.28, 0.96], [0.14, 0.64], [0.14, 0.28], [0.32, 0.06], [0.54, 0.06], [0.72, 0.28], [0.72, 0.64], [0.58, 0.96], [0.76, 0.96]],
    ],
  },
  'ω': {
    advance: 0.82,
    strokes: [
      [[0.14, 0.34], [0.1, 0.72], [0.22, 0.96], [0.36, 0.96], [0.42, 0.62], [0.48, 0.96], [0.64, 0.96], [0.74, 0.72], [0.68, 0.34]],
    ],
  },
  '&': {
    advance: 0.72,
    strokes: [
      [[0.64, 0.96], [0.18, 0.36], [0.18, 0.16], [0.32, 0.06], [0.46, 0.16], [0.44, 0.34], [0.12, 0.68], [0.16, 0.9], [0.36, 0.96], [0.56, 0.82], [0.64, 0.6]],
    ],
  },
  '"': {
    advance: 0.44,
    strokes: [
      [[0.14, 0.06], [0.14, 0.32]],
      [[0.3, 0.06], [0.3, 0.32]],
    ],
  },
  "'": {
    advance: 0.28,
    strokes: [[[0.14, 0.06], [0.14, 0.32]]],
  },
  '$': {
    advance: 0.68,
    strokes: [
      [[0.56, 0.24], [0.44, 0.14], [0.24, 0.14], [0.12, 0.26], [0.14, 0.42], [0.54, 0.58], [0.56, 0.76], [0.42, 0.88], [0.22, 0.88], [0.1, 0.76]],
      [[0.34, 0.02], [0.34, 1.02]],
    ],
  },
  '~': {
    advance: 0.68,
    strokes: [[[0.08, 0.58], [0.22, 0.44], [0.46, 0.64], [0.6, 0.5]]],
  },
  '@': {
    advance: 0.86,
    strokes: [
      [[0.58, 0.4], [0.42, 0.32], [0.28, 0.42], [0.28, 0.66], [0.44, 0.74], [0.58, 0.62], [0.58, 0.34]],
      [[0.58, 0.62], [0.64, 0.74], [0.76, 0.62], [0.76, 0.28], [0.58, 0.1], [0.28, 0.1], [0.1, 0.3], [0.1, 0.74], [0.28, 0.94], [0.64, 0.94]],
    ],
  },
  '\\': {
    advance: 0.48,
    strokes: [[[0.1, 0.04], [0.4, 1.02]]],
  },
  '{': {
    advance: 0.46,
    strokes: [[[0.36, 0.04], [0.22, 0.12], [0.22, 0.44], [0.1, 0.54], [0.22, 0.64], [0.22, 0.96], [0.36, 1.04]]],
  },
  '}': {
    advance: 0.46,
    strokes: [[[0.1, 0.04], [0.24, 0.12], [0.24, 0.44], [0.36, 0.54], [0.24, 0.64], [0.24, 0.96], [0.1, 1.04]]],
  },
  '|': {
    advance: 0.32,
    strokes: [[[0.16, 0.02], [0.16, 1.06]]],
  },
};

/** The built-in lettering's shape for a character: accents are dropped, unknown characters leave a gap. */
function glyphFor(ch: string): VectorGlyph {
  const twin = GREEK_LIKE_LATIN.indexOf(ch);
  return GLYPHS[ch] ?? GLYPHS[twin >= 0 ? LATIN_LIKE_GREEK[twin] : withoutAccent(ch)] ?? GLYPHS[' '];
}

/** Greek letters shaped like Latin ones. */
const GREEK_LIKE_LATIN = 'ΑΒΕΖΗΙΚΜΝΟΡΤΥΧουϵ';
const LATIN_LIKE_GREEK = 'ABEZHIKMNOPTYXouε';

function measureVectorTextPx(text: string, heightPx: number): number {
  let w = 0;
  for (const run of textRuns(text)) {
    for (const ch of run.text) w += glyphFor(ch).advance * heightPx * (run.script ? SCRIPT_SCALE : 1);
  }
  return w;
}

/** Cap height of the built-in lettering, in em. */
const STROKE_FONT_EM = 0.78;

// ---------------------------------------------------------------------------
// Real fonts for text, where the program has them
// ---------------------------------------------------------------------------

/** One label to draw: pieces of text placed after each other along a line. */
export interface RasterTextRequest {
  runs: ReadonlyArray<{ text: string; sizePx: number; risePx: number; italic: boolean; bold?: boolean; underline?: boolean }>;
  /** A line under the whole label. */
  underline?: boolean;
  /** Anchor point and direction (radians, clockwise) in pixels of the picture. */
  xPx: number;
  yPx: number;
  angle: number;
  anchor: 'start' | 'middle' | 'end';
  /** Distance from the anchor point down to the baseline. */
  baselinePx: number;
  fontFamily: string;
  fontWeight: number;
}

/** How much of each pixel the text covers (0–255), in a box of the picture. */
export interface RasterTextMask {
  x: number;
  y: number;
  width: number;
  height: number;
  coverage: Uint8Array;
}

export type RasterTextPainter = (request: RasterTextRequest) => RasterTextMask | null;

let textPainter: RasterTextPainter | null = null;

/**
 * Draw the text of PNG and TIFF files with real fonts (the app passes the browser's own). Without a
 * painter, or when it returns null, the built-in plain lettering is used (command line, MCP server).
 */
export function setRasterTextPainter(painter: RasterTextPainter | null): void {
  textPainter = painter;
}

// ---------------------------------------------------------------------------
// Software Rasterizer Canvas (Porter-Duff SrcOver Alpha Blending)
// ---------------------------------------------------------------------------

interface ClipBoxPx {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** How much of each pixel a clip that is not a rectangle lets through. */
  mask?: ClipMaskPx;
}

/** Cover (0–255) of every pixel of a block of the canvas, row by row. */
interface ClipMaskPx {
  x: number;
  y: number;
  w: number;
  h: number;
  cover: Uint8Array;
}

/** A clip mask larger than this is not made: the clip then cuts to its rectangle only. */
const MAX_CLIP_MASK_PIXELS = 64_000_000;

/**
 * Walk the rows a shape of several outlines covers, calling `span` with each stretch of a row
 * that is inside: by winding (an outline running the other way round inside another cuts a
 * hole) or even-odd (every outline inside another does). One sample per row, taken at its
 * middle; the ends of a stretch are exact. Edges are kept sorted by their top, so a shape of
 * thousands of small outlines costs each row only the edges that cross it.
 */
function scanOutlines(
  outlines: ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
  evenOdd: boolean,
  rowFrom: number,
  rowTo: number,
  span: (py: number, from: number, to: number) => void,
): void {
  let most = 0;
  for (const pts of outlines) if (pts.length >= 3) most += pts.length;
  if (most === 0) return;
  // Every edge, top end first; `turn` is +1 for an edge drawn downwards, -1 upwards.
  const topX = new Float64Array(most);
  const topY = new Float64Array(most);
  const endX = new Float64Array(most);
  const endY = new Float64Array(most);
  const turn = new Int8Array(most);
  let n = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pts of outlines) {
    const len = pts.length;
    if (len < 3) continue;
    for (let i = 0, j = len - 1; i < len; j = i++) {
      const xa = pts[j][0];
      const ya = pts[j][1];
      const xb = pts[i][0];
      const yb = pts[i][1];
      if (ya === yb || !Number.isFinite(xa + ya + xb + yb)) continue; // level edges cross no row
      if (ya < yb) {
        topX[n] = xa;
        topY[n] = ya;
        endX[n] = xb;
        endY[n] = yb;
        turn[n] = 1;
      } else {
        topX[n] = xb;
        topY[n] = yb;
        endX[n] = xa;
        endY[n] = ya;
        turn[n] = -1;
      }
      if (topY[n] < minY) minY = topY[n];
      if (endY[n] > maxY) maxY = endY[n];
      n += 1;
    }
  }
  if (n < 2) return;
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((p, q) => topY[p] - topY[q]);

  const yStart = Math.max(rowFrom, Math.floor(minY));
  const yEnd = Math.min(rowTo, Math.ceil(maxY));
  const live: number[] = []; // edges crossing the row
  const hitX: number[] = [];
  const hitTurn: number[] = [];
  const rank: number[] = [];
  let next = 0;
  for (let py = yStart; py <= yEnd; py++) {
    const scanY = py + 0.5;
    while (next < n && topY[order[next]] <= scanY) live.push(order[next++]);
    let kept = 0;
    for (let k = 0; k < live.length; k++) {
      const e = live[k];
      if (endY[e] > scanY) live[kept++] = e;
    }
    live.length = kept;
    if (kept < 2) continue;
    hitX.length = kept;
    hitTurn.length = kept;
    rank.length = kept;
    for (let k = 0; k < kept; k++) {
      const e = live[k];
      hitX[k] = topX[e] + ((scanY - topY[e]) * (endX[e] - topX[e])) / (endY[e] - topY[e]);
      hitTurn[k] = turn[e];
      rank[k] = k;
    }
    rank.sort((p, q) => hitX[p] - hitX[q]);
    let winding = 0;
    let from = 0;
    for (let k = 0; k < kept; k++) {
      const h = rank[k];
      const was = evenOdd ? (winding & 1) !== 0 : winding !== 0;
      winding += evenOdd ? 1 : hitTurn[h];
      const now = evenOdd ? (winding & 1) !== 0 : winding !== 0;
      if (!was && now) from = hitX[h];
      else if (was && !now) span(py, from, hitX[h]);
    }
  }
}

/**
 * The mask of a clip that is not a rectangle: for every pixel of the clip's rectangle, how much
 * of it lies inside all of `shapes` (outlines in canvas pixels). Null when the rectangle holds
 * no pixel, or more than a mask may take.
 */
function clipMaskOf(
  shapes: ReadonlyArray<{ outlines: ReadonlyArray<ReadonlyArray<readonly [number, number]>>; evenOdd: boolean }>,
  box: ClipBoxPx,
  canvasWidth: number,
  canvasHeight: number,
): ClipMaskPx | null {
  const x = Math.max(0, Math.floor(box.x0));
  const y = Math.max(0, Math.floor(box.y0));
  const w = Math.min(canvasWidth, Math.ceil(box.x1)) - x;
  const h = Math.min(canvasHeight, Math.ceil(box.y1)) - y;
  if (!(w > 0 && h > 0) || w * h > MAX_CLIP_MASK_PIXELS) return null;
  let cover: Uint8Array | null = null;
  for (const shape of shapes) {
    const one = new Uint8Array(w * h);
    scanOutlines(shape.outlines, shape.evenOdd, y, y + h - 1, (py, from, to) => {
      const row = (py - y) * w - x;
      const x0 = Math.max(x, Math.floor(from));
      const x1 = Math.min(x + w - 1, Math.ceil(to));
      for (let px = x0; px <= x1; px++) {
        const cov = Math.min(px + 1, to) - Math.max(px, from);
        if (cov > 0) one[row + px] = Math.min(255, one[row + px] + Math.round(Math.min(1, cov) * 255));
      }
    });
    if (cover) {
      for (let i = 0; i < one.length; i++) cover[i] = Math.round((cover[i] * one[i]) / 255);
    } else {
      cover = one;
    }
  }
  return cover ? { x, y, w, h, cover } : null;
}

/** How far a mark with a fill and a line can reach, in pixels; null when it has no points. */
function reachOf(node: Extract<SceneNode, { kind: 'rect' | 'circle' | 'polygon' | 'path' }>, ox: number, oy: number, pxPerMm: number): { x0: number; y0: number; x1: number; y1: number } | null {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const at = (x: number, y: number): void => {
    if (x < b.x0) b.x0 = x;
    if (x > b.x1) b.x1 = x;
    if (y < b.y0) b.y0 = y;
    if (y > b.y1) b.y1 = y;
  };
  if (node.kind === 'rect') {
    at(node.x, node.y);
    at(node.x + node.width, node.y + node.height);
  } else if (node.kind === 'circle') {
    at(node.cx - node.r, node.cy - node.r);
    at(node.cx + node.r, node.cy + node.r);
  } else if (node.kind === 'polygon') for (const [x, y] of node.points) at(x, y);
  else {
    // a curve stays within its control points
    for (const c of node.commands) {
      if (c.op === 'Z') continue;
      if (c.op === 'C') at(c.x2, c.y2);
      if (c.op === 'C' || c.op === 'Q') at(c.x1, c.y1);
      at(c.x, c.y);
    }
  }
  if (!(b.x0 <= b.x1)) return null;
  const more = Math.max(0.45, ((node.strokeWidth ?? 0.25) * pxPerMm) / 2) * 1.5 + 2;
  return { x0: (b.x0 + ox) * pxPerMm - more, y0: (b.y0 + oy) * pxPerMm - more, x1: (b.x1 + ox) * pxPerMm + more, y1: (b.y1 + oy) * pxPerMm + more };
}

class SoftwareCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number, bgRgb: [number, number, number]) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      this.data[i * 4] = bgRgb[0];
      this.data[i * 4 + 1] = bgRgb[1];
      this.data[i * 4 + 2] = bgRgb[2];
      this.data[i * 4 + 3] = 255;
    }
  }

  blendPixel(x: number, y: number, r: number, g: number, b: number, alpha: number, clip?: ClipBoxPx): void {
    if (alpha <= 0.002) return;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    if (clip) {
      if (x < clip.x0 || x >= clip.x1 || y < clip.y0 || y >= clip.y1) return;
      const mask = clip.mask;
      if (mask) {
        const c = mask.cover[(y - mask.y) * mask.w + (x - mask.x)];
        if (!c) return;
        if (c < 255) {
          alpha = (alpha >= 1 ? 1 : alpha) * (c / 255);
          if (alpha <= 0.002) return;
        }
      }
    }
    const a = alpha >= 1 ? 1 : alpha;
    const off = (y * this.width + x) * 4;
    if (a >= 0.998) {
      this.data[off] = r;
      this.data[off + 1] = g;
      this.data[off + 2] = b;
      this.data[off + 3] = 255;
      return;
    }
    const inv = 1 - a;
    this.data[off] = Math.round(r * a + this.data[off] * inv);
    this.data[off + 1] = Math.round(g * a + this.data[off + 1] * inv);
    this.data[off + 2] = Math.round(b * a + this.data[off + 2] * inv);
    this.data[off + 3] = 255;
  }

  /** What was there before something see-through was drawn, one buffer for each level of nesting. */
  private readonly kept: Uint32Array[] = [];
  private keptLevel = 0;
  /**
   * Draws something that is see-through as a whole, as SVG does it: `draw` paints it at full strength over what
   * is there, and the result is then mixed with what was there before. So a line over its own fill, and the
   * pieces a line is drawn in, do not add up where they overlap. `box`: where it can reach, in pixels.
   */
  isolated(box: { x0: number; y0: number; x1: number; y1: number }, opacity: number, draw: () => void): void {
    if (!(opacity > 0)) return;
    if (opacity >= 0.998) return draw();
    const x0 = Math.max(0, Math.floor(box.x0));
    const y0 = Math.max(0, Math.floor(box.y0));
    const w = Math.min(this.width, Math.ceil(box.x1)) - x0;
    const h = Math.min(this.height, Math.ceil(box.y1)) - y0;
    if (!(w > 0 && h > 0)) return;
    const level = this.keptLevel;
    if ((this.kept[level]?.length ?? 0) < w * h) this.kept[level] = new Uint32Array(w * h);
    const before = this.kept[level];
    const pixels = new Uint32Array(this.data.buffer, this.data.byteOffset, this.width * this.height);
    for (let y = 0; y < h; y++) {
      const from = (y0 + y) * this.width + x0;
      before.set(pixels.subarray(from, from + w), y * w);
    }
    this.keptLevel = level + 1;
    draw();
    this.keptLevel = level;
    const was = new Uint8Array(before.buffer);
    const inv = 1 - opacity;
    for (let y = 0; y < h; y++) {
      const from = (y0 + y) * this.width + x0;
      const own = y * w;
      for (let x = 0; x < w; x++) {
        if (pixels[from + x] === before[own + x]) continue;
        const o = (from + x) * 4;
        const p = (own + x) * 4;
        this.data[o] = Math.round(this.data[o] * opacity + was[p] * inv);
        this.data[o + 1] = Math.round(this.data[o + 1] * opacity + was[p + 1] * inv);
        this.data[o + 2] = Math.round(this.data[o + 2] * opacity + was[p + 2] * inv);
      }
    }
  }

  fillRect(x: number, y: number, w: number, h: number, rgb: [number, number, number], alpha: number, clip?: ClipBoxPx): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      const covY = Math.min(py + 1, y + h) - Math.max(py, y);
      if (covY <= 0) continue;
      for (let px = x0; px < x1; px++) {
        const covX = Math.min(px + 1, x + w) - Math.max(px, x);
        if (covX <= 0) continue;
        this.blendPixel(px, py, rgb[0], rgb[1], rgb[2], alpha * covX * covY, clip);
      }
    }
  }

  drawCircle(
    cx: number,
    cy: number,
    r: number,
    fillRgb: [number, number, number] | null,
    fillAlpha: number,
    strokeRgb: [number, number, number] | null,
    strokeAlpha: number,
    strokeW: number,
    clip?: ClipBoxPx,
  ): void {
    const halfS = strokeRgb ? strokeW / 2 : 0;
    const outerR = r + halfS + 1.2;
    const x0 = Math.max(0, Math.floor(cx - outerR));
    const y0 = Math.max(0, Math.floor(cy - outerR));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + outerR));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + outerR));

    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - cx;
        const dy = py + 0.5 - cy;
        const dist = Math.hypot(dx, dy);
        if (fillRgb && fillAlpha > 0) {
          const cov = Math.max(0, Math.min(1, r + 0.5 - dist));
          if (cov > 0) {
            this.blendPixel(px, py, fillRgb[0], fillRgb[1], fillRgb[2], fillAlpha * cov, clip);
          }
        }
        if (strokeRgb && strokeAlpha > 0 && strokeW > 0) {
          const ringDist = Math.abs(dist - r);
          const cov = Math.max(0, Math.min(1, halfS + 0.5 - ringDist));
          if (cov > 0) {
            this.blendPixel(px, py, strokeRgb[0], strokeRgb[1], strokeRgb[2], strokeAlpha * cov, clip);
          }
        }
      }
    }
  }

  /** SDF Anti-aliased line segment with thickness & cap mode. */
  drawSegment(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    widthPx: number,
    rgb: [number, number, number],
    alpha: number,
    linecap: 'butt' | 'round' | 'square' = 'round',
    clip?: ClipBoxPx,
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const halfW = Math.max(0.45, widthPx / 2);

    if (len < 1e-4) {
      this.drawCircle(x1, y1, halfW, rgb, alpha, null, 0, 0, clip);
      return;
    }

    const ux = dx / len;
    const uy = dy / len;
    const ext = linecap === 'square' ? halfW : 0;
    const ax = x1 - ux * ext;
    const ay = y1 - uy * ext;
    const bx = x2 + ux * ext;
    const by = y2 + uy * ext;
    const abLen = len + 2 * ext;

    const pad = halfW + 1.5;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
    const maxX = Math.min(this.width - 1, Math.ceil(Math.max(ax, bx) + pad));
    const minY = Math.max(0, Math.floor(Math.min(ay, by) - pad));
    const maxY = Math.min(this.height - 1, Math.ceil(Math.max(ay, by) + pad));

    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const vx = px + 0.5 - ax;
        const vy = py + 0.5 - ay;
        const proj = vx * ux + vy * uy;
        let dist: number;
        if (linecap === 'round') {
          const clamped = Math.max(0, Math.min(abLen, proj));
          const cx = ax + ux * clamped;
          const cy = ay + uy * clamped;
          dist = Math.hypot(px + 0.5 - cx, py + 0.5 - cy);
        } else {
          if (proj < -0.5 || proj > abLen + 0.5) continue;
          const perp = Math.abs(vx * -uy + vy * ux);
          const endCov = Math.min(1, Math.min(proj + 0.5, abLen - proj + 0.5));
          const sideCov = Math.max(0, Math.min(1, halfW + 0.5 - perp));
          const cov = Math.max(0, endCov * sideCov);
          if (cov > 0) {
            this.blendPixel(px, py, rgb[0], rgb[1], rgb[2], alpha * cov, clip);
          }
          continue;
        }
        const cov = Math.max(0, Math.min(1, halfW + 0.5 - dist));
        if (cov > 0) {
          this.blendPixel(px, py, rgb[0], rgb[1], rgb[2], alpha * cov, clip);
        }
      }
    }
  }

  /** Draw a dashed or solid polyline. */
  drawPolyline(
    pts: ReadonlyArray<readonly [number, number]>,
    widthPx: number,
    rgb: [number, number, number],
    alpha: number,
    dashPx: readonly number[] | undefined,
    linecap: 'butt' | 'round' | 'square' = 'round',
    clip?: ClipBoxPx,
  ): void {
    if (pts.length < 2) return;
    if (alpha < 0.998 && pts.length > 2) {
      const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const [x, y] of pts) {
        if (x < box.x0) box.x0 = x;
        if (x > box.x1) box.x1 = x;
        if (y < box.y0) box.y0 = y;
        if (y > box.y1) box.y1 = y;
      }
      const reach = Math.max(0.45, widthPx / 2) * 1.5 + 2;
      const at = { x0: box.x0 - reach, y0: box.y0 - reach, x1: box.x1 + reach, y1: box.y1 + reach };
      if (clip) [at.x0, at.y0, at.x1, at.y1] = [Math.max(at.x0, clip.x0 - 1), Math.max(at.y0, clip.y0 - 1), Math.min(at.x1, clip.x1 + 1), Math.min(at.y1, clip.y1 + 1)];
      return this.isolated(at, alpha, () => this.drawPolyline(pts, widthPx, rgb, 1, dashPx, linecap, clip));
    }
    if (!dashPx || dashPx.length === 0) {
      const last = pts.length - 2;
      if (linecap === 'butt' && last > 0) {
        // the ends are cut off straight; where one piece goes over into the next, both are round, so that no gap shows
        const closed = Math.hypot(pts[0][0] - pts[last + 1][0], pts[0][1] - pts[last + 1][1]) < 1e-3;
        const halfW = Math.max(0.45, widthPx / 2);
        for (let i = 0; i <= last; i++) {
          const inner = closed || (i > 0 && i < last);
          this.drawSegment(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], widthPx, rgb, alpha, inner ? 'round' : 'butt', clip);
        }
        if (!closed) for (const p of [pts[1], pts[last]]) this.drawCircle(p[0], p[1], halfW, rgb, alpha, null, 0, 0, clip);
        return;
      }
      for (let i = 0; i <= last; i++) {
        this.drawSegment(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], widthPx, rgb, alpha, linecap, clip);
      }
      return;
    }

    let dashIdx = 0;
    let dashRemain = Math.max(0.5, dashPx[0]);
    let drawing = true;

    for (let i = 0; i < pts.length - 1; i++) {
      let x0 = pts[i][0];
      let y0 = pts[i][1];
      const x1 = pts[i + 1][0];
      const y1 = pts[i + 1][1];
      let segLen = Math.hypot(x1 - x0, y1 - y0);
      if (segLen < 1e-6) continue;
      const ux = (x1 - x0) / segLen;
      const uy = (y1 - y0) / segLen;

      while (segLen > 1e-6) {
        const step = Math.min(segLen, dashRemain);
        const nx = x0 + ux * step;
        const ny = y0 + uy * step;
        if (drawing) {
          this.drawSegment(x0, y0, nx, ny, widthPx, rgb, alpha, 'butt', clip);
        }
        x0 = nx;
        y0 = ny;
        segLen -= step;
        dashRemain -= step;
        if (dashRemain <= 1e-6) {
          dashIdx = (dashIdx + 1) % dashPx.length;
          dashRemain = Math.max(0.5, dashPx[dashIdx]);
          drawing = !drawing;
        }
      }
    }
  }

  /**
   * Fill a shape made of several outlines together, so an outline inside another cuts a hole
   * (the counter of an outlined letter, a ring) where the fill rule says so: by winding
   * (SVG's default: an outline running the other way round cuts a hole) or even-odd (every
   * outline inside another does). One sample per row, exact cover along the row, as
   * `fillPolygon`.
   */
  fillPolygons(
    outlines: ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
    rgb: [number, number, number],
    alpha: number,
    clip?: ClipBoxPx,
    evenOdd = false,
  ): void {
    let yStart = 0;
    let yEnd = this.height - 1;
    if (clip) {
      yStart = Math.max(yStart, Math.floor(clip.y0));
      yEnd = Math.min(yEnd, Math.ceil(clip.y1));
    }
    const last = this.width - 1;
    scanOutlines(outlines, evenOdd, yStart, yEnd, (py, from, to) => {
      const x0 = Math.max(0, Math.floor(from));
      const x1 = Math.min(last, Math.ceil(to));
      for (let px = x0; px <= x1; px++) {
        const cov = Math.min(px + 1, to) - Math.max(px, from);
        if (cov > 0) this.blendPixel(px, py, rgb[0], rgb[1], rgb[2], alpha * Math.min(1, cov), clip);
      }
    });
  }

  /**
   * As `fillPolygons`, for a fill of several colours: `colorAt` gives the colour at the middle of a pixel
   * (in canvas pixels), and `alpha` scales how much of it is laid down.
   */
  fillPolygonsShaded(
    outlines: ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
    colorAt: (x: number, y: number) => { r: number; g: number; b: number; alpha: number },
    alpha: number,
    clip?: ClipBoxPx,
    evenOdd = false,
  ): void {
    let yStart = 0;
    let yEnd = this.height - 1;
    if (clip) {
      yStart = Math.max(yStart, Math.floor(clip.y0));
      yEnd = Math.min(yEnd, Math.ceil(clip.y1));
    }
    const last = this.width - 1;
    scanOutlines(outlines, evenOdd, yStart, yEnd, (py, from, to) => {
      const x0 = Math.max(0, Math.floor(from));
      const x1 = Math.min(last, Math.ceil(to));
      for (let px = x0; px <= x1; px++) {
        const cov = Math.min(px + 1, to) - Math.max(px, from);
        if (!(cov > 0)) continue;
        const c = colorAt(px + 0.5, py + 0.5);
        this.blendPixel(px, py, c.r, c.g, c.b, alpha * c.alpha * Math.min(1, cov), clip);
      }
    });
  }

  /** Scanline polygon fill (even-odd rule). */
  fillPolygon(
    pts: ReadonlyArray<readonly [number, number]>,
    rgb: [number, number, number],
    alpha: number,
    clip?: ClipBoxPx,
  ): void {
    const n = pts.length;
    if (n < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of pts) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const yStart = Math.max(0, Math.floor(minY));
    const yEnd = Math.min(this.height - 1, Math.ceil(maxY));
    const xs: number[] = [];

    for (let py = yStart; py <= yEnd; py++) {
      const scanY = py + 0.5;
      xs.length = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const yi = pts[i][1];
        const yj = pts[j][1];
        if ((yi > scanY) !== (yj > scanY)) {
          const xi = pts[i][0];
          const xj = pts[j][0];
          xs.push(xi + ((scanY - yi) * (xj - xi)) / (yj - yi));
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const x0 = Math.max(0, Math.floor(xs[k]));
        const x1 = Math.min(this.width - 1, Math.ceil(xs[k + 1]));
        for (let px = x0; px <= x1; px++) {
          const cov = Math.min(px + 1, xs[k + 1]) - Math.max(px, xs[k]);
          if (cov > 0) {
            this.blendPixel(px, py, rgb[0], rgb[1], rgb[2], alpha * Math.min(1, cov), clip);
          }
        }
      }
    }
  }

  /**
   * Draw the source pixel rectangle (sx, sy, sw, sh) of `img` stretched onto the destination
   * rectangle (dx, dy, dw, dh) in canvas pixels. Premultiplied bilinear sampling (clamped to the
   * pixel centres inside the source rectangle), averaged over up to 4×4 taps per pixel when
   * minifying; edge pixels get fractional coverage.
   */
  drawImage(
    img: DecodedImage,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    opacity: number,
    clip?: ClipBoxPx,
    mirror?: { x?: boolean; y?: boolean },
  ): void {
    if (!(dw > 0 && dh > 0 && sw > 0 && sh > 0) || !(opacity > 0)) return;
    const mirrorX = mirror?.x === true;
    const mirrorY = mirror?.y === true;
    const iw = img.width;
    const ih = img.height;
    const src = img.rgba;
    if (!(iw > 0 && ih > 0) || src.length < iw * ih * 4) return;
    let x0 = Math.max(0, Math.floor(dx));
    let x1 = Math.min(this.width, Math.ceil(dx + dw));
    let y0 = Math.max(0, Math.floor(dy));
    let y1 = Math.min(this.height, Math.ceil(dy + dh));
    if (clip) {
      x0 = Math.max(x0, Math.floor(clip.x0));
      x1 = Math.min(x1, Math.ceil(clip.x1));
      y0 = Math.max(y0, Math.floor(clip.y0));
      y1 = Math.min(y1, Math.ceil(clip.y1));
    }
    if (x1 <= x0 || y1 <= y0) return;
    const ux = sw / dw; // source pixels per canvas pixel
    const uy = sh / dh;
    const tapsX = Math.min(4, Math.max(1, Math.ceil(ux - 1e-9)));
    const tapsY = Math.min(4, Math.max(1, Math.ceil(uy - 1e-9)));
    const taps = tapsX * tapsY;
    const maxX = iw - 1;
    const maxY = ih - 1;
    // Sample only pixel centres inside the source rectangle, so cropped-away pixels never bleed in.
    const range = (s0: number, size: number, max: number): [number, number] => {
      let lo = s0;
      let hi = s0 + size - 1;
      if (hi < lo) lo = hi = s0 + size / 2 - 0.5;
      return [Math.max(0, Math.min(max, lo)), Math.max(0, Math.min(max, hi))];
    };
    const [uLo, uHi] = range(sx, sw, maxX);
    const [vLo, vHi] = range(sy, sh, maxY);
    for (let py = y0; py < y1; py++) {
      const covY = Math.min(1, Math.min(py + 1, dy + dh) - Math.max(py, dy));
      if (covY <= 0) continue;
      for (let px = x0; px < x1; px++) {
        const covX = Math.min(1, Math.min(px + 1, dx + dw) - Math.max(px, dx));
        if (covX <= 0) continue;
        let ar = 0;
        let ag = 0;
        let ab = 0;
        let aa = 0;
        for (let ty = 0; ty < tapsY; ty++) {
          // Source coordinate of the tap, relative to pixel centres.
          const down = (py + (ty + 0.5) / tapsY - dy) * uy;
          const v = Math.max(vLo, Math.min(vHi, sy + (mirrorY ? sh - down : down) - 0.5));
          const yi = Math.floor(v);
          const yj = yi < maxY ? yi + 1 : yi;
          const fy = v - yi;
          for (let tx = 0; tx < tapsX; tx++) {
            const along = (px + (tx + 0.5) / tapsX - dx) * ux;
            const u = Math.max(uLo, Math.min(uHi, sx + (mirrorX ? sw - along : along) - 0.5));
            const xi = Math.floor(u);
            const xj = xi < maxX ? xi + 1 : xi;
            const fx = u - xi;
            const o00 = (yi * iw + xi) * 4;
            const o10 = (yi * iw + xj) * 4;
            const o01 = (yj * iw + xi) * 4;
            const o11 = (yj * iw + xj) * 4;
            const w00 = (1 - fx) * (1 - fy) * src[o00 + 3];
            const w10 = fx * (1 - fy) * src[o10 + 3];
            const w01 = (1 - fx) * fy * src[o01 + 3];
            const w11 = fx * fy * src[o11 + 3];
            ar += w00 * src[o00] + w10 * src[o10] + w01 * src[o01] + w11 * src[o11];
            ag += w00 * src[o00 + 1] + w10 * src[o10 + 1] + w01 * src[o01 + 1] + w11 * src[o11 + 1];
            ab += w00 * src[o00 + 2] + w10 * src[o10 + 2] + w01 * src[o01 + 2] + w11 * src[o11 + 2];
            aa += w00 + w10 + w01 + w11;
          }
        }
        if (aa <= 0) continue;
        const alpha = (aa / taps / 255) * opacity * covX * covY;
        this.blendPixel(px, py, Math.round(ar / aa), Math.round(ag / aa), Math.round(ab / aa), alpha, clip);
      }
    }
  }

  /**
   * Draw the source pixel rectangle (sx, sy, sw, sh) of `img` through `m`, which maps the
   * rectangle's unit square (u to the right, v down) onto canvas pixels: the picture may be
   * mirrored, turned or slanted. A picture that is only mirrored is drawn exactly as an upright
   * one, read backwards. Any other is sampled back through the map, at least 3×3 taps per
   * pixel, so its slanted edges are smooth.
   */
  drawImageThrough(
    img: DecodedImage,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    m: readonly [number, number, number, number, number, number],
    opacity: number,
    clip?: ClipBoxPx,
  ): void {
    if (!(sw > 0 && sh > 0) || !(opacity > 0) || !m.every(Number.isFinite)) return;
    const [a, b, c, d, e, f] = m;
    const size = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
    if (Math.abs(b) <= size * 1e-9 && Math.abs(c) <= size * 1e-9) {
      this.drawImage(img, sx, sy, sw, sh, Math.min(e, e + a), Math.min(f, f + d), Math.abs(a), Math.abs(d), opacity, clip, {
        x: a < 0,
        y: d < 0,
      });
      return;
    }
    const det = a * d - b * c;
    if (!(Math.abs(det) > 1e-12)) return;
    const iw = img.width;
    const ih = img.height;
    const src = img.rgba;
    if (!(iw > 0 && ih > 0) || src.length < iw * ih * 4) return;
    const xs = [e, e + a, e + c, e + a + c];
    const ys = [f, f + b, f + d, f + b + d];
    let x0 = Math.max(0, Math.floor(Math.min(...xs)));
    let x1 = Math.min(this.width, Math.ceil(Math.max(...xs)));
    let y0 = Math.max(0, Math.floor(Math.min(...ys)));
    let y1 = Math.min(this.height, Math.ceil(Math.max(...ys)));
    if (clip) {
      x0 = Math.max(x0, Math.floor(clip.x0));
      x1 = Math.min(x1, Math.ceil(clip.x1));
      y0 = Math.max(y0, Math.floor(clip.y0));
      y1 = Math.min(y1, Math.ceil(clip.y1));
    }
    if (x1 <= x0 || y1 <= y0) return;
    // Canvas pixel → place in the unit square.
    const ua = d / det;
    const uc = -c / det;
    const vb = -b / det;
    const vd = a / det;
    // Source pixels passed per canvas pixel, along the picture's width and height.
    const perPixel = Math.max(sw * Math.hypot(ua, uc), sh * Math.hypot(vb, vd));
    const n = Math.min(4, Math.max(3, Math.ceil(perPixel - 1e-9)));
    const taps = n * n;
    const maxX = iw - 1;
    const maxY = ih - 1;
    const uLo = Math.max(0, Math.min(maxX, sx));
    const uHi = Math.max(uLo, Math.min(maxX, sx + sw - 1));
    const vLo = Math.max(0, Math.min(maxY, sy));
    const vHi = Math.max(vLo, Math.min(maxY, sy + sh - 1));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        let ar = 0;
        let ag = 0;
        let ab = 0;
        let aa = 0;
        for (let ty = 0; ty < n; ty++) {
          const y = py + (ty + 0.5) / n - f;
          for (let tx = 0; tx < n; tx++) {
            const x = px + (tx + 0.5) / n - e;
            const u = ua * x + uc * y;
            const v = vb * x + vd * y;
            if (u < 0 || u > 1 || v < 0 || v > 1) continue; // outside the picture: no cover
            const su = Math.max(uLo, Math.min(uHi, sx + u * sw - 0.5));
            const sv = Math.max(vLo, Math.min(vHi, sy + v * sh - 0.5));
            const xi = Math.floor(su);
            const xj = xi < maxX ? xi + 1 : xi;
            const fx = su - xi;
            const yi = Math.floor(sv);
            const yj = yi < maxY ? yi + 1 : yi;
            const fy = sv - yi;
            const o00 = (yi * iw + xi) * 4;
            const o10 = (yi * iw + xj) * 4;
            const o01 = (yj * iw + xi) * 4;
            const o11 = (yj * iw + xj) * 4;
            const w00 = (1 - fx) * (1 - fy) * src[o00 + 3];
            const w10 = fx * (1 - fy) * src[o10 + 3];
            const w01 = (1 - fx) * fy * src[o01 + 3];
            const w11 = fx * fy * src[o11 + 3];
            ar += w00 * src[o00] + w10 * src[o10] + w01 * src[o01] + w11 * src[o11];
            ag += w00 * src[o00 + 1] + w10 * src[o10 + 1] + w01 * src[o01 + 1] + w11 * src[o11 + 1];
            ab += w00 * src[o00 + 2] + w10 * src[o10 + 2] + w01 * src[o01 + 2] + w11 * src[o11 + 2];
            aa += w00 + w10 + w01 + w11;
          }
        }
        if (aa <= 0) continue;
        this.blendPixel(px, py, Math.round(ar / aa), Math.round(ag / aa), Math.round(ab / aa), (aa / taps / 255) * opacity, clip);
      }
    }
  }

  drawText(
    text: string,
    xPx: number,
    yPx: number,
    heightPx: number,
    rgb: [number, number, number],
    alpha: number,
    options: {
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
      textAnchor?: 'start' | 'middle' | 'end';
      dominantBaseline?: 'auto' | 'middle' | 'hanging' | 'central';
      rotateDeg?: number;
    } = {},
    clip?: ClipBoxPx,
  ): void {
    if (!text) return;
    const totalW = measureVectorTextPx(text, heightPx);
    let dx = 0;
    if (options.textAnchor === 'middle') dx = -totalW / 2;
    else if (options.textAnchor === 'end') dx = -totalW;

    let dy = -heightPx; // baseline is at y=1 in glyph space
    if (options.dominantBaseline === 'central' || options.dominantBaseline === 'middle') {
      dy = -heightPx * 0.5;
    } else if (options.dominantBaseline === 'hanging') {
      dy = 0;
    }

    const rad = ((options.rotateDeg ?? 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const strokeOf = (bold: boolean | undefined): number => Math.max(1.0, heightPx * (bold ? 0.145 : 0.105));
    /** A line under the letters from `from` to `to` along the text, `below` the top of the label's box. */
    const underlineAt = (from: number, to: number, below: number, width: number): void => {
      const [ax, ay] = xform(from, below);
      const [bx, by] = xform(to, below);
      this.drawSegment(ax, ay, bx, by, width, rgb, alpha, 'butt', clip);
    };

    const xform = (lx: number, ly: number): [number, number] => {
      const rx = lx * cos - ly * sin;
      const ry = lx * sin + ly * cos;
      return [xPx + rx, yPx + ry];
    };

    let cursor = dx;
    for (const run of textRuns(text)) {
      const scale = run.script ? SCRIPT_SCALE : 1;
      const slant = run.italic || options.italic;
      const strokeW = strokeOf(options.bold || run.bold);
      const runStart = cursor;
      // The baseline lies at y = 1 of a letter's box.
      const top = dy + heightPx * (1 - scale) - (run.script ? (SCRIPT_RISE_EM[run.script] * heightPx) / STROKE_FONT_EM : 0);
      const at = ([gx, gy]: readonly [number, number]): [number, number] =>
        xform(cursor + (gx + (slant ? (1 - gy) * 0.21 : 0)) * heightPx * scale, top + gy * heightPx * scale);
      for (const ch of run.text) {
        const glyph = glyphFor(ch);
        for (const stroke of glyph.strokes) {
          if (stroke.length === 1) {
            const [px, py] = at(stroke[0]);
            this.drawCircle(px, py, strokeW * 0.65, rgb, alpha, null, 0, 0, clip);
            continue;
          }
          for (let i = 0; i < stroke.length - 1; i++) {
            const [ax, ay] = at(stroke[i]);
            const [bx, by] = at(stroke[i + 1]);
            this.drawSegment(ax, ay, bx, by, strokeW * (run.script ? 0.85 : 1), rgb, alpha, 'round', clip);
          }
        }
        cursor += glyph.advance * heightPx * scale;
      }
      // (The built-in letters are `heightPx` tall, which is STROKE_FONT_EM of the text's size.)
      if (run.underline && !options.underline) {
        underlineAt(runStart, cursor, top + heightPx * scale * (1 + 0.11 / STROKE_FONT_EM), Math.max(1, (heightPx * scale * 0.055) / STROKE_FONT_EM));
      }
    }
    if (options.underline) {
      underlineAt(dx, dx + totalW, dy + heightPx * (1 + 0.11 / STROKE_FONT_EM), Math.max(1, (heightPx * 0.055) / STROKE_FONT_EM));
    }
  }

  /** Paint text drawn elsewhere, in one colour. */
  drawMask(mask: RasterTextMask, rgb: [number, number, number], alpha: number, clip?: ClipBoxPx): void {
    for (let y = 0; y < mask.height; y++) {
      for (let x = 0; x < mask.width; x++) {
        const c = mask.coverage[y * mask.width + x];
        if (c) this.blendPixel(mask.x + x, mask.y + y, rgb[0], rgb[1], rgb[2], (c / 255) * alpha, clip);
      }
    }
  }
}

/** A clip as the canvas uses it, with the outlines (mm) of a clip that is not a rectangle. */
interface ClipEntry extends ClipBoxPx {
  shapes?: readonly ClipShape[];
  /** Its masks, by where the clip is drawn. */
  masks?: Map<string, ClipMaskPx | null>;
}

/** Flatten SVG PathCommands into subpaths (polylines) with Bezier tessellation. */
function flattenPathCommands(
  commands: readonly PathCommand[],
  ox: number,
  oy: number,
  scale: number,
): Array<{ points: Array<[number, number]>; closed: boolean }> {
  const subpaths: Array<{ points: Array<[number, number]>; closed: boolean }> = [];
  let cur: Array<[number, number]> = [];
  let cx = 0;
  let cy = 0;

  for (const cmd of commands) {
    if (cmd.op === 'M') {
      if (cur.length > 0) subpaths.push({ points: cur, closed: false });
      cx = cmd.x;
      cy = cmd.y;
      cur = [[(cx + ox) * scale, (cy + oy) * scale]];
    } else if (cmd.op === 'L') {
      cx = cmd.x;
      cy = cmd.y;
      cur.push([(cx + ox) * scale, (cy + oy) * scale]);
    } else if (cmd.op === 'Q') {
      const steps = 10;
      const sx = cx;
      const sy = cy;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const mt = 1 - t;
        const px = mt * mt * sx + 2 * mt * t * cmd.x1 + t * t * cmd.x;
        const py = mt * mt * sy + 2 * mt * t * cmd.y1 + t * t * cmd.y;
        cur.push([(px + ox) * scale, (py + oy) * scale]);
      }
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.op === 'C') {
      const steps = 12;
      const sx = cx;
      const sy = cy;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const mt = 1 - t;
        const px =
          mt * mt * mt * sx +
          3 * mt * mt * t * cmd.x1 +
          3 * mt * t * t * cmd.x2 +
          t * t * t * cmd.x;
        const py =
          mt * mt * mt * sy +
          3 * mt * mt * t * cmd.y1 +
          3 * mt * t * t * cmd.y2 +
          t * t * t * cmd.y;
        cur.push([(px + ox) * scale, (py + oy) * scale]);
      }
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.op === 'Z') {
      if (cur.length > 0) {
        cur.push([cur[0][0], cur[0][1]]);
        subpaths.push({ points: cur, closed: true });
        cur = [];
      }
    }
  }
  if (cur.length > 0) subpaths.push({ points: cur, closed: false });
  return subpaths;
}

/** Downsample a 2× supersampled RGBA buffer cleanly using 2×2 box averaging. */
function downsample2x(src: Uint8Array, outW: number, outH: number): Uint8Array {
  const dst = new Uint8Array(outW * outH * 4);
  const srcW = outW * 2;
  for (let y = 0; y < outH; y++) {
    const sy0 = y * 2;
    const sy1 = sy0 + 1;
    for (let x = 0; x < outW; x++) {
      const sx0 = x * 2;
      const sx1 = sx0 + 1;
      const o00 = (sy0 * srcW + sx0) * 4;
      const o10 = (sy0 * srcW + sx1) * 4;
      const o01 = (sy1 * srcW + sx0) * 4;
      const o11 = (sy1 * srcW + sx1) * 4;
      const dstOff = (y * outW + x) * 4;
      dst[dstOff] = (src[o00] + src[o10] + src[o01] + src[o11] + 2) >> 2;
      dst[dstOff + 1] = (src[o00 + 1] + src[o10 + 1] + src[o01 + 1] + src[o11 + 1] + 2) >> 2;
      dst[dstOff + 2] = (src[o00 + 2] + src[o10 + 2] + src[o01 + 2] + src[o11 + 2] + 2) >> 2;
      dst[dstOff + 3] = 255;
    }
  }
  return dst;
}

/**
 * Rasterize a `SceneDocument` into an RGBA pixel buffer (pure TS, zero native deps).
 */
export function rasterizeScene(
  docIn: SceneDocument,
  options: RasterizeOptions = {},
): RasterImage {
  const doc = bakeSceneImageLevels(docIn);
  const dpi = Math.max(36, Math.min(1200, options.dpi ?? 150));
  const ss: 1 | 2 = options.supersample ?? 2;
  const maxDim = options.maxDimensionPx ?? 4096;

  let outW = Math.max(16, Math.round((doc.widthMm / 25.4) * dpi));
  let outH = Math.max(16, Math.round((doc.heightMm / 25.4) * dpi));
  let effectiveDpi = dpi;
  if (Math.max(outW, outH) > maxDim) {
    const ratio = maxDim / Math.max(outW, outH);
    outW = Math.max(16, Math.round(outW * ratio));
    outH = Math.max(16, Math.round(outH * ratio));
    effectiveDpi = Math.round(((outW / doc.widthMm) * 25.4) * 10) / 10;
  }

  const renderW = outW * ss;
  const renderH = outH * ss;
  if (renderW * renderH > MAX_EXPORT_RENDER_PIXELS) {
    throw new Error(
      `The figure is too large to render at ${dpi} dpi (${outW} × ${outH} px). Export a PDF instead, or choose a lower resolution.`,
    );
  }
  const pxPerMm = renderW / doc.widthMm;
  const bgRgb = hexToRgb(doc.backgroundColor ?? '#FFFFFF');
  const canvas = new SoftwareCanvas(renderW, renderH, bgRgb);

  const clipMap = new Map<string, ClipEntry>();
  const clipMmMap = new Map<string, { x: number; y: number; width: number; height: number }>();
  /** The mask of a clip with outlines, where the clip is drawn moved by (ox, oy) mm. */
  const maskOf = (entry: ClipEntry, box: ClipBoxPx, ox: number, oy: number): ClipMaskPx | undefined => {
    if (!entry.shapes || entry.shapes.length === 0) return undefined;
    const key = `${ox},${oy}`;
    entry.masks ??= new Map();
    let mask = entry.masks.get(key);
    if (mask === undefined) {
      mask = clipMaskOf(
        entry.shapes.map((s) => ({ outlines: flattenPathCommands(s.commands, ox, oy, pxPerMm).map((sp) => sp.points), evenOdd: s.evenOdd === true })),
        box,
        canvas.width,
        canvas.height,
      );
      entry.masks.set(key, mask);
    }
    return mask ?? undefined;
  };
  for (const c of doc.clips ?? []) {
    clipMap.set(c.id, {
      x0: c.x * pxPerMm,
      y0: c.y * pxPerMm,
      x1: (c.x + c.width) * pxPerMm,
      y1: (c.y + c.height) * pxPerMm,
    });
    clipMmMap.set(c.id, c);
  }

  // Pictures are decoded once per href for this render (null = unreadable, skipped).
  const decodedImages = new Map<string, DecodedImage | null>();
  const decodedImage = (href: string): DecodedImage | null => {
    let img = decodedImages.get(href);
    if (img === undefined) {
      img = null;
      const parsed = parseDataUri(href);
      if (parsed && parsed.bytes.length > 0) {
        try {
          img = decodeImage(parsed.bytes);
        } catch {
          img = null;
        }
      }
      decodedImages.set(href, img);
    }
    return img;
  };
  let vectorSeq = 0;

  const resolveStyle = (style: SceneStyle, defaultFill: string | undefined, parentOp: number) => {
    const baseOp = (style.opacity ?? 1) * parentOp;
    const fillStr = style.fill ?? defaultFill;
    const fillRgb =
      fillStr && fillStr !== 'none' && fillStr !== 'transparent' ? hexToRgb(fillStr) : null;
    const fillAlpha = fillRgb ? baseOp * (style.fillOpacity ?? 1) : 0;
    const strokeStr = style.stroke;
    const strokeRgb =
      strokeStr && strokeStr !== 'none' && strokeStr !== 'transparent' ? hexToRgb(strokeStr) : null;
    const strokeAlpha = strokeRgb ? baseOp * (style.strokeOpacity ?? 1) : 0;
    const strokeW = (style.strokeWidth ?? 0.25) * pxPerMm;
    const dashPx = style.strokeDasharray?.map((d) => d * pxPerMm);
    return { fillRgb, fillAlpha, strokeRgb, strokeAlpha, strokeW, dashPx };
  };

  const renderNode = (node: SceneNode, ox: number, oy: number, parentOp: number, inheritedClip?: ClipBoxPx): void => {
    const clipOx = node.kind === 'group' ? ox + (node.translateX ?? 0) : ox;
    const clipOy = node.kind === 'group' ? oy + (node.translateY ?? 0) : oy;
    const rawClip = 'clipId' in node && node.clipId ? clipMap.get(node.clipId) : undefined;
    const ownClip: ClipBoxPx | undefined = rawClip
      ? {
          x0: rawClip.x0 + clipOx * pxPerMm,
          y0: rawClip.y0 + clipOy * pxPerMm,
          x1: rawClip.x1 + clipOx * pxPerMm,
          y1: rawClip.y1 + clipOy * pxPerMm,
        }
      : undefined;
    if (ownClip && rawClip) ownClip.mask = maskOf(rawClip, ownClip, clipOx, clipOy);
    const clip = ownClip ?? inheritedClip;

    // see-through with a fill and a line: both together, as SVG does it, so that the line is not darker over the fill
    if (node.kind === 'rect' || node.kind === 'circle' || node.kind === 'polygon' || node.kind === 'path') {
      const whole = (node.opacity ?? 1) * parentOp;
      const painted = (c: string | undefined): boolean => c !== undefined && c !== 'none' && c !== 'transparent';
      if (whole < 0.998 && painted(node.stroke) && (node.strokeWidth ?? 0.25) > 0 && (painted(node.fill) || (node.kind === 'circle' && node.fill === undefined))) {
        if (!(whole > 0)) return;
        const box = reachOf(node, ox, oy, pxPerMm);
        if (!box) return;
        const at = clip ? { x0: Math.max(box.x0, clip.x0 - 1), y0: Math.max(box.y0, clip.y0 - 1), x1: Math.min(box.x1, clip.x1 + 1), y1: Math.min(box.y1, clip.y1 + 1) } : box;
        return canvas.isolated(at, whole, () => renderNode({ ...node, opacity: 1 }, ox, oy, 1, inheritedClip));
      }
    }

    switch (node.kind) {
      case 'rect': {
        const st = resolveStyle(node, undefined, parentOp);
        const rx = (node.x + ox) * pxPerMm;
        const ry = (node.y + oy) * pxPerMm;
        const rw = node.width * pxPerMm;
        const rh = node.height * pxPerMm;
        if (st.fillRgb && st.fillAlpha > 0) {
          canvas.fillRect(rx, ry, rw, rh, st.fillRgb, st.fillAlpha, clip);
        }
        if (st.strokeRgb && st.strokeAlpha > 0) {
          const pts: Array<[number, number]> = [
            [rx, ry],
            [rx + rw, ry],
            [rx + rw, ry + rh],
            [rx, ry + rh],
            [rx, ry],
          ];
          canvas.drawPolyline(pts, st.strokeW, st.strokeRgb, st.strokeAlpha, st.dashPx, node.strokeLinecap ?? 'square', clip);
        }
        break;
      }
      case 'line': {
        const st = resolveStyle(node, undefined, parentOp);
        if (st.strokeRgb && st.strokeAlpha > 0) {
          const p0: [number, number] = [(node.x1 + ox) * pxPerMm, (node.y1 + oy) * pxPerMm];
          const p1: [number, number] = [(node.x2 + ox) * pxPerMm, (node.y2 + oy) * pxPerMm];
          canvas.drawPolyline([p0, p1], st.strokeW, st.strokeRgb, st.strokeAlpha, st.dashPx, node.strokeLinecap ?? 'butt', clip);
        }
        break;
      }
      case 'circle': {
        const st = resolveStyle(node, '#111114', parentOp);
        canvas.drawCircle(
          (node.cx + ox) * pxPerMm,
          (node.cy + oy) * pxPerMm,
          node.r * pxPerMm,
          st.fillRgb,
          st.fillAlpha,
          st.strokeRgb,
          st.strokeAlpha,
          st.strokeW,
          clip,
        );
        break;
      }
      case 'polyline': {
        const st = resolveStyle(node, undefined, parentOp);
        const pts = node.points.map(([x, y]) => [(x + ox) * pxPerMm, (y + oy) * pxPerMm] as const);
        if (st.strokeRgb && st.strokeAlpha > 0) {
          canvas.drawPolyline(pts, st.strokeW, st.strokeRgb, st.strokeAlpha, st.dashPx, node.strokeLinecap ?? 'round', clip);
        }
        break;
      }
      case 'polygon': {
        const st = resolveStyle(node, undefined, parentOp);
        const pts = node.points.map(([x, y]) => [(x + ox) * pxPerMm, (y + oy) * pxPerMm] as const);
        if (st.fillRgb && st.fillAlpha > 0) {
          canvas.fillPolygon(pts, st.fillRgb, st.fillAlpha, clip);
        }
        if (st.strokeRgb && st.strokeAlpha > 0 && pts.length >= 2) {
          canvas.drawPolyline([...pts, pts[0]], st.strokeW, st.strokeRgb, st.strokeAlpha, st.dashPx, node.strokeLinecap ?? 'round', clip);
        }
        break;
      }
      case 'path': {
        const st = resolveStyle(node, undefined, parentOp);
        const subpaths = flattenPathCommands(node.commands, ox, oy, pxPerMm);
        const shade = (node as FilledPathNode).shade;
        if (shade && st.fillRgb && st.fillAlpha > 0) {
          // A slanted or round fill: the colour is asked for at every pixel, in mm of the page. The alpha of
          // the fill is in the colours already, so only what lies above it (the opacity) is applied here.
          const above = st.fillAlpha / Math.max(1e-6, node.fillOpacity ?? 1);
          canvas.fillPolygonsShaded(
            subpaths.map((sp) => sp.points),
            (x, y) => shade(x / pxPerMm - ox, y / pxPerMm - oy),
            above,
            clip,
            (node as FilledPathNode).fillRule === 'evenodd',
          );
        } else if (st.fillRgb && st.fillAlpha > 0) {
          // All outlines together, so the hole of a ring or of an outlined letter stays a hole.
          canvas.fillPolygons(
            subpaths.map((sp) => sp.points),
            st.fillRgb,
            st.fillAlpha,
            clip,
            (node as FilledPathNode).fillRule === 'evenodd',
          );
        }
        for (const sp of subpaths) {
          if (st.strokeRgb && st.strokeAlpha > 0 && sp.points.length >= 2) {
            canvas.drawPolyline(sp.points, st.strokeW, st.strokeRgb, st.strokeAlpha, st.dashPx, node.strokeLinecap ?? 'round', clip);
          }
        }
        break;
      }
      case 'text': {
        const rgb = hexToRgb(node.fill ?? '#111114');
        const alpha = (node.opacity ?? 1) * parentOp;
        const emPx = node.fontSizePt * PT_TO_MM * pxPerMm;
        const heightPx = emPx * STROKE_FONT_EM;
        const isBold =
          node.fontWeight === 'bold' ||
          (typeof node.fontWeight === 'number' && node.fontWeight >= 600);
        const mask = textPainter?.({
          runs: textRuns(node.text).map((r) => ({
            text: r.text,
            sizePx: emPx * (r.script ? SCRIPT_SCALE : 1),
            risePx: r.script ? SCRIPT_RISE_EM[r.script] * emPx : 0,
            italic: r.italic === true || node.fontStyle === 'italic',
            bold: r.bold === true,
            underline: r.underline === true,
          })),
          underline: node.underline === true,
          xPx: (node.x + ox) * pxPerMm,
          yPx: (node.y + oy) * pxPerMm,
          angle: ((node.rotateDeg ?? 0) * Math.PI) / 180,
          anchor: node.textAnchor ?? 'start',
          baselinePx: (BASELINE_EM[node.dominantBaseline ?? 'auto'] ?? 0) * emPx,
          fontFamily: node.fontFamily ?? 'Arial, Helvetica, sans-serif',
          fontWeight: node.fontWeight === 'bold' ? 700 : typeof node.fontWeight === 'number' ? node.fontWeight : 400,
        });
        // Text keeps to the clip it is drawn under (a cropped drawing, a clipped group), like every other mark.
        if (mask) {
          canvas.drawMask(mask, rgb, alpha, clip);
          break;
        }
        canvas.drawText(
          node.text,
          (node.x + ox) * pxPerMm,
          (node.y + oy) * pxPerMm,
          heightPx,
          rgb,
          alpha,
          {
            bold: isBold,
            italic: node.fontStyle === 'italic',
            underline: node.underline === true,
            textAnchor: node.textAnchor,
            dominantBaseline: node.dominantBaseline,
            rotateDeg: node.rotateDeg,
          },
          clip,
        );
        break;
      }
      case 'group': {
        const nextOx = ox + (node.translateX ?? 0);
        const nextOy = oy + (node.translateY ?? 0);
        const nextOp = parentOp * (node.opacity ?? 1);
        for (const child of node.children) {
          renderNode(child, nextOx, nextOy, nextOp, clip);
        }
        break;
      }
      case 'image': {
        const place = sceneImagePlacement(node);
        if (!place || !node.href) break;
        const alpha = Math.max(0, Math.min(1, node.opacity ?? 1)) * parentOp;
        if (!(alpha > 0)) break;
        const img = decodedImage(node.href);
        if (!img) break;
        // sourceRect is in the node's nominal pixels; rescale if the decoded size differs.
        const kx = img.width / node.pixelWidth;
        const ky = img.height / node.pixelHeight;
        const src = node.sourceRect ?? { x: 0, y: 0, width: node.pixelWidth, height: node.pixelHeight };
        const through = (node as PlacedImageNode).placement;
        if (through) {
          // Mirrored, turned or slanted (a picture of a pasted drawing): drawn through its map.
          canvas.drawImageThrough(
            img,
            src.x * kx,
            src.y * ky,
            src.width * kx,
            src.height * ky,
            [
              through[0] * pxPerMm,
              through[1] * pxPerMm,
              through[2] * pxPerMm,
              through[3] * pxPerMm,
              (through[4] + ox) * pxPerMm,
              (through[5] + oy) * pxPerMm,
            ],
            alpha,
            clip,
          );
          break;
        }
        canvas.drawImage(
          img,
          src.x * kx,
          src.y * ky,
          src.width * kx,
          src.height * ky,
          (node.x + ox) * pxPerMm,
          (node.y + oy) * pxPerMm,
          node.width * pxPerMm,
          node.height * pxPerMm,
          alpha,
          clip,
        );
        break;
      }
      case 'vector': {
        // Outer clip in the node's own mm frame: its own clip ∩ the inherited clip.
        let outer: { x: number; y: number; width: number; height: number } | undefined = node.clipId
          ? clipMmMap.get(node.clipId)
          : undefined;
        if (inheritedClip) {
          const ix0 = inheritedClip.x0 / pxPerMm - ox;
          const iy0 = inheritedClip.y0 / pxPerMm - oy;
          const ix1 = inheritedClip.x1 / pxPerMm - ox;
          const iy1 = inheritedClip.y1 / pxPerMm - oy;
          const bx0 = outer ? Math.max(outer.x, ix0) : ix0;
          const by0 = outer ? Math.max(outer.y, iy0) : iy0;
          const bx1 = outer ? Math.min(outer.x + outer.width, ix1) : ix1;
          const by1 = outer ? Math.min(outer.y + outer.height, iy1) : iy1;
          if (!(bx1 > bx0 && by1 > by0)) break;
          outer = { x: bx0, y: by0, width: bx1 - bx0, height: by1 - by0 };
        }
        // a see-through drawing of several pieces: see-through as a whole, as SVG does it
        const whole = Math.max(0, Math.min(1, node.opacity ?? 1)) * parentOp;
        const pieces = node.drawing.items ?? [];
        if (whole < 0.998 && (pieces.length > 1 || pieces[0]?.type === 'group')) {
          const at = { x0: (node.x + ox) * pxPerMm - 2, y0: (node.y + oy) * pxPerMm - 2, x1: (node.x + node.width + ox) * pxPerMm + 2, y1: (node.y + node.height + oy) * pxPerMm + 2 };
          return canvas.isolated(at, whole, () => renderNode({ ...node, opacity: 1 }, ox, oy, 1, inheritedClip));
        }
        let prefix: string;
        do {
          vectorSeq += 1;
          prefix = `__raster-vector-${vectorSeq}`;
        } while (clipMap.has(`${prefix}-clip1`));
        const flat = flattenVectorNode(node, { idPrefix: prefix, outerClip: outer });
        for (const c of flat.clips) {
          clipMap.set(c.id, {
            x0: c.x * pxPerMm,
            y0: c.y * pxPerMm,
            x1: (c.x + c.width) * pxPerMm,
            y1: (c.y + c.height) * pxPerMm,
            shapes: c.shapes,
          });
        }
        for (const child of flat.nodes) {
          renderNode(child, ox, oy, parentOp, clip);
        }
        break;
      }
    }
  };

  for (const layer of doc.layers) {
    for (const node of layer.nodes) {
      renderNode(node, 0, 0, 1);
    }
  }

  const rgba = ss === 2 ? downsample2x(canvas.data, outW, outH) : canvas.data;
  return { width: outW, height: outH, dpi: effectiveDpi, rgba };
}

// ---------------------------------------------------------------------------
// Pure-TS CRC32 & PNG Encoder (with pHYs physical DPI metadata chunk)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32Bytes(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

export function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeU32BE(out, 0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32Bytes(out.subarray(4, 8 + data.length));
  writeU32BE(out, 8 + data.length, crc);
  return out;
}

/**
 * Encode an RGBA image buffer to a standards-compliant PNG with exact physical DPI (`pHYs` chunk).
 */
export function encodeRgbaToPng(
  width: number,
  height: number,
  rgba: Uint8Array,
  dpi = 300,
): Uint8Array {
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // pHYs chunk: pixels per meter (exact physical print dimensions in Illustrator/Word/Preview)
  const ppm = Math.round(dpi / 0.0254);
  const phys = new Uint8Array(9);
  writeU32BE(phys, 0, ppm);
  writeU32BE(phys, 4, ppm);
  phys[8] = 1; // unit = meter

  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const compressed = zlibSync(raw, { level: 6 });

  const chunks = [
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('pHYs', phys),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', new Uint8Array(0)),
  ];
  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const result = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    result.set(c, pos);
    pos += c.length;
  }
  return result;
}

/** TIFF compression: LZW is the lossless one journals and print services accept everywhere. */
export type TiffCompression = 'lzw' | 'deflate' | 'none';

/**
 * TIFF LZW (compression 5, MSB-first codes, 9–12 bits, code width raised one code early as in
 * libtiff). Each call is one self-contained strip: it starts with Clear and ends with EOI.
 */
export function encodeTiffLzw(input: Uint8Array): Uint8Array {
  const CLEAR = 256;
  const EOI = 257;
  let out = new Uint8Array(Math.max(256, (input.length >> 1) + 64));
  let pos = 0;
  let bitBuf = 0;
  let bitCount = 0;
  const put = (code: number, width: number) => {
    bitBuf = (bitBuf << width) | code;
    bitCount += width;
    while (bitCount >= 8) {
      if (pos >= out.length) {
        const grown = new Uint8Array(out.length * 2);
        grown.set(out);
        out = grown;
      }
      out[pos++] = (bitBuf >>> (bitCount - 8)) & 0xff;
      bitCount -= 8;
    }
    bitBuf &= (1 << bitCount) - 1;
  };
  // Dictionary: (prefix code << 8 | byte) → code, valid while its generation matches.
  const table = lzwTable ?? (lzwTable = new Int32Array(4096 * 256));
  const gen = lzwGen ?? (lzwGen = new Uint32Array(4096 * 256));
  let g = ++lzwGeneration;
  let next = 258;
  let width = 9;
  put(CLEAR, width);
  if (input.length > 0) {
    let prefix = input[0];
    for (let i = 1; i < input.length; i++) {
      const c = input[i];
      const key = (prefix << 8) | c;
      if (gen[key] === g) {
        prefix = table[key];
        continue;
      }
      put(prefix, width);
      table[key] = next;
      gen[key] = g;
      next++;
      if (next === 4094) {
        put(CLEAR, width);
        g = ++lzwGeneration;
        next = 258;
        width = 9;
      } else if (next > (1 << width) - 1) {
        width++;
      }
      prefix = c;
    }
    put(prefix, width);
    next++;
    if (next === 4094) {
      put(CLEAR, width);
      width = 9;
    } else if (next > (1 << width) - 1) {
      width++;
    }
  }
  put(EOI, width);
  if (bitCount > 0) put(0, 8 - bitCount);
  return out.slice(0, pos);
}

let lzwTable: Int32Array | null = null;
let lzwGen: Uint32Array | null = null;
let lzwGeneration = 0;

/**
 * Encode an RGBA image as a Baseline TIFF 6.0: RGB (alpha dropped; exports are drawn on an opaque
 * background), little-endian, exact dpi tags, in strips of about 256 KB. LZW by default.
 */
export function encodeRgbaToTiff(
  width: number,
  height: number,
  rgba: Uint8Array,
  options: { dpi?: number; compression?: TiffCompression } = {},
): Uint8Array {
  const dpi = Math.round(options.dpi ?? 300);
  const compression = options.compression ?? 'lzw';
  const rowBytes = width * 3;
  const rowsPerStrip = Math.max(1, Math.min(height, Math.floor(262_144 / Math.max(1, rowBytes))));
  const nStrips = Math.max(1, Math.ceil(height / rowsPerStrip));

  const strips: Uint8Array[] = [];
  for (let s = 0; s < nStrips; s++) {
    const y0 = s * rowsPerStrip;
    const y1 = Math.min(height, y0 + rowsPerStrip);
    const raw = new Uint8Array((y1 - y0) * rowBytes);
    for (let i = 0, p = y0 * width * 4; i < raw.length; i += 3, p += 4) {
      raw[i] = rgba[p];
      raw[i + 1] = rgba[p + 1];
      raw[i + 2] = rgba[p + 2];
    }
    strips.push(compression === 'lzw' ? encodeTiffLzw(raw) : compression === 'deflate' ? zlibSync(raw, { level: 6 }) : raw);
  }
  const compressionTag = compression === 'lzw' ? 5 : compression === 'deflate' ? 8 : 1;

  // Header (8) + IFD (2 + 12 entries × 12 + 4) + BitsPerSample (6) + X/YResolution (16)
  // + StripOffsets / StripByteCounts arrays when there is more than one strip.
  const ifdOffset = 8;
  const entryCount = 12;
  const bpsOffset = ifdOffset + 2 + entryCount * 12 + 4;
  const xResOffset = bpsOffset + 6;
  const yResOffset = xResOffset + 8;
  const offsetsOffset = yResOffset + 8;
  const countsOffset = offsetsOffset + (nStrips > 1 ? nStrips * 4 : 0);
  const dataOffset = countsOffset + (nStrips > 1 ? nStrips * 4 : 0);
  const totalSize = dataOffset + strips.reduce((n, st) => n + st.length, 0);

  const buf = new Uint8Array(totalSize);
  const view = new DataView(buf.buffer);
  buf[0] = 0x49; // 'I'
  buf[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);

  let pos = ifdOffset;
  view.setUint16(pos, entryCount, true);
  pos += 2;
  const writeEntry = (tag: number, type: number, count: number, valOrOff: number) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    if (type === 3 && count === 1) {
      view.setUint16(pos + 8, valOrOff, true);
      view.setUint16(pos + 10, 0, true);
    } else {
      view.setUint32(pos + 8, valOrOff, true);
    }
    pos += 12;
  };

  // Strip positions
  const stripOffsets: number[] = [];
  let at = dataOffset;
  for (const st of strips) {
    stripOffsets.push(at);
    buf.set(st, at);
    at += st.length;
  }

  // IFD tags in ascending order (TIFF 6.0)
  writeEntry(256, 4, 1, width); // ImageWidth
  writeEntry(257, 4, 1, height); // ImageLength
  writeEntry(258, 3, 3, bpsOffset); // BitsPerSample (8, 8, 8)
  writeEntry(259, 3, 1, compressionTag); // Compression
  writeEntry(262, 3, 1, 2); // PhotometricInterpretation = RGB
  writeEntry(273, 4, nStrips, nStrips > 1 ? offsetsOffset : stripOffsets[0]); // StripOffsets
  writeEntry(277, 3, 1, 3); // SamplesPerPixel = 3
  writeEntry(278, 4, 1, rowsPerStrip); // RowsPerStrip
  writeEntry(279, 4, nStrips, nStrips > 1 ? countsOffset : strips[0].length); // StripByteCounts
  writeEntry(282, 5, 1, xResOffset); // XResolution (RATIONAL)
  writeEntry(283, 5, 1, yResOffset); // YResolution (RATIONAL)
  writeEntry(296, 3, 1, 2); // ResolutionUnit = inch
  view.setUint32(pos, 0, true); // no next IFD

  view.setUint16(bpsOffset, 8, true);
  view.setUint16(bpsOffset + 2, 8, true);
  view.setUint16(bpsOffset + 4, 8, true);
  view.setUint32(xResOffset, dpi, true);
  view.setUint32(xResOffset + 4, 1, true);
  view.setUint32(yResOffset, dpi, true);
  view.setUint32(yResOffset + 4, 1, true);
  if (nStrips > 1) {
    strips.forEach((st, i) => {
      view.setUint32(offsetsOffset + i * 4, stripOffsets[i], true);
      view.setUint32(countsOffset + i * 4, st.length, true);
    });
  }
  return buf;
}

/** High-level helper: render a `SceneDocument` directly to PNG bytes (zero DOM/native deps). */
export function exportSceneToPng(
  doc: SceneDocument,
  options: RasterizeOptions = {},
): Uint8Array {
  const img = rasterizeScene(doc, { maxDimensionPx: Infinity, ...options });
  return encodeRgbaToPng(img.width, img.height, img.rgba, img.dpi);
}

/** High-level helper: render a `SceneDocument` directly to Baseline TIFF bytes (zero DOM/native deps). */
export function exportSceneToTiff(
  doc: SceneDocument,
  options: RasterizeOptions & { compression?: TiffCompression } = {},
): Uint8Array {
  const img = rasterizeScene(doc, { maxDimensionPx: Infinity, ...options });
  return encodeRgbaToTiff(img.width, img.height, img.rgba, {
    dpi: img.dpi,
    compression: options.compression ?? 'lzw',
  });
}

/**
 * High-level helper: render a `SceneDocument` directly to JPEG bytes (zero DOM/native deps).
 * Lossy; `quality` 1–100, default 95. The dpi asked for is kept exactly, as for PNG and TIFF.
 */
export function exportSceneToJpeg(
  doc: SceneDocument,
  options: RasterizeOptions & { quality?: number } = {},
): Uint8Array {
  const img = rasterizeScene(doc, { maxDimensionPx: Infinity, ...options });
  return encodeRgbaToJpeg(img.width, img.height, img.rgba, { dpi: img.dpi, quality: options.quality });
}

// ---------------------------------------------------------------------------
// Linear picture levels, applied to the pixels for export
// ---------------------------------------------------------------------------

const bakedLevels = new Map<string, string | null>();

/** The picture with its levels applied to every pixel, as a PNG data URI (null if unreadable). */
function bakedLevelsHref(node: SceneImageNode): string | null {
  const lut = pictureLevelsLut(node.levels);
  if (!lut) return node.href;
  const key = `${pictureLevelsKey(node.levels)}\u0000${node.href}`;
  const hit = bakedLevels.get(key);
  if (hit !== undefined) return hit;
  let out: string | null = null;
  const parsed = parseDataUri(node.href);
  if (parsed && parsed.bytes.length > 0) {
    try {
      const img = decodeImage(parsed.bytes);
      const rgba = new Uint8Array(img.rgba);
      for (let i = 0; i < rgba.length; i += 4) {
        rgba[i] = lut[rgba[i]];
        rgba[i + 1] = lut[rgba[i + 1]];
        rgba[i + 2] = lut[rgba[i + 2]];
      }
      out = `data:image/png;base64,${bytesToBase64(encodeRgbaToPng(img.width, img.height, rgba, 72))}`;
    } catch {
      out = null;
    }
  }
  if (bakedLevels.size >= 8) bakedLevels.delete(bakedLevels.keys().next().value as string);
  bakedLevels.set(key, out);
  return out;
}

function bakeNode(node: SceneNode): SceneNode {
  if (node.kind === 'image' && node.levels) {
    const href = bakedLevelsHref(node);
    const { levels: _levels, ...rest } = node;
    // A picture the built-in decoders cannot read keeps its own bytes (without the levels).
    return href ? { ...rest, href, mimeType: href === node.href ? node.mimeType : 'image/png' } : rest;
  }
  if (node.kind === 'group') {
    let changed = false;
    const children = node.children.map((c) => {
      const b = bakeNode(c);
      if (b !== c) changed = true;
      return b;
    });
    return changed ? { ...node, children } : node;
  }
  return node;
}

function sceneHasLevels(nodes: SceneNode[]): boolean {
  return nodes.some((n) => (n.kind === 'image' && Boolean(n.levels)) || (n.kind === 'group' && sceneHasLevels(n.children)));
}

/**
 * The scene with every picture's linear levels applied to its pixels, so files carry the
 * adjusted picture itself (PDF, EPS, SVG for Illustrator, PNG, TIFF). Same document when no
 * picture has levels.
 */
export function bakeSceneImageLevels(doc: SceneDocument): SceneDocument {
  if (!doc.layers.some((l) => sceneHasLevels(l.nodes))) return doc;
  return { ...doc, layers: doc.layers.map((l) => ({ ...l, nodes: l.nodes.map(bakeNode) })) };
}
