/** Naming parts of a structure and finding them. */
import { describe, expect, it } from 'vitest';
import { rangeText, readStructure, resolveRange, resolveSite, type StructureModel } from '../src/structure/index.js';
import { idealHelix, pdbText, type MadeAtom } from './support/made-up-structures.js';

/** Residues 1 to 20 without 8, 9 and 15; 12A follows 12. 8 and 9 are listed as missing. */
const atoms: MadeAtom[] = idealHelix(20)
  .filter((a) => ![8, 9, 15].includes(a.number))
  .flatMap((a) => (a.number === 12 ? [a, { ...a, insertion: 'A', at: [a.at[0] + 20, a.at[1], a.at[2]] as [number, number, number] }] : [a]))
  .sort((a, b) => a.number - b.number || (a.insertion ?? '').localeCompare(b.insertion ?? ''));
const m = readStructure(['REMARK 465     VAL A     8', 'REMARK 465     ALA A     9', pdbText({ atoms })].join('\n'));
const labels = (s: StructureModel, list: number[]): string => list.map((i) => `${s.residues[i].number}${s.residues[i].insertion}`).join(' ');
const range = (first: number, last: number): { chainId: string; first: { number: number }; last: { number: number } } => ({ chainId: 'A', first: { number: first }, last: { number: last } });

describe('ranges', () => {
  it('are written the way papers write them', () => {
    expect([range(81, 147), range(5, 5), { chainId: 'B' }, { chainId: 'B', first: { number: 3, insertion: 'A' } }, { chainId: 'B', last: { number: 9 } }].map(rangeText)).toEqual([
      'chain A residues 81 to 147', 'chain A residue 5', 'chain B', 'chain B from residue 3A', 'chain B up to residue 9',
    ]);
  });

  it('finds a whole range, insertions included', () => {
    const r = resolveRange(m, range(10, 12));
    expect(r).toMatchObject({ status: 'complete', gaps: [], message: '' });
    expect(labels(m, r.residues)).toBe('10 11 12 12A');
    expect(labels(m, resolveRange(m, { chainId: 'A', first: { number: 11 }, last: { number: 12, insertion: '' } }).residues)).toBe('11 12');
    expect(labels(m, resolveRange(m, { chainId: 'A', first: { number: 12, insertion: 'A' }, last: { number: 13 } }).residues)).toBe('12A 13');
  });

  it('says which part has no coordinates', () => {
    const r = resolveRange(m, range(6, 25));
    expect(r.status).toBe('partial');
    expect(r.gaps).toEqual([{ first: 8, last: 9 }, { first: 15, last: 15 }, { first: 21, last: 25 }]);
    expect(r.missing.map((x) => x.name)).toEqual(['VAL', 'ALA']);
    expect(r.message).toBe('Part of chain A residues 6 to 25 has no coordinates: residues 8 to 9, 15, 21 to 25');
  });

  it('a whole chain, with its known gap', () => {
    const r = resolveRange(m, { chainId: 'A' });
    expect(r.residues).toHaveLength(18);
    expect(r.gaps).toEqual([{ first: 8, last: 9 }, { first: 15, last: 15 }]);
  });

  it('gives an answer, not an error, when nothing fits', () => {
    expect(resolveRange(m, { chainId: 'Q' })).toMatchObject({ status: 'none', residues: [], message: 'There is no chain Q in this structure' });
    expect(resolveRange(m, range(8, 9))).toMatchObject({ status: 'none', message: 'None of chain A residues 8 to 9 has coordinates in this structure' });
    expect(resolveRange(m, range(9, 3)).message).toBe('The first residue of chain A residues 9 to 3 comes after the last');
    expect(resolveRange(m, range(1, 1_000_000_000)).gaps.at(-1)).toEqual({ first: 21, last: 1_000_000_000 });
  });
});

describe('sites', () => {
  it('finds one residue, with or without its insertion code', () => {
    expect(labels(m, [resolveSite(m, { chainId: 'A', number: 12 }).residue, resolveSite(m, { chainId: 'A', number: 12, insertion: 'A' }).residue])).toBe('12 12A');
  });
  it('says why there is none', () => {
    const why = (chainId: string, number: number): string => resolveSite(m, { chainId, number }).message;
    expect(why('A', 8)).toBe('Residue 8 of chain A is in the sequence but has no coordinates');
    expect(why('A', 15)).toBe('There is no residue 15 of chain A in this structure');
    expect(why('Q', 1)).toBe('There is no chain Q in this structure');
    expect(resolveSite(m, { chainId: 'A', number: 8 }).residue).toBe(-1);
  });
});
