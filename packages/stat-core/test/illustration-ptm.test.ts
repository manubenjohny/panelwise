/**
 * Modifications on a protein: a phosphate, ubiquitin alone or as a chain, SUMO, acetyl and methyl groups,
 * lipid anchors, glycans. Each is a part of its own that stands on the edge of its host, goes where the host
 * goes, is copied and deleted with it, and can be shown in one state and hidden in another.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addPtm,
  addState,
  buildIllustrationPanelScene,
  canCarryPtm,
  changeDrawnPart,
  createEmptyWorkspace,
  defaultPart,
  duplicatePart,
  duplicateParts,
  findIllustration,
  illustrationInState,
  IllustrationSchema,
  layoutPtm,
  libraryItemFromParts,
  MOST_IN_CHAIN,
  partAt,
  partBox,
  partHidden,
  partInkBox,
  partPageBox,
  PROTEIN_DEFAULTS,
  proteinBand,
  PTM_DEFAULTS,
  PTM_KINDS,
  ptmBox,
  ptmName,
  ptmReach,
  ptmSiteText,
  ptmsOn,
  removePart,
  setStateHidden,
  shownParts,
  sitInMembrane,
  withProteinKind,
  withPtmKind,
  type BioPaint,
  type IllustrationPart,
  type ProteinKind,
  type ProteinPart,
  type PtmKind,
  type PtmPart,
  type SceneNode,
  type SigCurveWorkspace,
} from '../src/index.js';

const FLAT: BioPaint = { look: 'flat', ink: '#111111', paper: '#ffffff' };
const of = (kind: PtmKind, more: Partial<PtmPart['params']> = {}): PtmPart['params'] => ({ kind, sizeMm: PTM_DEFAULTS[kind].sizeMm, ...more });

function page(): SigCurveWorkspace {
  return addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: 'scheme', name: 'Scheme', widthMm: 100, heightMm: 70 });
}
const parts = (ws: SigCurveWorkspace): IllustrationPart[] => findIllustration(ws, 'scheme')!.parts;
const partIn = (ws: SigCurveWorkspace, id: string): IllustrationPart => parts(ws).find((p) => p.id === id)!;
const protein = (ws: SigCurveWorkspace, kind: ProteinKind, at: [number, number]): { workspace: SigCurveWorkspace; partId: string } => {
  const first = defaultPart('protein', at) as ProteinPart;
  return addDrawnPart(ws, 'scheme', withProteinKind({ ...first, name: first.name ?? '' }, kind));
};
/** An oval protein of 14 by 8 mm in the middle of the page. */
const oval = (ws: SigCurveWorkspace): { workspace: SigCurveWorkspace; partId: string } => {
  const made = addDrawnPart(ws, 'scheme', defaultPart('ellipse', [50, 35]));
  return { workspace: changeDrawnPart(made.workspace, 'scheme', made.partId, { params: { widthMm: 14, heightMm: 8 } }), partId: made.partId };
};
const at = (part: IllustrationPart): [number, number] => [part.place.xMm, part.place.yMm];
/** Where a mark points, as a step of one millimeter on the page. */
const points = (part: IllustrationPart): [number, number] => {
  const t = ((part.place.turnDeg ?? 0) * Math.PI) / 180;
  return [Math.sin(t), -Math.cos(t)];
};
const texts = (ws: SigCurveWorkspace): Extract<SceneNode, { kind: 'text' }>[] => {
  const out: Extract<SceneNode, { kind: 'text' }>[] = [];
  const walk = (nodes: readonly SceneNode[]): void => {
    for (const n of nodes) {
      if (n.kind === 'text') out.push(n);
      else if (n.kind === 'group') walk(n.children);
    }
  };
  walk(buildIllustrationPanelScene(ws, 'panel', { kind: 'illustration', illustrationId: 'scheme' }, 100, 70).layers.flatMap((l) => l.nodes));
  return out;
};

describe('the kinds of modification', () => {
  it('are the ones a figure needs, each with a size and a way to draw it', () => {
    expect(PTM_KINDS.map((k) => k.id)).toEqual(['phosphate', 'ubiquitin', 'sumo', 'acetyl', 'methyl', 'other', 'palmitoyl', 'myristoyl', 'prenyl', 'gpi', 'n-glycan', 'o-glycan']);
    for (const k of PTM_KINDS) {
      const layout = layoutPtm(of(k.id), FLAT);
      expect(layout.pieces.length, k.id).toBeGreaterThan(0);
      expect(layout.reachMm, k.id).toBeGreaterThan(1);
      // it grows from its foot away from the protein: nothing of it lies below the foot
      const box = ptmBox(of(k.id));
      expect(box.y1, k.id).toBeLessThanOrEqual(0.3);
      expect(box.y0, k.id).toBeLessThan(-1);
      expect(box.x0, k.id).toBeLessThan(0);
      expect(box.x1, k.id).toBeGreaterThan(0);
    }
  });

  it('write their letters in the lettered marks only', () => {
    const letters = (kind: PtmKind, more: Partial<PtmPart['params']> = {}): string[] => layoutPtm(of(kind, more), FLAT).letters.map((l) => l.text);
    expect(letters('phosphate')).toEqual(['P']);
    expect(letters('ubiquitin')).toEqual(['Ub']);
    expect(letters('sumo')).toEqual(['Su']);
    expect(letters('acetyl')).toEqual(['Ac']);
    expect(letters('methyl')).toEqual(['Me']);
    expect(letters('other')).toEqual([]);
    expect(letters('other', { text: 'Ne' })).toEqual(['Ne']);
    expect(letters('phosphate', { text: 'pS' })).toEqual(['pS']);
    for (const kind of ['palmitoyl', 'myristoyl', 'prenyl', 'gpi', 'n-glycan', 'o-glycan'] as const) expect(letters(kind), kind).toEqual([]);
    // letters fit in their disc: longer ones are written smaller
    const size = (text: string): number => layoutPtm(of('other', { text }), FLAT).letters[0]!.sizePt;
    expect(size('SUMO')).toBeLessThan(size('P'));
  });

  it('draw a chain of ubiquitin as long as it is asked for, up to twelve', () => {
    const discs = (count?: number): number => layoutPtm(of('ubiquitin', count ? { count } : {}), FLAT).letters.length;
    expect(discs()).toBe(1);
    expect(discs(4)).toBe(4);
    expect(discs(40)).toBe(MOST_IN_CHAIN);
    expect(layoutPtm(of('ubiquitin', { count: 4 }), FLAT).reachMm).toBeGreaterThan(3 * layoutPtm(of('ubiquitin'), FLAT).reachMm - 3);
    expect(ptmName(of('ubiquitin'))).toBe('Ubiquitin');
    expect(ptmName(of('ubiquitin', { count: 4 }))).toBe('Poly-ubiquitin');
    expect(ptmName(of('sumo', { count: 3 }))).toBe('Poly-SUMO');
    expect(ptmName(of('methyl', { count: 2 }))).toBe('Dimethyl');
    expect(ptmName(of('methyl', { count: 3 }))).toBe('Trimethyl');
    expect(ptmName(of('palmitoyl'))).toBe('Palmitoyl');
  });

  it('draw a glycan in three forms, each of more sugars than the one before', () => {
    const sugars = (form?: PtmPart['params']['form']): number => layoutPtm(of('n-glycan', form ? { form } : {}), FLAT).pieces.filter((p) => p.fill).length;
    expect(sugars()).toBe(sugars('core'));
    expect(sugars('high-mannose')).toBeGreaterThan(sugars('core'));
    expect(sugars('complex')).toBeGreaterThan(sugars('core'));
    expect(layoutPtm(of('n-glycan', { form: 'complex' }), FLAT).reachMm).toBeGreaterThan(layoutPtm(of('n-glycan'), FLAT).reachMm);
    // a lipid tail is a line, not a filled shape
    expect(layoutPtm(of('palmitoyl'), FLAT).pieces.every((p) => !p.fill)).toBe(true);
    // a GPI anchor has sugars and two tails
    expect(layoutPtm(of('gpi'), FLAT).pieces.filter((p) => p.fill).length).toBeGreaterThanOrEqual(3);
  });

  it('change kind and lose what only the old kind had', () => {
    const chain = { name: 'Poly-ubiquitin', params: of('ubiquitin', { count: 4, site: 'K48', color: '#aa3355' }) };
    const next = withPtmKind(chain, 'phosphate');
    expect(next.name).toBe('Phosphate');
    expect(next.params).toEqual({ kind: 'phosphate', sizeMm: PTM_DEFAULTS.phosphate.sizeMm, site: 'K48' });
    expect(withPtmKind({ ...chain, name: 'Degron mark' }, 'sumo').name).toBe('Degron mark');
  });
});

describe('a modification on a part', () => {
  it('stands on the edge of an oval and points away from it', () => {
    const host = oval(page());
    const made = addPtm(host.workspace, 'scheme', host.partId, 'phosphate');
    const mark = partIn(made.workspace, made.partId) as PtmPart;
    expect(mark.type).toBe('ptm');
    expect(mark.name).toBe('Phosphate');
    expect(mark.attach).toMatchObject({ to: host.partId, anchor: { kind: 'path' } });
    // on the oval: (x/7)^2 + (y/4)^2 = 1
    const [x, y] = [mark.place.xMm - 50, mark.place.yMm - 35];
    expect((x / 7) ** 2 + (y / 4) ** 2).toBeCloseTo(1, 1);
    // away from the middle of the oval
    const [dx, dy] = points(mark);
    expect(dx * x + dy * y).toBeGreaterThan(0.5 * Math.hypot(x, y));
    expect(ptmsOn(findIllustration(made.workspace, 'scheme')!, host.partId).map((p) => p.id)).toEqual([made.partId]);
  });

  it('goes to the place that is pointed at, on any side', () => {
    const host = oval(page());
    for (const near of [[50, 10], [90, 35], [50, 60], [10, 35]] as [number, number][]) {
      const made = addPtm(host.workspace, 'scheme', host.partId, 'ubiquitin', { near });
      const mark = partIn(made.workspace, made.partId);
      const want = [Math.sign(near[0] - 50) * 7, Math.sign(near[1] - 35) * 4];
      expect(mark.place.xMm - 50).toBeCloseTo(want[0]!, 0);
      expect(mark.place.yMm - 35).toBeCloseTo(want[1]!, 0);
      const [dx, dy] = points(mark);
      expect(dx * Math.sign(near[0] - 50) + dy * Math.sign(near[1] - 35)).toBeGreaterThan(0.9);
    }
  });

  it('keeps clear of the marks that are there already', () => {
    let ws = oval(page());
    const ids: string[] = [];
    for (const kind of ['phosphate', 'phosphate', 'ubiquitin', 'acetyl', 'methyl'] as const) {
      const made = addPtm(ws.workspace, 'scheme', ws.partId, kind);
      ws = { workspace: made.workspace, partId: ws.partId };
      ids.push(made.partId);
    }
    // the bodies of the marks, a little way up each from its foot
    const bodies = ids.map((id) => {
      const mark = partIn(ws.workspace, id) as PtmPart;
      const [dx, dy] = points(mark);
      return { x: mark.place.xMm + dx * 0.7 * mark.params.sizeMm, y: mark.place.yMm + dy * 0.7 * mark.params.sizeMm, size: mark.params.sizeMm };
    });
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const [a, b] = [bodies[i]!, bodies[j]!];
        expect(Math.hypot(a.x - b.x, a.y - b.y), `marks ${i} and ${j}`).toBeGreaterThan(0.5 * (a.size + b.size));
      }
    }
  });

  it('puts a sugar outside the cell and a phosphate inside, on a protein in a membrane', () => {
    const start = addDrawnPart(page(), 'scheme', defaultPart('membrane', [10, 35], [90, 35]));
    for (const kind of ['gpcr', 'receptor', 'ligand-channel', 'transporter', 'pump'] as const) {
      const made = protein(start.workspace, kind, [50, 30]);
      const seated = sitInMembrane(made.workspace, 'scheme', made.partId, start.partId);
      const middle = partIn(seated, made.partId).place.yMm + proteinBand({ kind, widthMm: PROTEIN_DEFAULTS[kind].widthMm, heightMm: PROTEIN_DEFAULTS[kind].heightMm })!;
      expect(middle).toBeCloseTo(35, 2);
      const sugar = addPtm(seated, 'scheme', made.partId, 'n-glycan');
      expect(partIn(sugar.workspace, sugar.partId).place.yMm, `${kind}: sugar above the membrane`).toBeLessThan(35 - 2);
      const phosphate = addPtm(sugar.workspace, 'scheme', made.partId, 'phosphate');
      const mark = partIn(phosphate.workspace, phosphate.partId) as PtmPart;
      const [, dy] = points(mark);
      // the whole mark is below the heads of the lipids
      expect(mark.place.yMm + dy * 0.7 * mark.params.sizeMm, `${kind}: phosphate below the membrane`).toBeGreaterThan(35 + 2.2 + 0.4 * mark.params.sizeMm);
    }
  });

  it('stands a lipid anchor of a seven-helix receptor under the membrane, pointing up into it', () => {
    const start = addDrawnPart(page(), 'scheme', defaultPart('membrane', [10, 35], [90, 35]));
    const made = protein(start.workspace, 'gpcr', [50, 35]);
    const seated = sitInMembrane(made.workspace, 'scheme', made.partId, start.partId);
    const lipid = addPtm(seated, 'scheme', made.partId, 'palmitoyl');
    const mark = partIn(lipid.workspace, lipid.partId);
    expect(mark.place.yMm).toBeGreaterThan(35 + 2.2);
    expect(mark.place.yMm).toBeLessThan(35 + 5);
    const [dx, dy] = points(mark);
    expect(dy).toBeLessThan(-0.9);
    expect(Math.abs(dx)).toBeLessThan(0.45);
  });

  it('stands on a line that is not closed, such as a strand of DNA', () => {
    const strand = addDrawnPart(page(), 'scheme', defaultPart('strand', [30, 35], [70, 35]));
    expect(canCarryPtm(partIn(strand.workspace, strand.partId))).toBe(true);
    const made = addPtm(strand.workspace, 'scheme', strand.partId, 'methyl', { near: [50, 20] });
    const mark = partIn(made.workspace, made.partId);
    expect(mark.attach?.anchor.kind).toBe('path');
    expect(mark.place.xMm).toBeCloseTo(50, 0);
    expect(mark.place.yMm).toBeCloseTo(35, 0);
    expect(Math.abs(points(mark)[1])).toBeCloseTo(1, 2);
  });

  it('on a part without an outline stands where it is put, or on the edge of the box', () => {
    const map = addDrawnPart(page(), 'scheme', defaultPart('domains', [50, 35]));
    const host = partIn(map.workspace, map.partId);
    expect(canCarryPtm(host)).toBe(true);
    const box = partBox(host);
    // a point on the part: the mark stands there, upright
    const on = addPtm(map.workspace, 'scheme', map.partId, 'phosphate', { near: [50 + box.x0 + 3, 35] });
    const here = partIn(on.workspace, on.partId);
    expect(here.attach?.anchor.kind).toBe('box');
    expect(here.place.xMm).toBeCloseTo(50 + box.x0 + 3, 2);
    expect(here.place.yMm).toBeCloseTo(35, 2);
    expect(points(here)[1]).toBeCloseTo(-1, 3);
    // a point above it: the top edge of the box
    const above = addPtm(map.workspace, 'scheme', map.partId, 'phosphate', { near: [50, 5] });
    expect(partIn(above.workspace, above.partId).place.yMm).toBeCloseTo(35 + box.y0, 1);
    // no point at all: along the top edge
    const free = addPtm(map.workspace, 'scheme', map.partId, 'phosphate');
    expect(partIn(free.workspace, free.partId).place.yMm).toBeCloseTo(35 + box.y0, 1);
    // it goes with the part
    const moved = changeDrawnPart(on.workspace, 'scheme', map.partId, { place: { ...host.place, xMm: 60 } });
    expect(partIn(moved, on.partId).place.xMm).toBeCloseTo(60 + box.x0 + 3, 2);
  });

  it('is refused on text, a marker, an arrow and another modification', () => {
    const ws = page();
    for (const tool of ['label', 'marker', 'arrow'] as const) {
      const made = addDrawnPart(ws, 'scheme', defaultPart(tool, [30, 30], [50, 30]));
      expect(canCarryPtm(partIn(made.workspace, made.partId)), tool).toBe(false);
      expect(() => addPtm(made.workspace, 'scheme', made.partId, 'phosphate'), tool).toThrow(/modification/);
    }
    const host = oval(ws);
    const first = addPtm(host.workspace, 'scheme', host.partId, 'phosphate');
    expect(() => addPtm(first.workspace, 'scheme', first.partId, 'phosphate')).toThrow(/modification/);
  });

  it('takes a chain, a form, a site and letters when it is added', () => {
    const host = oval(page());
    const chain = addPtm(host.workspace, 'scheme', host.partId, 'ubiquitin', { count: 4, site: ' K48 ' });
    expect((partIn(chain.workspace, chain.partId) as PtmPart).params).toMatchObject({ kind: 'ubiquitin', count: 4, site: 'K48' });
    expect(partIn(chain.workspace, chain.partId).name).toBe('Poly-ubiquitin');
    const sugar = addPtm(host.workspace, 'scheme', host.partId, 'n-glycan', { form: 'complex' });
    expect((partIn(sugar.workspace, sugar.partId) as PtmPart).params.form).toBe('complex');
    const plain = addPtm(host.workspace, 'scheme', host.partId, 'n-glycan', { form: 'core', count: 1 });
    expect((partIn(plain.workspace, plain.partId) as PtmPart).params).toEqual({ kind: 'n-glycan', sizeMm: PTM_DEFAULTS['n-glycan'].sizeMm });
    const own = addPtm(host.workspace, 'scheme', host.partId, 'other', { text: 'Ne' });
    expect((partIn(own.workspace, own.partId) as PtmPart).params.text).toBe('Ne');
  });
});

describe('a modification and its host', () => {
  const marked = (): { ws: SigCurveWorkspace; hostId: string; markId: string } => {
    const host = oval(page());
    const made = addPtm(host.workspace, 'scheme', host.partId, 'phosphate', { near: [50, 10], site: 'S845' });
    return { ws: made.workspace, hostId: host.partId, markId: made.partId };
  };

  it('goes with the host when the host is moved', () => {
    const { ws, hostId, markId } = marked();
    const before = at(partIn(ws, markId));
    const host = partIn(ws, hostId);
    const moved = changeDrawnPart(ws, 'scheme', hostId, { place: { ...host.place, xMm: host.place.xMm + 12, yMm: host.place.yMm - 5 } });
    expect(partIn(moved, markId).place.xMm).toBeCloseTo(before[0] + 12, 2);
    expect(partIn(moved, markId).place.yMm).toBeCloseTo(before[1] - 5, 2);
  });

  it('turns with the host and stays outside it', () => {
    const { ws, hostId, markId } = marked();
    const host = partIn(ws, hostId);
    const turned = changeDrawnPart(ws, 'scheme', hostId, { place: { ...host.place, turnDeg: 90 } });
    const mark = partIn(turned, markId);
    // the top of the oval is now its right side
    expect(mark.place.xMm).toBeCloseTo(54, 0);
    expect(mark.place.yMm).toBeCloseTo(35, 0);
    expect(points(mark)[0]).toBeGreaterThan(0.9);
  });

  it('stays outside a host that is mirrored', () => {
    const start = addDrawnPart(page(), 'scheme', defaultPart('membrane', [10, 35], [90, 35]));
    const made = protein(start.workspace, 'receptor', [50, 35]);
    const mark = addPtm(made.workspace, 'scheme', made.partId, 'phosphate', { near: [70, 42] });
    const host = partIn(mark.workspace, made.partId);
    const outward = (ws: SigCurveWorkspace): number => {
      const m = partIn(ws, mark.partId);
      const [dx] = points(m);
      return dx * Math.sign(m.place.xMm - partIn(ws, made.partId).place.xMm);
    };
    expect(outward(mark.workspace)).toBeGreaterThan(0.5);
    const mirrored = changeDrawnPart(mark.workspace, 'scheme', made.partId, { place: { ...host.place, flipped: true } });
    // the mark is on the other side now, and still points away from the protein
    expect(Math.sign(partIn(mirrored, mark.partId).place.xMm - 50)).toBe(-Math.sign(partIn(mark.workspace, mark.partId).place.xMm - 50));
    expect(outward(mirrored)).toBeGreaterThan(0.5);
  });

  it('keeps its place on the edge when the host is made larger', () => {
    const { ws, hostId, markId } = marked();
    const larger = changeDrawnPart(ws, 'scheme', hostId, { params: { widthMm: 28, heightMm: 16 } });
    const mark = partIn(larger, markId);
    expect(mark.place.yMm).toBeCloseTo(35 - 8, 0);
    expect((mark as PtmPart).params.sizeMm).toBe(PTM_DEFAULTS.phosphate.sizeMm);
  });

  it('slides along the edge when it is dragged, and does not leave it', () => {
    const { ws, markId } = marked();
    const mark = partIn(ws, markId);
    // dragged far to the right of the oval and a little down
    const dragged = changeDrawnPart(ws, 'scheme', markId, { place: { ...mark.place, xMm: 75, yMm: 37 } });
    const now = partIn(dragged, markId);
    expect(now.place.xMm).toBeCloseTo(57, 0);
    expect(now.place.yMm).toBeCloseTo(35.5, 0);
    expect(points(now)[0]).toBeGreaterThan(0.9);
    expect(now.attach?.offsetMm ?? [0, 0]).toEqual([0, 0]);
  });

  it('is found under the pointer by its body, not only by its foot', () => {
    const { ws, markId } = marked();
    const d = findIllustration(ws, 'scheme')!;
    const mark = partIn(ws, markId) as PtmPart;
    const [dx, dy] = points(mark);
    const body: [number, number] = [mark.place.xMm + dx * 0.7 * mark.params.sizeMm, mark.place.yMm + dy * 0.7 * mark.params.sizeMm];
    expect(partAt(ws, d, body)).toBe(markId);
  });

  it('is deleted with its host, and copied with it', () => {
    const { ws, hostId, markId } = marked();
    const second = addPtm(ws, 'scheme', hostId, 'ubiquitin', { count: 3 });
    const copied = duplicatePart(second.workspace, 'scheme', hostId);
    const d = findIllustration(copied.workspace, 'scheme')!;
    const onCopy = ptmsOn(d, copied.partId);
    expect(onCopy.map((p) => p.params.kind)).toEqual(['phosphate', 'ubiquitin']);
    expect(onCopy[0]!.params.site).toBe('S845');
    expect(onCopy[1]!.params.count).toBe(3);
    // each stands on the copy where the original stands on the original
    const shift = [partIn(copied.workspace, copied.partId).place.xMm - partIn(copied.workspace, hostId).place.xMm, partIn(copied.workspace, copied.partId).place.yMm - partIn(copied.workspace, hostId).place.yMm];
    expect(onCopy[0]!.place.xMm - partIn(copied.workspace, markId).place.xMm).toBeCloseTo(shift[0]!, 2);
    expect(onCopy[0]!.place.yMm - partIn(copied.workspace, markId).place.yMm).toBeCloseTo(shift[1]!, 2);
    expect(ptmsOn(d, hostId)).toHaveLength(2);
    // the host goes: its marks go, the copy and its marks stay
    const removed = removePart(copied.workspace, 'scheme', hostId);
    expect(parts(removed).map((p) => p.type).sort()).toEqual(['ptm', 'ptm', 'shape']);
    expect(parts(removed).every((p) => p.id === copied.partId || p.attach?.to === copied.partId)).toBe(true);
    // a mark alone is deleted alone
    const one = removePart(second.workspace, 'scheme', markId);
    expect(parts(one).map((p) => p.type).sort()).toEqual(['ptm', 'shape']);
  });

  it('is shown in one state and hidden in another', () => {
    const { ws, markId } = marked();
    const added = addState(ws, 'scheme', 'Unmodified');
    const hidden = setStateHidden(added.workspace, 'scheme', added.stateId, markId, true);
    const d = findIllustration(hidden, 'scheme')!;
    expect(d.parts.find((p) => p.id === markId)!.hidden ?? false).toBe(false);
    expect(illustrationInState(hidden, d, added.stateId).parts.find((p) => p.id === markId)!.hidden).toBe(true);
    // a state that moves the host takes the mark along
    const there = addState(hidden, 'scheme', 'Moved');
    const host = d.parts.find((p) => p.type === 'shape')!;
    const moved = { ...hidden, illustrations: [{ ...findIllustration(there.workspace, 'scheme')!, states: findIllustration(there.workspace, 'scheme')!.states!.map((s) => (s.id === there.stateId ? { ...s, overrides: [{ partId: host.id, place: { ...host.place, xMm: host.place.xMm + 20 } }] } : s)) }] };
    const shown = illustrationInState(moved, findIllustration(moved, 'scheme')!, there.stateId);
    expect(shown.parts.find((p) => p.id === markId)!.place.xMm).toBeCloseTo(d.parts.find((p) => p.id === markId)!.place.xMm + 20, 2);
  });

  it('is drawn with upright letters and the name of its site, and is kept in a saved project', () => {
    const { ws, hostId, markId } = marked();
    const host = partIn(ws, hostId);
    const turned = changeDrawnPart(ws, 'scheme', hostId, { place: { ...host.place, turnDeg: 140 } });
    const written = texts(turned);
    const letter = written.find((t) => t.text === 'P')!;
    const site = written.find((t) => t.text === 'S845')!;
    expect(letter).toBeDefined();
    expect(site).toBeDefined();
    // text is not turned with the mark
    expect((letter as { rotate?: number }).rotate ?? 0).toBe(0);
    expect(letter.fontWeight).toBe('bold');
    expect(site.fontSizePt).toBe(8);
    // the site is written beyond the far end of the mark
    const mark = partIn(turned, markId);
    const far = (t: { x: number; y: number }): number => Math.hypot(t.x - mark.place.xMm, t.y - mark.place.yMm);
    expect(far(site)).toBeGreaterThan(far(letter));
    const saved = IllustrationSchema.parse(JSON.parse(JSON.stringify(findIllustration(turned, 'scheme'))));
    expect(saved.parts.find((p) => p.id === markId)).toEqual(mark);
    const broken = JSON.parse(JSON.stringify(findIllustration(turned, 'scheme')));
    broken.parts.find((p: { id: string }) => p.id === markId).params.count = 40;
    expect(IllustrationSchema.safeParse(broken).success).toBe(false);
  });
});

// What an outside review of the drawing page found: a mark copied twice, a page that cut the name of a site, and
// a mark left standing when its protein was hidden.
describe('a modification in a selection, in the size of the page, and on a hidden protein', () => {
  const marked = (): { ws: SigCurveWorkspace; hostId: string; markId: string } => {
    const host = oval(page());
    const made = addPtm(host.workspace, 'scheme', host.partId, 'phosphate', { near: [50, 10], site: 'S845' });
    return { ws: made.workspace, hostId: host.partId, markId: made.partId };
  };
  const marks = (ws: SigCurveWorkspace): PtmPart[] => parts(ws).filter((p): p is PtmPart => p.type === 'ptm');

  it('copies a protein that is chosen together with its mark once, whichever was chosen first', () => {
    const { ws, hostId, markId } = marked();
    for (const chosen of [[hostId, markId], [markId, hostId]]) {
      const copied = duplicateParts(ws, 'scheme', chosen);
      const d = findIllustration(copied.workspace, 'scheme')!;
      expect(d.parts.map((p) => p.type)).toEqual(['shape', 'ptm', 'shape', 'ptm']);
      // no mark without a protein, and no two marks at one place
      expect(marks(copied.workspace).every((m) => m.attach !== undefined)).toBe(true);
      expect(new Set(marks(copied.workspace).map((m) => `${m.place.xMm} ${m.place.yMm}`)).size).toBe(2);
      // what comes back is the copy of each chosen part, in the order of the drawing
      const [newHost, newMark] = copied.partIds as [string, string];
      expect(partIn(copied.workspace, newHost)).toMatchObject({ type: 'shape', name: `${partIn(ws, hostId).name} copy` });
      expect(partIn(copied.workspace, newMark)).toMatchObject({ type: 'ptm', attach: { to: newHost }, params: { kind: 'phosphate', site: 'S845' } });
      expect(ptmsOn(d, hostId).map((m) => m.id)).toEqual([markId]);
      expect(ptmsOn(d, newHost).map((m) => m.id)).toEqual([newMark]);
      // the copy is a pair like the first: saved and opened again, moved and deleted together
      expect(IllustrationSchema.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
      const before = at(partIn(copied.workspace, newMark));
      const moved = changeDrawnPart(copied.workspace, 'scheme', newHost, { place: { ...partIn(copied.workspace, newHost).place, xMm: partIn(copied.workspace, newHost).place.xMm + 10 } });
      expect(at(partIn(moved, newMark))[0]).toBeCloseTo(before[0] + 10, 2);
      expect(at(partIn(moved, markId))).toEqual(at(partIn(ws, markId)));
      expect(parts(removePart(copied.workspace, 'scheme', newHost)).map((p) => p.id)).toEqual([hostId, markId]);
    }
  });

  it('copies two proteins with several marks, one of them hidden, each mark once', () => {
    const first = marked();
    const again = addPtm(first.ws, 'scheme', first.hostId, 'ubiquitin', { count: 3, near: [50, 60] });
    const hid = changeDrawnPart(again.workspace, 'scheme', again.partId, { hidden: true });
    const other = addDrawnPart(hid, 'scheme', defaultPart('rect', [20, 20]));
    const third = addPtm(other.workspace, 'scheme', other.partId, 'sumo');
    const all = parts(third.workspace).map((p) => p.id);
    const copied = duplicateParts(third.workspace, 'scheme', all);
    const d = findIllustration(copied.workspace, 'scheme')!;
    expect(d.parts).toHaveLength(10);
    expect(copied.partIds).toHaveLength(5);
    const copyOf = new Map(all.map((id, i) => [id, copied.partIds[i]!]));
    expect(ptmsOn(d, copyOf.get(first.hostId)!).map((m) => [m.params.kind, m.hidden ?? false])).toEqual([['phosphate', false], ['ubiquitin', true]]);
    expect(ptmsOn(d, copyOf.get(other.partId)!).map((m) => m.params.kind)).toEqual(['sumo']);
    expect(marks(copied.workspace).filter((m) => !m.attach)).toHaveLength(0);
    // every copy has an id of its own, and the next part gets a new one
    expect(new Set(d.parts.map((p) => p.id)).size).toBe(10);
    expect(d.parts.some((p) => p.id === `part-${d.nextPart}`)).toBe(false);
  });

  it('still copies a protein alone with its marks, and a mark alone without a protein', () => {
    const { ws, hostId, markId } = marked();
    const host = duplicateParts(ws, 'scheme', [hostId]);
    expect(parts(host.workspace).map((p) => p.type)).toEqual(['shape', 'ptm', 'shape', 'ptm']);
    expect(host.partIds).toEqual([duplicatePart(ws, 'scheme', hostId).partId]);
    const mark = duplicateParts(ws, 'scheme', [markId]);
    expect(parts(mark.workspace)).toHaveLength(3);
    expect(partIn(mark.workspace, mark.partIds[0]!)).toMatchObject({ type: 'ptm', name: `${partIn(ws, markId).name} copy` });
    expect(partIn(mark.workspace, mark.partIds[0]!).attach).toBeUndefined();
    expect(() => duplicateParts(ws, 'scheme', [hostId, 'part-99'])).toThrow();
  });

  it('keeps a protein in its membrane when both are copied, and takes it out when it is copied alone', () => {
    const membrane = addDrawnPart(page(), 'scheme', defaultPart('membrane', [50, 35]));
    const receptor = protein(membrane.workspace, 'gpcr', [50, 35]);
    const seated = sitInMembrane(receptor.workspace, 'scheme', receptor.partId, membrane.partId);
    const sugar = addPtm(seated, 'scheme', receptor.partId, 'n-glycan');
    const both = duplicateParts(sugar.workspace, 'scheme', [receptor.partId, membrane.partId]);
    const [newMembrane, newReceptor] = both.partIds as [string, string];
    expect(partIn(both.workspace, newMembrane).type).toBe('membrane');
    expect(partIn(both.workspace, newReceptor)).toMatchObject({ type: 'protein', attach: { to: newMembrane } });
    expect(ptmsOn(findIllustration(both.workspace, 'scheme')!, newReceptor)).toHaveLength(1);
    // as far from the copy of the membrane as the first is from the first membrane
    const gap = (ws: SigCurveWorkspace, a: string, b: string): number => partIn(ws, a).place.yMm - partIn(ws, b).place.yMm;
    expect(gap(both.workspace, newReceptor, newMembrane)).toBeCloseTo(gap(sugar.workspace, receptor.partId, membrane.partId), 3);
    const alone = duplicateParts(sugar.workspace, 'scheme', [receptor.partId]);
    expect(partIn(alone.workspace, alone.partIds[0]!).attach).toBeUndefined();
  });

  it('measures a mark together with the name of its site, wherever the mark points', () => {
    const sites: [[number, number], PtmKind, string][] = [
      [[50, 10], 'phosphate', 'S845'],
      [[50, 60], 'phosphate', 'S845'],
      [[90, 35], 'phosphate', 'S845'],
      [[10, 35], 'phosphate', 'S845'],
      [[80, 12], 'ubiquitin', 'K48'],
      [[22, 58], 'n-glycan', 'N297'],
      [[70, 60], 'other', 'A made-up long name of a site'],
    ];
    for (const [near, kind, site] of sites) {
      const host = oval(page());
      const made = addPtm(host.workspace, 'scheme', host.partId, kind, { near, site });
      const mark = partIn(made.workspace, made.partId) as PtmPart;
      const where = ptmSiteText(mark)!;
      // the name is drawn where the measure says it is, in every look
      for (const look of ['flat', 'line', 'soft'] as const) expect(layoutPtm(mark.params, { ...FLAT, look }).reachMm, kind).toBe(ptmReach(mark.params));
      const drawn = texts(made.workspace).find((t) => t.text === site)!;
      expect([drawn.x, drawn.y]).toEqual([Math.round(where.at[0] * 1000) / 1000, Math.round(where.at[1] * 1000) / 1000]);
      // the box of what is drawn holds the whole name; the box for dragging does not
      const [ink, plain] = [partInkBox(mark), partPageBox(mark)];
      expect(ink.x0).toBeLessThanOrEqual(where.at[0] - where.widthMm / 2 + 1e-9);
      expect(ink.x1).toBeGreaterThanOrEqual(where.at[0] + where.widthMm / 2 - 1e-9);
      expect(ink.y0).toBeLessThanOrEqual(where.at[1] - where.heightMm / 2 + 1e-9);
      expect(ink.y1).toBeGreaterThanOrEqual(where.at[1] + where.heightMm / 2 - 1e-9);
      expect(ink.x0 <= plain.x0 && ink.y0 <= plain.y0 && ink.x1 >= plain.x1 && ink.y1 >= plain.y1).toBe(true);
      expect((ink.x1 - ink.x0) * (ink.y1 - ink.y0), `${kind} ${near}`).toBeGreaterThan((plain.x1 - plain.x0) * (plain.y1 - plain.y0));
      // without a site the two are the same
      const bare = { ...mark, params: { ...mark.params, site: '  ' } } as PtmPart;
      expect(ptmSiteText(bare)).toBeNull();
      expect(partInkBox(bare)).toEqual(partPageBox(bare));
    }
  });

  it('measures a shadow, a glow, the ends of an arrow and the name of an ion with their part', () => {
    const shape = addDrawnPart(page(), 'scheme', defaultPart('rect', [50, 35]));
    const plain = partPageBox(partIn(shape.workspace, shape.partId));
    expect(partInkBox(partIn(shape.workspace, shape.partId))).toEqual(plain);
    const glowing = changeDrawnPart(shape.workspace, 'scheme', shape.partId, { style: { glow: { sizeMm: 2, color: '#ffcc00', strength: 0.6 } } });
    expect(partInkBox(partIn(glowing, shape.partId))).toEqual({ x0: plain.x0 - 2, y0: plain.y0 - 2, x1: plain.x1 + 2, y1: plain.y1 + 2 });
    const shaded = changeDrawnPart(shape.workspace, 'scheme', shape.partId, { style: { shadow: { dxMm: 1.5, dyMm: 1, blurMm: 0.5, color: '#000000', strength: 0.3 } } });
    expect(partInkBox(partIn(shaded, shape.partId))).toEqual({ x0: plain.x0, y0: plain.y0, x1: plain.x1 + 2, y1: plain.y1 + 1.5 });
    const arrow = addDrawnPart(page(), 'scheme', defaultPart('arrow', [20, 20], [40, 20]));
    const [line, head] = [partPageBox(partIn(arrow.workspace, arrow.partId)), partInkBox(partIn(arrow.workspace, arrow.partId))];
    expect(head.y1 - head.y0).toBeGreaterThan(line.y1 - line.y0 + 1);
    const ion = addDrawnPart(page(), 'scheme', defaultPart('ion', [30, 30]));
    const named = changeDrawnPart(ion.workspace, 'scheme', ion.partId, { params: { label: 'A made-up ion' } });
    expect(partInkBox(partIn(named, ion.partId)).x1).toBeGreaterThan(partPageBox(partIn(named, ion.partId)).x1 + 5);
  });

  it('gives a library item room for the name of a site at its edge', () => {
    const { ws } = marked();
    const { item } = libraryItemFromParts(ws, 'scheme', undefined, { name: 'A made-up item', now: '2026-01-01T00:00:00Z' });
    const mark = item.parts.find((p): p is PtmPart => p.type === 'ptm')!;
    const where = ptmSiteText(mark)!;
    // the name stands above the oval: a whole millimeter of the page lies above it (places are kept to a thousandth)
    expect(where.at[1] - where.heightMm / 2).toBeGreaterThanOrEqual(1 - 1e-3);
    expect(where.at[0] - where.widthMm / 2).toBeGreaterThanOrEqual(1 - 1e-3);
    expect(where.at[0] + where.widthMm / 2).toBeLessThanOrEqual(item.widthMm - 1 + 1e-3);
  });

  it('is out of sight with its protein, and back with it as it was', () => {
    const { ws, hostId, markId } = marked();
    const second = addPtm(ws, 'scheme', hostId, 'sumo', { near: [50, 60] });
    const own = changeDrawnPart(second.workspace, 'scheme', second.partId, { hidden: true });
    const body = (w: SigCurveWorkspace): [number, number] => {
      const mark = partIn(w, markId) as PtmPart;
      const [dx, dy] = points(mark);
      return [mark.place.xMm + dx * 0.7 * mark.params.sizeMm, mark.place.yMm + dy * 0.7 * mark.params.sizeMm];
    };
    expect(texts(own).map((t) => t.text).sort()).toEqual(['P', 'S845']);
    expect(partAt(own, findIllustration(own, 'scheme')!, body(own))).toBe(markId);

    const gone = changeDrawnPart(own, 'scheme', hostId, { hidden: true });
    const d = findIllustration(gone, 'scheme')!;
    // the mark keeps its own setting: it is the protein that hides it
    expect(partIn(gone, markId).hidden).toBeUndefined();
    expect(partHidden(d, partIn(gone, markId))).toBe(true);
    expect(shownParts(d).every((s) => s.hidden)).toBe(true);
    expect(texts(gone)).toEqual([]);
    expect(partAt(gone, d, body(gone))).toBeNull();

    const back = changeDrawnPart(gone, 'scheme', hostId, { hidden: false });
    const again = findIllustration(back, 'scheme')!;
    expect(shownParts(again).map((s) => [s.part.id, s.hidden])).toEqual([[hostId, false], [markId, false], [second.partId, true]]);
    expect(partHidden(again, partIn(back, markId))).toBe(false);
    expect(partHidden(again, partIn(back, second.partId))).toBe(true);
    expect(texts(back).map((t) => t.text).sort()).toEqual(['P', 'S845']);
  });

  it('is hidden in the state that hides its protein, and only there', () => {
    const { ws, hostId, markId } = marked();
    const added = addState(ws, 'scheme', 'Without the protein');
    const hidden = setStateHidden(added.workspace, 'scheme', added.stateId, hostId, true);
    const stored = findIllustration(hidden, 'scheme')!;
    const shownIn = (stateId?: string) => shownParts(illustrationInState(hidden, stored, stateId)).filter((s) => !s.hidden).map((s) => s.part.id);
    expect(shownIn()).toEqual([hostId, markId]);
    expect(shownIn(added.stateId)).toEqual([]);
    const drawn = (stateId?: string): number => {
      const scene = buildIllustrationPanelScene(hidden, 'panel', { kind: 'illustration', illustrationId: 'scheme', ...(stateId ? { stateId } : {}) }, 100, 70);
      return JSON.stringify(scene.layers).split('"S845"').length - 1;
    };
    expect(drawn()).toBe(1);
    expect(drawn(added.stateId)).toBe(0);
  });
});
