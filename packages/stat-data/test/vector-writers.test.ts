import { describe, expect, it } from 'vitest';
import {
  MM_TO_PT,
  type PathCommand,
  type SceneDocument,
  type SceneImageNode,
  type ScenePathNode,
  type SceneGroupNode,
  type SceneTextNode,
  type SceneVectorNode,
  type VectorDrawing,
} from '@sigcurve/stat-core';
import { encodeRgbaToPng, rasterizeScene } from '../src/export/raster.js';
import {
  pdfShadingDictionary,
  standardFontName,
  vectorNodeToPdfOps,
  type PdfImageRequest,
  type PdfResourceSink,
  type PdfShading,
} from '../src/export/vector-pdf.js';
import { encodePsLatin1, vectorNodeToPostScript } from '../src/export/vector-ps.js';
import { flattenVectorNode, type PlacedImageNode } from '../src/export/vector-raster.js';

function tinyPngDataUri(): string {
  const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
  const png = encodeRgbaToPng(2, 2, rgba, 72);
  return `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
}

function buildDrawing(): VectorDrawing {
  return {
    viewBox: { x: 0, y: 0, width: 100, height: 50 },
    warnings: [],
    items: [
      // 0: translated rectangle, solid fill + dashed round-capped stroke
      {
        type: 'path',
        sourceId: 'box',
        transform: [1, 0, 0, 1, 10, 5],
        commands: [
          { op: 'M', x: 0, y: 0 },
          { op: 'L', x: 20, y: 0 },
          { op: 'L', x: 20, y: 10 },
          { op: 'L', x: 0, y: 10 },
          { op: 'Z' },
        ],
        fill: { type: 'solid', color: '#ff0000' },
        stroke: {
          paint: { type: 'solid', color: '#0000ff' },
          width: 2,
          lineCap: 'round',
          lineJoin: 'bevel',
          miterLimit: 6,
          dash: [4, 2],
        },
      },
      // 1: curves (quadratic + cubic), even-odd, half-transparent fill
      {
        type: 'path',
        sourceId: 'curvy',
        commands: [
          { op: 'M', x: 60, y: 10 },
          { op: 'Q', x1: 70, y1: 0, x: 80, y: 10 },
          { op: 'C', x1: 85, y1: 20, x2: 75, y2: 30, x: 60, y: 25 },
          { op: 'Z' },
          { op: 'M', x: 65, y: 12 },
          { op: 'L', x: 70, y: 12 },
          { op: 'L', x: 70, y: 16 },
          { op: 'Z' },
        ],
        fill: { type: 'solid', color: '#00aa00' },
        fillOpacity: 0.5,
        fillRule: 'evenodd',
      },
      // 2: nested groups with a rectangular clip, translucent inner group with gradients
      {
        type: 'group',
        transform: [1, 0, 0, 1, 5, 5],
        clip: {
          commands: [
            { op: 'M', x: 0, y: 0 },
            { op: 'L', x: 40, y: 0 },
            { op: 'L', x: 40, y: 30 },
            { op: 'L', x: 0, y: 30 },
            { op: 'Z' },
          ],
        },
        items: [
          {
            type: 'group',
            opacity: 0.5,
            items: [
              {
                type: 'path',
                sourceId: 'linear',
                commands: [
                  { op: 'M', x: 0, y: 0 },
                  { op: 'L', x: 30, y: 0 },
                  { op: 'L', x: 30, y: 10 },
                  { op: 'L', x: 0, y: 10 },
                  { op: 'Z' },
                ],
                fill: {
                  type: 'linear',
                  x1: 0,
                  y1: 0,
                  x2: 30,
                  y2: 0,
                  stops: [
                    { offset: 0, color: '#000000' },
                    { offset: 1, color: '#ffffff' },
                  ],
                },
              },
              {
                type: 'path',
                sourceId: 'radial',
                commands: [
                  { op: 'M', x: 0, y: 12 },
                  { op: 'L', x: 20, y: 12 },
                  { op: 'L', x: 20, y: 28 },
                  { op: 'L', x: 0, y: 28 },
                  { op: 'Z' },
                ],
                fill: {
                  type: 'radial',
                  cx: 10,
                  cy: 20,
                  r: 8,
                  stops: [
                    { offset: 0, color: '#ffff00', opacity: 1 },
                    { offset: 0.5, color: '#ff8800', opacity: 0.6 },
                    { offset: 1, color: '#880000', opacity: 0.2 },
                  ],
                  transform: [1, 0, 0, 0.5, 0, 10],
                },
                stroke: {
                  paint: {
                    type: 'linear',
                    x1: 0,
                    y1: 0,
                    x2: 1,
                    y2: 0,
                    stops: [
                      { offset: 0, color: '#000000' },
                      { offset: 1, color: '#ffffff' },
                    ],
                  },
                  width: 0.5,
                },
              },
            ],
          },
        ],
      },
      // 3: text (bold, centred, Greek micro sign)
      {
        type: 'text',
        x: 50,
        y: 45,
        text: 'Ca µM (x)',
        fontSize: 6,
        fontWeight: 'bold',
        anchor: 'middle',
        fontFamily: 'Arial, sans-serif',
        fill: { type: 'solid', color: '#333333' },
      },
      // 4: embedded PNG
      {
        type: 'image',
        x: 80,
        y: 30,
        width: 16,
        height: 8,
        href: tinyPngDataUri(),
        mimeType: 'image/png',
        pixelWidth: 2,
        pixelHeight: 2,
      },
      // 5: placeholder image (no bytes) → nothing drawn
      {
        type: 'image',
        x: 0,
        y: 0,
        width: 5,
        height: 5,
        href: '',
        mimeType: 'image/png',
        pixelWidth: 1,
        pixelHeight: 1,
      },
    ],
  };
}

function buildNode(drawing: VectorDrawing = buildDrawing()): SceneVectorNode {
  // viewBox 100×50 → 50×25 mm at (10, 20): uniform scale 0.5 mm per unit
  return { kind: 'vector', id: 'diagram', x: 10, y: 20, width: 50, height: 25, drawing };
}

class FakeSink implements PdfResourceSink {
  images: PdfImageRequest[] = [];
  alphas: Array<[number, number]> = [];
  shadings: PdfShading[] = [];
  fonts: Array<[string, string, string | undefined]> = [];
  softMasks: Array<Array<{ offset: number; alpha: number }>> = [];
  image(req: PdfImageRequest): string {
    this.images.push(req);
    return `Im${this.images.length}`;
  }
  alpha(fillAlpha: number, strokeAlpha: number): string | null {
    if (fillAlpha >= 0.999 && strokeAlpha >= 0.999) return null;
    this.alphas.push([fillAlpha, strokeAlpha]);
    return `GS${this.alphas.length}`;
  }
  shading(def: PdfShading): string {
    this.shadings.push(def);
    return `Sh${this.shadings.length}`;
  }
  font(weight: 'normal' | 'bold', style: 'normal' | 'italic', family?: string): string {
    this.fonts.push([weight, style, family]);
    return weight === 'bold' ? 'F2' : 'F1';
  }
  symbolFont(): string {
    return 'FSym';
  }
  encodeText(text: string): string {
    return text.replace(/[\\()]/g, (c) => `\\${c}`).replace(/µ/g, '\\265');
  }
}

class SoftMaskSink extends FakeSink {
  softMaskForShading(def: PdfShading, alphaStops: Array<{ offset: number; alpha: number }>): string | null {
    this.softMasks.push(alphaStops);
    return `SM${this.softMasks.length}`;
  }
}

/** Running depth of q/Q (or gsave/grestore) never goes negative and ends at zero. */
function balanced(src: string, open: string, close: string): boolean {
  let depth = 0;
  for (const tok of src.split(/\s+/)) {
    if (tok === open) depth++;
    else if (tok === close) {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function numericTokensFinite(src: string): boolean {
  // strip string literals first
  const noStrings = src.replace(/\((?:\\.|[^\\)])*\)/g, '()');
  for (const tok of noStrings.split(/[\s[\]]+/)) {
    if (/^-?[\d.]+$/.test(tok) && !Number.isFinite(Number(tok))) return false;
  }
  return !/NaN|Infinity|\de[+-]\d/.test(noStrings);
}

describe('vector diagram → PDF operators', () => {
  const node = buildNode();
  const pageHeightPt = 100 * MM_TO_PT;

  it('emits clipped, transformed, curved, shaded, texted and imaged content', () => {
    const sink = new FakeSink();
    const ops = vectorNodeToPdfOps(node, sink, pageHeightPt, 0, 0, 1);
    expect(ops.startsWith('q\n')).toBe(true);
    expect(ops.trim().endsWith('Q')).toBe(true);
    // node rect clip in page points
    const k = MM_TO_PT;
    const clipLine = ops.split('\n')[1];
    expect(clipLine.endsWith('re W n')).toBe(true);
    const [cx, cy, cw, ch] = clipLine.split(' ').slice(0, 4).map(Number);
    expect(cx).toBeCloseTo(10 * k, 2);
    expect(cy).toBeCloseTo(pageHeightPt - 45 * k, 2);
    expect(cw).toBeCloseTo(50 * k, 2);
    expect(ch).toBeCloseTo(25 * k, 2);
    // page flip × placement: [0.5k 0 0 -0.5k 10k H-20k]
    const ctm = ops.split('\n')[2].split(' ').slice(0, 6).map(Number);
    expect(ops.split('\n')[2].endsWith(' cm')).toBe(true);
    expect(ctm[0]).toBeCloseTo(0.5 * k, 4);
    expect(ctm[3]).toBeCloseTo(-0.5 * k, 4);
    expect(ctm[4]).toBeCloseTo(10 * k, 3);
    expect(ctm[5]).toBeCloseTo(pageHeightPt - 20 * k, 3);
    // item transform
    expect(ops).toContain('1 0 0 1 10 5 cm');
    // curves: quadratic elevated to cubic
    expect(ops).toMatch(/\d c\b/);
    expect(ops).not.toMatch(/\bv\b|\by\b/);
    // dashed round-capped stroke with fill
    expect(ops).toContain('[4 2] 0 d');
    expect(ops).toContain('1 J');
    expect(ops).toContain('2 j');
    expect(ops).toContain('6 M');
    expect(ops).toContain('2 w');
    expect(ops).toMatch(/\bB\b/);
    // even-odd fill
    expect(ops).toMatch(/\bf\*/);
    // group clip
    expect(ops).toMatch(/0 0 m 40 0 l 40 30 l 0 30 l h W n/);
    // gradients
    expect(ops).toMatch(/\/Sh1 sh/);
    expect(ops).toMatch(/\/Sh2 sh/);
    expect(sink.shadings).toHaveLength(2);
    expect(sink.shadings[0]).toMatchObject({ type: 'axial', coords: [0, 0, 30, 0], extend: [true, true] });
    expect(sink.shadings[1].type).toBe('radial');
    expect(sink.shadings[1].coords).toEqual([10, 20, 0, 10, 20, 8]);
    expect(sink.shadings[1].stops.map((s) => s.offset)).toEqual([0, 0.5, 1]);
    expect(ops).toContain('1 0 0 0.5 0 10 cm'); // radial gradient transform
    // text
    expect(ops).toMatch(/BT \/F2 6 Tf 1 0 0 -1 [\d.]+ 45 Tm \(Ca \\265M \\\(x\\\)\) Tj ET/);
    expect(sink.fonts[0]).toEqual(['bold', 'normal', 'Arial, sans-serif']);
    // images: placeholder skipped, PNG drawn into its rect with flipped unit square
    expect(sink.images).toHaveLength(1);
    expect(sink.images[0]).toMatchObject({ mimeType: 'image/png', pixelWidth: 2, pixelHeight: 2 });
    expect(ops).toContain('16 0 0 -8 80 38 cm\n/Im1 Do');
    // structure
    expect(balanced(ops, 'q', 'Q')).toBe(true);
    expect(numericTokensFinite(ops)).toBe(true);
  });

  it('multiplies opacity down and uses the mean stop alpha without soft-mask support', () => {
    const sink = new FakeSink();
    vectorNodeToPdfOps(node, sink, pageHeightPt, 0, 0, 0.8);
    // curvy: 0.8 × 0.5 fill alpha
    expect(sink.alphas.some(([f]) => Math.abs(f - 0.4) < 1e-9)).toBe(true);
    // linear gradient in the 0.5 group: 0.8 × 0.5
    // radial gradient: 0.8 × 0.5 × mean stop alpha (0.25·(1+0.6) + 0.25·(0.6+0.2) = 0.6)
    expect(sink.alphas.some(([f]) => Math.abs(f - 0.4 * 0.6) < 1e-9)).toBe(true);
  });

  it('requests a soft mask for translucent gradient stops when the sink supports it', () => {
    const sink = new SoftMaskSink();
    const ops = vectorNodeToPdfOps(node, sink, pageHeightPt, 0, 0, 1);
    expect(sink.softMasks).toHaveLength(1);
    expect(sink.softMasks[0].map((s) => s.alpha)).toEqual([1, 0.6, 0.2]);
    expect(ops).toMatch(/1 0 0 0\.5 0 10 cm\n(\/GS\d+ gs\n)?\/SM1 gs\n\/Sh2 sh/);
    expect(balanced(ops, 'q', 'Q')).toBe(true);
  });

  it('honours parent offsets and non-uniform placement via sourceRect', () => {
    const sink = new FakeSink();
    const n: SceneVectorNode = { ...node, sourceRect: { x: 50, y: 0, width: 50, height: 50 }, width: 20, height: 40 };
    const ops = vectorNodeToPdfOps(n, sink, pageHeightPt, 3, 4, 1);
    const k = MM_TO_PT;
    const ctm = ops.split('\n')[2].split(' ').slice(0, 6).map(Number);
    expect(ctm[0]).toBeCloseTo(0.4 * k, 4); // 20 / 50
    expect(ctm[3]).toBeCloseTo(-0.8 * k, 4); // 40 / 50
    expect(ctm[4]).toBeCloseTo((13 - 50 * 0.4) * k, 3);
    expect(ctm[5]).toBeCloseTo(pageHeightPt - 24 * k, 3);
  });

  it('builds stitched shading dictionaries that tolerate hard stops', () => {
    const dict = pdfShadingDictionary({
      type: 'axial',
      coords: [0, 0, 10, 0],
      extend: [true, true],
      stops: [
        { offset: 0, color: [0, 0, 0] },
        { offset: 0.5, color: [1, 0, 0] },
        { offset: 0.5, color: [0, 0, 1] },
        { offset: 1, color: [1, 1, 1] },
      ],
    });
    expect(dict).toContain('/ShadingType 2');
    expect(dict).toContain('/Bounds [0.5]');
    expect(dict).toContain('/Encode [0 1 0 1]');
    expect(dict.match(/<</g)?.length).toBe(dict.match(/>>/g)?.length);
  });

  it('maps CSS families onto the standard 14 fonts', () => {
    expect(standardFontName('bold', 'italic', 'Arial, sans-serif')).toBe('Helvetica-BoldOblique');
    expect(standardFontName('normal', 'normal', '"Times New Roman", serif')).toBe('Times-Roman');
    expect(standardFontName('normal', 'italic', 'Georgia')).toBe('Times-Italic');
    expect(standardFontName('bold', 'normal', 'Courier New, monospace')).toBe('Courier-Bold');
    expect(standardFontName('normal', 'normal', 'Unknown Font')).toBe('Helvetica');
  });

  it('returns nothing for degenerate nodes', () => {
    const sink = new FakeSink();
    expect(vectorNodeToPdfOps({ ...node, width: 0 }, sink, 100, 0, 0, 1)).toBe('');
    expect(vectorNodeToPdfOps(node, sink, 100, 0, 0, 0)).toBe('');
  });
});

describe('vector diagram → PostScript', () => {
  const node = buildNode();
  const pageHeightPt = 100 * MM_TO_PT;
  const imageCalls: PdfImageRequest[] = [];
  const result = vectorNodeToPostScript(node, {
    pageHeightPt,
    offsetXMm: 0,
    offsetYMm: 0,
    parentOpacity: 1,
    imageToPostScript: (req) => {
      imageCalls.push(req);
      return '% image\n2 2 8 [2 0 0 -2 0 2] {<ff0000>} false 3 colorimage';
    },
  });
  const ps = result.ps;

  it('is balanced and uses real curves, clips, shading and stroke state', () => {
    expect(balanced(ps, 'gsave', 'grestore')).toBe(true);
    expect(numericTokensFinite(ps)).toBe(true);
    const noStrings = ps.replace(/\((?:\\.|[^\\)])*\)/g, '()');
    expect(noStrings.match(/<</g)?.length).toBe(noStrings.match(/>>/g)?.length);
    expect(noStrings.split('[').length).toBe(noStrings.split(']').length);
    expect(noStrings.split('{').length).toBe(noStrings.split('}').length);
    expect(ps).toContain('curveto');
    expect(ps).toContain('closepath clip newpath');
    expect(ps).toMatch(/0 0 moveto 40 0 lineto 40 30 lineto 0 30 lineto closepath clip newpath/);
    expect(ps).toContain('eofill');
    expect(ps).toContain('[4 2] 0 setdash');
    expect(ps).toContain('1 setlinecap 2 setlinejoin 6 setmiterlimit');
    expect(ps).toContain('[1 0 0 1 10 5] concat');
    expect(ps).toMatch(/<< \/ShadingType 2 .*>> shfill/);
    expect(ps).toMatch(/<< \/ShadingType 3 .*\/FunctionType 3 .*>> shfill/);
    expect(result.languageLevel).toBe(3);
  });

  it('blends translucent colours over white', () => {
    // curvy path: #00aa00 at 50% → 0.5 0.833 0.5
    expect(ps).toContain('0.5 0.8333333 0.5 setrgbcolor eofill');
  });

  it('writes upright Latin-1 text with exact anchoring', () => {
    expect(ps).toContain('/Helvetica-Bold findfont dup length dict begin');
    expect(ps).toContain('/SigCurveL1-Helvetica-Bold exch definefont pop');
    expect(ps).toMatch(/50 45 translate 1 -1 scale \/SigCurveL1-Helvetica-Bold findfont 6 scalefont setfont 0 0 moveto \(Ca \\265M \\\(x\\\)\) dup stringwidth pop -0\.5 mul 0 rmoveto show/);
    expect(encodePsLatin1('µ–é (č) 漢')).toBe('\\265-\\351 \\(c\\) ?');
  });

  it('paints pictures through the caller-supplied unit-square procedure', () => {
    expect(imageCalls).toHaveLength(1);
    expect(ps).toContain('[16 0 0 -8 80 38] concat\n% image');
  });

  it('stays at language level 2 without gradients', () => {
    const plain = buildDrawing();
    plain.items = plain.items.filter((it) => it.type !== 'group');
    const r = vectorNodeToPostScript(buildNode(plain), {
      pageHeightPt,
      offsetXMm: 0,
      offsetYMm: 0,
      parentOpacity: 1,
      imageToPostScript: () => '',
    });
    expect(r.languageLevel).toBe(2);
    expect(r.ps).not.toContain('shfill');
    expect(balanced(r.ps, 'gsave', 'grestore')).toBe(true);
  });
});

describe('vector diagram → rasterizer scene nodes', () => {
  const node = buildNode();
  const flat = flattenVectorNode(node, { idPrefix: 'vt' });
  const paths = flat.nodes.filter((n): n is ScenePathNode => n.kind === 'path');
  const clipById = new Map(flat.clips.map((c) => [c.id, c]));

  it('bakes transforms into absolute mm coordinates', () => {
    const box = paths[0];
    // local (0,0) → drawing (10,5) → mm (10 + 5, 20 + 2.5)
    const m0 = box.commands[0];
    expect(m0.op).toBe('M');
    if (m0.op !== 'M') return;
    expect(Math.abs(m0.x - 15)).toBeLessThan(1e-6);
    expect(Math.abs(m0.y - 22.5)).toBeLessThan(1e-6);
    const l2 = box.commands[2];
    if (l2.op !== 'L') throw new Error('expected L');
    expect(Math.abs(l2.x - 25)).toBeLessThan(1e-6); // (10 + 20) · 0.5 + 10
    expect(Math.abs(l2.y - 27.5)).toBeLessThan(1e-6); // (5 + 10) · 0.5 + 20
    expect(box.fill).toBe('#ff0000');
  });

  it('scales stroke width and dashes by the transform', () => {
    const box = paths[0];
    expect(box.stroke).toBe('#0000ff');
    expect(box.strokeWidth).toBeCloseTo(1, 9);
    expect(box.strokeDasharray).toEqual([2, 1]);
    expect(box.strokeLinecap).toBe('round');
  });

  it('keeps curves and fill opacity', () => {
    const curvy = paths[1];
    expect(curvy.commands.some((c) => c.op === 'Q')).toBe(true);
    expect(curvy.commands.some((c) => c.op === 'C')).toBe(true);
    expect(curvy.fillOpacity).toBeCloseTo(0.5, 9);
    const q = curvy.commands[1];
    if (q.op !== 'Q') throw new Error('expected Q');
    expect(q.x1).toBeCloseTo(10 + 35, 9);
    expect(q.y1).toBeCloseTo(20, 9);
  });

  it('registers the node rect and the group clip rect', () => {
    const outer = clipById.get(paths[0].clipId!);
    expect(outer).toMatchObject({ x: 10, y: 20, width: 50, height: 25 });
    // group clip (0,0)-(40,30) in group space, group translated (5,5) → mm (12.5,22.5)-(32.5,37.5)
    const radial = paths.find((p) => p.fill !== 'none' && p.stroke && p.stroke !== 'none' && p !== paths[0]);
    expect(radial).toBeDefined();
    const c = clipById.get(radial!.clipId!)!;
    expect(c.x).toBeCloseTo(12.5, 9);
    expect(c.y).toBeCloseTo(22.5, 9);
    expect(c.width).toBeCloseTo(20, 9);
    expect(c.height).toBeCloseTo(15, 9);
    // group opacity multiplied down
    expect(radial!.opacity).toBeCloseTo(0.5, 9);
    // mean of radial stops (alpha 0.6) on the fill, mean of stroke gradient (grey)
    expect(radial!.fillOpacity).toBeCloseTo(0.6, 9);
    expect(radial!.stroke).toBe('#808080');
    expect(radial!.strokeWidth).toBeCloseTo(0.25, 9);
  });

  it('draws a horizontal linear gradient as colour bands clipped to strips', () => {
    const bands = paths.filter((p) => p.stroke === 'none' && p.opacity === 0.5);
    expect(bands.length).toBeGreaterThan(4);
    const fills = new Set(bands.map((b) => b.fill));
    expect(fills.size).toBeGreaterThan(4);
    const first = clipById.get(bands[0].clipId!)!;
    const last = clipById.get(bands[bands.length - 1].clipId!)!;
    expect(first.x).toBeCloseTo(12.5, 9); // path starts at group x 0 → 12.5 mm
    expect(last.x + last.width).toBeCloseTo(27.5, 9); // 30 units wide → 15 mm
    expect(bands[0].fill! < bands[bands.length - 1].fill!).toBe(true); // dark → light
  });

  it('converts text and images', () => {
    const groups = flat.nodes.filter((n): n is SceneGroupNode => n.kind === 'group');
    const text = groups.flatMap((g) => g.children).find((n): n is SceneTextNode => n.kind === 'text');
    expect(text).toBeDefined();
    expect(text!.x).toBeCloseTo(35, 9);
    expect(text!.y).toBeCloseTo(42.5, 9);
    expect(text!.fontSizePt).toBeCloseTo(3 * MM_TO_PT, 9);
    expect(text!.textAnchor).toBe('middle');
    expect(text!.fontWeight).toBe('bold');
    expect(text!.rotateDeg).toBeUndefined();
    const images = flat.nodes.filter((n): n is SceneImageNode => n.kind === 'image');
    expect(images).toHaveLength(1);
    expect(images[0]).toMatchObject({ x: 50, y: 35, width: 8, height: 4, pixelWidth: 2 });
  });

  it('approximates rotated content (text angle, image bounding box)', () => {
    const d: VectorDrawing = {
      viewBox: { x: 0, y: 0, width: 100, height: 100 },
      warnings: [],
      items: [
        { type: 'text', x: 0, y: 0, text: 'rot', fontSize: 10, transform: [0, 1, -1, 0, 50, 50] },
        {
          type: 'image',
          x: 0,
          y: 0,
          width: 20,
          height: 10,
          href: tinyPngDataUri(),
          mimeType: 'image/png',
          pixelWidth: 2,
          pixelHeight: 2,
          transform: [0, 1, -1, 0, 50, 10],
        },
      ],
    };
    const r = flattenVectorNode({ kind: 'vector', x: 0, y: 0, width: 100, height: 100, drawing: d });
    const text = (r.nodes[0] as SceneGroupNode).children[0] as SceneTextNode;
    expect(text.rotateDeg).toBeCloseTo(90, 9);
    expect(text.fontSizePt).toBeCloseTo(10 * MM_TO_PT, 9);
    const img = r.nodes[1] as SceneImageNode;
    expect(img).toMatchObject({ x: 40, y: 10, width: 10, height: 20 });
  });

  it('approximates a non-rectangular clip by its bounding box', () => {
    const d: VectorDrawing = {
      viewBox: { x: 0, y: 0, width: 100, height: 100 },
      warnings: [],
      items: [
        {
          type: 'group',
          clip: {
            commands: [
              { op: 'M', x: 50, y: 10 },
              { op: 'C', x1: 80, y1: 10, x2: 80, y2: 40, x: 50, y: 40 },
              { op: 'C', x1: 20, y1: 40, x2: 20, y2: 10, x: 50, y: 10 },
              { op: 'Z' },
            ],
          },
          items: [{ type: 'path', commands: [{ op: 'M', x: 0, y: 0 }, { op: 'L', x: 100, y: 100 }], fill: null, stroke: { paint: { type: 'solid', color: '#000000' }, width: 1 } }],
        },
      ],
    };
    const r = flattenVectorNode({ kind: 'vector', x: 0, y: 0, width: 100, height: 100, drawing: d }, { idPrefix: 'bb' });
    expect(r.clips).toHaveLength(1);
    const c = r.clips[0];
    expect(c.x).toBeCloseTo(27.5, 9); // cubic extrema at x = 50 ∓ 22.5
    expect(c.width).toBeCloseTo(45, 9);
    expect(c.y).toBeCloseTo(10, 9);
    expect(c.height).toBeCloseTo(30, 9);
  });

  it('renders through the existing rasterizer', () => {
    const doc: SceneDocument = {
      widthMm: 70,
      heightMm: 50,
      backgroundColor: '#ffffff',
      clips: flat.clips,
      layers: [{ id: 'annotations', nodes: flat.nodes }],
    };
    const img = rasterizeScene(doc, { dpi: 254, supersample: 1 }); // 10 px / mm
    const px = (xMm: number, yMm: number) => {
      const i = (Math.round(yMm * 10) * img.width + Math.round(xMm * 10)) * 4;
      return [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
    };
    const near = (got: number[], want: number[], tol = 5) =>
      got.every((v, i) => Math.abs(v - want[i]) <= tol);
    // gradient band (t ≈ 0.52 → grey ≈ 132) at 50 % over the red box (15–25 × 22.5–27.5)
    expect(near(px(20, 24), [193, 66, 66])).toBe(true);
    // dark end of the gradient at 50 % over white, light end at 50 % over white
    const dark = px(13, 27);
    const light = px(27, 27);
    expect(near(dark, [131, 131, 131], 8)).toBe(true);
    expect(light[0]).toBeGreaterThan(240);
    expect(px(5, 5)).toEqual([255, 255, 255]); // outside the node
  });
});

describe('a shape with a hole', () => {
  const WHITE = [255, 255, 255];
  const RED = [255, 0, 0];
  /** A square outline, corner to corner, drawn clockwise on the page or the other way round. */
  const square = (x0: number, y0: number, x1: number, y1: number, clockwise = true) =>
    (clockwise
      ? [
          { op: 'M', x: x0, y: y0 },
          { op: 'L', x: x1, y: y0 },
          { op: 'L', x: x1, y: y1 },
          { op: 'L', x: x0, y: y1 },
          { op: 'Z' },
        ]
      : [
          { op: 'M', x: x0, y: y0 },
          { op: 'L', x: x0, y: y1 },
          { op: 'L', x: x1, y: y1 },
          { op: 'L', x: x1, y: y0 },
          { op: 'Z' },
        ]) as PathCommand[];
  const probe = (doc: SceneDocument) => {
    const img = rasterizeScene(doc, { dpi: 254, supersample: 1 }); // 10 px / mm
    return (xMm: number, yMm: number) => {
      const i = (Math.round(yMm * 10) * img.width + Math.round(xMm * 10)) * 4;
      return [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
    };
  };
  const drawn = (item: VectorDrawing['items'][number]) =>
    probe({
      widthMm: 60,
      heightMm: 60,
      backgroundColor: '#ffffff',
      layers: [
        {
          id: 'annotations',
          nodes: [{ kind: 'vector', x: 0, y: 0, width: 60, height: 60, drawing: { viewBox: { x: 0, y: 0, width: 60, height: 60 }, warnings: [], items: [item] } }],
        },
      ],
    });

  it('an outline running the other way round inside another cuts a hole, as in an outlined "4" or "o"', () => {
    const px = drawn({
      type: 'path',
      commands: [...square(10, 10, 50, 50), ...square(20, 20, 40, 40, false)],
      fill: { type: 'solid', color: '#ff0000' },
      stroke: null,
    });
    expect(px(15, 30)).toEqual(RED); // the ring
    expect(px(45, 30)).toEqual(RED);
    expect(px(30, 15)).toEqual(RED);
    expect(px(30, 45)).toEqual(RED);
    expect(px(30, 30)).toEqual(WHITE); // the hole
    expect(px(21, 21)).toEqual(WHITE);
    expect(px(5, 5)).toEqual(WHITE);
  });

  it('an outline running the same way round is filled, unless the drawing asks for even-odd', () => {
    const commands = [...square(10, 10, 50, 50), ...square(20, 20, 40, 40)];
    const winding = drawn({ type: 'path', commands, fill: { type: 'solid', color: '#ff0000' }, stroke: null });
    expect(winding(30, 30)).toEqual(RED);
    const evenOdd = drawn({ type: 'path', commands, fill: { type: 'solid', color: '#ff0000' }, stroke: null, fillRule: 'evenodd' });
    expect(evenOdd(30, 30)).toEqual(WHITE);
    expect(evenOdd(15, 30)).toEqual(RED);
  });

  it('a hole within a hole is filled again', () => {
    const commands = [...square(5, 5, 55, 55), ...square(15, 15, 45, 45, false), ...square(25, 25, 35, 35)];
    const px = drawn({ type: 'path', commands, fill: { type: 'solid', color: '#ff0000' }, stroke: null });
    expect(px(10, 30)).toEqual(RED);
    expect(px(20, 30)).toEqual(WHITE);
    expect(px(30, 30)).toEqual(RED);
  });

  it('a hole keeps its shape under a gradient, and through a turned drawing', () => {
    const ring = [...square(10, 10, 50, 50), ...square(20, 20, 40, 40, false)];
    const gradient = drawn({
      type: 'path',
      commands: ring,
      fill: {
        type: 'linear',
        x1: 10,
        y1: 0,
        x2: 50,
        y2: 0,
        stops: [
          { offset: 0, color: '#ff0000' },
          { offset: 1, color: '#0000ff' },
        ],
      },
      stroke: null,
    });
    expect(gradient(30, 30)).toEqual(WHITE);
    expect(gradient(12, 30)[0]).toBeGreaterThan(200);
    expect(gradient(48, 30)[2]).toBeGreaterThan(200);
    // Mirrored: the outlines now run the other way on the page, but still opposite to each other.
    const mirrored = drawn({ type: 'path', commands: ring, transform: [-1, 0, 0, 1, 60, 0], fill: { type: 'solid', color: '#ff0000' }, stroke: null });
    expect(mirrored(30, 30)).toEqual(WHITE);
    expect(mirrored(15, 30)).toEqual(RED);
  });

  it('overlapping outlines of one half-transparent shape are painted once, not twice', () => {
    const px = drawn({
      type: 'path',
      commands: [...square(10, 10, 35, 50), ...square(25, 10, 50, 50)],
      fill: { type: 'solid', color: '#ff0000' },
      fillOpacity: 0.5,
      stroke: null,
    });
    const once = px(15, 30);
    expect(once[0]).toBe(255);
    expect(Math.abs(once[1] - 128)).toBeLessThanOrEqual(1);
    expect(px(30, 30)).toEqual(once); // where the two overlap
  });

  it('a graph\'s own path with a hole is filled the way the screen shows it', () => {
    const px = probe({
      widthMm: 60,
      heightMm: 60,
      backgroundColor: '#ffffff',
      layers: [
        {
          id: 'data',
          nodes: [{ kind: 'path', commands: [...square(10, 10, 50, 50), ...square(20, 20, 40, 40, false)], fill: '#ff0000', stroke: 'none' }],
        },
      ],
    });
    expect(px(15, 30)).toEqual(RED);
    expect(px(30, 30)).toEqual(WHITE);
  });

  it('a plain shape is filled exactly as before, edge pixels included', () => {
    const corners: Array<[number, number]> = [
      [10.37, 12.21],
      [48.62, 17.9],
      [41.05, 49.33],
      [14.8, 40.14],
    ];
    const render = (node: SceneDocument['layers'][number]['nodes'][number]) =>
      rasterizeScene({ widthMm: 60, heightMm: 60, backgroundColor: '#ffffff', layers: [{ id: 'data', nodes: [node] }] }, { dpi: 254, supersample: 1 }).rgba;
    const asPolygon = render({ kind: 'polygon', points: corners, fill: '#1d4ed8', stroke: 'none' });
    const asPath = render({
      kind: 'path',
      commands: [{ op: 'M', x: corners[0][0], y: corners[0][1] }, ...corners.slice(1).map(([x, y]) => ({ op: 'L' as const, x, y })), { op: 'Z' }],
      fill: '#1d4ed8',
      stroke: 'none',
    });
    expect(Buffer.from(asPath).equals(Buffer.from(asPolygon))).toBe(true);
  });

  it('a shape of thousands of small outlines is still filled quickly', () => {
    const commands: PathCommand[] = [];
    for (let i = 0; i < 6000; i++) {
      const x = 2 + (i % 100) * 0.56;
      const y = 2 + Math.floor(i / 100) * 0.93;
      commands.push(...square(x, y, x + 0.3, y + 0.3));
    }
    const t0 = performance.now();
    const px = drawn({ type: 'path', commands, fill: { type: 'solid', color: '#ff0000' }, stroke: null });
    expect(performance.now() - t0).toBeLessThan(4000);
    expect(px(2.15, 2.15)).toEqual(RED);
    expect(px(2.4, 2.15)).toEqual(WHITE); // between two of them
    expect(px(2.15, 2.6)).toEqual(WHITE);
  });
});

describe('a clip that is not a rectangle', () => {
  const WHITE = [255, 255, 255];
  const RED = [255, 0, 0];
  type Item = VectorDrawing['items'][number];
  const closed = (...pts: Array<[number, number]>): PathCommand[] => [{ op: 'M', x: pts[0][0], y: pts[0][1] }, ...pts.slice(1).map(([x, y]) => ({ op: 'L' as const, x, y })), { op: 'Z' }];
  const redSheet: Item = { type: 'path', commands: closed([0, 0], [60, 0], [60, 60], [0, 60]), fill: { type: 'solid', color: '#ff0000' }, stroke: null };
  const render = (items: Item[], node: Record<string, unknown> = {}, wrap?: (n: SceneDocument['layers'][number]['nodes'][number]) => SceneDocument['layers'][number]['nodes'][number]) => {
    const vector = { kind: 'vector', x: 0, y: 0, width: 60, height: 60, drawing: { viewBox: { x: 0, y: 0, width: 60, height: 60 }, warnings: [], items }, ...node } as SceneDocument['layers'][number]['nodes'][number];
    const img = rasterizeScene({ widthMm: 60, heightMm: 60, backgroundColor: '#ffffff', layers: [{ id: 'annotations', nodes: [wrap ? wrap(vector) : vector] }] }, { dpi: 254, supersample: 1 }); // 10 px / mm
    return (xMm: number, yMm: number) => {
      const i = (Math.round(yMm * 10) * img.width + Math.round(xMm * 10)) * 4;
      return [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
    };
  };
  /** A picture of one colour, as a data address. */
  const flatPng = (w: number, h: number, colour: number[]) => {
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < rgba.length; i++) rgba[i] = colour[i % 4];
    return `data:image/png;base64,${Buffer.from(encodeRgbaToPng(w, h, rgba, 72)).toString('base64')}`;
  };
  /** A triangle: level base from (10, 50) to (50, 50), point at (30, 10). */
  const triangle = closed([10, 50], [50, 50], [30, 10]);

  it('cuts to its outline, not to the box around it', () => {
    const px = render([{ type: 'group', clip: { commands: triangle }, items: [redSheet] }]);
    expect(px(30, 40)).toEqual(RED);
    expect(px(30, 14)).toEqual(RED);
    expect(px(22, 30)).toEqual(RED); // just inside the left side (x = 20 at this height)
    expect(px(18, 30)).toEqual(WHITE); // just outside it
    expect(px(12, 12)).toEqual(WHITE); // inside the box, outside the triangle
    expect(px(48, 12)).toEqual(WHITE);
    expect(px(30, 55)).toEqual(WHITE); // below the box
  });

  it('cuts a picture too, and softens the slanted edge', () => {
    const picture: Item = { type: 'image', x: 0, y: 0, width: 60, height: 60, href: flatPng(4, 4, [255, 0, 0, 255]), mimeType: 'image/png', pixelWidth: 4, pixelHeight: 4 };
    const px = render([{ type: 'group', clip: { commands: triangle }, items: [picture] }]);
    expect(px(30, 40)).toEqual(RED);
    expect(px(12, 12)).toEqual(WHITE);
    // On the slanted side at y = 30 (x = 20): the pixel the side runs through is partly covered.
    const edge = px(19.9, 30);
    expect(edge[0]).toBe(255);
    expect(edge[1]).toBeGreaterThan(20);
    expect(edge[1]).toBeLessThan(235);
  });

  it('leaves a level rectangle to its box, exactly as before', () => {
    const boxClip = closed([10.3, 12.7], [48.6, 12.7], [48.6, 41.2], [10.3, 41.2]);
    const asClip = rasterizeScene(
      { widthMm: 60, heightMm: 60, backgroundColor: '#ffffff', layers: [{ id: 'annotations', nodes: [{ kind: 'vector', x: 0, y: 0, width: 60, height: 60, drawing: { viewBox: { x: 0, y: 0, width: 60, height: 60 }, warnings: [], items: [{ type: 'group', clip: { commands: boxClip }, items: [redSheet] }] } }] }] },
      { dpi: 254, supersample: 1 },
    ).rgba;
    const asRect = rasterizeScene(
      { widthMm: 60, heightMm: 60, backgroundColor: '#ffffff', clips: [{ id: 'c', x: 10.3, y: 12.7, width: 38.3, height: 28.5 }], layers: [{ id: 'annotations', nodes: [{ kind: 'group', clipId: 'c', children: [{ kind: 'rect', x: 0, y: 0, width: 60, height: 60, fill: '#ff0000', stroke: 'none' }] }] }] },
      { dpi: 254, supersample: 1 },
    ).rgba;
    let different = 0;
    for (let i = 0; i < asClip.length; i += 4) if (asClip[i + 1] !== asRect[i + 1]) different += 1;
    expect(different).toBe(0);
  });

  it('applies every clip of nested groups, and a hole in a clip', () => {
    // A level band inside the triangle: only where both let through.
    const band: Item = { type: 'group', clip: { commands: closed([0, 25], [60, 25], [60, 35], [0, 35]) }, items: [redSheet] };
    const both = render([{ type: 'group', clip: { commands: triangle }, items: [band] }]);
    expect(both(30, 30)).toEqual(RED);
    expect(both(30, 40)).toEqual(WHITE); // in the triangle, outside the band
    expect(both(12, 30)).toEqual(WHITE); // in the band, outside the triangle
    // Two shapes that are not rectangles.
    const slanted = closed([0, 20], [60, 30], [60, 40], [0, 30]);
    const two = render([{ type: 'group', clip: { commands: triangle }, items: [{ type: 'group', clip: { commands: slanted }, items: [redSheet] }] }]);
    expect(two(30, 30)).toEqual(RED);
    expect(two(30, 45)).toEqual(WHITE);
    expect(two(14, 26)).toEqual(WHITE);
    // A ring, by the even-odd rule: the middle shows nothing.
    const ring = [...closed([10, 10], [50, 10], [50, 50], [10, 50]), ...closed([20, 20], [40, 20], [40, 40], [20, 40])];
    const holed = render([{ type: 'group', clip: { commands: ring, fillRule: 'evenodd' }, items: [redSheet] }]);
    expect(holed(15, 30)).toEqual(RED);
    expect(holed(30, 30)).toEqual(WHITE);
  });

  it('moves and turns with the drawing', () => {
    // The drawing drawn at half size in the lower right quarter of the page.
    const small = render([{ type: 'group', clip: { commands: triangle }, items: [redSheet] }], { x: 30, y: 30, width: 30, height: 30 });
    expect(small(45, 50)).toEqual(RED); // (30, 40) of the drawing
    expect(small(36, 36)).toEqual(WHITE); // (12, 12): inside the box, outside the triangle
    expect(small(15, 20)).toEqual(WHITE);
    // The clip turned a quarter with its group: the point of the triangle now points right.
    const turned = render([{ type: 'group', transform: [0, 1, -1, 0, 60, 0], items: [{ type: 'group', clip: { commands: triangle }, items: [redSheet] }] }]);
    expect(turned(20, 30)).toEqual(RED);
    expect(turned(46, 30)).toEqual(RED);
    expect(turned(46, 12)).toEqual(WHITE);
    // Inside a moved group of the page, the mask moves along.
    const moved = render([{ type: 'group', clip: { commands: triangle }, items: [redSheet] }], { width: 30, height: 30 }, (n) => ({ kind: 'group', translateX: 20.04, translateY: 10.07, children: [n] }));
    expect(moved(35, 30)).toEqual(RED); // (30, 40) of the drawing, halved, moved
    expect(moved(26.5, 16.5)).toEqual(WHITE); // (12, 12)
  });

  it('paints nothing more than once when two groups share one clip', () => {
    const half: Item = { ...redSheet, fillOpacity: 0.5 } as Item;
    const px = render([
      { type: 'group', clip: { commands: triangle }, items: [half] },
      { type: 'group', clip: { commands: triangle }, items: [half] },
    ]);
    const twice = px(30, 40);
    expect(twice[0]).toBe(255);
    expect(Math.abs(twice[1] - 64)).toBeLessThanOrEqual(2); // two half-clear layers
    expect(px(12, 12)).toEqual(WHITE);
  });
});

describe('a picture of a drawing that is mirrored or turned', () => {
  // A 2 × 2 picture: red and green on top, blue and yellow below.
  const RED = [255, 0, 0];
  const GREEN = [0, 255, 0];
  const BLUE = [0, 0, 255];
  const YELLOW = [255, 255, 0];
  const quad = (() => {
    const rgba = new Uint8Array([...RED, 255, ...GREEN, 255, ...BLUE, 255, ...YELLOW, 255]);
    return `data:image/png;base64,${Buffer.from(encodeRgbaToPng(2, 2, rgba, 72)).toString('base64')}`;
  })();
  /** The picture, 20 × 20 units at (0, 0), under `transform`, exported at 10 px per mm. */
  const exported = (transform?: [number, number, number, number, number, number]) => {
    const drawing: VectorDrawing = {
      viewBox: { x: 0, y: 0, width: 60, height: 60 },
      warnings: [],
      items: [{ type: 'image', x: 0, y: 0, width: 20, height: 20, href: quad, mimeType: 'image/png', pixelWidth: 2, pixelHeight: 2, transform }],
    };
    const node: SceneVectorNode = { kind: 'vector', x: 0, y: 0, width: 60, height: 60, drawing };
    const doc: SceneDocument = { widthMm: 60, heightMm: 60, backgroundColor: '#ffffff', layers: [{ id: 'annotations', nodes: [node] }] };
    const img = rasterizeScene(doc, { dpi: 254, supersample: 1 });
    return (xMm: number, yMm: number) => {
      const i = (Math.round(yMm * 10) * img.width + Math.round(xMm * 10)) * 4;
      return [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
    };
  };

  it('an upright picture is drawn as it is stored', () => {
    const px = exported([1, 0, 0, 1, 20, 20]);
    expect(px(22, 22)).toEqual(RED);
    expect(px(38, 22)).toEqual(GREEN);
    expect(px(22, 38)).toEqual(BLUE);
    expect(px(38, 38)).toEqual(YELLOW);
    expect(px(10, 10)).toEqual([255, 255, 255]);
  });

  it('a picture mirrored top to bottom, as Matplotlib writes every picture of an SVG, is exported mirrored', () => {
    // scale(1 -1) translate(0 -60): the picture's top row lands at the bottom.
    const px = exported([1, 0, 0, -1, 20, 40]);
    expect(px(22, 22)).toEqual(BLUE);
    expect(px(38, 22)).toEqual(YELLOW);
    expect(px(22, 38)).toEqual(RED);
    expect(px(38, 38)).toEqual(GREEN);
    expect(px(30, 45)).toEqual([255, 255, 255]); // nothing below its box
  });

  it('a picture mirrored left to right, and one turned half round, are exported that way', () => {
    const mirrored = exported([-1, 0, 0, 1, 40, 20]);
    expect(mirrored(22, 22)).toEqual(GREEN);
    expect(mirrored(38, 22)).toEqual(RED);
    expect(mirrored(22, 38)).toEqual(YELLOW);
    expect(mirrored(38, 38)).toEqual(BLUE);
    const half = exported([-1, 0, 0, -1, 40, 40]);
    expect(half(22, 22)).toEqual(YELLOW);
    expect(half(38, 22)).toEqual(BLUE);
    expect(half(22, 38)).toEqual(GREEN);
    expect(half(38, 38)).toEqual(RED);
  });

  it('a mirrored picture is the upright one read backwards, pixel for pixel', () => {
    const up = exported([1, 0, 0, 1, 20, 20]);
    const down = exported([1, 0, 0, -1, 20, 40]);
    for (let y = 20.3; y < 40; y += 1.7) {
      for (let x = 20.3; x < 40; x += 1.7) expect(down(x, 60 - y - 0.1)).toEqual(up(x, y));
    }
  });

  it('a picture turned a quarter is exported turned, inside its own outline', () => {
    // A quarter turn clockwise about the page's middle: top left goes to the top right.
    const px = exported([0, 1, -1, 0, 40, 20]);
    expect(px(38, 22)).toEqual(RED);
    expect(px(38, 38)).toEqual(GREEN);
    expect(px(22, 22)).toEqual(BLUE);
    expect(px(22, 38)).toEqual(YELLOW);
    expect(px(45, 30)).toEqual([255, 255, 255]);
  });

  it('a picture turned by 45° covers its diamond, not the box around it', () => {
    const k = Math.SQRT1_2;
    // Turned about its own middle (10, 10), then moved to the page's middle (30, 30).
    const px = exported([k, k, -k, k, 30, 30 - 20 * k]);
    expect(px(30, 22)).toEqual(RED); // the top corner of the diamond
    expect(px(38, 30)).toEqual(GREEN);
    expect(px(22, 30)).toEqual(BLUE);
    expect(px(30, 38)).toEqual(YELLOW);
    expect(px(18, 18)).toEqual([255, 255, 255]); // a corner of the box around it: empty
    expect(px(42, 42)).toEqual([255, 255, 255]);
  });

  it('only a picture that is not upright carries its placement', () => {
    const flat = (transform: [number, number, number, number, number, number]) =>
      flattenVectorNode({
        kind: 'vector',
        x: 0,
        y: 0,
        width: 60,
        height: 60,
        drawing: {
          viewBox: { x: 0, y: 0, width: 60, height: 60 },
          warnings: [],
          items: [{ type: 'image', x: 0, y: 0, width: 20, height: 20, href: quad, mimeType: 'image/png', pixelWidth: 2, pixelHeight: 2, transform }],
        },
      }).nodes[0] as PlacedImageNode;
    expect(flat([2, 0, 0, 0.5, 5, 5]).placement).toBeUndefined();
    const mirrored = flat([1, 0, 0, -1, 20, 40]);
    expect(mirrored).toMatchObject({ x: 20, y: 20, width: 20, height: 20 });
    expect(mirrored.placement).toEqual([20, 0, 0, -20, 20, 40]);
  });
});
