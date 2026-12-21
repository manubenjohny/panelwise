/**
 * Chemical structure panels: a 2-D structure (worked out with RDKit when it was read) drawn
 * in the figure's own style. The proportions follow the ACS 1996 document settings scaled to
 * the figure's text size: at 8 pt labels the bond is 4.06 mm long, lines are 0.48 pt, wedges
 * 1.6 pt wide, the second line of a double bond sits 18% of a bond length away.
 *
 * Like text, a structure has a size of its own: its bond length (`bondLengthMm`, standard by
 * default). The panel is a frame: a larger one leaves space around the structure, a smaller one
 * draws it smaller (`moleculeBondLengthMm` tells how long the bonds came out).
 */
import type { MoleculeAtom, MoleculeBond, MoleculePanelContent, MoleculeStructure } from '../schema/types.js';
import { DEFAULT_TYPOGRAPHY, type TypographySpec } from './layout.js';
import {
  PT_TO_MM,
  createEmptySceneDocument,
  getOrCreateLayer,
  type SceneDocument,
  type SceneNode,
  type PathCommand,
} from './types.js';
import { pushAll } from '../math/spread-safe.js';

/** ACS 1996: 14.4 pt bonds for 10 pt labels. */
const ACS_BOND_PER_FONT = 1.44;
const ACS_LINE_PER_FONT = 0.06;
const ACS_WEDGE_PER_FONT = 0.2;
const ACS_HASH_SPACING_PER_FONT = 0.25;
const ACS_MARGIN_PER_FONT = 0.16;
const BOND_SPACING = 0.18;
const PAD_MM = 0.5;
const CAPTION_GAP_MM = 1.2;

/** Helvetica / Arial advance widths (1/1000 em) for the characters structure labels use. */
const WIDTHS: Record<string, number> = {
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833,
  N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833,
  n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556,
  '+': 584, '−': 584, '-': 333, '•': 350, '*': 389, ' ': 278, '(': 333, ')': 333,
};
const CAP_HEIGHT_EM = 0.718;

/** Width of `text` in em (Helvetica / Arial metrics). */
export function helveticaWidthEm(text: string, bold = false): number {
  let w = 0;
  for (const ch of text) w += WIDTHS[ch] ?? 556;
  return (w / 1000) * (bold ? 1.06 : 1);
}

/** Print-friendly element colours (used only when the panel asks for coloured atoms). */
const ELEMENT_COLOURS: Record<string, string> = {
  N: '#2B5CC9',
  O: '#D12A2A',
  S: '#A87B00',
  P: '#D97000',
  F: '#2E8B2E',
  Cl: '#2E8B2E',
  Br: '#9A3B1B',
  I: '#7B2CBF',
  B: '#B05A4A',
  Se: '#A87B00',
};

export interface MoleculeStyle {
  fontPt: number;
  /** mm */
  lineWidth: number;
  wedgeWidth: number;
  hashSpacing: number;
  margin: number;
  /** Bond length (mm) at the natural size. */
  bondLength: number;
}

/** Drawing proportions for labels at the figure's text size. */
export function moleculeStyle(typo: TypographySpec = DEFAULT_TYPOGRAPHY): MoleculeStyle {
  const fontPt = typo.annotationSizePt || 8;
  const em = fontPt * PT_TO_MM;
  return {
    fontPt,
    lineWidth: ACS_LINE_PER_FONT * em,
    wedgeWidth: ACS_WEDGE_PER_FONT * em,
    hashSpacing: ACS_HASH_SPACING_PER_FONT * em,
    margin: ACS_MARGIN_PER_FONT * em,
    bondLength: ACS_BOND_PER_FONT * em,
  };
}

// ---------------------------------------------------------------------------
// Geometry: turn / flip, labels
// ---------------------------------------------------------------------------

interface Pt {
  x: number;
  y: number;
}

/** The structure as drawn: turned and flipped (wedges swap on a flip, so it is the same compound). */
export function orientedStructure(content: Pick<MoleculePanelContent, 'structure' | 'rotateDeg' | 'flipped'>): MoleculeStructure {
  const s = content.structure;
  const n = s.atoms.length;
  if (n === 0) return s;
  let cx = 0;
  let cy = 0;
  for (const a of s.atoms) {
    cx += a.x;
    cy += a.y;
  }
  cx /= n;
  cy /= n;
  const flip = content.flipped === true;
  const rad = ((content.rotateDeg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const atoms = s.atoms.map((a) => {
    const dx = (flip ? -1 : 1) * (a.x - cx);
    const dy = a.y - cy;
    // Clockwise on screen (y points down).
    return { ...a, x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  });
  const bonds = flip
    ? s.bonds.map((b) =>
        b.stereo === 'wedge' ? { ...b, stereo: 'hash' as const } : b.stereo === 'hash' ? { ...b, stereo: 'wedge' as const } : b,
      )
    : s.bonds;
  return { ...s, atoms, bonds };
}

function neighbours(s: MoleculeStructure): number[][] {
  const nb: number[][] = s.atoms.map(() => []);
  for (const b of s.bonds) {
    if (b.a === b.b || !nb[b.a] || !nb[b.b]) continue;
    nb[b.a].push(b.b);
    nb[b.b].push(b.a);
  }
  return nb;
}

/** Does this atom get a written label? */
export function atomIsLabelled(atom: MoleculeAtom, degree: number, carbonLabels: 'none' | 'all' = 'none'): boolean {
  if (atom.el !== 'C') return true;
  return carbonLabels === 'all' || degree === 0 || Boolean(atom.charge) || Boolean(atom.isotope) || Boolean(atom.radicals);
}

interface LabelRun {
  text: string;
  /** mm from the atom to the run's left edge (or centre, for `centered`). */
  dx: number;
  /** Baseline, mm below the atom. */
  dy: number;
  sizePt: number;
  centered?: boolean;
}

interface AtomLabel {
  runs: LabelRun[];
  /** Box around the label, mm from the atom. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  colour?: string;
}

function chargeText(charge: number): string {
  if (!charge) return '';
  const sign = charge > 0 ? '+' : '−';
  return Math.abs(charge) === 1 ? sign : `${Math.abs(charge)}${sign}`;
}

/** Elements written H-first when on their own (H₂O, HCl). */
const H_FIRST = new Set(['O', 'S', 'Se', 'Te', 'F', 'Cl', 'Br', 'I']);

function hydrogenSide(atom: MoleculeAtom, dirs: Pt[]): 'right' | 'left' | 'above' | 'below' {
  if (dirs.length === 0) return H_FIRST.has(atom.el) ? 'left' : 'right';
  const blockedRight = dirs.some((d) => d.x > 0.35);
  const blockedLeft = dirs.some((d) => d.x < -0.35);
  if (!blockedRight) return 'right';
  if (!blockedLeft) return 'left';
  const blockedDown = dirs.some((d) => d.y > 0.35);
  const blockedUp = dirs.some((d) => d.y < -0.35);
  if (!blockedDown) return 'below';
  if (!blockedUp) return 'above';
  return 'right';
}

function layoutLabel(atom: MoleculeAtom, dirs: Pt[], st: MoleculeStyle, colour: string | undefined): AtomLabel {
  const em = st.fontPt * PT_TO_MM;
  const small = st.fontPt * 0.7;
  const smallEm = small * PT_TO_MM;
  const capH = CAP_HEIGHT_EM * em;
  const base = capH / 2;
  const subDy = base + 0.24 * em;
  const supDy = base - 0.42 * em;
  const symbol = atom.el === '*' ? '*' : atom.el;
  const symW = helveticaWidthEm(symbol) * em;
  const runs: LabelRun[] = [{ text: symbol, dx: 0, dy: base, sizePt: st.fontPt, centered: true }];
  let left = -symW / 2;
  let right = symW / 2;
  let top = -capH / 2;
  let bottom = capH / 2;
  const h = atom.h ?? 0;
  const side = h > 0 ? hydrogenSide(atom, dirs) : 'right';
  const hRuns = (): Array<{ text: string; sizePt: number; dy: number; w: number }> => {
    if (h <= 0) return [];
    const out = [{ text: 'H', sizePt: st.fontPt, dy: base, w: helveticaWidthEm('H') * em }];
    if (h > 1) out.push({ text: String(h), sizePt: small, dy: subDy, w: helveticaWidthEm(String(h)) * smallEm });
    return out;
  };
  const placeRight = (parts: Array<{ text: string; sizePt: number; dy: number; w: number }>) => {
    for (const p of parts) {
      runs.push({ text: p.text, dx: right, dy: p.dy, sizePt: p.sizePt });
      right += p.w;
    }
  };
  const placeLeft = (parts: Array<{ text: string; sizePt: number; dy: number; w: number }>) => {
    for (const p of [...parts].reverse()) {
      left -= p.w;
      runs.push({ text: p.text, dx: left, dy: p.dy, sizePt: p.sizePt });
    }
  };
  if (atom.isotope) {
    const t = String(atom.isotope);
    placeLeft([{ text: t, sizePt: small, dy: supDy, w: helveticaWidthEm(t) * smallEm }]);
    top = Math.min(top, supDy - smallEm * CAP_HEIGHT_EM);
  }
  const hs = hRuns();
  if (hs.length > 0) {
    if (side === 'right') placeRight(hs);
    else if (side === 'left') placeLeft(hs);
    else {
      const w = hs.reduce((a, p) => a + p.w, 0);
      const shift = side === 'above' ? -1.05 * em : 1.05 * em;
      let x = -w / 2;
      for (const p of hs) {
        runs.push({ text: p.text, dx: x, dy: p.dy + shift, sizePt: p.sizePt });
        x += p.w;
      }
      left = Math.min(left, -w / 2);
      right = Math.max(right, w / 2);
      if (side === 'above') top = Math.min(top, -capH / 2 - 1.05 * em);
      else bottom = Math.max(bottom, capH / 2 + 1.05 * em + (h > 1 ? 0.24 * em : 0));
    }
    if (h > 1 && (side === 'left' || side === 'right')) bottom = Math.max(bottom, subDy);
  }
  const ch = chargeText(atom.charge ?? 0) + (atom.radicals ? '•'.repeat(Math.min(2, atom.radicals)) : '');
  if (ch) {
    placeRight([{ text: ch, sizePt: small, dy: supDy, w: helveticaWidthEm(ch) * smallEm }]);
    top = Math.min(top, supDy - smallEm * CAP_HEIGHT_EM);
  }
  return { runs, left, right, top, bottom, colour };
}

export interface MoleculeLayout {
  structure: MoleculeStructure;
  neighbours: number[][];
  /** Per atom: its label, or null for an unlabelled carbon. */
  labels: Array<AtomLabel | null>;
  style: MoleculeStyle;
  /** Extent of the atom positions, in bond lengths. */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Everything about a structure's drawing that does not depend on the panel's size. */
export function layoutMolecule(content: MoleculePanelContent, typo: TypographySpec = DEFAULT_TYPOGRAPHY): MoleculeLayout {
  const structure = orientedStructure(content);
  const nb = neighbours(structure);
  const st = moleculeStyle(typo);
  const labels = structure.atoms.map((a, i) => {
    if (!atomIsLabelled(a, nb[i].length, content.carbonLabels)) return null;
    const dirs = nb[i].map((j) => {
      const dx = structure.atoms[j].x - a.x;
      const dy = structure.atoms[j].y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      return { x: dx / len, y: dy / len };
    });
    return layoutLabel(a, dirs, st, content.atomColors ? ELEMENT_COLOURS[a.el] : undefined);
  });
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const a of structure.atoms) {
    minX = Math.min(minX, a.x);
    maxX = Math.max(maxX, a.x);
    minY = Math.min(minY, a.y);
    maxY = Math.max(maxY, a.y);
  }
  if (!Number.isFinite(minX)) minX = maxX = minY = maxY = 0;
  return { structure, neighbours: nb, labels, style: st, minX, maxX, minY, maxY };
}

/** Box (mm, relative to the drawing origin) the structure covers at bond length `L`. */
function extentAt(lay: MoleculeLayout, L: number): { x0: number; x1: number; y0: number; y1: number } {
  const half = lay.style.wedgeWidth / 2;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  lay.structure.atoms.forEach((a, i) => {
    const lb = lay.labels[i];
    const x = a.x * L;
    const y = a.y * L;
    x0 = Math.min(x0, x + (lb ? lb.left : -half));
    x1 = Math.max(x1, x + (lb ? lb.right : half));
    y0 = Math.min(y0, y + (lb ? lb.top : -half));
    y1 = Math.max(y1, y + (lb ? lb.bottom : half));
  });
  if (!Number.isFinite(x0)) return { x0: 0, x1: 0, y0: 0, y1: 0 };
  return { x0, x1, y0, y1 };
}

function captionHeightMm(content: Pick<MoleculePanelContent, 'caption'>, st: MoleculeStyle): number {
  return content.caption?.trim() ? CAPTION_GAP_MM + st.fontPt * PT_TO_MM * 1.0 : 0;
}

function captionWidthMm(content: Pick<MoleculePanelContent, 'caption' | 'captionBold'>, st: MoleculeStyle): number {
  const t = content.caption?.trim();
  return t ? helveticaWidthEm(t, content.captionBold === true) * st.fontPt * PT_TO_MM : 0;
}

/** The bond length a structure asks for (mm): its own, else the standard one. */
export function moleculeTargetBondLengthMm(content: Pick<MoleculePanelContent, 'bondLengthMm'>, typo: TypographySpec = DEFAULT_TYPOGRAPHY): number {
  const L = content.bondLengthMm;
  return typeof L === 'number' && L > 0 ? L : moleculeStyle(typo).bondLength;
}

/** Panel size (mm) that just holds the structure at its bond length (or `bondLengthMm`). */
export function moleculeNaturalSizeMm(
  content: MoleculePanelContent,
  typo: TypographySpec = DEFAULT_TYPOGRAPHY,
  bondLengthMm?: number,
): { widthMm: number; heightMm: number } {
  const lay = layoutMolecule(content, typo);
  const L = bondLengthMm ?? moleculeTargetBondLengthMm(content, typo);
  const e = extentAt(lay, L);
  const w = Math.max(e.x1 - e.x0, captionWidthMm(content, lay.style)) + 2 * PAD_MM;
  const h = e.y1 - e.y0 + captionHeightMm(content, lay.style) + 2 * PAD_MM;
  // Rounded up to 0.1 mm, so a panel this size never squeezes the structure.
  const up = (v: number) => Math.ceil(v * 10 - 1e-6) / 10;
  return { widthMm: up(Math.max(3, w)), heightMm: up(Math.max(3, h)) };
}

/** Bond length (mm) the structure is drawn at in a panel this size: its own, or less if the panel is too small. */
export function moleculeBondLengthMm(
  content: MoleculePanelContent,
  widthMm: number,
  heightMm: number,
  typo: TypographySpec = DEFAULT_TYPOGRAPHY,
): number {
  return fitBondLength(layoutMolecule(content, typo), content, widthMm, heightMm);
}

function fitBondLength(lay: MoleculeLayout, content: MoleculePanelContent, widthMm: number, heightMm: number): number {
  const availW = widthMm - 2 * PAD_MM;
  const availH = heightMm - 2 * PAD_MM - captionHeightMm(content, lay.style);
  const fits = (L: number) => {
    const e = extentAt(lay, L);
    return e.x1 - e.x0 <= availW + 1e-9 && e.y1 - e.y0 <= availH + 1e-9;
  };
  const target = content.bondLengthMm && content.bondLengthMm > 0 ? content.bondLengthMm : lay.style.bondLength;
  // A lone atom (or nothing to scale): its own length.
  if (lay.maxX - lay.minX < 1e-6 && lay.maxY - lay.minY < 1e-6) return target;
  if (fits(target)) return target;
  let lo = 0.2;
  let hi = target;
  if (!fits(lo)) return lo;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function inside(p: Pt, r: Box): boolean {
  return p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1;
}

/** Where the ray from `p` (inside `r`) along `d` leaves the box: the parameter t ≥ 0. */
function exitParam(p: Pt, d: Pt, r: Box): number {
  let t = Infinity;
  if (d.x > 1e-12) t = Math.min(t, (r.x1 - p.x) / d.x);
  else if (d.x < -1e-12) t = Math.min(t, (r.x0 - p.x) / d.x);
  if (d.y > 1e-12) t = Math.min(t, (r.y1 - p.y) / d.y);
  else if (d.y < -1e-12) t = Math.min(t, (r.y0 - p.y) / d.y);
  return Math.max(0, t);
}

/** The segment with each end pulled back out of its atom's label box; null if nothing is left. */
function clipSegment(s: Pt, e: Pt, rs: Box | null, re: Box | null): [Pt, Pt] | null {
  const d = { x: e.x - s.x, y: e.y - s.y };
  let t0 = 0;
  let t1 = 1;
  if (rs && inside(s, rs)) t0 = exitParam(s, d, rs);
  if (re && inside(e, re)) t1 = 1 - exitParam(e, { x: -d.x, y: -d.y }, re);
  if (t1 - t0 < 0.02) return null;
  return [
    { x: s.x + d.x * t0, y: s.y + d.y * t0 },
    { x: s.x + d.x * t1, y: s.y + d.y * t1 },
  ];
}

/** Shortest ring through the bond a–b (atoms in order), from the stored rings or a search. */
function ringThrough(s: MoleculeStructure, nb: number[][], a: number, b: number): number[] | null {
  const doubles = new Set(s.bonds.filter((x) => x.order === 2).map((x) => `${Math.min(x.a, x.b)}-${Math.max(x.a, x.b)}`));
  const score = (ring: number[]) => {
    let d = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      if (doubles.has(`${Math.min(p, q)}-${Math.max(p, q)}`)) d++;
    }
    return d * 10 + (ring.length === 6 ? 1 : 0);
  };
  const stored = (s.rings ?? []).filter((r) => r.includes(a) && r.includes(b));
  if (stored.length > 0) return stored.reduce((best, r) => (score(r) > score(best) ? r : best));
  // Breadth-first from a to b without the bond itself, up to 8 atoms.
  const prev = new Map<number, number>([[a, -1]]);
  let frontier = [a];
  for (let depth = 0; depth < 8 && frontier.length; depth++) {
    const next: number[] = [];
    for (const u of frontier) {
      for (const v of nb[u]) {
        if (u === a && v === b) continue;
        if (prev.has(v)) continue;
        prev.set(v, u);
        if (v === b) {
          const ring = [b];
          let c = u;
          while (c !== -1) {
            ring.push(c);
            c = prev.get(c)!;
          }
          return ring;
        }
        next.push(v);
      }
    }
    frontier = next;
  }
  return null;
}

/** Trim (mm) for the inner line of a double bond at an unlabelled atom: where it meets the neighbour bond's inner line. */
function innerTrim(at: Pt, other: Pt, nbs: Pt[], n: Pt, side: number, s: number, L: number): number {
  const ux = other.x - at.x;
  const uy = other.y - at.y;
  const ul = Math.hypot(ux, uy) || 1;
  let best = Infinity;
  for (const c of nbs) {
    const cx = c.x - at.x;
    const cy = c.y - at.y;
    if ((cx * n.x + cy * n.y) * side <= 1e-9) continue;
    const cl = Math.hypot(cx, cy) || 1;
    const cos = Math.max(-1, Math.min(1, (ux * cx + uy * cy) / (ul * cl)));
    const phi = Math.acos(cos);
    best = Math.min(best, s / Math.tan(phi / 2));
  }
  if (!Number.isFinite(best)) return s * 0.6;
  return Math.max(0, Math.min(best, 0.35 * L));
}

/**
 * Draw the structure into a panel of the given size. Text stays at the figure's size; the
 * bonds scale to fit, and the structure is centred.
 */
export function buildMoleculePanelScene(
  panelId: string,
  content: MoleculePanelContent,
  widthMm: number,
  heightMm: number,
  typo: TypographySpec = DEFAULT_TYPOGRAPHY,
): SceneDocument {
  const doc = createEmptySceneDocument(widthMm, heightMm, { defaultFontFamily: typo.fontFamily, backgroundColor: typo.backgroundColor });
  const layer = getOrCreateLayer(doc, 'data-points');
  const textLayer = getOrCreateLayer(doc, 'annotations');
  const lay = layoutMolecule(content, typo);
  const st = lay.style;
  const ink = typo.inkColor;
  if (lay.structure.atoms.length === 0) {
    textLayer.nodes.push({
      kind: 'text',
      x: widthMm / 2,
      y: heightMm / 2,
      text: 'No structure',
      fontFamily: typo.fontFamily,
      fontSizePt: st.fontPt,
      fill: typo.mutedColor,
      textAnchor: 'middle',
      dominantBaseline: 'middle',
    });
    return doc;
  }
  const L = fitBondLength(lay, content, widthMm, heightMm);
  const e = extentAt(lay, L);
  const capH = captionHeightMm(content, st);
  const drawnH = e.y1 - e.y0 + capH;
  const ox = (widthMm - (e.x1 - e.x0)) / 2 - e.x0;
  const oy = (heightMm - drawnH) / 2 - e.y0;
  const P: Pt[] = lay.structure.atoms.map((a) => ({ x: ox + a.x * L, y: oy + a.y * L }));
  const boxes: Array<Box | null> = lay.labels.map((lb, i) =>
    lb
      ? {
          x0: P[i].x + lb.left - st.margin,
          x1: P[i].x + lb.right + st.margin,
          y0: P[i].y + lb.top - st.margin,
          y1: P[i].y + lb.bottom + st.margin,
        }
      : null,
  );
  const colourOf = (i: number): string => lay.labels[i]?.colour ?? ink;
  const nodes: SceneNode[] = [];
  const role = { role: 'molecule-bond' };
  const line = (s: Pt, t: Pt, ia: number, ib: number) => {
    const ca = colourOf(ia);
    const cb = colourOf(ib);
    const base = { kind: 'line' as const, stroke: ca, strokeWidth: st.lineWidth, strokeLinecap: 'round' as const, dataAttr: role };
    if (ca === cb) {
      nodes.push({ ...base, x1: s.x, y1: s.y, x2: t.x, y2: t.y });
      return;
    }
    // Two colours meet half-way along the bond.
    const A = P[ia];
    const B = P[ib];
    const mx = (A.x + B.x) / 2;
    const my = (A.y + B.y) / 2;
    const dx = t.x - s.x;
    const dy = t.y - s.y;
    const len2 = dx * dx + dy * dy || 1;
    const k = Math.max(0, Math.min(1, ((mx - s.x) * dx + (my - s.y) * dy) / len2));
    const m = { x: s.x + dx * k, y: s.y + dy * k };
    nodes.push({ ...base, x1: s.x, y1: s.y, x2: m.x, y2: m.y });
    nodes.push({ ...base, stroke: cb, x1: m.x, y1: m.y, x2: t.x, y2: t.y });
  };
  const segment = (s: Pt, t: Pt, ia: number, ib: number) => {
    const c = clipSegment(s, t, boxes[ia], boxes[ib]);
    if (c) line(c[0], c[1], ia, ib);
  };

  for (const bond of lay.structure.bonds) {
    const { a, b } = bond;
    if (a === b || !P[a] || !P[b]) continue;
    const A = P[a];
    const B = P[b];
    const len = Math.hypot(B.x - A.x, B.y - A.y);
    if (len < 1e-6) continue;
    const u = { x: (B.x - A.x) / len, y: (B.y - A.y) / len };
    const n = { x: -u.y, y: u.x };
    const sp = BOND_SPACING * L;
    const off = (p: Pt, d: number) => ({ x: p.x + n.x * d, y: p.y + n.y * d });

    if (bond.order === 1 && bond.stereo) {
      const c = clipSegment(A, B, boxes[a], boxes[b]);
      if (!c) continue;
      const [S, E] = c;
      const fill = colourOf(a);
      if (bond.stereo === 'wedge') {
        const w0 = st.lineWidth / 2;
        const w1 = st.wedgeWidth / 2;
        nodes.push({
          kind: 'polygon',
          points: [
            [S.x + n.x * w0, S.y + n.y * w0],
            [E.x + n.x * w1, E.y + n.y * w1],
            [E.x - n.x * w1, E.y - n.y * w1],
            [S.x - n.x * w0, S.y - n.y * w0],
          ],
          fill,
          stroke: fill,
          strokeWidth: st.lineWidth * 0.25,
          strokeLinejoin: 'round',
          dataAttr: { role: 'molecule-wedge' },
        });
      } else if (bond.stereo === 'hash') {
        const segLen = Math.hypot(E.x - S.x, E.y - S.y);
        const count = Math.max(3, Math.round(segLen / st.hashSpacing));
        for (let i = 1; i <= count; i++) {
          const t = i / count;
          const p = { x: S.x + (E.x - S.x) * t, y: S.y + (E.y - S.y) * t };
          const half = (st.lineWidth + (st.wedgeWidth - st.lineWidth) * t) / 2;
          nodes.push({
            kind: 'line',
            x1: p.x - n.x * half,
            y1: p.y - n.y * half,
            x2: p.x + n.x * half,
            y2: p.y + n.y * half,
            stroke: fill,
            strokeWidth: st.lineWidth,
            strokeLinecap: 'butt',
            dataAttr: { role: 'molecule-hash' },
          });
        }
      } else {
        // Wavy: half-waves either side of the bond.
        const segLen = Math.hypot(E.x - S.x, E.y - S.y);
        const waves = Math.max(2, Math.round(segLen / (st.hashSpacing * 1.2)));
        const amp = st.wedgeWidth * 0.55;
        const commands: PathCommand[] = [{ op: 'M', x: S.x, y: S.y }];
        for (let i = 0; i < waves; i++) {
          const t0 = i / waves;
          const t1 = (i + 1) / waves;
          const tm = (t0 + t1) / 2;
          const sgn = i % 2 === 0 ? 1 : -1;
          commands.push({
            op: 'Q',
            x1: S.x + (E.x - S.x) * tm + n.x * amp * 2 * sgn,
            y1: S.y + (E.y - S.y) * tm + n.y * amp * 2 * sgn,
            x: S.x + (E.x - S.x) * t1,
            y: S.y + (E.y - S.y) * t1,
          });
        }
        nodes.push({ kind: 'path', commands, fill: 'none', stroke: fill, strokeWidth: st.lineWidth, strokeLinecap: 'round', dataAttr: { role: 'molecule-wavy' } });
      }
      continue;
    }

    if (bond.order === 1) {
      segment(A, B, a, b);
      continue;
    }
    if (bond.order === 3) {
      segment(A, B, a, b);
      segment(off(A, sp), off(B, sp), a, b);
      segment(off(A, -sp), off(B, -sp), a, b);
      continue;
    }

    // Double bond: inside its ring, else beside the substituents, else centred.
    const nbA = lay.neighbours[a].filter((j) => j !== b);
    const nbB = lay.neighbours[b].filter((j) => j !== a);
    let side = 0;
    const ring = ringThrough(lay.structure, lay.neighbours, a, b);
    if (ring) {
      let cx = 0;
      let cy = 0;
      for (const i of ring) {
        cx += P[i].x;
        cy += P[i].y;
      }
      cx /= ring.length;
      cy /= ring.length;
      const d = (cx - (A.x + B.x) / 2) * n.x + (cy - (A.y + B.y) / 2) * n.y;
      side = Math.abs(d) > 1e-9 ? Math.sign(d) : 0;
    } else {
      const terminalLabelled = (nbA.length === 0 && boxes[a]) || (nbB.length === 0 && boxes[b]);
      if (!terminalLabelled) {
        const mx = (A.x + B.x) / 2;
        const my = (A.y + B.y) / 2;
        let sum = 0;
        for (const j of [...nbA, ...nbB]) sum += Math.sign((P[j].x - mx) * n.x + (P[j].y - my) * n.y);
        side = sum === 0 ? 0 : Math.sign(sum);
      }
    }
    if (side === 0) {
      segment(off(A, sp / 2), off(B, sp / 2), a, b);
      segment(off(A, -sp / 2), off(B, -sp / 2), a, b);
      continue;
    }
    segment(A, B, a, b);
    let S = off(A, side * sp);
    let E = off(B, side * sp);
    const trimA = boxes[a] && inside(S, boxes[a]!) ? 0 : innerTrim(A, B, nbA.map((j) => P[j]), n, side, sp, L);
    const trimB = boxes[b] && inside(E, boxes[b]!) ? 0 : innerTrim(B, A, nbB.map((j) => P[j]), n, side, sp, L);
    S = { x: S.x + u.x * trimA, y: S.y + u.y * trimA };
    E = { x: E.x - u.x * trimB, y: E.y - u.y * trimB };
    if (Math.hypot(E.x - S.x, E.y - S.y) > 0.2 * L) segment(S, E, a, b);
  }
  pushAll(layer.nodes, nodes);

  // Atom labels.
  lay.labels.forEach((lb, i) => {
    if (!lb) return;
    lb.runs.forEach((r, k) => {
      textLayer.nodes.push({
        kind: 'text',
        id: `${panelId}-atom-${i}-${k}`,
        x: P[i].x + r.dx,
        y: P[i].y + r.dy,
        text: r.text,
        fontFamily: typo.fontFamily,
        fontSizePt: r.sizePt,
        fill: lb.colour ?? ink,
        textAnchor: r.centered ? 'middle' : 'start',
        dataAttr: { role: 'molecule-atom' },
      });
    });
  });

  const caption = content.caption?.trim();
  if (caption) {
    textLayer.nodes.push({
      kind: 'text',
      id: `${panelId}-caption`,
      x: widthMm / 2,
      y: oy + e.y1 + CAPTION_GAP_MM + CAP_HEIGHT_EM * st.fontPt * PT_TO_MM,
      text: caption,
      fontFamily: typo.fontFamily,
      fontSizePt: st.fontPt,
      fontWeight: content.captionBold ? 'bold' : 'normal',
      fill: ink,
      textAnchor: 'middle',
      dataAttr: { role: 'molecule-caption' },
    });
  }
  return doc;
}

// ---------------------------------------------------------------------------
// Formula
// ---------------------------------------------------------------------------

/** Hill formula ("C9H8O4", net charge appended as "+" / "2-"), from the drawn atoms. */
export function moleculeFormula(structure: MoleculeStructure): string {
  const counts = new Map<string, number>();
  let charge = 0;
  for (const a of structure.atoms) {
    if (a.el === '*') continue;
    counts.set(a.el, (counts.get(a.el) ?? 0) + 1);
    if (a.h) counts.set('H', (counts.get('H') ?? 0) + a.h);
    charge += a.charge ?? 0;
  }
  const part = (el: string) => {
    const n = counts.get(el) ?? 0;
    return n === 0 ? '' : n === 1 ? el : `${el}${n}`;
  };
  let out = '';
  const rest = [...counts.keys()].sort();
  if (counts.has('C')) {
    out += part('C') + part('H');
    for (const el of rest) if (el !== 'C' && el !== 'H') out += part(el);
  } else {
    for (const el of rest) out += part(el);
  }
  if (charge !== 0) out += `${Math.abs(charge) === 1 ? '' : Math.abs(charge)}${charge > 0 ? '+' : '-'}`;
  return out;
}

/** One line for the figure legend or Methods. */
export function describeMolecule(content: Pick<MoleculePanelContent, 'identifiers' | 'format' | 'fileName' | 'toolkit'>): string {
  const from = content.format === 'molfile' ? `MOL file${content.fileName ? ` ${content.fileName}` : ''}` : 'SMILES';
  return `Drawn from ${from}${content.toolkit ? ` with ${content.toolkit}` : ''}.`;
}
