// Biology shapes drawn from a few numbers: strands along a line (DNA, RNA, an actin filament, a microtubule),
// organelles, a cloud of ions that thins out, and the gradient wedge.
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  buildIllustrationPanelScene,
  createEmptyWorkspace,
  defaultPart,
  describeDrawnParts,
  ionPlaces,
  layoutOrganelle,
  layoutStrand,
  ORGANELLE_DEFAULTS,
  ORGANELLE_KINDS,
  parseWorkspace,
  partAt,
  partBox,
  readyShapePart,
  partPoints,
  resizePart,
  safeParseWorkspace,
  scaleIllustration,
  STRAND_DEFAULTS,
  STRAND_KINDS,
  strandPitch,
  withOrganelleKind,
  withPartPoints,
  withStrandKind,
  type BioPiece,
  type IonPart,
  type NewDrawnPart,
  type OrganellePart,
  type SigCurveWorkspace,
  type StrandPart,
} from '../src/index.js';

const FLAT = { look: 'flat' as const, ink: '#111111', paper: '#ffffff' };
const LINE = { look: 'line' as const, ink: '#111111', paper: '#ffffff' };
const coords = (pieces: BioPiece[]): [number, number][] => pieces.flatMap((p) => p.commands.flatMap((c) => (c.op === 'Z' ? [] : [[c.x, c.y] as [number, number]])));
const project = (...parts: NewDrawnPart[]): SigCurveWorkspace => {
  let ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: 'ill', name: 'Scheme', widthMm: 100, heightMm: 60 });
  for (const part of parts) ws = addDrawnPart(ws, 'ill', part).workspace;
  return ws;
};
const strandOf = (kind: StrandPart['params']['kind'], more: Partial<StrandPart['params']> = {}): StrandPart['params'] => ({ kind, points: [[-15, 0], [0, 4], [15, 0]], widthMm: STRAND_DEFAULTS[kind].widthMm, ...more });
/** Every point of every piece lies in the box, give or take half the width of the widest line. */
const inside = (pieces: BioPiece[], box: { x0: number; y0: number; x1: number; y1: number }, slack: number): boolean =>
  coords(pieces).every(([x, y]) => x >= box.x0 - slack && x <= box.x1 + slack && y >= box.y0 - slack && y <= box.y1 + slack);

describe('a strand along a line', () => {
  it('begins as DNA along the line that was dragged, with its points to move', () => {
    const part = defaultPart('strand', [10, 20], [50, 20]) as NewDrawnPart & StrandPart;
    expect(part).toMatchObject({ type: 'strand', name: 'DNA', place: { xMm: 30, yMm: 20 }, params: { kind: 'dna', points: [[-20, 0], [20, 0]], widthMm: 3 } });
    expect(partBox(part as never)).toEqual({ x0: -21.5, y0: -1.5, x1: 21.5, y1: 1.5 });
    expect(partPoints(part as never)).toEqual([[-20, 0], [20, 0]]);
    const moved = withPartPoints(part as never, [[-20, 0], [0, 10], [20, 0]]) as unknown as StrandPart;
    expect(moved.params.points).toHaveLength(3);
    expect(moved.place.yMm).toBeGreaterThan(20);
  });

  it('draws DNA as two strands that cross once in each half turn, the one behind first, over its base pairs', () => {
    const params: StrandPart['params'] = { kind: 'dna', points: [[-15.6, 0], [15.6, 0]], widthMm: 3 };
    expect(strandPitch(params)).toBe(7.8);
    const pieces = layoutStrand(params, FLAT);
    const rungs = pieces.filter((p) => !p.rim);
    const strands = pieces.filter((p) => p.rim);
    // eight base pairs to a turn, four turns; two strands in each of eight half turns
    expect(rungs).toHaveLength(32);
    expect(strands).toHaveLength(16);
    // all base pairs lie under all strands
    expect(pieces.findIndex((p) => p.rim)).toBe(32);
    // the strand in front is the other one in each next half turn
    const front = strands.filter((_, i) => i % 2 === 1).map((p) => p.stroke);
    expect(new Set(front).size).toBe(2);
    front.forEach((color, i) => expect(color).toBe(front[i % 2]));
    expect(front[0]).not.toBe(front[1]);
    // the strands keep inside the width
    expect(inside(pieces, { x0: -15.6, y0: -1.5, x1: 15.6, y1: 1.5 }, 0.3)).toBe(true);
    expect(Math.max(...coords(strands).map(([, y]) => Math.abs(y)))).toBeGreaterThan(1.1);
    // a longer turn has fewer base pairs in the same length
    expect(layoutStrand({ ...params, pitchMm: 15.6 }, FLAT).filter((p) => !p.rim)).toHaveLength(16);
    // its own colors
    const own = layoutStrand({ ...params, color: '#aa0000', color2: '#0000aa' }, FLAT).filter((p) => p.rim).map((p) => p.stroke);
    expect(new Set(own)).toEqual(new Set(['#aa0000', '#0000aa']));
  });

  it('draws each kind inside its box, along a bent line too', () => {
    for (const { id } of STRAND_KINDS) {
      const params = strandOf(id);
      const pieces = layoutStrand(params, FLAT);
      expect(pieces.length).toBeGreaterThan(10);
      expect(inside(pieces, partBox({ type: 'strand', params } as never), 0.45)).toBe(true);
    }
    // RNA: one strand with its bases; actin and a microtubule: round subunits
    const rna = layoutStrand(strandOf('rna'), FLAT);
    expect(rna.filter((p) => p.rim)).toHaveLength(1);
    expect(rna[rna.length - 1].rim).toBeDefined();
    const actin = layoutStrand(strandOf('actin'), FLAT);
    expect(actin.every((p) => p.fill && p.commands.length === 6)).toBe(true);
    const tube = layoutStrand(strandOf('microtubule'), FLAT);
    expect(new Set(tube.filter((p) => p.fill).map((p) => p.fill)).size).toBe(2);
    // two points, or a width of nothing: nothing to draw
    expect(layoutStrand({ kind: 'dna', points: [[0, 0]], widthMm: 3 }, FLAT)).toEqual([]);
  });

  it('is drawn in outline in the Line look: paper inside, ink for every line', () => {
    for (const { id } of STRAND_KINDS) {
      const pieces = layoutStrand(strandOf(id), LINE);
      expect(pieces.every((p) => (p.fill === undefined || p.fill === '#ffffff') && (p.rim === undefined || p.rim === '#111111'))).toBe(true);
      expect(pieces.every((p) => p.rim !== undefined || p.stroke === undefined || p.stroke === '#111111')).toBe(true);
    }
  });

  it('becomes another kind with the name and the width of that kind, unless they were set by hand', () => {
    const dna = defaultPart('strand', [10, 20]) as NewDrawnPart & StrandPart;
    expect(withStrandKind(dna, 'actin')).toMatchObject({ name: 'Actin filament', params: { kind: 'actin', widthMm: 2.4 } });
    expect(withStrandKind({ ...dna, name: 'Promoter', params: { ...dna.params, widthMm: 5, pitchMm: 9 } }, 'rna')).toMatchObject({ name: 'Promoter', params: { kind: 'rna', widthMm: 5 } });
    expect('pitchMm' in withStrandKind({ ...dna, params: { ...dna.params, pitchMm: 9 } }, 'rna').params).toBe(false);
    expect(withStrandKind(dna, 'dna')).toBe(dna);
  });

  it('is put on the page, taken hold of near its line, resized, counted and stored', () => {
    const ws = project(defaultPart('strand', [20, 30], [60, 30]));
    const ill = ws.illustrations![0]!;
    const scene = JSON.stringify(buildIllustrationPanelScene(ws, 'p', { kind: 'illustration', illustrationId: 'ill' }, 100, 60));
    // the strands with flat ends and an outline along both sides: a wider dark line under each
    expect(scene).toContain('"strokeLinecap":"butt"');
    expect(scene).not.toContain('Schematic missing');
    expect(partAt(ws, ill, [40, 31])).toBe('part-1');
    expect(partAt(ws, ill, [40, 36])).toBeNull();
    const bigger = resizePart(ws, 'ill', 'part-1', 2, 2).illustrations![0]!.parts[0] as StrandPart;
    expect(bigger.params.points.map(([x, y]) => [x + 0, y + 0])).toEqual([[-40, 0], [40, 0]]);
    // like a membrane, it gets longer by its handles and keeps its width; the whole drawing scaled takes the width along
    expect(bigger.params.widthMm).toBe(3);
    expect((scaleIllustration(ws, 'ill', 2).illustrations![0]!.parts[0] as StrandPart).params).toMatchObject({ widthMm: 6 });
    expect(describeDrawnParts(ill)).toContain('1 strand');
    expect(parseWorkspace(JSON.parse(JSON.stringify(ws))).illustrations![0]!.parts[0]).toEqual(ill.parts[0]);
    const wrong = JSON.parse(JSON.stringify(ws));
    wrong.illustrations[0].parts[0].params.kind = 'rope';
    expect(safeParseWorkspace(wrong).success).toBe(false);
  });
});

describe('an organelle', () => {
  it('draws each kind inside its width and height, at a small size too', () => {
    for (const { id } of ORGANELLE_KINDS) {
      for (const scale of [1, 0.3, 2.5]) {
        const d = ORGANELLE_DEFAULTS[id];
        const params: OrganellePart['params'] = { kind: id, widthMm: d.widthMm * scale, heightMm: d.heightMm * scale };
        const pieces = layoutOrganelle(params, FLAT);
        expect(pieces.length).toBeGreaterThan(1);
        expect(inside(pieces, { x0: -params.widthMm / 2, y0: -params.heightMm / 2, x1: params.widthMm / 2, y1: params.heightMm / 2 }, 0.012 * params.widthMm)).toBe(true);
      }
    }
  });

  it('shows what tells each kind apart', () => {
    const count = (kind: OrganellePart['params']['kind'], w: number, h: number): number => layoutOrganelle({ kind, widthMm: w, heightMm: h }, FLAT).length;
    // a nucleus: what is inside, the stretches of its envelope with a pore between each two, and the nucleolus
    expect(count('nucleus', 22, 19)).toBe(1 + 7 + 1);
    expect(count('nucleus', 60, 50)).toBeGreaterThan(count('nucleus', 22, 19));
    // a mitochondrion: the outer membrane, and the inner one with its folds; a longer one has more folds
    const folds = (w: number, h: number): number => layoutOrganelle({ kind: 'mitochondrion', widthMm: w, heightMm: h }, FLAT)[1].commands.length;
    expect(count('mitochondrion', 20, 9)).toBe(2);
    expect(folds(40, 9)).toBeGreaterThan(folds(20, 9));
    // standing up, it is the same shape turned
    expect(folds(9, 20)).toBe(folds(20, 9));
    // ER: six sacs in four rows, each a membrane and what it holds, and the ribosomes about them as one piece
    expect(count('er', 22, 13)).toBe(6 * 2 + 1);
    // a Golgi: six sacs in five rows and five vesicles, each a membrane and what it holds
    expect(count('golgi', 20, 13)).toBe(6 * 2 + 5 * 2);
  });

  it('has its own color, and is drawn in outline in the Line look', () => {
    const red = layoutOrganelle({ kind: 'mitochondrion', widthMm: 20, heightMm: 9, color: '#cc3333' }, FLAT);
    expect(red[1].fill).toBe('#cc3333');
    for (const { id } of ORGANELLE_KINDS) {
      const d = ORGANELLE_DEFAULTS[id];
      const pieces = layoutOrganelle({ kind: id, widthMm: d.widthMm, heightMm: d.heightMm }, LINE);
      expect(pieces.every((p) => (p.fill === undefined || p.fill === '#ffffff' || p.fill === '#111111') && (p.stroke === undefined || p.stroke === '#111111'))).toBe(true);
    }
  });

  it('becomes another kind at the same width, with the height that suits it', () => {
    const nucleus = defaultPart('organelle', [50, 30]) as NewDrawnPart & OrganellePart;
    expect(nucleus).toMatchObject({ type: 'organelle', name: 'Nucleus', params: { kind: 'nucleus', widthMm: 22, heightMm: 19 } });
    expect(withOrganelleKind(nucleus, 'mitochondrion')).toMatchObject({ name: 'Mitochondrion', params: { kind: 'mitochondrion', widthMm: 22, heightMm: 9.9 } });
    expect(withOrganelleKind({ ...nucleus, name: 'N' }, 'golgi').name).toBe('N');
  });

  it('is taken hold of anywhere in its box, resized by its sides, counted and stored', () => {
    const ws = project(defaultPart('organelle', [50, 30]));
    const ill = ws.illustrations![0]!;
    expect(partAt(ws, ill, [58, 36])).toBe('part-1');
    expect(partAt(ws, ill, [70, 30])).toBeNull();
    expect((resizePart(ws, 'ill', 'part-1', 2, 0.5).illustrations![0]!.parts[0] as OrganellePart).params).toMatchObject({ widthMm: 44, heightMm: 9.5 });
    expect(describeDrawnParts(ill)).toContain('1 organelle');
    expect(parseWorkspace(JSON.parse(JSON.stringify(ws))).illustrations![0]!.parts[0]).toEqual(ill.parts[0]);
  });
});

describe('a gradient', () => {
  const cloud = (thins?: IonPart['params']['thins']): IonPart['params'] => ({ radiusMm: 0.5, color: '#e07b39', count: 80, spreadMm: [30, 12], seed: 3, ...(thins ? { thins } : {}) });
  const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

  it('is a cloud of ions that thins out toward one side of its area', () => {
    const even = ionPlaces(cloud());
    expect(Math.abs(mean(even.map((p) => p[0])))).toBeLessThan(1.5);
    const right = ionPlaces(cloud('right'));
    expect(right).toHaveLength(80);
    expect(mean(right.map((p) => p[0]))).toBeLessThan(-3);
    expect(mean(ionPlaces(cloud('left')).map((p) => p[0]))).toBeGreaterThan(3);
    expect(mean(ionPlaces(cloud('down')).map((p) => p[1]))).toBeLessThan(-1.2);
    expect(mean(ionPlaces(cloud('up')).map((p) => p[1]))).toBeGreaterThan(1.2);
    // every ion stays in the area, and the same numbers give the same cloud
    for (const side of ['left', 'right', 'up', 'down'] as const) {
      expect(ionPlaces(cloud(side)).every(([x, y]) => Math.abs(x) <= 14.5 + 1e-9 && Math.abs(y) <= 5.5 + 1e-9)).toBe(true);
      expect(ionPlaces(cloud(side))).toEqual(ionPlaces(cloud(side)));
    }
    // about twice as many ions in the dense third as in the thin third
    const third = (from: number, to: number): number => right.filter(([x]) => x >= from && x < to).length;
    expect(third(-14.5, -4.84)).toBeGreaterThan(1.8 * third(4.84, 14.51));
  });

  it('is stored with the cloud, and a cloud without it is as before', () => {
    const part = defaultPart('ions', [50, 30]) as NewDrawnPart & IonPart;
    const ws = project({ ...part, params: { ...part.params, thins: 'down' } });
    expect((parseWorkspace(JSON.parse(JSON.stringify(ws))).illustrations![0]!.parts[0] as IonPart).params.thins).toBe('down');
    const wrong = JSON.parse(JSON.stringify(ws));
    wrong.illustrations[0].parts[0].params.thins = 'inward';
    expect(safeParseWorkspace(wrong).success).toBe(false);
  });

  it('is also a wedge: a filled triangle that is high at one end and comes to a point at the other, dark to pale the same way', () => {
    const wedge = readyShapePart('gradient-wedge', [50, 30]);
    expect(wedge).toMatchObject({ type: 'shape', name: 'Gradient wedge', params: { shape: 'line', closed: true, points: [[-10, -2], [10, 2], [-10, 2]] }, style: { fill: '#475569', fillTo: '#e2e8f0', fillAngleDeg: 0 } });
    const box = partBox(wedge as never);
    [box.x0, box.y0, box.x1, box.y1].forEach((v, i) => expect(v).toBeCloseTo([-10, -2, 10, 2][i], 6));
  });
});
