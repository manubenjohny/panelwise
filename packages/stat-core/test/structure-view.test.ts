/** Orienting, turning, projecting to the page, and the search for the membrane. */
import { describe, expect, it } from 'vitest';
import {
  atomPosition, combineMoves, depthShare, distance3, dot3, findMembrane, foldFromGeometry, fromPage, isTurn, longHelixDirection, membraneLevel, moveStructure, movePoint,
  orientView, pageFrame, principalAxes, projectPoint, projectStructure, residueOnScreen, screenBounds, toPage, turnAbout, turnView, undoMove, unit3, type Vec3,
} from '../src/structure/index.js';
import { barrel, complex, helixBundle, idealHelix, modelOf, seeded } from './support/made-up-structures.js';

const helix = modelOf(idealHelix(30));
const degreesBetween = (a: Vec3, b: Vec3): number => (Math.acos(Math.min(1, Math.abs(dot3(a, b)))) * 180) / Math.PI;

describe('view', () => {
  it('lays the longest side across, or stands it upright', () => {
    const size = (upright: boolean): [number, number] => {
      const b = screenBounds(helix, projectStructure(helix, orientView(helix, { upright })))!;
      return [b.u1 - b.u0, b.v1 - b.v0];
    };
    const [wide, low] = size(false);
    const [narrow, tall] = size(true);
    expect(wide).toBeGreaterThan(40);
    expect(low).toBeLessThan(8);
    expect(tall).toBeCloseTo(wide, 9);
    expect(narrow).toBeCloseTo(low, 9);
  });

  it('never mirrors and keeps every distance, whatever the options', () => {
    for (const o of [{}, { upright: true }, { flip: true }, { spin: 30, tilt: -50, roll: 12 }, { up: [1, 2, 3] as Vec3 }, { up: principalAxes(helix).axes[1] }]) {
      const view = orientView(helix, o);
      expect(isTurn(view.turn, 1e-12)).toBe(true);
      const s = projectStructure(helix, view);
      expect(Math.hypot(s.u[0] - s.u[50], s.v[0] - s.v[50], s.w[0] - s.w[50])).toBeCloseTo(distance3(atomPosition(helix, 0), atomPosition(helix, 50)), 9);
    }
  });

  it('a given direction points up on the screen, where v grows downward', () => {
    const up: Vec3 = unit3([0.2, -0.7, 0.4]);
    const view = orientView(helix, { up });
    const { center } = principalAxes(helix);
    expect(projectPoint(view, center).every((v) => Math.abs(v) < 1e-9)).toBe(true);
    const p = projectPoint(view, [center[0] + up[0], center[1] + up[1], center[2] + up[2]]);
    expect(p[0]).toBeCloseTo(0, 9);
    expect(p[1]).toBeCloseTo(-1, 9);
    expect(p[2]).toBeCloseTo(0, 9);
  });

  it('turns about the middle: a quarter turn about the vertical brings the right side to the back', () => {
    const view = orientView(helix);
    const a = projectStructure(helix, view);
    const b = projectStructure(helix, turnView(view, turnAbout([0, 1, 0], 90).turn));
    for (const i of [0, 40, 100]) {
      expect(b.w[i]).toBeCloseTo(-a.u[i], 9);
      expect(b.u[i]).toBeCloseTo(a.w[i], 9);
      expect(b.v[i]).toBeCloseTo(a.v[i], 9);
    }
  });

  it('puts Å on the page in mm and back', () => {
    const s = projectStructure(helix, orientView(helix));
    const b = screenBounds(helix, s)!;
    const frame = pageFrame(0.5, 40, 30, b);
    const [x0, y0] = toPage(frame, b.u0, b.v0);
    const [x1, y1] = toPage(frame, b.u1, b.v1);
    expect((x0 + x1) / 2).toBeCloseTo(40, 9);
    expect((y0 + y1) / 2).toBeCloseTo(30, 9);
    expect(x1 - x0).toBeCloseTo((b.u1 - b.u0) / 2, 9);
    const back = fromPage(frame, ...toPage(frame, 3, -7));
    expect(back[0]).toBeCloseTo(3, 9);
    expect(back[1]).toBeCloseTo(-7, 9);
    expect([depthShare(b, b.w0), depthShare(b, b.w1)]).toEqual([0, 1]);
    expect(() => pageFrame(0, 0, 0, b)).toThrow('above zero');
  });

  it('ligands count in the box only when asked for', () => {
    const m = modelOf(complex());
    const s = projectStructure(m, orientView(m));
    const ion = m.residues[m.heteroStart];
    expect(screenBounds(m, s, (r) => r === ion)).toMatchObject({ u0: s.u[ion.atomStart], u1: s.u[ion.atomStart] });
    expect(screenBounds(m, s, () => false)).toBeNull();
    expect(residueOnScreen(s, ion)[0]).toBeCloseTo(s.u[ion.atomStart], 12);
  });

  it('moves can be undone and put together', () => {
    const [a, b] = [turnAbout([1, 1, 0], 33, [4, 5, 6]), turnAbout([0, 1, 5], -110)];
    const p: Vec3 = [3, -2, 8];
    expect(distance3(movePoint(combineMoves(a, b), p), movePoint(a, movePoint(b, p)))).toBeLessThan(1e-12);
    expect(distance3(movePoint(undoMove(a), movePoint(a, p)), p)).toBeLessThan(1e-12);
  });

  it('long helices give the direction of a bundle, and none of a barrel', () => {
    const m = modelOf(helixBundle(24));
    expect(degreesBetween(longHelixDirection(m, foldFromGeometry(m))!, [0, 0, 1])).toBeLessThan(3);
    const b = modelOf(barrel());
    expect(longHelixDirection(b, foldFromGeometry(b))).toBeNull();
  });
});

describe('membrane search', () => {
  it('finds the axis and the middle of a barrel, wherever it lies', () => {
    const m = modelOf(barrel());
    const rnd = seeded(11);
    for (let k = 0; k < 3; k++) {
      const move = combineMoves({ turn: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], shift: [90 * rnd(), -50 * rnd(), 30] }, turnAbout([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], 20 + 300 * rnd()));
      const slab = findMembrane(moveStructure(m, move));
      const axis = move.turn.map((r) => r[2]) as Vec3;
      expect(degreesBetween(slab.normal, axis)).toBeLessThan(5);
      // the band is built around z = 0
      expect(Math.abs(movePoint(undoMove(move), slab.center)[2])).toBeLessThan(3);
      expect(slab.score).toBeGreaterThan(slab.rivalScore! * 1.2);
    }
  });

  it('gives the same answer twice, and the level on the screen fits it', () => {
    const m = modelOf(barrel());
    const slab = findMembrane(m);
    expect(findMembrane(m)).toEqual(slab);
    const view = orientView(m, { up: slab.normal });
    expect(Math.abs(membraneLevel(m, projectStructure(m, view)) - projectPoint(view, slab.center)[1])).toBeLessThan(4);
  });

  it('says so when there is nothing to search', () => {
    expect(() => findMembrane(modelOf(barrel()), { chainIds: ['Q'] })).toThrow('no residues');
  });
});
