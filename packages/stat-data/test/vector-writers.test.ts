import { describe, expect, it } from 'vitest';
import {
  MM_TO_PT,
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
import { flattenVectorNode } from '../src/export/vector-raster.js';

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
