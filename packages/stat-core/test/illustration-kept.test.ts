/**
 * What the editor keeps can be opened again, and what sits somewhere stays there: a text is never longer than a
 * saved project holds, a protein shape stays seated in its membrane when its size changes, a drawing is not
 * scaled down to nothing, and the sugar of an antibody goes to its stem.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addPtm,
  addState,
  changeDrawnPart,
  createEmptyWorkspace,
  defaultPart,
  editInState,
  findIllustration,
  ILLUSTRATION_TEXT_LIMITS,
  illustrationInState,
  IllustrationSchema,
  nearestOnLine,
  pageToPart,
  partLine,
  partTextProblem,
  partToPage,
  proteinBand,
  resizePart,
  scaleIllustration,
  settleAttachments,
  sitInMembrane,
  unsavableDrawing,
  withProteinKind,
  withTextsThatFit,
  type Illustration,
  type IllustrationPart,
  type PartTool,
  type ProteinKind,
  type ProteinPart,
  type SigCurveWorkspace,
} from '../src/index.js';

const ID = 'scheme';
const empty = (page = { widthMm: 100, heightMm: 70 }): SigCurveWorkspace => addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: ID, name: 'Scheme', ...page });
const drawing = (ws: SigCurveWorkspace): Illustration => findIllustration(ws, ID)!;
const partIn = (ws: SigCurveWorkspace, id: string): IllustrationPart => drawing(ws).parts.find((p) => p.id === id)!;
const add = (ws: SigCurveWorkspace, tool: PartTool, at: [number, number], to?: [number, number]) => addDrawnPart(ws, ID, defaultPart(tool, at, to));
const protein = (ws: SigCurveWorkspace, kind: ProteinKind, at: [number, number]) => {
  const first = defaultPart('protein', at) as ProteinPart;
  return addDrawnPart(ws, ID, withProteinKind({ ...first, name: first.name ?? '' }, kind));
};
const x = (n: number): string => 'x'.repeat(n);
/** A drawing as a file gives it back. */
const reopened = (ws: SigCurveWorkspace): Illustration => JSON.parse(JSON.stringify(drawing(ws))) as Illustration;
const withParts = (ws: SigCurveWorkspace, change: (p: IllustrationPart) => IllustrationPart): SigCurveWorkspace => ({ ...ws, illustrations: ws.illustrations!.map((d) => ({ ...d, parts: d.parts.map(change) })) });

describe('a text that a saved project cannot hold is not taken', () => {
  it('has one list of lengths, which the check of a saved project goes by', () => {
    expect(ILLUSTRATION_TEXT_LIMITS).toEqual({ labelText: 2000, ionLabel: 200, ptmLetters: 12, ptmSite: 40 });
  });

  it('keeps a label of 1,999 and of 2,000 characters, and refuses one of 2,001 in words', () => {
    const made = add(empty(), 'label', [40, 20]);
    for (const n of [1999, 2000]) {
      const next = changeDrawnPart(made.workspace, ID, made.partId, { params: { text: x(n) } });
      expect((partIn(next, made.partId).params as { text: string }).text).toHaveLength(n);
      expect(unsavableDrawing(drawing(next))).toBeNull();
      expect(IllustrationSchema.safeParse(reopened(next)).success).toBe(true);
    }
    expect(() => changeDrawnPart(made.workspace, ID, made.partId, { params: { text: x(2001) } })).toThrow('This text has 2,001 characters, and at most 2,000 can be kept. Shorten it, or split it into two labels.');
  });

  it('keeps a name of 199 and of 200 characters beside an ion, and refuses one of 201', () => {
    const made = add(empty(), 'ion', [40, 20]);
    for (const n of [199, 200]) {
      const next = changeDrawnPart(made.workspace, ID, made.partId, { params: { label: x(n) } });
      expect((partIn(next, made.partId).params as { label: string }).label).toHaveLength(n);
      expect(IllustrationSchema.safeParse(reopened(next)).success).toBe(true);
    }
    expect(() => changeDrawnPart(made.workspace, ID, made.partId, { params: { label: x(201) } })).toThrow('The name beside the ion has 201 characters, and at most 200 can be kept. Shorten it, or write it as a label.');
  });

  it('refuses a site name and letters of a modification that are too long', () => {
    const host = protein(empty(), 'receptor', [40, 30]);
    const mark = addPtm(host.workspace, ID, host.partId, 'phosphate');
    expect(partIn(changeDrawnPart(mark.workspace, ID, mark.partId, { params: { site: x(40), text: x(12) } }), mark.partId).params).toMatchObject({ site: x(40), text: x(12) });
    expect(() => changeDrawnPart(mark.workspace, ID, mark.partId, { params: { site: x(41) } })).toThrow('The name of the site has 41 characters, and at most 40 can be kept.');
    expect(() => changeDrawnPart(mark.workspace, ID, mark.partId, { params: { text: x(13) } })).toThrow('The letters of the mark have');
  });

  it('refuses it as the text of one state too, and tells which part of a drawing holds one', () => {
    const made = add(empty(), 'label', [40, 20]);
    const state = addState(made.workspace, ID);
    expect(() => editInState(state.workspace, ID, state.stateId, (w) => changeDrawnPart(w, ID, made.partId, { params: { text: x(2001) } }), { own: true })).toThrow('2,001 characters');
    const own = editInState(state.workspace, ID, state.stateId, (w) => changeDrawnPart(w, ID, made.partId, { params: { text: x(2000) } }), { own: true });
    expect(unsavableDrawing(drawing(own))).toBeNull();
    // a drawing that holds one all the same, as an older file may
    const base = drawing(own);
    const held: Illustration = { ...base, states: base.states!.map((s) => ({ ...s, overrides: s.overrides.map((o) => ({ ...o, params: { text: x(2001) } })) })) };
    expect(unsavableDrawing(held)).toBe('Label: this text has 2,001 characters, and at most 2,000 can be kept. Shorten it, or split it into two labels.');
    const long = withParts(made.workspace, (p) => (p.id === made.partId ? ({ ...p, params: { ...p.params, text: x(2500) } } as IllustrationPart) : p));
    expect(unsavableDrawing(drawing(long))).toBe('Label: this text has 2,500 characters, and at most 2,000 can be kept. Shorten it, or split it into two labels.');
    expect(partTextProblem(partIn(long, made.partId))).toContain('2,500 characters');
    // such a label can still be moved, and shortened
    const moved = changeDrawnPart(long, ID, made.partId, { place: { xMm: 30, yMm: 30 } });
    expect(partIn(moved, made.partId).place).toMatchObject({ xMm: 30, yMm: 30 });
    expect(unsavableDrawing(drawing(changeDrawnPart(long, ID, made.partId, { params: { text: x(2000) } })))).toBeNull();
  });

  it('cuts the texts of a part to what can be kept, and says what it cut', () => {
    const made = add(empty(), 'label', [40, 20]);
    const part = { ...partIn(made.workspace, made.partId), params: { text: 'a' + x(2400) } } as IllustrationPart;
    const fitted = withTextsThatFit(part)!;
    expect((fitted.part.params as { text: string }).text).toBe('a' + x(1999));
    expect(fitted.cut).toEqual([{ what: 'text', had: 2401, most: 2000 }]);
    expect(withTextsThatFit(partIn(made.workspace, made.partId))).toBeNull();
  });
});

/** Where the membrane crosses a protein shape, on the page. */
const band = (part: IllustrationPart): [number, number] => partToPage(part.place, [0, proteinBand((part as ProteinPart).params) ?? 0]);
/** How far a point of the page is from the middle line of a membrane. */
const off = (ws: SigCurveWorkspace, membraneId: string, point: readonly [number, number]): number => {
  const m = partIn(ws, membraneId);
  return nearestOnLine(partLine(m)!, pageToPart(m.place, point))!.distance;
};
const IN_MEMBRANE = ['gpcr', 'receptor', 'ligand-channel', 'transporter', 'pump'] as const;
const heightOf = (ws: SigCurveWorkspace, id: string): number => (partIn(ws, id) as ProteinPart).params.heightMm;
const taller = (ws: SigCurveWorkspace, id: string, by: number): SigCurveWorkspace => changeDrawnPart(ws, ID, id, { params: { heightMm: Math.round(heightOf(ws, id) * by * 1000) / 1000 } });

describe('a protein shape that sits in a membrane stays seated', () => {
  const sheet = (): { ws: SigCurveWorkspace; membraneId: string } => {
    const made = add(empty(), 'membrane', [10, 35], [90, 35]);
    return { ws: made.workspace, membraneId: made.partId };
  };

  it('when its height is changed in the side panel, on either side of the membrane', () => {
    const { ws, membraneId } = sheet();
    for (const kind of IN_MEMBRANE) {
      for (const otherSide of [false, true]) {
        const made = protein(ws, kind, [40, 20]);
        const seated = sitInMembrane(made.workspace, ID, made.partId, membraneId, { otherSide });
        expect(band(partIn(seated, made.partId))[1], `${kind} seated`).toBeCloseTo(35, 2);
        for (const by of [2, 0.5, 1.37]) {
          const next = partIn(taller(seated, made.partId, by), made.partId);
          expect(band(next)[1], `${kind} × ${by}${otherSide ? ', turned over' : ''}`).toBeCloseTo(35, 2);
          expect(next.place.xMm, kind).toBeCloseTo(partIn(seated, made.partId).place.xMm, 2);
          expect(next.attach?.to).toBe(membraneId);
        }
        // its width alone moves nothing
        const wider = changeDrawnPart(seated, ID, made.partId, { params: { widthMm: 30 } });
        expect(partIn(wider, made.partId).place).toEqual(partIn(seated, made.partId).place);
      }
    }
  });

  it('and keeps the distance it was given by hand', () => {
    const { ws, membraneId } = sheet();
    const made = protein(ws, 'receptor', [40, 20]);
    const seated = sitInMembrane(made.workspace, ID, made.partId, membraneId);
    const at = partIn(seated, made.partId).place;
    const lifted = changeDrawnPart(seated, ID, made.partId, { place: { ...at, yMm: at.yMm - 3 } });
    expect(band(partIn(lifted, made.partId))[1]).toBeCloseTo(32, 2);
    expect(band(partIn(taller(lifted, made.partId, 2), made.partId))[1]).toBeCloseTo(32, 2);
  });

  it('on a membrane that is curved, turned and mirrored', () => {
    for (const flipped of [false, true]) {
      const first = defaultPart('membrane', [50, 35]);
      const curved = addDrawnPart(empty(), ID, { ...first, place: { xMm: 50, yMm: 35, turnDeg: 25, ...(flipped ? { flipped } : {}) }, params: { ...first.params, points: [[-36, 8], [-12, -5], [14, 6], [36, -7]] } } as typeof first);
      for (const kind of ['receptor', 'pump'] as const) {
        for (const otherSide of [false, true]) {
          const made = protein(curved.workspace, kind, [62, 30]);
          const seated = sitInMembrane(made.workspace, ID, made.partId, curved.partId, { otherSide });
          expect(off(seated, curved.partId, band(partIn(seated, made.partId))), `${kind} seated`).toBeLessThan(0.02);
          const next = taller(seated, made.partId, 1.8);
          expect(off(next, curved.partId, band(partIn(next, made.partId))), `${kind} taller${flipped ? ', mirrored' : ''}${otherSide ? ', turned over' : ''}`).toBeLessThan(0.02);
          // it did not slide along the membrane either
          const [a, b] = [band(partIn(seated, made.partId)), band(partIn(next, made.partId))];
          expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.02);
        }
      }
    }
  });

  it('when a handle makes it taller: what the handle moved along the membrane is kept', () => {
    const { ws, membraneId } = sheet();
    const made = protein(ws, 'ligand-channel', [40, 20]);
    const seated = sitInMembrane(made.workspace, ID, made.partId, membraneId);
    const at = partIn(seated, made.partId).place;
    // the upper handle pulled up: the middle of the shape goes up by half of what was added
    const pulled = resizePart(seated, ID, made.partId, 1, 2, { ...at, yMm: at.yMm - heightOf(seated, made.partId) / 2 });
    expect(heightOf(pulled, made.partId)).toBeCloseTo(2 * heightOf(seated, made.partId), 3);
    expect(band(partIn(pulled, made.partId))[1]).toBeCloseTo(35, 2);
    expect(partIn(pulled, made.partId).place.xMm).toBeCloseTo(at.xMm, 2);
    // a corner handle that also moved the middle sideways
    const corner = resizePart(seated, ID, made.partId, 1.5, 2, { ...at, xMm: at.xMm + 4, yMm: at.yMm - 6 });
    expect(band(partIn(corner, made.partId))[1]).toBeCloseTo(35, 2);
    expect(partIn(corner, made.partId).place.xMm).toBeCloseTo(at.xMm + 4, 2);
    // wider only: the place the handle gave is taken as it is
    const wide = resizePart(seated, ID, made.partId, 2, 1, { ...at, xMm: at.xMm + 5 });
    expect(partIn(wide, made.partId).place).toMatchObject({ xMm: at.xMm + 5, yMm: at.yMm });
  });

  it('when it becomes another kind; a kind that lives in solution stays where the shape was', () => {
    const { ws, membraneId } = sheet();
    const made = protein(ws, 'receptor', [40, 20]);
    const seated = sitInMembrane(made.workspace, ID, made.partId, membraneId);
    const as = (kind: ProteinKind): SigCurveWorkspace => {
      const next = withProteinKind(partIn(seated, made.partId) as ProteinPart, kind);
      return changeDrawnPart(seated, ID, made.partId, { name: next.name, params: { ...next.params, form: undefined, color: undefined } });
    };
    for (const kind of ['pump', 'ligand-channel', 'gpcr'] as const) expect(band(partIn(as(kind), made.partId))[1], kind).toBeCloseTo(35, 2);
    const soluble = partIn(as('igg'), made.partId);
    expect(soluble.place).toEqual(partIn(seated, made.partId).place);
    expect(soluble.attach?.to).toBe(membraneId);
    // and back into the membrane from there: the membrane crosses the new shape where the middle of the old one was
    const back = withProteinKind(soluble as ProteinPart, 'pump');
    const again = changeDrawnPart(as('igg'), ID, made.partId, { name: back.name, params: { ...back.params, form: undefined, color: undefined } });
    expect(band(partIn(again, made.partId))[1]).toBeCloseTo(soluble.place.yMm, 2);
  });

  it('with its modifications, which stay on its edge', () => {
    const { ws, membraneId } = sheet();
    const made = protein(ws, 'receptor', [40, 20]);
    const seated = sitInMembrane(made.workspace, ID, made.partId, membraneId);
    const marked = addPtm(addPtm(seated, ID, made.partId, 'phosphate').workspace, ID, made.partId, 'n-glycan').workspace;
    const next = taller(marked, made.partId, 2);
    const host = partIn(next, made.partId);
    const marks = drawing(next).parts.filter((p) => p.type === 'ptm');
    expect(marks).toHaveLength(2);
    // the edge is read anew at each size and evened out, so where it turns sharply (a receptor has a pocket at its top) a mark
    // is on it to less than a tenth of a mm: well under the width of the line of the shape
    for (const mark of marks) expect(nearestOnLine(partLine(host)!, pageToPart(host.place, [mark.place.xMm, mark.place.yMm]))!.distance, mark.name).toBeLessThan(0.1);
  });

  it('in a state that gives it a height of its own, while the drawing itself keeps its seat', () => {
    const { ws, membraneId } = sheet();
    const made = protein(ws, 'receptor', [40, 20]);
    const seated = sitInMembrane(made.workspace, ID, made.partId, membraneId);
    const state = addState(seated, ID);
    const own = editInState(state.workspace, ID, state.stateId, (w) => taller(w, made.partId, 2), { own: true });
    const shownIn = (w: SigCurveWorkspace): IllustrationPart => illustrationInState(w, drawing(w), state.stateId).parts.find((p) => p.id === made.partId)!;
    // the drawing itself is as it was
    expect(partIn(own, made.partId)).toEqual(partIn(seated, made.partId));
    expect((shownIn(own) as ProteinPart).params.heightMm).toBeCloseTo(2 * heightOf(seated, made.partId), 3);
    expect(band(shownIn(own))[1]).toBeCloseTo(35, 2);
    // the membrane moves: both follow
    const m = partIn(own, membraneId);
    const moved = changeDrawnPart(own, ID, membraneId, { place: { ...m.place, yMm: m.place.yMm + 6 } });
    expect(band(partIn(moved, made.partId))[1]).toBeCloseTo(41, 2);
    expect(band(shownIn(moved))[1]).toBeCloseTo(41, 2);
    // the drawing itself gets another height: both are seated
    const other = taller(own, made.partId, 1.5);
    expect(band(partIn(other, made.partId))[1]).toBeCloseTo(35, 2);
    expect(band(shownIn(other))[1]).toBeCloseTo(35, 2);
    // something else is changed while the state is shown: the seat of the drawing itself is not touched
    const label = add(own, 'label', [20, 60]);
    const edited = editInState(label.workspace, ID, state.stateId, (w) => changeDrawnPart(w, ID, label.partId, { place: { xMm: 25, yMm: 62 } }));
    expect(partIn(edited, made.partId).attach!.offsetMm![1]).toBeCloseTo(partIn(seated, made.partId).attach!.offsetMm![1], 5);
    expect(band(partIn(edited, made.partId))[1]).toBeCloseTo(35, 2);
    expect(band(shownIn(edited))[1]).toBeCloseTo(35, 2);
    // the height of the state changed again, in the state
    const again = editInState(edited, ID, state.stateId, (w) => taller(w, made.partId, 0.7));
    expect(band(partIn(again, made.partId))[1]).toBeCloseTo(35, 2);
    expect(band(shownIn(again))[1]).toBeCloseTo(35, 2);
    expect(heightOf(again, made.partId)).toBeCloseTo(heightOf(seated, made.partId), 3);
  });

  it('and is where it was when the project is opened again', () => {
    const { ws, membraneId } = sheet();
    const made = protein(ws, 'pump', [40, 20]);
    const tall = taller(sitInMembrane(made.workspace, ID, made.partId, membraneId), made.partId, 2);
    const again = IllustrationSchema.parse(reopened(tall));
    expect(again).toEqual(drawing(tall));
    expect(settleAttachments(tall, again).parts.map((p) => p.place)).toEqual(drawing(tall).parts.map((p) => p.place));
  });
});

describe('a drawing is not scaled down to nothing', () => {
  it('refuses a scale that makes the page smaller than 1 mm, and tells the smallest that works', () => {
    const made = add(empty({ widthMm: 80, heightMm: 60 }), 'marker', [40, 30]);
    const once = scaleIllustration(made.workspace, ID, 0.1);
    expect(drawing(once)).toMatchObject({ widthMm: 8, heightMm: 6 });
    expect(partIn(once, made.partId).params).toMatchObject({ sizeMm: 0.16 });
    expect(() => scaleIllustration(once, ID, 0.1)).toThrow('At this scale the page would be smaller than 1 mm. The smallest scale for this drawing is 16.7%.');
    const least = scaleIllustration(once, ID, 0.167);
    expect(drawing(least).heightMm).toBeGreaterThanOrEqual(1);
    expect(IllustrationSchema.safeParse(reopened(least)).success).toBe(true);
    // three times 2%: the second is refused already
    const small = scaleIllustration(made.workspace, ID, 0.02);
    expect(drawing(small)).toMatchObject({ widthMm: 1.6, heightMm: 1.2 });
    expect(() => scaleIllustration(small, ID, 0.02)).toThrow('The smallest scale for this drawing is 83.4%.');
    // a page that is 1 mm high cannot get smaller
    const flat = scaleIllustration(made.workspace, ID, 1 / 60);
    expect(drawing(flat).heightMm).toBe(1);
    expect(() => scaleIllustration(flat, ID, 0.9)).toThrow('At this scale the page would be smaller than 1 mm. This drawing cannot be made smaller.');
    expect(drawing(scaleIllustration(flat, ID, 3)).heightMm).toBe(3);
  });

  it('refuses a scale at which a part would get a size of zero', () => {
    const made = add(empty({ widthMm: 1000, heightMm: 800 }), 'marker', [400, 300]);
    const tiny = changeDrawnPart(made.workspace, ID, made.partId, { params: { sizeMm: 0.004 } });
    let told = '';
    try {
      scaleIllustration(tiny, ID, 0.1);
    } catch (err) {
      told = (err as Error).message;
    }
    expect(told).toMatch(/^At this scale Marker would be too small to keep\. The smallest scale for this drawing is 12\.[5-6]%\.$/);
    const least = Number(/is ([\d.]+)%/.exec(told)![1]) / 100;
    const done = scaleIllustration(tiny, ID, least);
    expect((partIn(done, made.partId).params as { sizeMm: number }).sizeMm).toBeGreaterThan(0);
    expect(IllustrationSchema.safeParse(reopened(done)).success).toBe(true);
    // making it larger is never held back
    expect((partIn(scaleIllustration(tiny, ID, 50), made.partId).params as { sizeMm: number }).sizeMm).toBeCloseTo(0.2, 3);
  });

  it('tells which part it is when a state holds a size that would get lost', () => {
    const made = add(empty({ widthMm: 1000, heightMm: 800 }), 'marker', [400, 300]);
    const state = addState(made.workspace, ID);
    const own = editInState(state.workspace, ID, state.stateId, (w) => changeDrawnPart(w, ID, made.partId, { params: { sizeMm: 0.004 } }), { own: true });
    expect(unsavableDrawing(drawing(own))).toBeNull();
    // the size of the drawing itself is large enough, the one of the state is not: the whole is checked before it is kept
    const scaled = editInState(own, ID, undefined, (w) => scaleIllustration(w, ID, 0.1));
    expect(unsavableDrawing(drawing(scaled))).toBe('Marker would be too small to keep: a size has to be above zero.');
  });
});

describe('the sugar of an antibody', () => {
  /** Where a mark stands on its host, in the measures of the host. */
  const footOn = (ws: SigCurveWorkspace, hostId: string, markId: string): [number, number] => {
    const [host, mark] = [partIn(ws, hostId), partIn(ws, markId)];
    return pageToPart(host.place, [mark.place.xMm, mark.place.yMm]);
  };

  it('goes to the upper part of the stem, below the hinge, and the second one to the other side', () => {
    const host = protein(empty(), 'igg', [50, 35]);
    const params = (partIn(host.workspace, host.partId) as ProteinPart).params;
    const [hw, hh] = [params.widthMm / 2, params.heightMm / 2];
    const first = addPtm(host.workspace, ID, host.partId, 'n-glycan');
    const a = footOn(first.workspace, host.partId, first.partId);
    // on the edge of the stem, which is about a quarter of the width from the middle, in the upper half of the stem
    expect(Math.abs(a[0]) / hw).toBeGreaterThan(0.2);
    expect(Math.abs(a[0]) / hw).toBeLessThan(0.35);
    expect(a[1] / hh).toBeGreaterThan(0.08);
    expect(a[1] / hh).toBeLessThan(0.45);
    const second = addPtm(first.workspace, ID, host.partId, 'n-glycan');
    const b = footOn(second.workspace, host.partId, second.partId);
    expect(Math.sign(b[0])).toBe(-Math.sign(a[0]));
    expect(Math.abs(b[0]) / hw).toBeLessThan(0.35);
    expect(b[1] / hh).toBeGreaterThan(0.08);
    expect(b[1] / hh).toBeLessThan(0.45);
  });

  it('also on an antibody that is larger, turned and mirrored', () => {
    const host = protein(empty(), 'igg', [50, 35]);
    const params = (partIn(host.workspace, host.partId) as ProteinPart).params;
    const large = changeDrawnPart(host.workspace, ID, host.partId, { place: { xMm: 50, yMm: 35, turnDeg: 140, flipped: true }, params: { widthMm: params.widthMm * 2, heightMm: params.heightMm * 2 } });
    const mark = addPtm(large, ID, host.partId, 'n-glycan');
    const at = footOn(mark.workspace, host.partId, mark.partId);
    expect(Math.abs(at[0]) / params.widthMm).toBeGreaterThan(0.2);
    expect(Math.abs(at[0]) / params.widthMm).toBeLessThan(0.35);
    expect(at[1] / params.heightMm).toBeGreaterThan(0.08);
    expect(at[1] / params.heightMm).toBeLessThan(0.45);
  });

  it('goes where it is put when a place is asked for, and leaves the other marks and shapes as they were', () => {
    const host = protein(empty(), 'igg', [50, 35]);
    const params = (partIn(host.workspace, host.partId) as ProteinPart).params;
    // at the tip of an arm, when the user clicks there
    const asked = addPtm(host.workspace, ID, host.partId, 'n-glycan', { near: [50 + params.widthMm / 2, 35 - params.heightMm / 2] });
    expect(footOn(asked.workspace, host.partId, asked.partId)[1]).toBeLessThan(-0.5 * (params.heightMm / 2));
    // a phosphate is not a sugar of the stem
    const phosphate = addPtm(host.workspace, ID, host.partId, 'phosphate');
    expect(Math.abs(footOn(phosphate.workspace, host.partId, phosphate.partId)[0])).toBeGreaterThan(0.6 * (params.widthMm / 2));
    // and a Fab has no stem
    const fab = protein(empty(), 'fab', [50, 35]);
    expect(addPtm(fab.workspace, ID, fab.partId, 'n-glycan').partId).toBeTruthy();
  });
});
