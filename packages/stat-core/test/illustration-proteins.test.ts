/**
 * Ready protein shapes: a receptor of seven helices, a single-pass receptor, a channel opened by a ligand, a
 * transporter, a pump, an antibody, a Fab, a nanobody, a fluorescent protein. Each is drawn from its kind, its
 * size and its color; nothing is read from a file.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  BARREL_COLORS,
  buildIllustrationPanelScene,
  changeDrawnPart,
  createEmptyWorkspace,
  defaultPart,
  duplicatePart,
  findIllustration,
  IllustrationSchema,
  layoutProtein,
  lineLoop,
  partBox,
  partLine,
  POCKET_BY_CHOICE,
  PROTEIN_DEFAULTS,
  PROTEIN_GROUPS,
  PROTEIN_KINDS,
  proteinBand,
  proteinHole,
  proteinOutline,
  resizePart,
  sitInMembrane,
  withProteinKind,
  type BioPaint,
  type BioPiece,
  type ProteinKind,
  type ProteinPart,
  type SceneNode,
  type SigCurveWorkspace,
} from '../src/index.js';

const FLAT: BioPaint = { look: 'flat', ink: '#111111', paper: '#ffffff' };
const usual = (kind: ProteinKind, more: Partial<ProteinPart['params']> = {}): ProteinPart['params'] => ({ kind, widthMm: PROTEIN_DEFAULTS[kind].widthMm, heightMm: PROTEIN_DEFAULTS[kind].heightMm, ...more });

/** How far the pieces reach, with half the width of their lines. */
function reach(pieces: readonly BioPiece[]): { x0: number; y0: number; x1: number; y1: number } {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const piece of pieces) {
    const half = (piece.widthMm ?? 0) / 2;
    for (const c of piece.commands) {
      if (c.op === 'Z') continue;
      [b.x0, b.y0, b.x1, b.y1] = [Math.min(b.x0, c.x - half), Math.min(b.y0, c.y - half), Math.max(b.x1, c.x + half), Math.max(b.y1, c.y + half)];
    }
  }
  return b;
}

/** A drawing with a sheet of membrane across it. */
function page(): { ws: SigCurveWorkspace; membraneId: string } {
  const empty = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: 'scheme', name: 'Scheme', widthMm: 100, heightMm: 70 });
  const made = addDrawnPart(empty, 'scheme', defaultPart('membrane', [10, 35], [90, 35]));
  return { ws: made.workspace, membraneId: made.partId };
}
const put = (ws: SigCurveWorkspace, kind: ProteinKind, at: [number, number]): { workspace: SigCurveWorkspace; partId: string } => {
  const first = defaultPart('protein', at) as ProteinPart;
  return addDrawnPart(ws, 'scheme', withProteinKind({ ...first, name: first.name ?? '' }, kind));
};
const partIn = (ws: SigCurveWorkspace, id: string) => findIllustration(ws, 'scheme')!.parts.find((p) => p.id === id)!;

describe('the ready protein shapes', () => {
  it('are twenty-six kinds in four groups, each with a name and a usual size', () => {
    expect(PROTEIN_KINDS.map((k) => k.id)).toEqual([
      'gpcr', 'g-protein', 'receptor', 'ligand-channel', 'transporter', 'pump', 'igg', 'fab', 'nanobody', 'barrel',
      'ion-channel', 'voltage-channel', 'rtk', 'kinase', 'kinase-complex', 'phosphatase', 'enzyme', 'gtpase', 'transcription-factor', 'scaffold',
      'e2', 'e3-ring', 'e3-hect', 'crl', 'proteasome', 'protease',
    ]);
    for (const k of PROTEIN_KINDS) {
      expect(k.name.length).toBeGreaterThan(2);
      expect(PROTEIN_DEFAULTS[k.id].widthMm).toBeGreaterThan(1);
      expect(PROTEIN_DEFAULTS[k.id].color).toMatch(/^#[0-9a-f]{6}$/);
      expect(PROTEIN_GROUPS.map((g) => g.id)).toContain(k.group);
    }
    expect(PROTEIN_GROUPS.map((g) => PROTEIN_KINDS.filter((k) => k.group === g.id).length)).toEqual([8, 8, 6, 4]);
    // the channels, in the membrane, shut or open
    for (const id of ['ion-channel', 'voltage-channel'] as const) {
      expect(PROTEIN_KINDS.find((k) => k.id === id)!.forms!.map((f) => f.id)).toEqual(['closed', 'open']);
      expect(proteinBand(usual(id))).toBe(0);
    }
    expect(proteinBand(usual('rtk'))).toBe(2.5);
    expect(proteinBand(usual('kinase'))).toBeNull();
    expect(PROTEIN_KINDS.find((k) => k.id === 'transporter')!.forms!.map((f) => f.id)).toEqual(['outward', 'inward']);
    expect(PROTEIN_KINDS.find((k) => k.id === 'ligand-channel')!.forms!.map((f) => f.id)).toEqual(['closed', 'open']);
  });

  it('have a hole that is empty, or of a color of its own: a pore, a cavity, a pocket', () => {
    const fills = (params: ProteinPart['params'], paint: BioPaint = FLAT): string[] => layoutProtein(params, paint).map((p) => p.fill ?? '');
    expect(PROTEIN_KINDS.filter((k) => k.hole).map((k) => `${k.id}: ${k.hole}`)).toEqual([
      'gpcr: pocket', 'receptor: pocket', 'ligand-channel: pore', 'transporter: cavity', 'ion-channel: pore', 'voltage-channel: pore', 'rtk: pocket', 'kinase: pocket', 'kinase-complex: pocket', 'phosphatase: pocket', 'enzyme: pocket', 'gtpase: pocket',
    ]);
    for (const k of PROTEIN_KINDS.filter((s) => s.hole)) {
      const params = usual(k.id, POCKET_BY_CHOICE.includes(k.id) ? { pocket: true } : {});
      expect(proteinHole(params), k.id).toBe(k.hole);
      // empty: the paper; with a color: that color, and the protein itself as it was
      expect(fills(params), k.id).toContain('#ffffff');
      const colored = fills({ ...params, holeColor: '#f2c14e' });
      expect(colored, k.id).toContain('#f2c14e');
      expect(colored.filter((f) => f !== '#f2c14e'), k.id).toEqual(fills(params).filter((f) => f !== '#ffffff'));
      // outlines only: the hole is the paper like everything else
      expect(fills({ ...params, holeColor: '#f2c14e' }, { ...FLAT, look: 'line' }), k.id).not.toContain('#f2c14e');
    }
    // a kind without a hole takes no color for one
    expect(proteinHole(usual('pump'))).toBeNull();
    expect(fills(usual('pump', { holeColor: '#f2c14e' }))).not.toContain('#f2c14e');
    // the two receptors were drawn without a pocket before there was one, and still are when none is asked for
    expect(POCKET_BY_CHOICE).toEqual(['gpcr', 'receptor']);
    for (const id of POCKET_BY_CHOICE) {
      expect(proteinHole(usual(id))).toBeNull();
      expect(layoutProtein(usual(id, { holeColor: '#f2c14e' }), FLAT)).toEqual(layoutProtein(usual(id), FLAT));
      expect(layoutProtein(usual(id, { pocket: true }), FLAT)).not.toEqual(layoutProtein(usual(id), FLAT));
    }
    // a new one has the pocket; its settings are stored and read back
    expect((defaultPart('protein', [0, 0]) as ProteinPart).params.pocket).toBe(true);
    const first = defaultPart('protein', [0, 0]) as ProteinPart;
    expect(withProteinKind({ ...first, name: 'x' }, 'receptor').params.pocket).toBe(true);
    expect(withProteinKind({ ...first, name: 'x', params: { ...first.params, holeColor: '#f2c14e' } }, 'ion-channel').params).toEqual({ kind: 'ion-channel', widthMm: 10, heightMm: 11.6 });
    const made = put(page().ws, 'ion-channel', [50, 35]);
    const colored = changeDrawnPart(made.workspace, 'scheme', made.partId, { params: { holeColor: '#cfe8f7', form: 'open' } as never });
    expect(IllustrationSchema.parse(JSON.parse(JSON.stringify(findIllustration(colored, 'scheme')))).parts.find((p) => p.id === made.partId)).toMatchObject({ params: { kind: 'ion-channel', holeColor: '#cfe8f7', form: 'open' } });
  });

  it('stay inside their box, in every form, with a pocket too, and in both looks', () => {
    for (const k of PROTEIN_KINDS) {
      for (const form of [undefined, ...(k.forms ?? []).map((f) => f.id), 'pocket' as const]) {
        if (form === 'pocket' && !POCKET_BY_CHOICE.includes(k.id)) continue;
        for (const look of ['flat', 'line'] as const) {
          const pieces = layoutProtein(usual(k.id, form === 'pocket' ? { pocket: true } : form ? { form } : {}), { ...FLAT, look });
          expect(pieces.length, `${k.id} has pieces`).toBeGreaterThan(0);
          const b = reach(pieces);
          const [w, h] = [PROTEIN_DEFAULTS[k.id].widthMm / 2, PROTEIN_DEFAULTS[k.id].heightMm / 2];
          expect(b.x0, `${k.id} left`).toBeGreaterThanOrEqual(-w - 0.05);
          expect(b.x1, `${k.id} right`).toBeLessThanOrEqual(w + 0.05);
          expect(b.y0, `${k.id} top`).toBeGreaterThanOrEqual(-h - 0.05);
          expect(b.y1, `${k.id} bottom`).toBeLessThanOrEqual(h + 0.05);
          // and it fills its box: no shape is a small thing in a large frame
          expect(b.x1 - b.x0, `${k.id} wide`).toBeGreaterThan(1.5 * w);
          expect(b.y1 - b.y0, `${k.id} tall`).toBeGreaterThan(1.5 * h);
        }
      }
    }
  });

  it('are drawn larger when the box is larger, and in the color that is asked for', () => {
    const small = reach(layoutProtein(usual('igg'), FLAT));
    const large = reach(layoutProtein({ ...usual('igg'), widthMm: 28, heightMm: 27.2 }, FLAT));
    expect(large.x1 - large.x0).toBeCloseTo(2 * (small.x1 - small.x0), 1);
    expect(large.y1 - large.y0).toBeCloseTo(2 * (small.y1 - small.y0), 1);
    const fills = (color?: string): string[] => layoutProtein(usual('barrel', color ? { color } : {}), FLAT).map((p) => p.fill ?? '');
    expect(fills()).toContain(PROTEIN_DEFAULTS.barrel.color);
    expect(fills('#3366cc')).toContain('#3366cc');
    expect(fills('#3366cc')).not.toContain(PROTEIN_DEFAULTS.barrel.color);
    expect(BARREL_COLORS.map((c) => c.name)).toEqual(['Green', 'Cyan', 'Yellow', 'Red', 'Blue']);
    expect(BARREL_COLORS[0]!.color).toBe(PROTEIN_DEFAULTS.barrel.color);
  });

  it('show a transporter open to one side and a channel shut or open', () => {
    const drawn = (kind: ProteinKind, form?: ProteinPart['params']['form']): string => JSON.stringify(layoutProtein(usual(kind, form ? { form } : {}), FLAT));
    expect(drawn('transporter')).toBe(drawn('transporter', 'outward'));
    expect(drawn('transporter', 'inward')).not.toBe(drawn('transporter'));
    expect(drawn('ligand-channel')).toBe(drawn('ligand-channel', 'closed'));
    expect(drawn('ligand-channel', 'open')).not.toBe(drawn('ligand-channel'));
    // the two forms are one protein seen twice: the same box, the same pieces
    expect(JSON.parse(drawn('transporter', 'inward'))).toHaveLength(JSON.parse(drawn('transporter')).length);
    // a form means nothing to a kind that has none
    expect(drawn('igg', 'open')).toBe(drawn('igg'));
  });

  it('have an outline that is one closed loop, clockwise, about the whole shape', () => {
    for (const k of PROTEIN_KINDS) {
      const line = proteinOutline(usual(k.id));
      expect(line.closed, k.id).toBe(true);
      const loop = lineLoop(line);
      expect(loop.length, `${k.id} has an outline`).toBeGreaterThan(8);
      let area = 0;
      for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) area += (loop[j]![0] * loop[i]![1] - loop[i]![0] * loop[j]![1]) / 2;
      // clockwise as it is seen, with y down the page
      expect(area, `${k.id} runs clockwise`).toBeGreaterThan(0);
      const [w, h] = [PROTEIN_DEFAULTS[k.id].widthMm, PROTEIN_DEFAULTS[k.id].heightMm];
      expect(area).toBeGreaterThan(0.12 * w * h);
      expect(area).toBeLessThan(w * h);
    }
    // the same settings give the same outline, and it is not worked out twice
    expect(proteinOutline(usual('pump'))).toBe(proteinOutline(usual('pump')));
  });

  it('know where the membrane crosses the kinds that live in one', () => {
    for (const kind of ['gpcr', 'receptor', 'ligand-channel', 'transporter', 'pump'] as const) expect(proteinBand(usual(kind)), kind).not.toBeNull();
    for (const kind of ['g-protein', 'igg', 'fab', 'nanobody', 'barrel'] as const) expect(proteinBand(usual(kind)), kind).toBeNull();
    // twice as tall, twice as far from the middle
    expect(proteinBand({ ...usual('receptor'), heightMm: 2 * PROTEIN_DEFAULTS.receptor.heightMm })).toBeCloseTo(2 * proteinBand(usual('receptor'))!, 3);
  });

  it('change kind with the usual size of the new kind, and keep a name the user gave', () => {
    const first = { name: 'Seven-helix receptor', params: usual('gpcr', { color: '#aa3355' }) };
    const pump = withProteinKind(first, 'pump');
    expect(pump.name).toBe('Pump');
    expect(pump.params).toEqual(usual('pump'));
    expect(withProteinKind({ ...first, name: 'My receptor' }, 'igg').name).toBe('My receptor');
    expect(withProteinKind(first, 'gpcr')).toBe(first);
  });
});

describe('a protein shape on a drawing', () => {
  it('is a part with a box, an outline, and a name of its kind', () => {
    const { ws } = page();
    const made = put(ws, 'igg', [50, 15]);
    const part = partIn(made.workspace, made.partId);
    expect(part.type).toBe('protein');
    expect(part.name).toBe('Antibody (IgG)');
    const box = partBox(part);
    expect(box.x1 - box.x0).toBeCloseTo(PROTEIN_DEFAULTS.igg.widthMm, 3);
    expect(box.y1 - box.y0).toBeCloseTo(PROTEIN_DEFAULTS.igg.heightMm, 3);
    expect(partLine(part)?.closed).toBe(true);
    // the tool without a choice gives the first kind
    expect((defaultPart('protein', [5, 5]) as ProteinPart).params.kind).toBe('gpcr');
  });

  it('is drawn on the page where it stands, in its color, on top of what is under it', () => {
    const { ws } = page();
    const made = put(ws, 'barrel', [50, 15]);
    const scene = buildIllustrationPanelScene(made.workspace, 'panel', { kind: 'illustration', illustrationId: 'scheme' }, 100, 70);
    const paths: Extract<SceneNode, { kind: 'path' }>[] = [];
    const walk = (nodes: readonly SceneNode[]): void => {
      for (const n of nodes) {
        if (n.kind === 'path') paths.push(n);
        else if (n.kind === 'group') walk(n.children);
      }
    };
    walk(scene.layers.flatMap((l) => l.nodes));
    const body = paths.filter((p) => p.fill === PROTEIN_DEFAULTS.barrel.color);
    expect(body.length).toBeGreaterThan(0);
    const xs = body.flatMap((p) => p.commands.flatMap((c) => (c.op === 'Z' ? [] : [c.x])));
    const ys = body.flatMap((p) => p.commands.flatMap((c) => (c.op === 'Z' ? [] : [c.y])));
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(50, 0);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(15, 0);
  });

  it('stands in a membrane with its band on the middle of the membrane, and rides it', () => {
    const { ws, membraneId } = page();
    for (const kind of ['gpcr', 'receptor', 'ligand-channel', 'transporter', 'pump'] as const) {
      const made = put(ws, kind, [40, 20]);
      const seated = sitInMembrane(made.workspace, 'scheme', made.partId, membraneId);
      const part = partIn(seated, made.partId);
      expect(part.attach?.to).toBe(membraneId);
      // the membrane runs along y = 35: the middle of the part is the band above it
      expect(part.place.yMm, kind).toBeCloseTo(35 - proteinBand(usual(kind))!, 2);
      // the membrane moves, and the protein goes with it
      const membrane = partIn(seated, membraneId);
      const moved = changeDrawnPart(seated, 'scheme', membraneId, { place: { ...membrane.place, yMm: membrane.place.yMm + 6 } });
      expect(partIn(moved, made.partId).place.yMm, kind).toBeCloseTo(41 - proteinBand(usual(kind))!, 2);
    }
    // a shape in solution has no band: it sits with its middle on the membrane when it is asked to
    const antibody = put(ws, 'igg', [40, 20]);
    expect(partIn(sitInMembrane(antibody.workspace, 'scheme', antibody.partId, membraneId), antibody.partId).place.yMm).toBeCloseTo(35, 2);
  });

  it('is resized, copied and kept in a saved project like any part', () => {
    const { ws } = page();
    const made = put(ws, 'transporter', [50, 15]);
    const formed = changeDrawnPart(made.workspace, 'scheme', made.partId, { params: { form: 'inward', color: '#778899' } });
    const larger = resizePart(formed, 'scheme', made.partId, 2, 1.5);
    const part = partIn(larger, made.partId) as ProteinPart;
    expect(part.params.widthMm).toBeCloseTo(2 * PROTEIN_DEFAULTS.transporter.widthMm, 3);
    expect(part.params.heightMm).toBeCloseTo(1.5 * PROTEIN_DEFAULTS.transporter.heightMm, 3);
    expect(part.params.form).toBe('inward');
    const copied = duplicatePart(larger, 'scheme', made.partId);
    expect((partIn(copied.workspace, copied.partId) as ProteinPart).params).toEqual(part.params);
    const saved = IllustrationSchema.parse(JSON.parse(JSON.stringify(findIllustration(copied.workspace, 'scheme'))));
    expect(saved.parts.filter((p) => p.type === 'protein')).toHaveLength(2);
    // a kind or a form that does not exist is not read
    const broken = JSON.parse(JSON.stringify(findIllustration(copied.workspace, 'scheme')));
    broken.parts.find((p: { type: string }) => p.type === 'protein').params.kind = 'ribosome';
    expect(IllustrationSchema.safeParse(broken).success).toBe(false);
  });
});
