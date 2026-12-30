/** Rules every structure drawing keeps: same bytes, plain paths and paint, line weights, size, and clear refusals. */
import { describe, expect, it } from 'vitest';
import { vectorNodeToSvg } from '../src/scene/vector-svg-export.js';
import { applyPieces, drawStructure, orientView, projectStructure, toPage, type DrawingGroup, type DrawStructureOptions, type FoldLayer, type StructureDrawing } from '../src/structure/index.js';
import { groupPaths, lookOf, numbersOf, pathsOf } from './support/drawing-tools.js';
import { complex, modelOf, smallScene } from './support/made-up-structures.js';

const model = modelOf(smallScene());
const view = orientView(model, { spin: 25, tilt: 20 });
const groups = (detail: number, foldLayer: FoldLayer): DrawingGroup[] => [
  { id: 'helices', parts: [{ chainId: 'A' }], color: '#5f83b8', detail, foldLayer },
  { id: 'hairpin', parts: [{ chainId: 'B' }], color: '#d3a45c', detail, foldLayer },
];
const draw = (detail: number, fold: FoldLayer, widthMm = 60, more: Partial<DrawStructureOptions> = {}): StructureDrawing => drawStructure(model, view, { size: { widthMm }, groups: groups(detail, fold), ...more });
const DETAILS = [1, 1.8, 3.5, 6, 16, 40];
const FOLDS: FoldLayer[] = ['none', 'ribbons', 'cylinders', 'auto'];
const all = DETAILS.flatMap((d) => FOLDS.map((f) => draw(d, f)));
const widths = (d: StructureDrawing): number[] => [...new Set(pathsOf(d.drawing.items).flatMap((p) => (p.stroke ? [p.stroke.width] : [])))].sort((a, b) => a - b);
const PT = 0.352778;

describe('every drawing', () => {
  it('has the same bytes for the same inputs', () => {
    for (const [d, f] of [[1, 'none'], [3.5, 'ribbons'], [6, 'cylinders'], [16, 'auto']] as const) expect(JSON.stringify(draw(d, f))).toBe(JSON.stringify(draw(d, f)));
  });

  it('is made of M, L, C and Z in solid paint, with 3 decimals, and nothing else', () => {
    const keys = new Set<string>();
    for (const { drawing, facts } of all) {
      const paths = pathsOf(drawing.items);
      expect(paths).toHaveLength(facts.paths);
      for (const item of drawing.items) Object.keys(item).forEach((k) => keys.add(`group.${k}`));
      for (const p of paths) {
        expect(lookOf(p)).toMatch(/^(M[LC]+Z?)+ fill (none|#[0-9a-f]{6}) (evenodd|-) (no line|line #[0-9a-f]{6} [0-9.]+ (round|-) (round|-))$/);
        for (const n of numbersOf(p)) if (!(Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6) || Object.is(n, -0)) throw new Error(`${n} is not a number with 3 decimals`);
        Object.keys(p).forEach((k) => keys.add(k));
        Object.keys(p.stroke ?? {}).forEach((k) => keys.add(`stroke.${k}`));
      }
    }
    // no opacity, transform, clip or dash
    expect([...keys].sort()).toEqual(['commands', 'fill', 'fillRule', 'group.items', 'group.sourceId', 'group.type', 'stroke', 'stroke.lineCap', 'stroke.lineJoin', 'stroke.paint', 'stroke.width', 'type']);
  });

  it('has lines of 0.5, 0.35 and 0.25 pt, none thinner, the same at 40 and at 85 mm', () => {
    for (const d of all) expect(widths(d)[0]).toBeGreaterThanOrEqual(0.25 * PT);
    for (const f of FOLDS) expect(widths(draw(6, f, 40))).toEqual(widths(draw(6, f, 85)));
    expect(widths(draw(3.5, 'none'))).toEqual([0.089, 0.124, 0.177]);
    expect(widths(draw(3.5, 'none', 60, { lines: { outline: 1, inner: 0.3 } }))).toEqual([0.106, 0.124, 0.353]);
  });

  it('keeps no round cap on a helix drawn as a cylinder', () => {
    const cylinders = groupPaths(draw(6, 'cylinders').drawing, 'helices').filter((p) => p.fill && p.stroke);
    expect(cylinders.length).toBeGreaterThan(3);
    for (const p of cylinders) expect(p.stroke!.lineCap).toBeUndefined();
  });

  it('has the width asked for, and everything lies inside it', () => {
    for (const { drawing, facts } of all) {
      expect(facts.widthMm).toBe(60);
      expect(drawing).toMatchObject({ viewBox: { x: 0, y: 0, width: 60, height: facts.heightMm }, intrinsicWidthMm: 60, intrinsicHeightMm: facts.heightMm });
      for (const p of pathsOf(drawing.items)) {
        const half = (p.stroke?.width ?? 0) / 2;
        numbersOf(p).forEach((n, i) => {
          if (n - half < 0 || n + half > (i % 2 ? facts.heightMm : 60)) throw new Error(`${n} lies outside the drawing`);
        });
      }
    }
  });

  it('can take a fixed scale, or a place on a page', () => {
    const scaled = draw(6, 'none', 0, { size: { mmPerAngstrom: 0.5 } });
    expect(scaled.facts.frame.scale).toBe(0.5);
    const { frame } = scaled.facts;
    const placed = draw(6, 'none', 0, { size: { frame: { ...frame, left: frame.left + 10 }, widthMm: 90, heightMm: 70 } });
    expect(placed.drawing.viewBox).toEqual({ x: 0, y: 0, width: 90, height: 70 });
    // the frame puts an atom where it is drawn: the ion's ball is centered on it
    const ion = model.residues[model.heteroStart].atomStart;
    const screen = projectStructure(model, view);
    const [x, y] = toPage(placed.facts.frame, screen.u[ion], screen.v[ion]);
    const start = groupPaths(placed.drawing, 'ions')[0].commands[0] as { x: number; y: number };
    expect(start.x - 1.9 * 0.5).toBeCloseTo(x, 2);
    expect(start.y).toBeCloseTo(y, 2);
  });

  it('goes through the SVG export unchanged', () => {
    const { drawing, facts } = draw(6, 'cylinders');
    const svg = vectorNodeToSvg({ kind: 'vector', x: 0, y: 0, width: facts.widthMm, height: facts.heightMm, drawing }, { idPrefix: 'p' });
    expect(svg.match(/<path /g)).toHaveLength(facts.paths);
    expect(svg).not.toMatch(/Gradient|opacity|filter|mask/);
  });
});

describe('what cannot be drawn', () => {
  const ask = (more: Partial<DrawStructureOptions>) => () => draw(6, 'none', 60, more);
  it('is refused in plain words', () => {
    expect(ask({ groups: [{ id: 'x', parts: [{ chainId: 'Q' }], color: '#5f83b8', detail: 6 }] })).toThrow('no group has residues');
    expect(ask({ groups: [{ ...groups(6, 'none')[0], color: 'blue' }] })).toThrow('"blue" is not a color');
    expect(ask({ groups: groups(NaN, 'none') })).toThrow('is not a number');
    expect(ask({ lines: { inner: 0.1 } })).toThrow('at least 0.25 pt');
    expect(ask({ size: { widthMm: 0 } })).toThrow('above zero');
    expect(ask({ size: { widthMm: 1.5 } })).toThrow('wider than');
    expect(ask({ size: { mmPerAngstrom: NaN } })).toThrow('above zero');
    expect(ask({ fold: ['H'] })).toThrow('do not belong to this structure');
  });

  it('or named in the notes', () => {
    const file = complex();
    file.atoms.push({ chain: 'A', number: 200, residue: 'LIG', name: 'C1', element: 'C', at: [0, 12, 0], hetero: true, ligand: true });
    const m = modelOf(file);
    const make = (list: DrawingGroup[]): StructureDrawing => drawStructure(m, orientView(m), { size: { widthMm: 6 }, groups: list });
    const { facts, drawing } = make([groups(3, 'ribbons')[0], { id: 'lost', parts: [{ chainId: 'Q' }], color: '#000000', detail: 3 }]);
    expect(facts.notes).toEqual(['There is no chain Q in this structure', '1 ligand is not drawn (LIG)', expect.stringMatching(/^The ribbons of helices are 0\.\d\d mm wide at this size/)]);
    expect(drawing.warnings).toEqual(facts.notes.slice(0, 2));
  });

  it('the detail stops at the ends of the slider', () => {
    expect(JSON.stringify(draw(0, 'none'))).toBe(JSON.stringify(draw(1, 'none')));
    expect(JSON.stringify(draw(90, 'none'))).toBe(JSON.stringify(draw(40, 'none')));
  });

  it('leaves the structure as it was', () => {
    const before = JSON.stringify(model);
    draw(6, 'cylinders', 60, { cords: applyPieces(model, []).cords });
    expect(JSON.stringify(model)).toBe(before);
  });
});
