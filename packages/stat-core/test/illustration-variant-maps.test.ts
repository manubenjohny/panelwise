/**
 * Variant maps that hold many variants: several at one residue, labels that would run into each other, and a
 * key that counts. On a topology diagram and on a domain map. The entry and the variants are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  addDomainMarker,
  addDomainVariants,
  addTopologyVariants,
  addVariantClass,
  boxesTouch,
  changeVariantClass,
  combinedLabel,
  defaultDomainMap,
  domainVariants,
  DOMAIN_MARK,
  estimateTextWidthMm,
  IllustrationSchema,
  layoutDomainMap,
  layoutTopology,
  readUniProt,
  removeVariantClass,
  textBoxAt,
  topologyFromUniProt,
  type DomainMapParams,
  type MarkBox,
  type TopologyParams,
} from '../src/index.js';

const ENTRY = ['ID   MADE_UPTWO               Reviewed;         90 AA.', 'AC   X0MADE7;', 'DE   RecName: Full=Made-up carrier;', 'FT   TOPO_DOM        1..20', 'FT                   /note="Cytoplasmic"', 'FT   TRANSMEM        21..41', 'FT                   /note="Helical"', 'FT   TRANSMEM        50..70', 'FT                   /note="Helical"', '//'].join('\n');
const diagram = (): TopologyParams => addVariantClass(addVariantClass(topologyFromUniProt(readUniProt(ENTRY), 'made-up.txt').params).params).params;
const map = (): DomainMapParams => addVariantClass(addVariantClass(defaultDomainMap()).params).params;

const LETTER = 1.5;
const TEXT = 2.9;
/** The boxes of the labels of the marks, as they are written. */
const labelBoxes = (texts: { text: string; at: [number, number]; anchor: 'start' | 'middle' | 'end'; role: string }[]): MarkBox[] =>
  texts.filter((t) => t.role === 'marker').map((t) => textBoxAt(t.at, t.anchor, Math.max(t.text.length * LETTER, estimateTextWidthMm(t.text, 8, false)), TEXT));
const noneTouch = (boxes: MarkBox[]): boolean => boxes.every((a, i) => boxes.every((b, j) => j <= i || !boxesTouch(a, b)));

describe('one label for the variants of one residue', () => {
  it('joins changes of the same residue, and lists others', () => {
    expect(combinedLabel(['V57E', 'V57G'])).toBe('V57E/G');
    expect(combinedLabel(['V57E', 'V57G', 'V57del'])).toBe('V57E/G/del');
    expect(combinedLabel(['V57E', undefined, ' '])).toBe('V57E');
    expect(combinedLabel(['p.Val57Glu', 'site'])).toBe('p.Val57Glu, site');
    expect(combinedLabel(['V57E', 'V57E'])).toBe('V57E');
    expect(combinedLabel([])).toBe('');
  });
});

describe('a topology diagram with many variants', () => {
  it('sets the variants of one residue side by side on a helix, with one label for all of them', () => {
    let p = addTopologyVariants(diagram(), 'V57E', 'v1').params;
    const one = layoutTopology(p);
    p = addTopologyVariants(p, 'V57G V57del', 'v2').params;
    const l = layoutTopology(p);
    expect(l.markers).toHaveLength(3);
    // in a row across the helix, about the place of the residue, none on another
    const xs = l.markers.map((m) => m.at[0]);
    expect(new Set(l.markers.map((m) => m.at[1])).size).toBe(1);
    expect(xs[1]! - xs[0]!).toBeGreaterThan(1.6);
    expect((xs[0]! + xs[2]!) / 2).toBeCloseTo(one.markers[0]!.at[0], 2);
    // each with the mark of its class
    expect(l.markers.map((m) => m.mark)).toEqual(['star', 'triangle', 'triangle']);
    const labels = l.texts.filter((t) => t.role === 'marker');
    expect(labels.map((t) => t.text)).toEqual(['V57E/G/del']);
    expect(l.leaders).toHaveLength(1);
  });

  it('stacks the variants of one residue of a loop away from the chain', () => {
    const p = addTopologyVariants(diagram(), 'A10T A10V', 'v1').params;
    const l = layoutTopology(p);
    const [a, b] = l.markers;
    expect(Math.hypot(b!.at[0] - a!.at[0], b!.at[1] - a!.at[1])).toBeCloseTo(1.8, 2);
    expect(l.texts.filter((t) => t.role === 'marker').map((t) => t.text)).toEqual(['A10T/V']);
  });

  it('leaves a diagram with one variant as it was', () => {
    const p = addTopologyVariants(diagram(), 'V57E', 'v1').params;
    const l = layoutTopology(p);
    const label = l.texts.find((t) => t.role === 'marker')!;
    // straight above its mark, with a straight line of two points to it
    expect(label.at[0]).toBeCloseTo(l.markers[0]!.at[0], 3);
    expect(l.leaders).toEqual([[expect.anything(), expect.anything()]]);
    expect(l.leaders[0]![0]![0]).toBe(l.leaders[0]![1]![0]);
  });

  it('makes room for labels that would run into each other: none touches another, each has a line to its mark', () => {
    // seven variants within thirteen residues of one helix and its loop
    let p = addTopologyVariants(diagram(), 'L52P V55E V57E G59R A61T', 'v1').params;
    p = addTopologyVariants(p, 'S63L T66M', 'v2').params;
    const l = layoutTopology(p);
    const labels = l.texts.filter((t) => t.role === 'marker');
    expect(labels).toHaveLength(7);
    expect(noneTouch(labelBoxes(l.texts))).toBe(true);
    expect(l.leaders).toHaveLength(7);
    // a label that had to move has a line with a bend in it
    expect(l.leaders.some((line) => line.length === 3)).toBe(true);
    // every label is inside the box of the diagram
    for (const b of labelBoxes(l.texts)) {
      expect(b.x0).toBeGreaterThanOrEqual(l.box.x0 - 0.01);
      expect(b.x1).toBeLessThanOrEqual(l.box.x1 + 0.01);
      expect(b.y0).toBeGreaterThanOrEqual(l.box.y0 - 0.01);
    }
  });

  it('keeps labels beside marks of a loop off each other', () => {
    const p = addTopologyVariants(diagram(), 'A2T A6V A10T A14S A18G', 'v1').params;
    const l = layoutTopology(p);
    expect(l.texts.filter((t) => t.role === 'marker')).toHaveLength(5);
    expect(noneTouch(labelBoxes(l.texts))).toBe(true);
    // none lies on a mark either
    const marks = l.markers.map((m): MarkBox => ({ x0: m.at[0] - 0.8, y0: m.at[1] - 0.8, x1: m.at[0] + 0.8, y1: m.at[1] + 0.8 }));
    for (const b of labelBoxes(l.texts)) expect(marks.some((m) => boxesTouch(m, b))).toBe(false);
    // nor on a name that the diagram writes itself
    const own = l.texts.filter((t) => t.role !== 'marker' && t.role !== 'key').map((t) => textBoxAt(t.at, t.anchor, Math.max(t.text.length * LETTER, estimateTextWidthMm(t.text, 8, false)), TEXT));
    for (const b of labelBoxes(l.texts)) expect(own.some((m) => boxesTouch(m, b))).toBe(false);
    // neighbors that fall on one place of a short tail share it, and their label names both
    const near = layoutTopology(addTopologyVariants(diagram(), 'A8T A9V', 'v1').params);
    expect(near.texts.filter((t) => t.role === 'marker').map((t) => t.text)).toEqual(['A8T, A9V']);
  });

  it('counts the variants of each class in the key when that is asked for', () => {
    let p = addTopologyVariants(diagram(), 'V57E V57G A10T', 'v1').params;
    p = addTopologyVariants(p, 'S63L', 'v2').params;
    expect(layoutTopology(p).texts.filter((t) => t.role === 'key').map((t) => t.text)).toEqual(['Loss of function', 'Gain of function']);
    const counted = layoutTopology({ ...p, variantKey: 'counts' });
    expect(counted.texts.filter((t) => t.role === 'key').map((t) => t.text)).toEqual(['Loss of function (3)', 'Gain of function (1)']);
    expect(counted.box.x1).toBeGreaterThanOrEqual(counted.key[0]!.at[0] + 2.5 + 'Loss of function (3)'.length * LETTER - 0.01);
    expect(layoutTopology({ ...p, variantKey: false }).key).toEqual([]);
  });
});

describe('a domain map with variants', () => {
  it('marks typed variants at their residues, each with the mark of its class, and says what it cannot place', () => {
    const made = addDomainVariants(map(), 'V57E, R300W p.Gly450Asp X9999Y hello', 'v1');
    expect(made.added).toHaveLength(3);
    expect(made.problems).toEqual(['X9999Y: residue 9999 is not on this chain (residues 1 to 600)', '“hello” is not read as a variant. Type it such as V57E, p.Val57Glu or R123*']);
    expect(domainVariants(made.params).map((m) => [m.residue, m.label, m.variantClass])).toEqual([[57, 'V57E', 'v1'], [300, 'R300W', 'v1'], [450, 'p.Gly450Asp', 'v1']]);
    expect(addDomainVariants(made.params, 'V57E', 'v1').problems).toEqual(['V57E is already marked as Loss of function']);
    expect(() => addDomainVariants(map(), 'V57E', 'nope')).toThrow('Choose a class for the variant first');
    const l = layoutDomainMap(made.params);
    expect(l.markers.map((m) => m.mark)).toEqual(['star', 'star', 'star']);
    // a class that changes takes its variants along; one that is taken away leaves them as marks that look the same
    const changed = changeVariantClass(made.params, 'v1', { mark: 'square', color: '#112233' });
    expect(layoutDomainMap(changed).markers[0]).toMatchObject({ mark: 'square', color: '#112233' });
    const gone = removeVariantClass(changed, 'v1');
    expect(gone.markers![0]).toMatchObject({ label: 'V57E', mark: 'square', color: '#112233' });
    expect(gone.markers![0]!.variantClass).toBeUndefined();
  });

  it('stands the variants of one residue on one stem, one above the other, with one label on top', () => {
    let p = addDomainVariants(map(), 'V57E', 'v1').params;
    p = addDomainVariants(p, 'V57G V57del', 'v2').params;
    const l = layoutDomainMap(p);
    expect(l.markers).toHaveLength(3);
    expect(new Set(l.markers.map((m) => m.at[0])).size).toBe(1);
    const ys = l.markers.map((m) => m.at[1]);
    expect(ys[0]! - ys[1]!).toBeCloseTo(DOMAIN_MARK.sizeMm + 0.25, 3);
    expect(ys[1]! - ys[2]!).toBeCloseTo(DOMAIN_MARK.sizeMm + 0.25, 3);
    // one stem, and one label above the topmost mark
    expect(l.leaders.filter((s) => s[s.length - 1]![1] < -3)).toHaveLength(1);
    const labels = l.texts.filter((t) => t.role === 'marker');
    expect(labels.map((t) => t.text)).toEqual(['V57E/G/del']);
    expect(labels[0]!.at[1]).toBeLessThan(ys[2]! - DOMAIN_MARK.sizeMm / 2);
    expect(l.box.y0).toBeLessThanOrEqual(labels[0]!.at[1] - TEXT / 2 + 0.6);
  });

  it('writes the labels upright where the marks stand too close for level ones, or as it is told', () => {
    // two neighbors: level, as before
    let p = addDomainVariants(map(), 'G110R L113P', 'v1').params;
    expect(layoutDomainMap(p).texts.filter((t) => t.role === 'marker').every((t) => !t.turn)).toBe(true);
    // six within twenty residues: upright, and the marks stay near their residues
    p = addDomainVariants(p, 'A116T S119L T122M V125E', 'v2').params;
    const crowded = layoutDomainMap(p);
    const labels = crowded.texts.filter((t) => t.role === 'marker');
    expect(labels).toHaveLength(6);
    expect(labels.every((t) => t.turn === -90 && t.anchor === 'start')).toBe(true);
    const xs = crowded.markers.map((m) => m.at[0]);
    xs.slice(1).forEach((x, i) => expect(x - xs[i]!).toBeGreaterThanOrEqual(DOMAIN_MARK.sizeMm));
    expect(xs[5]! - xs[0]!).toBeLessThan(20);
    // level, they would take far more room
    const level = layoutDomainMap({ ...p, markLabels: 'level' });
    expect(level.texts.filter((t) => t.role === 'marker').every((t) => !t.turn)).toBe(true);
    const lx = level.markers.map((m) => m.at[0]);
    expect(lx[5]! - lx[0]!).toBeGreaterThan(xs[5]! - xs[0]! + 10);
    // the box holds the upright labels
    const top = Math.min(...labels.map((t) => t.at[1] - t.text.length * LETTER));
    expect(crowded.box.y0).toBeLessThanOrEqual(top + 0.01);
    expect(layoutDomainMap({ ...addDomainVariants(map(), 'G110R', 'v1').params, markLabels: 'upright' }).texts.find((t) => t.role === 'marker')!.turn).toBe(-90);
  });

  it('draws a key of the classes in use under the map, with the number of variants when that is asked for, and can leave it out', () => {
    let p = addDomainVariants(map(), 'V57E V57G R300W', 'v1').params;
    expect(layoutDomainMap(map()).key).toEqual([]);
    const l = layoutDomainMap(p);
    expect(l.key.map((k) => [k.id, k.mark])).toEqual([['v1', 'star']]);
    const name = l.texts.find((t) => t.role === 'key')!;
    expect(name).toMatchObject({ text: 'Loss of function', anchor: 'start', on: 'v1' });
    const without = layoutDomainMap({ ...p, variantKey: false });
    expect(without.key).toEqual([]);
    expect(l.key[0]!.at[1]).toBeGreaterThan(without.box.y1);
    expect(l.box.y1).toBeGreaterThanOrEqual(name.at[1] + TEXT / 2 - 0.6);
    p = addDomainVariants(p, 'S400L', 'v2').params;
    expect(layoutDomainMap({ ...p, variantKey: 'counts' }).texts.filter((t) => t.role === 'key').map((t) => t.text)).toEqual(['Loss of function (3)', 'Gain of function (1)']);
    // a mark by hand is in no class and not in the key
    const byHand = addDomainMarker(p, 500, { label: 'site' }).params;
    expect(layoutDomainMap({ ...byHand, variantKey: 'counts' }).texts.filter((t) => t.role === 'key')).toHaveLength(2);
  });

  it('leaves the labels of the marks out as a whole when that is asked for', () => {
    const p = addDomainVariants(map(), 'V57E R300W', 'v1').params;
    const bare = layoutDomainMap({ ...p, names: { marks: false } });
    expect(bare.texts.filter((t) => t.role === 'marker')).toEqual([]);
    expect(bare.markers).toHaveLength(2);
  });

  it('is kept by a saved project: classes, variants, the key with numbers and the way the labels are written', () => {
    const p: DomainMapParams = { ...addDomainVariants(map(), 'V57E V57G', 'v1').params, variantKey: 'counts', markLabels: 'upright', names: { marks: false } };
    const t: TopologyParams = { ...addTopologyVariants(diagram(), 'V57E V57G', 'v1').params, variantKey: 'counts' };
    const drawing = {
      id: 'ill',
      name: 'Scheme',
      widthMm: 120,
      heightMm: 80,
      nextPart: 3,
      parts: [
        { id: 'part-1', type: 'domains', name: 'Domain map', place: { xMm: 60, yMm: 20 }, params: p },
        { id: 'part-2', type: 'topology', name: 'Topology', place: { xMm: 60, yMm: 55 }, params: t },
      ],
    };
    const read = IllustrationSchema.safeParse(drawing);
    expect(read.success).toBe(true);
    expect(read.data).toEqual(drawing);
  });
});
