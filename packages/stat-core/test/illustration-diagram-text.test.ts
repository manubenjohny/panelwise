/**
 * What the user changes in a topology diagram and a domain map piece by piece: where each text stands and how
 * it is written, domains outside the membrane (from a UniProt entry or of their own), and how the lipids look.
 * The entry is made up.
 */
import { describe, expect, it } from 'vitest';
import {
  addDomain,
  addDomainMarker,
  addDrawnPart,
  addIllustration,
  addTopologyDomain,
  addTopologyMarker,
  addTopologyVariants,
  addVariantClass,
  changeDrawnPart,
  changeTextLook,
  changeTopologyDomain,
  changeTopologyLink,
  createEmptyWorkspace,
  defaultDomainMap,
  defaultPart,
  domainMapPatch,
  domainMapTextBoxes,
  drawPart,
  findIllustration,
  IllustrationSchema,
  layoutTopology,
  lipidTailColor,
  moveDomainMapText,
  moveTopologyDomain,
  moveTopologyText,
  placeDiagramText,
  readUniProt,
  removeDomain,
  removeTopologyDomain,
  removeTopologyElement,
  removeTopologyMarker,
  topologyDomainFrom,
  topologyDomainSizeAt,
  topologyFromNumbers,
  topologyFromUniProt,
  topologyPatch,
  topologyPieceAt,
  topologyPieceBox,
  topologyTextBoxes,
  type DrawnPart,
  type MembranePart,
  type SceneNode,
  type TopologyParams,
} from '../src/index.js';

const line = (key: string, from: number, to: number, note = '') => `FT   ${key.padEnd(16)}${from}..${to}\n${note ? `FT                   /note="${note}"\n` : ''}`;
const ENTRY =
  'ID   MADE_MOUSE              Reviewed;         420 AA.\nAC   P00000;\nDE   RecName: Full=Made-up channel;\n' +
  line('TOPO_DOM', 1, 99, 'Cytoplasmic') +
  line('DOMAIN', 20, 80, 'T1') +
  line('TRANSMEM', 100, 120, 'Helical; Name=S1') +
  line('TRANSMEM', 140, 160, 'Helical; Name=S2') +
  line('REGION', 100, 160, 'Sensor') +
  line('REGION', 180, 200, 'Hinge') +
  line('DOMAIN', 220, 340, 'Cyclic nucleotide-binding') +
  line('COILED', 360, 400) +
  '//\n';
const made = topologyFromUniProt(readUniProt(ENTRY), 'made.txt').params;
const from = (name: string) => topologyDomainFrom(made.source!.domains!.find((d) => d.name === name)!);
const ctx = { look: 'flat' as const, ink: '#1d1d1f', paper: '#ffffff', fontFamily: 'Arial' };
const nodesOf = (type: 'topology' | 'domains', params: unknown, place: Partial<DrawnPart['place']> = {}): SceneNode[] => {
  const part = { id: 'p', name: 'Diagram', type, place: { xMm: 0, yMm: 0, ...place }, params } as DrawnPart;
  const { art, top } = drawPart(part, part.place, ctx);
  return [...art, ...top];
};
const texts = (nodes: SceneNode[]) => nodes.filter((n): n is Extract<SceneNode, { kind: 'text' }> => n.kind === 'text');
const textBox = (p: TopologyParams, key: string) => topologyTextBoxes(p).find((t) => t.key === key)!;
/** Through the saved file and back. */
const reopened = (params: TopologyParams): TopologyParams => {
  let ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: 'scheme', name: 'Scheme', widthMm: 120, heightMm: 90 });
  const added = addDrawnPart(ws, 'scheme', { ...defaultPart('topology', [60, 45]), params } as Parameters<typeof addDrawnPart>[2]);
  ws = added.workspace;
  const read = IllustrationSchema.parse(JSON.parse(JSON.stringify(findIllustration(ws, 'scheme'))));
  return (read.parts[0] as Extract<DrawnPart, { type: 'topology' }>).params;
};

describe('the texts of a topology diagram', () => {
  it('moves one text by as much as it was dragged, and back', () => {
    const before = textBox(made, 'helix:h1').box;
    const moved = moveTopologyText(made, 'helix:h1', [3, -8]);
    const after = textBox(moved, 'helix:h1');
    expect(after.moved).toBe(true);
    expect(after.box.x0 - before.x0).toBeCloseTo(3, 2);
    expect(after.box.y0 - before.y0).toBeCloseTo(-8, 2);
    // the others stay
    expect(textBox(moved, 'helix:h2').box).toEqual(textBox(made, 'helix:h2').box);
    // a second move adds to the first
    expect(textBox(moveTopologyText(moved, 'helix:h1', [1, 1]), 'helix:h1').box.x0 - before.x0).toBeCloseTo(4, 2);
    expect(placeDiagramText(moved, 'helix:h1', null).textAt).toBeUndefined();
  });

  it('keeps the label of a variant tied to its mark wherever it is dragged', () => {
    let p = addVariantClass(made).params;
    p = addTopologyVariants(p, 'V110E', p.variantClasses![0]!.id).params;
    const id = p.markers![0]!.id;
    const lines = (q: TopologyParams) => nodesOf('topology', q).filter((n) => n.kind === 'line' || n.kind === 'path').length;
    const moved = moveTopologyText(p, `marker:${id}`, [18, -14]);
    const mark = layoutTopology(moved).markers[0]!;
    expect(mark.at).toEqual(layoutTopology(p).markers[0]!.at);
    // a line leads from the mark to the label that stands away from it
    expect(lines(moved)).toBeGreaterThanOrEqual(lines(p));
    const label = textBox(moved, `marker:${id}`);
    expect(label.text).toBe('V110E');
    expect(label.box.x0 - textBox(p, `marker:${id}`).box.x0).toBeCloseTo(18, 1);
    expect(removeTopologyMarker(moved, id).textAt).toBeUndefined();
  });

  it('writes all texts, or one, in another size, font, weight and color', () => {
    const all = changeTextLook(made, null, { sizePt: 6, fontFamily: 'Courier New' });
    const one = changeTextLook(all, 'helix:h2', { sizePt: 10, bold: true, italic: true, underline: true, color: '#2471a3', turnDeg: 90 });
    const shown = texts(nodesOf('topology', one));
    const s1 = shown.find((t) => t.text === 'S1')!;
    const s2 = shown.find((t) => t.text === 'S2')!;
    expect([s1.fontSizePt, s1.fontFamily]).toEqual([6, 'Courier New']);
    expect(s2).toMatchObject({ fontSizePt: 10, fontFamily: 'Courier New', fill: '#2471a3', rotateDeg: 90 });
    expect(JSON.stringify(s2)).toMatch(/bold/);
    expect(JSON.stringify(s2)).toMatch(/italic/);
    // a usual value is not stored
    expect(changeTextLook(one, 'helix:h2', { sizePt: undefined, bold: undefined, italic: undefined, underline: undefined, color: undefined, turnDeg: undefined }).textLooks).toBeUndefined();
  });

  it('leaves an older diagram as it was drawn', () => {
    const old = topologyFromNumbers({ repeats: 1, helices: 3, start: 'inside', prefix: 'S' });
    expect(old).not.toHaveProperty('textLook');
    expect(new Set(texts(nodesOf('topology', old)).map((t) => t.fontSizePt))).toEqual(new Set([8]));
  });
});

describe('domains outside the membrane', () => {
  it('lists what the entry names, and draws only what is chosen', () => {
    expect(made.source!.domains!.map((d) => [d.name, d.from, d.to])).toEqual([
      ['T1', 20, 80],
      ['Sensor', 100, 160],
      ['Hinge', 180, 200],
      ['Cyclic nucleotide-binding', 220, 340],
      ['Coiled coil', 360, 400],
    ]);
    expect(made.domains).toBeUndefined();
    expect(from('Hinge').shape).toBe('stretch');
    expect(from('Coiled coil').shape).toBe('box');
    expect(from('T1').shape).toBeUndefined();
  });

  it('puts a domain on the tail its residues are on, and the chain runs through it', () => {
    const { params, id } = addTopologyDomain(made, from('T1'));
    const layout = layoutTopology(params);
    const shape = layout.domains.find((d) => d.id === id)!;
    const tail = layout.links.find((l) => l.id === 'n')!;
    expect(tail.through?.some((piece) => piece.domain === id)).toBe(true);
    // inside the cell, clear of the membrane
    const inside = layout.domains[0]!.box;
    expect(inside.y0).toBeGreaterThan(5);
    expect(topologyPieceAt(params, [(shape.box.x0 + shape.box.x1) / 2, (shape.box.y0 + shape.box.y1) / 2])).toMatchObject({ kind: 'domain', id });
    expect(topologyPieceBox(params, { kind: 'domain', id })).toBeTruthy();
    expect(texts(nodesOf('topology', params)).map((t) => t.text)).toContain('T1');
  });

  it('draws a region over helices as a color of those helices, not as a shape of its own', () => {
    const { params } = addTopologyDomain(made, { ...from('Sensor'), shape: 'stretch', color: '#c0392b' });
    expect(layoutTopology(params).domains).toHaveLength(0);
    expect(layoutTopology(params).stretches.length).toBeGreaterThan(0);
    expect(JSON.stringify(nodesOf('topology', params))).toContain('#c0392b');
  });

  it('takes a domain of the user on any loop or tail of a diagram without residues', () => {
    const plain = topologyFromNumbers({ repeats: 1, helices: 3, start: 'inside', prefix: 'S' });
    const { params, id } = addTopologyDomain(plain, { name: 'Made up', at: 'h1', link: true, share: 0.5, color: '#9fc3a8' });
    const before = layoutTopology(params).domains.find((d) => d.id === id)!.box;
    const moved = layoutTopology(moveTopologyDomain(params, id, [4, -3])).domains[0]!.box;
    expect([moved.x0 - before.x0, moved.y0 - before.y0].map((v) => Math.round(v * 100) / 100)).toEqual([4, -3]);
    const size = topologyDomainSizeAt(params, id, [before.x1 + 2, before.y1 + 3])!;
    expect(size.widthMm).toBeGreaterThan(before.x1 - before.x0);
    const larger = layoutTopology(changeTopologyDomain(params, id, size)).domains[0]!.box;
    expect(larger.x1 - larger.x0).toBeCloseTo(size.widthMm, 2);
    // the loop it is on can be made longer, and it stays on it
    expect(layoutTopology(changeTopologyLink(params, 'h1', { sizeMm: 12 })).domains).toHaveLength(1);
    expect(removeTopologyDomain(moveTopologyText(params, `domain:${id}`, [2, 2]), id)).not.toHaveProperty('textAt');
    expect(removeTopologyDomain(params, id).domains).toBeUndefined();
  });

  it('writes a long name in two lines', () => {
    const { params, id } = addTopologyDomain(made, from('Cyclic nucleotide-binding'));
    const lines = texts(nodesOf('topology', params)).map((t) => t.text);
    expect(lines).toContain('Cyclic nucleotide-');
    expect(lines).toContain('binding');
    expect(textBox(params, `domain:${id}`).text).toBe('Cyclic nucleotide-binding');
  });

  it('keeps several domains of one tail apart and in order', () => {
    const p = ['Hinge', 'Cyclic nucleotide-binding', 'Coiled coil'].reduce((q, name) => addTopologyDomain(q, from(name)).params, made);
    const [first, second] = layoutTopology(p).domains.map((d) => d.box);
    expect(second!.y0).toBeGreaterThan(first!.y1);
  });

  it('keeps domains by residues when a helix is taken away, and drops what hung on a loop that is gone', () => {
    const plain = topologyFromNumbers({ repeats: 1, helices: 3, start: 'inside', prefix: 'S' });
    const p = addTopologyDomain(plain, { name: 'On the loop', at: 'h2', link: true, share: 0.5 }).params;
    expect(() => layoutTopology(removeTopologyElement(p, 'h2'))).not.toThrow();
    const q = addTopologyDomain(made, from('T1')).params;
    expect(removeTopologyElement(q, 'h1').domains).toHaveLength(1);
  });
});

describe('the lipids of a membrane', () => {
  const membrane = (params: Partial<MembranePart['params']>): string => {
    const part = { ...defaultPart('membrane', [40, 30]), id: 'm', name: 'Membrane' } as MembranePart;
    return JSON.stringify(drawPart({ ...part, params: { ...part.params, draw: 'lipids', ...params } } as DrawnPart, part.place, ctx));
  };
  it('takes colors for the heads of each side and for the tails, and a second kind of lipid', () => {
    const usual = membrane({ color: '#e0a030' });
    expect(usual).toContain(lipidTailColor('#e0a030'));
    const own = membrane({ color: '#e0a030', lipids: { tailColor: '#7a9e5a', innerColor: '#9cc4cc', second: { color: '#d1495b', percent: 25 } } });
    for (const color of ['#e0a030', '#7a9e5a', '#9cc4cc', '#d1495b']) expect(own).toContain(color);
    expect(own).not.toContain(lipidTailColor('#e0a030'));
  });
  it('draws fewer lipids when they are larger or stand farther apart', () => {
    const count = (s: string): number => s.length;
    expect(count(membrane({ lipids: { gapMm: 2 } }))).toBeLessThan(count(membrane({})));
    expect(count(membrane({ lipids: { headMm: 2.4 } }))).toBeLessThan(count(membrane({})));
  });
  it('colors about as many lipids as asked', () => {
    const heads = (lipids: MembranePart['params']['lipids']) => (membrane({ lipids }).match(/#d1495b/g) ?? []).length;
    expect(heads({ second: { color: '#d1495b', percent: 50 } })).toBeGreaterThanOrEqual(heads({ second: { color: '#d1495b', percent: 10 } }));
  });
});

describe('saving', () => {
  it('keeps texts, looks, domains, lipids and the list of the entry in the file', () => {
    let p = addTopologyDomain(made, { ...from('T1'), color: '#c0392b' }).params;
    p = moveTopologyDomain(p, p.domains![0]!.id, [3, 2]);
    p = moveTopologyText(p, 'side:outside', [-2, 1]);
    p = changeTextLook(p, null, { fontFamily: 'Arial', sizePt: 7 });
    p = changeTextLook(p, 'end:n', { bold: true, color: '#2471a3', turnDeg: 30 });
    p = { ...p, membrane: { ...p.membrane!, draw: 'lipids', reachMm: 9, between: '#f6efe0', lipids: { headMm: 1.1, gapMm: 0.4, tailColor: '#7a9e5a', innerColor: '#9cc4cc', second: { color: '#d1495b', percent: 20, side: 'outer' } } } };
    expect(reopened(p)).toEqual(p);
  });

  it('a change to none of them takes them out of the stored part', () => {
    let ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: 'scheme', name: 'Scheme', widthMm: 120, heightMm: 90 });
    const withText = moveTopologyText(made, 'end:n', [2, 2]);
    const added = addDrawnPart(ws, 'scheme', { ...defaultPart('topology', [60, 45]), params: withText } as Parameters<typeof addDrawnPart>[2]);
    ws = changeDrawnPart(added.workspace, 'scheme', added.partId, { params: topologyPatch(placeDiagramText(withText, null, null)) });
    expect((findIllustration(ws, 'scheme')!.parts[0] as Extract<DrawnPart, { type: 'topology' }>).params.textAt).toBeUndefined();
  });
});

describe('a mirrored diagram', () => {
  it('shows its texts the right way round, on the side they belong to', () => {
    const names = (flipped: boolean) => texts(nodesOf('topology', made, { flipped })).sort((a, b) => a.x - b.x).map((t) => t.text).filter((t) => /^S\d/.test(t));
    expect(names(true)).toEqual([...names(false)].reverse());
  });
});

describe('the texts of a domain map', () => {
  it('moves and writes one text or all of them', () => {
    let p = defaultDomainMap();
    const added = addDomain(p, { name: 'Made up', from: 10, to: 60 });
    p = addDomainMarker(added.params, 30, { label: 'S30' }).params;
    const key = `domain:${added.id}`;
    const at = (q: typeof p) => domainMapTextBoxes(q).find((t) => t.key === key)!;
    const moved = moveDomainMapText(p, key, [5, -7]);
    expect(at(moved).box.x0 - at(p).box.x0).toBeCloseTo(5, 2);
    expect(at(moved).moved).toBe(true);
    const shown = texts(nodesOf('domains', changeTextLook(moved, key, { bold: true, sizePt: 11 })));
    expect(shown.find((t) => t.text === 'Made up')!.fontSizePt).toBe(11);
    expect(domainMapPatch(moved)).toHaveProperty('textAt');
    expect(removeDomain(moved, added.id).textAt).toBeUndefined();
  });
});
