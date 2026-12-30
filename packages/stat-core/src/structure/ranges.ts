/**
 * Naming parts of a structure the way papers do: "chain A, residues 81 to 147", or one residue. A name is
 * plain data that can be stored in a project; `resolveRange` and `resolveSite` find it in a structure.
 */

import { compareNumbers } from './build.js';
import type { MissingResidue, StructureModel, StructureResidue } from './model.js';

export interface ResidueNumber {
  number: number;
  /**
   * Insertion code. Left out at the end of a range, all insertions after that number belong to it
   * (81 to 147 takes 147A too). Left out for one residue, it means the residue without a code.
   */
  insertion?: string;
}

/** A chain, or a stretch of one. Without `first` it begins at the start of the chain, without `last` it runs to the end. */
export interface ResidueRange {
  chainId: string;
  first?: ResidueNumber;
  last?: ResidueNumber;
}

/** One residue. */
export interface ResidueSite extends ResidueNumber {
  chainId: string;
}

const numberText = (n: ResidueNumber): string => `${n.number}${n.insertion ?? ''}`;

/** "chain A residues 81 to 147", "chain A", "chain A from residue 81". */
export function rangeText(range: ResidueRange): string {
  const chain = range.chainId ? `chain ${range.chainId}` : 'the chain without a name';
  if (range.first && range.last) {
    const [a, b] = [numberText(range.first), numberText(range.last)];
    return a === b ? `${chain} residue ${a}` : `${chain} residues ${a} to ${b}`;
  }
  if (range.first) return `${chain} from residue ${numberText(range.first)}`;
  if (range.last) return `${chain} up to residue ${numberText(range.last)}`;
  return chain;
}

/** Whether a residue of a chain lies in a range. Goes by number, so it also works on a second structure of the same protein. */
export function inRange(range: ResidueRange, residue: Pick<StructureResidue, 'chainId' | 'chain' | 'number' | 'insertion'>): boolean {
  if (residue.chain < 0 || residue.chainId !== range.chainId) return false;
  const { first, last } = range;
  if (first && compareNumbers(residue.number, residue.insertion, first.number, first.insertion ?? '') < 0) return false;
  if (last) {
    if (last.insertion === undefined) return residue.number <= last.number;
    return compareNumbers(residue.number, residue.insertion, last.number, last.insertion) <= 0;
  }
  return true;
}

export interface ResolvedRange {
  /** `complete`: every number asked for has coordinates. `partial`: some have not. `none`: nothing was found. */
  status: 'complete' | 'partial' | 'none';
  /** Indices into `model.residues`, in chain order. */
  residues: number[];
  /** Stretches of numbers inside the range that have no residue with coordinates, both ends included. */
  gaps: { first: number; last: number }[];
  /** The residues of the sequence that are known to be missing inside the range. */
  missing: MissingResidue[];
  /** One plain sentence when the range is not complete, '' when it is. */
  message: string;
}

/** Finds a range in a structure. Never throws: a range that does not fit is an answer, not an error. */
export function resolveRange(model: StructureModel, range: ResidueRange): ResolvedRange {
  const name = rangeText(range);
  const none = (message: string): ResolvedRange => ({ status: 'none', residues: [], gaps: [], missing: [], message });
  const chains = model.chains.filter((c) => c.id === range.chainId);
  if (!chains.length) return none(`There is no ${range.chainId ? `chain ${range.chainId}` : 'chain without a name'} in this structure`);
  if (range.first && range.last && range.first.number > range.last.number) return none(`The first residue of ${name} comes after the last`);

  const residues: number[] = [];
  for (const c of chains) for (let i = c.residueStart; i < c.residueEnd; i++) if (inRange(range, model.residues[i])) residues.push(i);
  const missing = chains.flatMap((c) =>
    c.sequence < 0 ? [] : model.sequences[c.sequence].missing.filter((m) => m.number !== null && inRange(range, { chain: c.index, chainId: c.id, number: m.number, insertion: m.insertion })),
  );
  if (!residues.length) return { ...none(`None of ${name} has coordinates in this structure`), missing };

  const numbers = [...new Set(residues.map((i) => model.residues[i].number))].sort((a, b) => a - b);
  const gaps: ResolvedRange['gaps'] = [];
  let expected = range.first?.number ?? numbers[0];
  for (const n of numbers) {
    if (n > expected) gaps.push({ first: expected, last: n - 1 });
    expected = n + 1;
  }
  if (range.last && range.last.number >= expected) gaps.push({ first: expected, last: range.last.number });
  if (!gaps.length && !missing.length) return { status: 'complete', residues, gaps, missing, message: '' };
  const list = gaps.slice(0, 5).map((g) => (g.first === g.last ? `${g.first}` : `${g.first} to ${g.last}`));
  if (gaps.length > 5) list.push(`${gaps.length - 5} more`);
  const what = gaps.length ? `residues ${list.join(', ')}` : missing.slice(0, 5).map((m) => `${m.name} ${m.number}${m.insertion}`).join(', ');
  return { status: 'partial', residues, gaps, missing, message: `Part of ${name} has no coordinates: ${what}` };
}

export interface ResolvedSite {
  /** Index into `model.residues`, -1 when it is not there. */
  residue: number;
  /** '' when found. */
  message: string;
}

export function resolveSite(model: StructureModel, site: ResidueSite): ResolvedSite {
  const insertion = site.insertion ?? '';
  const chains = model.chains.filter((c) => c.id === site.chainId);
  for (const c of chains)
    for (let i = c.residueStart; i < c.residueEnd; i++) {
      const r = model.residues[i];
      if (r.number === site.number && r.insertion === insertion) return { residue: i, message: '' };
    }
  const chainName = site.chainId ? `chain ${site.chainId}` : 'the chain without a name';
  if (!chains.length) return { residue: -1, message: `There is no ${site.chainId ? chainName : 'chain without a name'} in this structure` };
  const known = chains.some((c) => c.sequence >= 0 && model.sequences[c.sequence].missing.some((m) => m.number === site.number && m.insertion === insertion));
  const label = `residue ${numberText(site)} of ${chainName}`;
  return { residue: -1, message: known ? `R${label.slice(1)} is in the sequence but has no coordinates` : `There is no ${label} in this structure` };
}
