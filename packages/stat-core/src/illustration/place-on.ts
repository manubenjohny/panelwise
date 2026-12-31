/**
 * Placing one molecule on another by matching: a small protein that was solved with a piece of a large one is
 * laid where that piece is in the structure of the large one. Both stay parts of their own, each drawn from
 * its own structure; the one that is placed is seen from the same side and at the same scale as its host, and
 * lies where the matching puts it. It then follows its host across the page.
 *
 * What comes out is a composite model, not one experimental structure, and the Source part says so
 * (`describePart`, `describeIllustration`). Moved by hand afterward, it says that too (`stillPlaced`).
 */
import type { Illustration, MoleculePart, MoleculePlaced, MoleculeRange, PartPlace } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { combineMoves } from '../structure/geometry.js';
import { resolveRange } from '../structure/ranges.js';
import { attachPart } from './drawing-page.js';
import { fitConformation, type ConformationFit, type MatchChoice } from './molecule-edit.js';
import { shownMolecule } from './molecule.js';
import { partToPage } from './part-geometry.js';
import { changeMolecule, changePart, conformationModels, isMolecule, moleculeStructure, partOf } from './project.js';

/** What to match on: by the chain names and residue numbers of the host. */
export type PlaceChoice = Pick<MatchChoice, 'on' | 'chains' | 'numberShift'>;

function molecule(ws: SigCurveWorkspace, illustrationId: string, partId: string): MoleculePart {
  const part = partOf(ws, illustrationId, partId);
  if (!isMolecule(part)) throw new Error('This part is not a molecule');
  return part;
}
const round3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;

/** The page point of the middle a molecule's view turns about: the same point of space for two molecules seen the same way. */
function originOnPage(part: Pick<MoleculePart, 'drawing'>, place: PartPlace): [number, number] {
  const { frame, widthMm, heightMm } = part.drawing;
  if (!frame) throw new Error('This molecule has to be drawn again first');
  return partToPage(place, [frame.left - widthMm / 2, frame.top - heightMm / 2]);
}
/** Where a molecule lies when it is placed on its host: turned and mirrored like the host, the two middles on each other. */
function placeOnHost(part: MoleculePart, host: MoleculePart): PartPlace {
  const { xMm: _x, yMm: _y, turnDeg: _turn, flipped: _flipped, ...rest } = part.place;
  const like: PartPlace = { ...rest, xMm: 0, yMm: 0, ...(host.place.turnDeg ? { turnDeg: host.place.turnDeg } : {}), ...(host.place.flipped ? { flipped: true } : {}) };
  const [hx, hy] = originOnPage(host, host.place);
  const [ox, oy] = originOnPage(part, like);
  return { ...like, xMm: round3(hx - ox), yMm: round3(hy - oy) };
}

function fitOf(ws: SigCurveWorkspace, part: MoleculePart, host: MoleculePart, choice: PlaceChoice): ConformationFit {
  if (part.id === host.id) throw new Error('A molecule cannot be placed on itself');
  const onto = shownMolecule(moleculeStructure(ws, host), host.params, conformationModels(ws, host.params)).structure;
  const own = shownMolecule(moleculeStructure(ws, part), part.params, conformationModels(ws, part.params)).whole;
  return fitConformation(onto, own, { ...(choice.on?.length ? { on: choice.on } : {}), ...(choice.chains ? { chains: choice.chains } : {}), ...(choice.numberShift ? { numberShift: choice.numberShift } : {}) });
}

export interface PlaceSuggestion {
  /** A chain of the molecule to place, and the chain of the host that has the same stretch of residues. */
  chainId: string;
  hostChainId: string;
  /** Added to the molecule's residue numbers to get those of the host. */
  numberShift: number;
  /** The stretch of the host both have, and how many of its residues have the same name in both. */
  on: MoleculeRange;
  same: number;
  /** What to give `placeOnMolecule`. */
  choice: PlaceChoice;
}
/**
 * Where a molecule could be placed on another: for each of its chains, the chain of the host that shares the
 * longest stretch of the same residues with it, whatever the two files call and number them. The stretches are
 * laid against each other without gaps, so a few differing residues (another species, a mutant) do not matter.
 * Best first; a chain that shares fewer than six residues with any chain of the host is left out.
 */
export function suggestPlacing(ws: SigCurveWorkspace, illustrationId: string, partId: string, hostId: string): PlaceSuggestion[] {
  const part = molecule(ws, illustrationId, partId);
  const host = molecule(ws, illustrationId, hostId);
  const chainsOf = (p: MoleculePart): Map<string, { name: string; number: number }[]> => {
    const model = shownMolecule(moleculeStructure(ws, p), p.params, conformationModels(ws, p.params)).whole;
    const out = new Map<string, { name: string; number: number }[]>();
    for (const r of model.residues) {
      if (r.chain < 0 || r.insertion) continue;
      let list = out.get(r.chainId);
      if (!list) out.set(r.chainId, (list = []));
      list.push({ name: r.name, number: r.number });
    }
    return out;
  };
  const [own, theirs] = [chainsOf(part), chainsOf(host)];
  const found: PlaceSuggestion[] = [];
  for (const [chainId, a] of own) {
    let best: PlaceSuggestion | null = null;
    for (const [hostChainId, b] of theirs) {
      // every way to lay the one sequence along the other, by place in the chain
      for (let offset = -(a.length - 1); offset < b.length; offset++) {
        const from = Math.max(0, -offset);
        const to = Math.min(a.length, b.length - offset);
        if (to - from < 6 || (best && to - from <= best.same)) continue;
        let same = 0;
        for (let i = from; i < to; i++) if (a[i].name === b[i + offset].name) same++;
        if (same < 6 || same < (to - from) * 0.6 || (best && same <= best.same)) continue;
        // the shift of the numbers that most of the pairs agree on, and the stretch of the host they cover
        const shifts = new Map<number, number>();
        for (let i = from; i < to; i++) if (a[i].name === b[i + offset].name) shifts.set(b[i + offset].number - a[i].number, (shifts.get(b[i + offset].number - a[i].number) ?? 0) + 1);
        const numberShift = [...shifts].sort((x, y) => y[1] - x[1])[0][0];
        const numbers = [];
        for (let i = from; i < to; i++) if (b[i + offset].number - a[i].number === numberShift) numbers.push(b[i + offset].number);
        const on: MoleculeRange = { chainId: hostChainId, first: { number: Math.min(...numbers) }, last: { number: Math.max(...numbers) } };
        best = { chainId, hostChainId, numberShift, on, same, choice: { on: [on], ...(chainId !== hostChainId ? { chains: { [chainId]: hostChainId } } : {}), ...(numberShift ? { numberShift } : {}) } };
      }
    }
    if (best) found.push(best);
  }
  return found.sort((x, y) => y.same - x.same);
}

/** How a molecule would fit on another, before it is placed: for showing the numbers while the user chooses what to match on. */
export function previewPlacing(ws: SigCurveWorkspace, illustrationId: string, partId: string, hostId: string, choice: PlaceChoice = {}): ConformationFit {
  return fitOf(ws, molecule(ws, illustrationId, partId), molecule(ws, illustrationId, hostId), choice);
}

/**
 * Places a molecule on another of the same drawing by matching the residues both have (`choice.on`: a part of
 * the host; `choice.chains` and `numberShift` where the two structures name or number them differently). The
 * molecule gets the view and the scale of its host, lies where the matching puts it, and is attached to the
 * host so that it follows. To do it again after the host was turned or resized, call this again.
 */
export function placeOnMolecule(ws: SigCurveWorkspace, illustrationId: string, partId: string, hostId: string, choice: PlaceChoice = {}): { workspace: SigCurveWorkspace; fit: ConformationFit } {
  const part = molecule(ws, illustrationId, partId);
  const host = molecule(ws, illustrationId, hostId);
  const scale = host.drawing.frame?.scale;
  if (!scale) throw new Error(`${host.name} has to be drawn again first`);
  const fit = fitOf(ws, part, host, choice);
  const placed: MoleculePlaced = {
    on: host.id,
    onStructure: host.source.entryId || host.source.fileName,
    matchedOn: (choice.on ?? []).map((r) => ({ ...r })),
    ...(choice.chains && Object.keys(choice.chains).length ? { chains: { ...choice.chains } } : {}),
    ...(choice.numberShift ? { numberShift: choice.numberShift } : {}),
    fit: { pairs: fit.pairs, rmsd: fit.rmsd },
  };
  // seen as the host is seen: first onto the host, then the host's view
  const view = combineMoves(host.params.view, fit.move);
  let next = changeMolecule(ws, illustrationId, partId, { view: { turn: view.turn, shift: view.shift }, size: { mmPerAngstrom: scale }, placed }).workspace;
  if (molecule(next, illustrationId, partId).attach) next = attachPart(next, illustrationId, partId, null);
  next = changePart(next, illustrationId, partId, { place: placeOnHost(molecule(next, illustrationId, partId), host) });
  // it follows a residue it was matched on, or else the host as a whole
  const onto = shownMolecule(moleculeStructure(ws, host), host.params, conformationModels(ws, host.params)).structure;
  const first = (choice.on ?? []).flatMap((range: MoleculeRange) => resolveRange(onto, range).residues)[0];
  const r = first === undefined ? undefined : onto.residues[first];
  const anchor = r ? { kind: 'residue' as const, chainId: r.chainId, number: r.number, ...(r.insertion ? { insertion: r.insertion } : {}) } : { kind: 'box' as const, x: 0.5, y: 0.5 };
  return { workspace: attachPart(next, illustrationId, partId, { hostId: host.id, anchor }), fit };
}

/** Sets a placed molecule free: it stays where it is, and is a part of its own again. */
export function unplaceMolecule(ws: SigCurveWorkspace, illustrationId: string, partId: string): SigCurveWorkspace {
  const part = molecule(ws, illustrationId, partId);
  if (!part.params.placed) return ws;
  const next = changeMolecule(ws, illustrationId, partId, { placed: undefined }).workspace;
  return part.attach?.to === part.params.placed.on ? attachPart(next, illustrationId, partId, null) : next;
}

/**
 * Whether a placed molecule still lies where the matching put it: `placed`, `moved` (it or its host was moved,
 * turned or resized by hand since) or `lost` (the host is not in the drawing any more). Null for a molecule
 * that was not placed.
 */
export function stillPlaced(illustration: Pick<Illustration, 'parts'>, part: MoleculePart): 'placed' | 'moved' | 'lost' | null {
  const record = part.params.placed;
  if (!record) return null;
  const host = illustration.parts.find((p) => p.id === record.on);
  if (!host || !isMolecule(host) || !host.drawing.frame || !part.drawing.frame) return 'lost';
  const same = Math.abs(host.drawing.frame.scale - part.drawing.frame.scale) < 1e-9 && (host.place.turnDeg ?? 0) === (part.place.turnDeg ?? 0) && !!host.place.flipped === !!part.place.flipped;
  if (!same) return 'moved';
  const [a, b] = [originOnPage(host, host.place), originOnPage(part, part.place)];
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01 ? 'placed' : 'moved';
}
