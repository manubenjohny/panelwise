/**
 * A shadow and a glow for a part of many shapes: an organelle, a piece of art, a molecule. They are made from
 * the outline of the whole part. Every structure and every piece of art here is made up.
 */
import { describe, expect, it } from 'vitest';
import {
  addArtwork,
  addIllustration,
  addMolecule,
  buildIllustrationPanelScene,
  changeDrawnPart,
  changePart,
  createEmptyWorkspace,
  defaultMoleculeParams,
  defaultPart,
  drawPart,
  findIllustration,
  parseSvgDiagram,
  readMoleculeFile,
  silhouetteOfNodes,
  type DrawPartContext,
  type DrawnPart,
  type PathCommand,
  type SceneNode,
  type SigCurveWorkspace,
} from '../src/index.js';
import { barrel, pdbText } from './support/made-up-structures.js';

const CTX: DrawPartContext = { look: 'flat', ink: '#111111', paper: '#ffffff' };
type Path = Extract<SceneNode, { kind: 'path' }>;
const SHADOW = { dxMm: 1, dyMm: 1.5, blurMm: 0.8, color: '#000000', strength: 0.3 };
const GLOW = { sizeMm: 1, color: '#f2c14e', strength: 0.6 };

/** The box of a path and the area inside its loops (holes count against it). */
function measure(commands: readonly PathCommand[]): { x0: number; y0: number; x1: number; y1: number; area: number; loops: number } {
  let [x0, y0, x1, y1, area, loops] = [Infinity, Infinity, -Infinity, -Infinity, 0, 0];
  let loop: [number, number][] = [];
  const close = (): void => {
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) area += (loop[j]![0] * loop[i]![1] - loop[i]![0] * loop[j]![1]) / 2;
    if (loop.length) loops++;
    loop = [];
  };
  for (const c of commands) {
    if (c.op === 'Z') close();
    else {
      loop.push([c.x, c.y]);
      [x0, y0, x1, y1] = [Math.min(x0, c.x), Math.min(y0, c.y), Math.max(x1, c.x), Math.max(y1, c.y)];
    }
  }
  return { x0, y0, x1, y1, area: Math.abs(area), loops };
}

describe('the outline of all that is drawn', () => {
  it('follows one filled circle to a tenth of a millimetre', () => {
    const outline = silhouetteOfNodes([{ kind: 'circle', cx: 20, cy: 15, r: 5, fill: '#336699', stroke: 'none' }]);
    const m = measure(outline);
    expect(m.loops).toBe(1);
    expect(m.x0).toBeCloseTo(15, 0);
    expect(m.x1).toBeCloseTo(25, 0);
    expect(Math.abs(m.area - Math.PI * 25)).toBeLessThan(2.5);
    // every corner lies on the circle, to a little more than the cell of the grid
    for (const c of outline) if (c.op !== 'Z') expect(Math.abs(Math.hypot(c.x - 20, c.y - 15) - 5)).toBeLessThan(0.13);
  });

  it('is one loop around shapes that overlap, and takes in the width of a line', () => {
    const two: SceneNode[] = [
      { kind: 'circle', cx: 10, cy: 10, r: 4, fill: '#336699', stroke: 'none' },
      { kind: 'circle', cx: 15, cy: 10, r: 4, fill: '#993366', stroke: 'none' },
    ];
    const m = measure(silhouetteOfNodes(two));
    expect(m.loops).toBe(1);
    expect(m.x0).toBeCloseTo(6, 0);
    expect(m.x1).toBeCloseTo(19, 0);
    // a line of 2 mm from (0, 0) to (10, 0) with round ends covers 10 x 2 and two half circles
    const line = measure(silhouetteOfNodes([{ kind: 'path', commands: [{ op: 'M', x: 0, y: 0 }, { op: 'L', x: 10, y: 0 }], fill: 'none', stroke: '#000000', strokeWidth: 2 }]));
    expect(line.loops).toBe(1);
    expect(line.y0).toBeCloseTo(-1, 0);
    expect(line.y1).toBeCloseTo(1, 0);
    expect(Math.abs(line.area - (20 + Math.PI))).toBeLessThan(1.6);
  });

  it('keeps a hole as a loop of its own, and separate shapes as separate loops', () => {
    const ring: SceneNode[] = [{ kind: 'circle', cx: 10, cy: 10, r: 5, fill: 'none', stroke: '#000000', strokeWidth: 1 }];
    const m = measure(silhouetteOfNodes(ring));
    expect(m.loops).toBe(2);
    // the band of the ring: 2 pi r times its width
    expect(Math.abs(m.area - 2 * Math.PI * 5)).toBeLessThan(2.5);
    const apart: SceneNode[] = [
      { kind: 'circle', cx: 5, cy: 5, r: 2, fill: '#336699', stroke: 'none' },
      { kind: 'circle', cx: 15, cy: 5, r: 2, fill: '#336699', stroke: 'none' },
    ];
    expect(measure(silhouetteOfNodes(apart)).loops).toBe(2);
  });

  it('is empty for text alone and for nothing at all', () => {
    expect(silhouetteOfNodes([])).toEqual([]);
    expect(silhouetteOfNodes([{ kind: 'text', x: 1, y: 1, text: 'Pore', fontSizePt: 8, fill: '#000000' }])).toEqual([]);
  });
});

describe('a shadow and a glow behind an organelle', () => {
  const nucleus = (style?: DrawnPart['style']): DrawnPart => ({ ...defaultPart('organelle', [40, 30]), id: 'p', name: 'p', ...(style ? { style } : {}) }) as DrawnPart;
  const plain = drawPart(nucleus(), nucleus().place, CTX).art;

  it('lie behind what the part draws, which stays as it was', () => {
    const part = nucleus({ shadow: SHADOW, glow: GLOW });
    const art = drawPart(part, part.place, CTX).art;
    // six copies for the soft shadow and six for the glow, then the part itself
    expect(art.length).toBe(plain.length + 12);
    expect(JSON.stringify(art.slice(12))).toBe(JSON.stringify(plain));
    const shadow = art.slice(0, 6) as Path[];
    for (const node of shadow) expect(node).toMatchObject({ kind: 'path', fill: '#000000', stroke: '#000000' });
    const glow = art.slice(6, 12) as Path[];
    for (const node of glow) expect(node).toMatchObject({ kind: 'path', fill: 'none', stroke: '#f2c14e' });
  });

  it('have the shape of the whole organelle, and the shadow is moved as it is set', () => {
    const part = nucleus({ shadow: { ...SHADOW, blurMm: 0 } });
    const art = drawPart(part, part.place, CTX).art;
    expect(art.length).toBe(plain.length + 1);
    const m = measure((art[0] as Path).commands);
    const { widthMm, heightMm } = part.params as { widthMm: number; heightMm: number };
    expect((m.x0 + m.x1) / 2).toBeCloseTo(40 + 1, 0);
    expect((m.y0 + m.y1) / 2).toBeCloseTo(30 + 1.5, 0);
    expect(m.x1 - m.x0).toBeGreaterThan(widthMm - 0.6);
    expect(m.x1 - m.x0).toBeLessThan(widthMm + 1.2);
    expect(m.y1 - m.y0).toBeGreaterThan(heightMm - 0.6);
    expect(m.y1 - m.y0).toBeLessThan(heightMm + 1.2);
  });

  it('go with the part when it is moved, and are the same when drawn again', () => {
    const part = nucleus({ glow: GLOW });
    const here = drawPart(part, part.place, CTX).art[0] as Path;
    const there = drawPart(part, { ...part.place, xMm: 60, yMm: 35 }, CTX).art[0] as Path;
    const [a, b] = [measure(here.commands), measure(there.commands)];
    expect(b.x0 - a.x0).toBeCloseTo(20, 2);
    expect(b.y0 - a.y0).toBeCloseTo(5, 2);
    expect(JSON.stringify(drawPart(part, part.place, CTX))).toBe(JSON.stringify(drawPart(part, part.place, CTX)));
  });

  it('are left out for a label, which has no outline', () => {
    const label = { ...defaultPart('label', [10, 10]), id: 'l', name: 'l', style: { shadow: SHADOW } } as DrawnPart;
    expect(drawPart(label, label.place, CTX).art).toEqual([]);
  });
});

describe('a shadow and a glow behind art and behind a molecule', () => {
  const empty = (): SigCurveWorkspace => addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper' }), { id: 'ill', name: 'Scheme', widthMm: 100, heightMm: 80 });
  const flat = (nodes: readonly SceneNode[]): SceneNode[] => nodes.flatMap((n) => (n.kind === 'group' ? flat(n.children) : [n]));
  const drawn = (ws: SigCurveWorkspace): SceneNode[] => flat(buildIllustrationPanelScene(ws, 'panel', { kind: 'illustration', illustrationId: 'ill' }, 100, 80).layers.flatMap((l) => l.nodes));

  it('are behind a piece of art, in the shape of what it shows', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 200 100"><rect x="10" y="10" width="120" height="80" rx="12" fill="#7fb3d5"/><circle cx="160" cy="50" r="25" fill="#1b4f72"/></svg>`;
    const made = addArtwork(empty(), 'ill', { fileName: 'made-up.svg', drawing: parseSvgDiagram(svg).drawing, bytes: new TextEncoder().encode(svg) }, { at: [50, 40], widthMm: 40 });
    const before = drawn(made.workspace);
    const after = drawn(changeDrawnPart(made.workspace, 'ill', made.partId, { style: { shadow: { ...SHADOW, blurMm: 0 }, glow: GLOW } }));
    expect(after.length).toBe(before.length + 7);
    expect(after[after.length - 1]!.kind).toBe('vector');
    // the shadow: the box and the disc of the art, which do not touch, so two loops; nothing of the empty page around them
    const m = measure((after[0] as Path).commands);
    expect(m.loops).toBe(2);
    expect(m.x1 - m.x0).toBeCloseTo(35, 0);
    expect(m.y1 - m.y0).toBeCloseTo(16, 0);
    expect(m.x0).toBeCloseTo(30 + 2 + 1, 0);
  });

  it('are behind a molecule, in the shape of its picture, and go when they are switched off', () => {
    const file = readMoleculeFile({ name: 'made-up-barrel.pdb', text: pdbText({ atoms: barrel() }) });
    const ws = addMolecule(empty(), 'ill', file, defaultMoleculeParams(file, { widthMm: 40 })).workspace;
    const id = findIllustration(ws, 'ill')!.parts[0]!.id;
    const before = drawn(ws);
    expect(before.map((n) => n.kind)).toEqual(['vector']);
    const lit = changePart(ws, 'ill', id, { style: { shadow: SHADOW, glow: GLOW } });
    const after = drawn(lit);
    expect(after.map((n) => n.kind)).toEqual([...Array(12).fill('path'), 'vector']);
    const picture = after[12] as Extract<SceneNode, { kind: 'vector' }>;
    const m = measure((after[6] as Path).commands);
    // the glow lies on the edge of the picture: inside its box, and nearly as wide
    expect(m.x0).toBeGreaterThan(picture.x - 0.2);
    expect(m.x1).toBeLessThan(picture.x + picture.width + 0.2);
    expect(m.x1 - m.x0).toBeGreaterThan(picture.width * 0.8);
    expect(drawn(changePart(lit, 'ill', id, { style: {} })).map((n) => n.kind)).toEqual(['vector']);
  });
});
