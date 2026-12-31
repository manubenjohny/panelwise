/**
 * Variants on a topology diagram: typed by the user, each in a class with its own mark, placed at its residue.
 * The entry and the variants are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  addTopologyVariants,
  addVariantClass,
  changeVariantClass,
  layoutTopology,
  readUniProt,
  readVariant,
  removeVariantClass,
  topologyFromNumbers,
  topologyFromUniProt,
  topologyKnowsResidues,
  topologyResiduePlace,
  topologyVariants,
  IllustrationSchema,
  type TopologyParams,
} from '../src/index.js';

const ENTRY = ['ID   MADE_UPTWO               Reviewed;         90 AA.', 'AC   X0MADE7;', 'DE   RecName: Full=Made-up carrier;', 'FT   TOPO_DOM        1..20', 'FT                   /note="Cytoplasmic"', 'FT   TRANSMEM        21..41', 'FT                   /note="Helical"', 'FT   TRANSMEM        50..70', 'FT                   /note="Helical"', '//'].join('\n');
const diagram = (): TopologyParams => topologyFromUniProt(readUniProt(ENTRY), 'made-up.txt').params;

describe('reading a variant as it is typed', () => {
  it('takes the usual ways of writing one, and keeps what was typed as its label', () => {
    expect(readVariant(' V57E ')).toEqual({ residue: 57, label: 'V57E' });
    expect(readVariant('p.Val57Glu')).toEqual({ residue: 57, label: 'p.Val57Glu' });
    expect(readVariant('p.(Val57Glu)').residue).toBe(57);
    expect(readVariant('R23*').residue).toBe(23);
    expect(readVariant('K30del').residue).toBe(30);
    expect(readVariant('K30_L33del').residue).toBe(30);
    expect(readVariant('G61fs').residue).toBe(61);
    expect(readVariant('45')).toEqual({ residue: 45, label: '45' });
  });

  it('says in plain words what it cannot read', () => {
    expect(() => readVariant('  ')).toThrow('Type a variant, such as V57E');
    expect(() => readVariant('c.169G>A')).toThrow('c.169G>A is a change in the DNA or RNA. Type the change in the protein, such as V57E');
    expect(() => readVariant('hello')).toThrow('“hello” is not read as a variant. Type it such as V57E, p.Val57Glu or R123*');
    expect(() => readVariant('V0E')).toThrow(/not read as a variant/);
  });
});

describe('classes of variants', () => {
  it('begins with general classes, each with a mark of its own, then plain ones with a mark that is free', () => {
    let p = diagram();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const made = addVariantClass(p);
      p = made.params;
      ids.push(made.id);
    }
    expect(ids).toEqual(['v1', 'v2', 'v3', 'v4', 'v5']);
    expect(p.variantClasses!.map((c) => [c.name, c.mark])).toEqual([['Loss of function', 'star'], ['Gain of function', 'triangle'], ['Benign', 'ring'], ['Uncertain', 'diamond'], ['Class 5', 'square']]);
    expect(addVariantClass(p, { name: 'Trafficking', mark: 'dot', color: '#226644' }).params.variantClasses![5]).toEqual({ id: 'v6', name: 'Trafficking', mark: 'dot', color: '#226644' });
  });

  it('a change of a class changes its variants; a class taken away leaves them as markers that look the same', () => {
    let p = addVariantClass(diagram()).params;
    p = addTopologyVariants(p, 'V57E', 'v1').params;
    p = changeVariantClass(p, 'v1', { mark: 'square', color: '#112233', name: 'No current' });
    expect(p.markers![0]).toMatchObject({ label: 'V57E', residue: 57, mark: 'square', color: '#112233', variantClass: 'v1' });
    expect(layoutTopology(p).markers[0]).toMatchObject({ mark: 'square', color: '#112233' });
    const gone = removeVariantClass(p, 'v1');
    expect(gone.variantClasses).toBeUndefined();
    expect(gone.markers![0]).toMatchObject({ label: 'V57E', mark: 'square', color: '#112233' });
    expect(gone.markers![0]!.variantClass).toBeUndefined();
    expect(layoutTopology(gone).key).toEqual([]);
  });
});

describe('marking variants on the chain', () => {
  it('puts each at its residue, with the mark and color of its class and its label beside it', () => {
    let p = addVariantClass(addVariantClass(diagram()).params).params;
    const one = addTopologyVariants(p, 'V57E', 'v1');
    expect(one.problems).toEqual([]);
    expect(one.added).toHaveLength(1);
    const at = topologyResiduePlace(p, 57)!;
    expect(one.params.markers![0]).toMatchObject({ at: at.id, share: at.share, residue: 57, label: 'V57E', mark: 'star', color: '#c0392b', variantClass: 'v1' });
    // several at once, in another class; they are listed by residue
    p = addTopologyVariants(one.params, 'A30T, p.Gly10Arg; L80P', 'v2').params;
    expect(topologyVariants(p).map((m) => [m.label, m.residue, m.variantClass])).toEqual([['p.Gly10Arg', 10, 'v2'], ['A30T', 30, 'v2'], ['V57E', 57, 'v1'], ['L80P', 80, 'v2']]);
    const drawn = layoutTopology(p);
    expect(drawn.markers).toHaveLength(4);
    expect(drawn.texts.filter((t) => t.role === 'marker').map((t) => t.text).sort()).toEqual(['A30T', 'L80P', 'V57E', 'p.Gly10Arg']);
    // what is stored passes the check of a saved file
    const kept = IllustrationSchema.safeParse({ id: 'drawing-1', name: 'Made-up drawing', widthMm: 80, heightMm: 60, nextPart: 2, parts: [{ id: 'part-1', type: 'topology', name: 'Topology', place: { xMm: 40, yMm: 30 }, params: p }] });
    expect(kept.success ? [] : kept.error.issues).toEqual([]);
  });

  it('leaves out what it cannot place and says why, and still marks the rest', () => {
    const p = addVariantClass(diagram()).params;
    const got = addTopologyVariants(p, 'V57E, T95A, hello, V57E', 'v1');
    expect(got.added).toHaveLength(1);
    expect(got.problems).toEqual(['T95A: residue 95 is beyond the end of the chain (90 residues)', '“hello” is not read as a variant. Type it such as V57E, p.Val57Glu or R123*', 'V57E is already marked as Loss of function']);
    expect(() => addTopologyVariants(p, 'V57E', 'nope')).toThrow('Choose a class for the variant first');
    expect(() => addTopologyVariants(p, ' , ', 'v1')).toThrow('Type a variant, such as V57E');
  });

  it('needs a diagram that knows its residue numbers, and says so for one that does not', () => {
    const plain = addVariantClass(topologyFromNumbers({ repeats: 1, helices: 4 })).params;
    expect(topologyKnowsResidues(plain)).toBe(false);
    expect(topologyKnowsResidues(diagram())).toBe(true);
    expect(() => addTopologyVariants(plain, 'V57E', 'v1')).toThrow('This diagram does not know its residue numbers, so it cannot place a variant. Read the diagram from a UniProt entry, or add a marker by hand');
  });
});

describe('the key of the classes', () => {
  it('names each class that has a variant on the chain, under the diagram, and can be left out', () => {
    let p = addVariantClass(addVariantClass(diagram()).params).params;
    const bare = layoutTopology(p);
    // classes with no variant yet are not in the key
    expect(bare.key).toEqual([]);
    p = addTopologyVariants(p, 'V57E', 'v2').params;
    const drawn = layoutTopology(p);
    expect(drawn.key.map((k) => [k.id, k.mark, k.color])).toEqual([['v2', 'triangle', '#2471a3']]);
    const name = drawn.texts.find((t) => t.role === 'key')!;
    expect(name).toMatchObject({ text: 'Gain of function', anchor: 'start', on: 'v2' });
    // under everything that was there, and inside the box of the diagram
    const without = layoutTopology({ ...p, variantKey: false });
    expect(without.key).toEqual([]);
    expect(drawn.key[0]!.at[1]).toBeGreaterThan(without.box.y1);
    expect(drawn.box.y1).toBeGreaterThan(without.box.y1);
    expect(drawn.box.y1).toBeGreaterThanOrEqual(name.at[1]);
    expect(drawn.box.x0).toBeLessThanOrEqual(drawn.key[0]!.at[0]);
  });
});
