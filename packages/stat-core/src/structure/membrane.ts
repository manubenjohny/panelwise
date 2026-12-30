/**
 * Finding how a protein sits in a membrane, from its residues alone: the slab that holds the most oily
 * and the fewest charged residues, over all directions, places and thicknesses. Uses no helices, so it
 * works for barrels too.
 *
 * How far to trust it (measured in phase 0)
 * - Direction and center are good starting points: 1.6° from the symmetry axis of a real channel, within
 *   2.2° and 0.3 Å on a made-up barrel.
 * - The THICKNESS IS NOT TO BE TRUSTED. It drifts to either end of the allowed range (24 Å for a band
 *   built 26 Å thick). Draw a membrane of standard thickness instead.
 * - It CANNOT TELL OUTSIDE FROM INSIDE. The normal may point either way; the user decides.
 * - It always gives an answer, also for a protein that never sees a membrane. `rivalScore` close to
 *   `score` means that no direction stands out.
 */

import { cross3, unit3, type Vec3 } from './geometry.js';
import { residueCenter, type StructureModel, type StructureResidue } from './model.js';
import { residueOnScreen, type ScreenAtoms } from './view.js';

const OILY = new Set(['LEU', 'ILE', 'VAL', 'PHE', 'MET', 'ALA', 'TRP', 'CYS']);
const CHARGED = new Set(['ASP', 'GLU', 'LYS', 'ARG']);
/** What a residue adds to the score of a slab that holds it. Nucleotides carry a charge each. */
function weightOf(r: StructureResidue): number {
  return OILY.has(r.name) ? 1 : CHARGED.has(r.name) || r.kind === 'nucleic' ? -2 : -0.3;
}

export interface FindMembraneOptions {
  /** Author chain names to look at. Default: all. */
  chainIds?: readonly string[];
  /** Directions tried before the best are refined. Default 400. */
  directions?: number;
  /** Allowed thickness in Å. Default 24 to 34. */
  thinnest?: number;
  thickest?: number;
}
export interface MembraneSlab {
  /** Unit vector across the membrane, in the file's frame. Which side is outside is not known. */
  normal: Vec3;
  /** A point in the middle plane, in the file's frame. */
  center: Vec3;
  /** Å. Not to be trusted, see above. */
  thickness: number;
  /** Oily residues minus charged and polar ones inside the slab, weighted. */
  score: number;
  /** The best score more than 30° away from `normal`; null when none was tried there. */
  rivalScore: number | null;
  /** Residues inside the slab. */
  residues: number;
}

interface Slab {
  score: number;
  /** Height of the middle plane along the direction. */
  at: number;
  thickness: number;
  count: number;
}
interface Trial extends Slab {
  normal: Vec3;
}

export function findMembrane(model: StructureModel, options: FindMembraneOptions = {}): MembraneSlab {
  const { chainIds, directions = 400, thinnest = 24, thickest = 34 } = options;
  if (!(directions >= 1 && directions <= 100_000)) throw new Error('The number of directions has to be between 1 and 100,000');
  if (!(thinnest > 0 && thickest >= thinnest && thickest - thinnest <= 1000)) throw new Error('The allowed thickness of the membrane is not a range');
  const residues = model.residues.filter((r) => r.chain >= 0 && (!chainIds || chainIds.includes(r.chainId)));
  if (!residues.length) throw new Error('There are no residues to look for a membrane in');

  const n = residues.length;
  const points = residues.map((r) => residueCenter(model, r));
  const weights = residues.map(weightOf);
  const middle = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0) / n) as Vec3;
  const local = points.map((p): Vec3 => [p[0] - middle[0], p[1] - middle[1], p[2] - middle[2]]);
  const thicknesses: number[] = [];
  for (let t = thinnest; t <= thickest + 1e-9; t += 1) thicknesses.push(t);

  const order = local.map((_, i) => i);
  const height = new Float64Array(n);
  /** The best slab across one direction. */
  const look = (normal: Vec3): Trial => {
    for (let i = 0; i < n; i++) height[i] = local[i][0] * normal[0] + local[i][1] * normal[1] + local[i][2] * normal[2];
    order.sort((a, b) => height[a] - height[b] || a - b);
    let best: Slab = { score: -Infinity, at: 0, thickness: thinnest, count: 0 };
    for (const t of thicknesses) {
      let sum = 0;
      let j = 0;
      for (let i = 0; i < n; i++) {
        while (j < n && height[order[j]] <= height[order[i]] + t) sum += weights[order[j++]];
        if (sum > best.score + 1e-9) {
          // the slab can slide a little without gaining or losing a residue: take the middle of that play
          const low = Math.max(i ? height[order[i - 1]] : -Infinity, height[order[j - 1]] - t);
          const high = Math.min(height[order[i]], j < n ? height[order[j]] - t : Infinity);
          best = { score: sum, at: (low + high) / 2 + t / 2, thickness: t, count: j - i };
        }
        sum -= weights[order[i]];
      }
    }
    return { normal, ...best };
  };

  // directions spread evenly over half a sphere, then the six best are refined in ever smaller steps
  const trials: Trial[] = [];
  for (let i = 0; i < directions; i++) {
    const z = (i + 0.5) / directions;
    const a = i * Math.PI * (3 - Math.sqrt(5));
    const s = Math.sqrt(1 - z * z);
    trials.push(look([s * Math.cos(a), s * Math.sin(a), z]));
  }
  trials.sort((a, b) => b.score - a.score);
  let best = trials[0];
  for (const start of trials.slice(0, 6)) {
    let current = start;
    for (const degrees of [6, 3, 1.5, 0.75, 0.4])
      for (let again = 0; again < 6; again++) {
        const base = current.normal;
        const u = unit3(cross3(base, Math.abs(base[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]));
        const v = cross3(base, u);
        const k = Math.tan((degrees * Math.PI) / 180);
        let top = current;
        for (let q = 0; q < 12; q++) {
          const [c, s] = [k * Math.cos((q * Math.PI) / 6), k * Math.sin((q * Math.PI) / 6)];
          const trial = look(unit3([base[0] + u[0] * c + v[0] * s, base[1] + u[1] * c + v[1] * s, base[2] + u[2] * c + v[2] * s]));
          if (trial.score > top.score + 1e-9) top = trial;
        }
        if (top === current) break;
        current = top;
      }
    if (current.score > best.score + 1e-9) best = current;
  }
  const { normal } = best;
  const rival = trials.find((t) => Math.abs(t.normal[0] * normal[0] + t.normal[1] * normal[1] + t.normal[2] * normal[2]) < Math.cos(Math.PI / 6));
  return {
    normal,
    center: [middle[0] + best.at * normal[0], middle[1] + best.at * normal[1], middle[2] + best.at * normal[2]],
    thickness: best.thickness,
    score: best.score,
    rivalScore: rival?.score ?? null,
    residues: best.count,
  };
}

/** For a view that is already upright: the screen height v (Å) of the middle of the membrane, with a slab of the given thickness. */
export function membraneLevel(model: StructureModel, screen: ScreenAtoms, chainIds?: readonly string[], thickness = 30): number {
  const items = model.residues
    .filter((r) => r.chain >= 0 && (!chainIds || chainIds.includes(r.chainId)))
    .map((r) => ({ v: residueOnScreen(screen, r)[1], weight: weightOf(r) }));
  if (!items.length) throw new Error('There are no residues to look for a membrane in');
  let [low, high] = [Infinity, -Infinity];
  for (const it of items) [low, high] = [Math.min(low, it.v), Math.max(high, it.v)];
  const start = Math.floor(low);
  const slab = Math.max(1, Math.round(thickness));
  const bins = new Float64Array(Math.max(slab, Math.ceil(high) - start + 1));
  for (const it of items) bins[Math.floor(it.v - start)] += it.weight;
  let sum = 0;
  for (let i = 0; i < slab; i++) sum += bins[i];
  let [best, at] = [sum, 0];
  for (let i = 1; i + slab <= bins.length; i++) {
    sum += bins[i + slab - 1] - bins[i - 1];
    if (sum > best + 1e-9) [best, at] = [sum, i];
  }
  return start + at + slab / 2;
}
