// The topology part: set up with numbers, drawn from its settings, read from a UniProt entry.
// Every entry here is made up: no real protein, accession or name.
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addTopologyElement,
  addTopologyMarker,
  addTopologyResidueMarker,
  buildIllustrationPanelScene,
  changeDrawnPart,
  changeTopologyElement,
  changeTopologyLink,
  changeTopologyMarker,
  createEmptyWorkspace,
  defaultPart,
  describeDrawnParts,
  layoutTopology,
  loopSizeFor,
  parseWorkspace,
  partAt,
  partBox,
  readUniProt,
  removeTopologyElement,
  removeTopologyMarker,
  resizePart,
  TOPOLOGY_STARTS,
  topologyCredit,
  topologyFromNumbers,
  topologyFromUniProt,
  topologyLinkSize,
  topologyNumbers,
  topologyPatch,
  topologyWithNumbers,
  topologyLinkHandle,
  topologyLinkSizeAt,
  topologyPieceAt,
  topologyPieceBox,
  topologyResiduePlace,
  uniProtSites,
  type SceneNode,
  type SigCurveWorkspace,
  type TopologyParams,
  type TopologyPart,
} from '../src/index.js';

const empty = (): SigCurveWorkspace => addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper' }), { id: 'ill', name: 'Scheme', widthMm: 160, heightMm: 60 });
const withTopology = (params?: TopologyParams): { ws: SigCurveWorkspace; id: string } => {
  const part = defaultPart('topology', [80, 30]);
  const added = addDrawnPart(empty(), 'ill', params ? ({ ...part, params } as typeof part) : part);
  return { ws: added.workspace, id: added.partId };
};
const topology = (ws: SigCurveWorkspace): TopologyPart => ws.illustrations![0]!.parts.find((p): p is TopologyPart => p.type === 'topology')!;
/** Every text and path of the drawn panel, wherever it sits in the scene. */
const leaves = (v: unknown): SceneNode[] => {
  if (!v || typeof v !== 'object') return [];
  if (Array.isArray(v)) return v.flatMap(leaves);
  const kind = (v as { kind?: unknown }).kind;
  if (kind === 'text' || kind === 'path') return [v as SceneNode];
  return Object.values(v).flatMap(leaves);
};
const drawn = (ws: SigCurveWorkspace): SceneNode[] => leaves(buildIllustrationPanelScene(ws, 'p', { kind: 'illustration', illustrationId: 'ill' }, 160, 60));
const texts = (ws: SigCurveWorkspace): string[] => drawn(ws).flatMap((n) => (n.kind === 'text' ? [n.text] : []));

/** A made-up entry in the flat text form: two repeats of three helices, a pore loop in each, a sensor helix. */
const ENTRY = `ID   MADE_UPONE               Reviewed;         400 AA.
AC   X0MADE1; X0MADE2;
DE   RecName: Full=Made-up channel subunit {ECO:0000305};
DE   AltName: Full=Another name;
GN   Name=MADE1 {ECO:0000305}; Synonyms=MU1;
OS   Exemplum fictum (Made-up organism).
CC   -!- FUNCTION: Nothing, it is made up.
CC   ---------------------------------------------------------------------------
CC   Copyrighted by the UniProt Consortium, see https://www.uniprot.org/terms
CC   Distributed under the Creative Commons Attribution (CC BY 4.0) License
CC   ---------------------------------------------------------------------------
FT   SIGNAL          1..12
FT                   /evidence="ECO:0000255"
FT   TOPO_DOM        13..40
FT                   /note="Cytoplasmic"
FT                   /evidence="ECO:0000305"
FT   REPEAT          30..190
FT                   /note="I"
FT   TRANSMEM        41..61
FT                   /note="Helical; Name=S1 of repeat I"
FT                   /evidence="ECO:0000255"
FT   TOPO_DOM        62..70
FT                   /note="Extracellular"
FT   TRANSMEM        71..91
FT                   /note="Helical; Voltage-sensor; Name=S2 of repeat
FT                   I"
FT   TRANSMEM        100..120
FT                   /note="Helical; Name=S3 of repeat I"
FT   INTRAMEM        130..138
FT                   /note="Pore-forming"
FT   INTRAMEM        142..150
FT                   /note="Pore-forming"
FT   REPEAT          200..380
FT                   /note="II"
FT   TRANSMEM        210..230
FT                   /note="Helical; Name=S1 of repeat II"
FT   TRANSMEM        240..260
FT                   /note="Helical; Voltage-sensor; Name=S2 of repeat II"
FT   TRANSMEM        270..290
FT                   /note="Helical; Name=S3 of repeat II"
FT   INTRAMEM        300..318
FT                   /note="Pore-forming"
FT   MOD_RES         25
FT                   /note="Phosphoserine"
FT   VARIANT         250
FT                   /note="R -> Q (in a made-up condition)"
FT   VARIANT         X0MADE1-2:33
FT                   /note="Of another isoform: not read"
FT   CARBOHYD        ?
FT                   /note="Unknown place: not read"
SQ   SEQUENCE   400 AA;  44000 MW;  0000000000000000 CRC64;
     MMMMMMMMMM
//
ID   SECOND_ENTRY            Reviewed;          10 AA.
`;

describe('the topology part, set up with numbers', () => {
  it('gives a clean diagram from every starting point', () => {
    for (const start of TOPOLOGY_STARTS) {
      const params = topologyFromNumbers(start.numbers);
      const layout = layoutTopology(params);
      expect(layout.helices.length, start.id).toBe(start.numbers.repeats * start.numbers.helices);
      expect(layout.links.filter((l) => l.kind === 'loop').length, start.id).toBe(params.elements.length - 1);
      expect(layout.links.filter((l) => l.kind !== 'loop').map((l) => l.kind), start.id).toEqual(['ntail', 'ctail']);
      // everything lies in the box, and helices do not overlap
      for (const h of layout.helices) expect(h.box.x0 >= layout.box.x0 && h.box.x1 <= layout.box.x1 && h.box.y0 >= layout.box.y0 && h.box.y1 <= layout.box.y1, start.id).toBe(true);
      layout.helices.slice(1).forEach((h, i) => expect(h.box.x0, start.id).toBeGreaterThan(layout.helices[i]!.box.x1));
    }
  });

  it('four repeats of six: names, charges on S4, a pore loop in each, both ends inside', () => {
    const layout = layoutTopology(topologyFromNumbers({ repeats: 4, helices: 6, poreAfter: 5, chargedHelix: 4 }));
    expect(layout.helices.map((h) => h.name).slice(0, 7)).toEqual(['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S1']);
    expect(layout.helices.filter((h) => h.marks === 'plus').map((h) => h.name)).toEqual(['S4', 'S4', 'S4', 'S4']);
    expect(layout.pores).toHaveLength(4);
    expect(layout.texts.filter((t) => t.role === 'repeat').map((t) => t.text)).toEqual(['I', 'II', 'III', 'IV']);
    expect(layout.texts.filter((t) => t.role === 'end').map((t) => t.text)).toEqual(['N', 'C']);
    const [n, c] = [layout.links.find((l) => l.kind === 'ntail')!, layout.links.find((l) => l.kind === 'ctail')!];
    expect([n.side, c.side]).toEqual(['inside', 'inside']);
    // inside is drawn below, and a pore loop dips in from the outside without crossing
    expect(n.curve[3][1]).toBeGreaterThan(0);
    const pore = layout.pores[0]!;
    expect(pore.curve[0][1]).toBeLessThan(0);
    expect(pore.curve[3][1]).toBe(pore.curve[0][1]);
    // a different color for each repeat, and the repeats are further apart than their helices
    expect(new Set(layout.helices.map((h) => h.color)).size).toBe(4);
    expect(layout.helices[6]!.box.x0 - layout.helices[5]!.box.x1).toBeGreaterThan(layout.helices[1]!.box.x0 - layout.helices[0]!.box.x1);
  });

  it('seven helices from the outside end inside; turned over, the outside is below', () => {
    const params = topologyFromNumbers({ repeats: 1, helices: 7, start: 'outside', prefix: '' });
    const layout = layoutTopology(params);
    expect(layout.helices.map((h) => h.name)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(layout.links.find((l) => l.kind === 'ntail')!.curve[3][1]).toBeLessThan(0);
    expect(layout.links.find((l) => l.kind === 'ctail')!.side).toBe('inside');
    const over = layoutTopology({ ...params, outsideDown: true });
    expect(over.links.find((l) => l.kind === 'ntail')!.curve[3][1]).toBeGreaterThan(0);
    expect(topologyNumbers(params)).toEqual({ repeats: 1, helices: 7, poreAfter: 0, chargedHelix: 0 });
  });

  it('is drawn, saved and read back as a part of a drawing', () => {
    const { ws } = withTopology();
    const part = topology(ws);
    expect(part.name).toBe('Topology');
    expect(partBox(part)).toEqual(layoutTopology(part.params).box);
    // a click anywhere on the diagram takes hold of it; one beside it does not
    expect(partAt(ws, ws.illustrations![0]!, [80, 30])).toBe(part.id);
    expect(partAt(ws, ws.illustrations![0]!, [80, 30 + partBox(part).y1 + 3])).toBeNull();
    expect(texts(ws)).toEqual(expect.arrayContaining(['S1', 'S6', 'N', 'C', 'Outside', 'Inside']));
    const paths = drawn(ws).filter((n) => n.kind === 'path');
    // the membrane, seven loops and tails, a pore loop, six helices and the charges of S4
    expect(paths.length).toBeGreaterThanOrEqual(7 + 1 + 6 + 1);
    const back = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(topology(back).params).toEqual(part.params);
    expect(describeDrawnParts(ws.illustrations![0]!)).toBe('Drawn in Panelwise: 1 topology diagram.');
  });

  it('gets wider and higher when resized, and its names keep their size', () => {
    const { ws, id } = withTopology();
    const before = topology(ws).params;
    const after = topology(resizePart(ws, 'ill', id, 2, 1.5)).params;
    expect(after.helixWidthMm).toBeCloseTo(before.helixWidthMm * 2, 3);
    expect(after.helixHeightMm).toBeCloseTo(before.helixHeightMm * 1.5, 3);
    expect(after.membrane!.thicknessMm).toBeCloseTo(before.membrane!.thicknessMm * 1.5, 3);
    expect(after.elements).toHaveLength(before.elements.length);
  });

  it('finds the piece under a point, and changes one piece at a time', () => {
    let params = topologyFromNumbers({ repeats: 1, helices: 6, poreAfter: 5, chargedHelix: 4 });
    const layout = layoutTopology(params);
    const third = layout.helices[2]!;
    expect(topologyPieceAt(params, [(third.box.x0 + third.box.x1) / 2, 0])).toMatchObject({ kind: 'helix', id: 'h3' });
    const loop = layout.links.find((l) => l.id === 'h1')!;
    expect(topologyPieceAt(params, loop.apex)).toMatchObject({ kind: 'link', id: 'h1' });
    expect(topologyPieceAt(params, [layout.box.x1 + 20, 0])).toBeNull();

    params = changeTopologyElement(params, 'h3', { color: '#aa3344', name: 'VSD', marks: 'minus' });
    expect(layoutTopology(params).helices[2]).toMatchObject({ color: '#aa3344', name: 'VSD', marks: 'minus' });
    params = changeTopologyElement(params, 'h3', { marks: undefined });
    expect(params.elements[2]).not.toHaveProperty('marks');

    // a loop pulled longer; the others stay
    const usual = topologyLinkSize(params, 'h1');
    params = changeTopologyLink(params, 'h1', { sizeMm: 9, name: 'L1' });
    expect(topologyLinkSize(params, 'h1')).toBeCloseTo(9, 3);
    expect(topologyLinkSize(params, 'h2')).toBeCloseTo(usual, 3);
    expect(layoutTopology(params).texts.some((t) => t.role === 'link' && t.text === 'L1')).toBe(true);
    params = changeTopologyLink(params, 'n', { sizeMm: 14 });
    expect(topologyLinkSize(params, 'n')).toBeCloseTo(14, 3);
    params = changeTopologyLink(params, 'h1', { sizeMm: undefined, name: undefined });
    expect(params.elements[0]).not.toHaveProperty('after');

    // one more helix after the last turns the C end over to the other side
    const more = addTopologyElement(params, 'h6', 'helix');
    expect(more.id).toBe('h7');
    expect(layoutTopology(more.params).links.find((l) => l.kind === 'ctail')!.side).toBe('outside');
    expect(removeTopologyElement(more.params, 'h7').elements).toHaveLength(params.elements.length);
  });

  it('gives the box of a piece and the handle of a loop, and the size a loop gets when its handle is dragged', () => {
    const params = topologyFromNumbers({ repeats: 1, helices: 6, poreAfter: 5, chargedHelix: 4 });
    const layout = layoutTopology(params);
    const third = layout.helices[2]!;
    const box = topologyPieceBox(params, { kind: 'helix', id: 'h3' }, 0.5)!;
    expect(box.x0).toBeCloseTo(third.box.x0 - 0.5, 3);
    expect(box.y1).toBeCloseTo(third.box.y1 + 0.5, 3);
    expect(topologyPieceBox(params, { kind: 'helix', id: 'nothing' })).toBeNull();
    expect(topologyPieceBox(params, { kind: 'pore', id: layout.pores[0]!.id })).not.toBeNull();
    // a loop: its handle is its top, and its box holds the whole curve
    const loop = layout.links.find((l) => l.id === 'h1')!;
    const handle = topologyLinkHandle(params, 'h1')!;
    const around = topologyPieceBox(params, { kind: 'link', id: 'h1' }, 0)!;
    expect(handle[0]).toBeCloseTo((loop.curve[0][0] + loop.curve[3][0]) / 2, 2);
    expect(Math.abs(handle[1] - loop.curve[0][1])).toBeCloseTo(topologyLinkSize(params, 'h1'), 2);
    expect(around.y0 <= handle[1] + 1e-6 && handle[1] <= around.y1 + 1e-6).toBe(true);
    expect(around.x0).toBeCloseTo(Math.min(loop.curve[0][0], loop.curve[3][0]), 2);
    // dragged 4 mm further from the membrane, and a little sideways: the handle follows, the other loops stay
    const away = Math.sign(handle[1] - loop.curve[0][1]);
    const size = topologyLinkSizeAt(params, 'h1', [handle[0] + 3, handle[1] + away * 4])!;
    const longer = changeTopologyLink(params, 'h1', { sizeMm: size });
    expect(topologyLinkHandle(longer, 'h1')![1]).toBeCloseTo(handle[1] + away * 4, 2);
    expect(topologyLinkSize(longer, 'h2')).toBeCloseTo(topologyLinkSize(params, 'h2'), 3);
    // never shorter than 0.8 mm, also when dragged across the membrane, and never longer than 60 mm
    expect(topologyLinkSizeAt(params, 'h1', [handle[0], loop.curve[0][1] - away * 30])).toBe(0.8);
    expect(topologyLinkSizeAt(params, 'h1', [handle[0], loop.curve[0][1] + away * 500])).toBe(60);
    // a tail is taken by its end
    const tail = layout.links.find((l) => l.id === 'n')!;
    const end = topologyLinkHandle(params, 'n')!;
    expect(end).toEqual([tail.curve[3][0], tail.curve[3][1]]);
    const out = Math.sign(end[1] - tail.curve[0][1]);
    expect(topologyLinkSizeAt(params, 'n', [end[0], end[1] + out * 5])).toBeCloseTo(topologyLinkSize(params, 'n') + 5, 3);
    expect(topologyLinkHandle(params, 'nothing')).toBeNull();
    expect(topologyLinkSizeAt(params, 'nothing', [0, 0])).toBeNull();
  });

  it('takes other numbers and keeps what was set on the pieces that stay', () => {
    let params = topologyFromNumbers({ repeats: 1, helices: 6, poreAfter: 5, chargedHelix: 4 });
    expect(topologyNumbers(params)).toEqual({ repeats: 1, helices: 6, poreAfter: 5, chargedHelix: 4 });
    params = changeTopologyElement(params, 'h2', { color: '#aa3344', name: 'A' });
    params = changeTopologyLink(params, 'h2', { sizeMm: 8 });
    params = addTopologyMarker(params, { kind: 'helix', id: 'h2', share: 0.5 }, { label: 'here' }).params;
    params = addTopologyMarker(params, { kind: 'helix', id: 'h6', share: 0.5 }, { label: 'gone' }).params;
    const four = topologyWithNumbers({ ...params, color: '#123456' }, { repeats: 4 });
    expect(topologyNumbers(four)).toEqual({ repeats: 4, helices: 6, poreAfter: 5, chargedHelix: 4 });
    expect(four.elements.find((e) => e.id === 'h2')).toMatchObject({ color: '#aa3344', name: 'A', after: { sizeMm: 8 }, repeat: 1 });
    expect(four.color).toBe('#123456');
    // four repeats of six are drawn closer
    expect(four.helixWidthMm).toBeLessThan(params.helixWidthMm);
    const fewer = topologyWithNumbers(params, { helices: 4, poreAfter: 0, chargedHelix: 0 });
    expect(fewer.elements.map((e) => e.id)).toEqual(['h1', 'h2', 'h3', 'h4']);
    expect(fewer.elements[3]).not.toHaveProperty('marks');
    expect(fewer.markers!.map((m) => m.label)).toEqual(['here']);
    // as a change for a part, what is gone is named as gone
    expect(topologyPatch(removeTopologyMarker(fewer, 'm1'))).toMatchObject({ markers: undefined, elements: fewer.elements });
    expect('markers' in topologyPatch(fewer)).toBe(true);
  });

  it('carries markers with labels, which go with their piece', () => {
    let params = topologyFromNumbers({ repeats: 1, helices: 4 });
    const on = addTopologyMarker(params, { kind: 'helix', id: 'h2', share: 0.25 }, { label: 'R123Q', mark: 'star' });
    params = addTopologyMarker(on.params, { kind: 'link', id: 'h3', share: 0.5 }, { label: 'site' }).params;
    const layout = layoutTopology(params);
    expect(layout.markers.map((m) => m.id)).toEqual(['m1', 'm2']);
    const h2 = layout.helices[1]!;
    expect(layout.markers[0]!.at[0]).toBeCloseTo((h2.box.x0 + h2.box.x1) / 2, 3);
    expect(layout.texts.filter((t) => t.role === 'marker').map((t) => t.text)).toEqual(['R123Q', 'site']);
    // the label of a mark on a helix is written outside the membrane, with a thin line to the mark
    const label = layout.texts.find((t) => t.text === 'R123Q')!;
    expect(Math.abs(label.at[1])).toBeGreaterThan(params.helixHeightMm / 2);
    expect(layout.leaders).toHaveLength(1);
    expect(layoutTopology(changeTopologyMarker(params, 'm1', { labelAt: 'right' })).leaders).toHaveLength(0);
    // four repeats of six fit across a two-column figure
    const wide = layoutTopology(topologyFromNumbers({ repeats: 4, helices: 6, poreAfter: 5, chargedHelix: 4 })).box;
    expect(wide.x1 - wide.x0).toBeLessThan(170);
    // taking the helix away takes its marker along; the other stays
    const fewer = removeTopologyElement(params, 'h2');
    expect(fewer.markers!.map((m) => m.id)).toEqual(['m2']);
    expect(removeTopologyMarker(fewer, 'm2')).not.toHaveProperty('markers');
    // on the page
    const { ws, id } = withTopology();
    const marked = changeDrawnPart(ws, 'ill', id, { params: addTopologyMarker(topology(ws).params, { kind: 'helix', id: 'h1', share: 0.5 }, { label: 'here' }).params } as never);
    expect(texts(marked)).toContain('here');
  });
});

describe('a topology read from a UniProt entry', () => {
  it('reads the flat text form: names, numbers, features and the license line of the file', () => {
    const entry = readUniProt(ENTRY);
    expect(entry).toMatchObject({ accession: 'X0MADE1', entryName: 'MADE_UPONE', protein: 'Made-up channel subunit', gene: 'MADE1', organism: 'Exemplum fictum (Made-up organism)', length: 400 });
    expect(entry.license).toBe('Distributed under the Creative Commons Attribution (CC BY 4.0) License');
    expect(entry.features.filter((f) => f.key === 'TRANSMEM')).toHaveLength(6);
    // a note that runs over two lines is one note; a place of another isoform or an unknown place is left out
    expect(entry.features.find((f) => f.first === 71)!.note).toBe('Helical; Voltage-sensor; Name=S2 of repeat I');
    expect(uniProtSites(entry).map((f) => [f.key, f.first, f.note])).toEqual([['MOD_RES', 25, 'Phosphoserine'], ['VARIANT', 250, 'R -> Q (in a made-up condition)']]);
    expect(() => readUniProt('just some text')).toThrow(/not a UniProt entry/);
  });

  it('makes the diagram: sides, repeats, pore loops, loop lengths, source', () => {
    const { params, notes } = topologyFromUniProt(readUniProt(ENTRY), 'made-up.txt');
    expect(params.start).toBe('inside');
    expect(params.names).toEqual({ inside: 'Cytoplasmic', outside: 'Extracellular' });
    expect(params.elements.map((e) => `${e.kind}:${e.name ?? ''}:${e.repeat}`)).toEqual(['helix:S1:1', 'helix:S2:1', 'helix:S3:1', 'pore::1', 'helix:S1:2', 'helix:S2:2', 'helix:S3:2', 'pore::2']);
    // the two pieces of the first dip are one pore loop
    expect(params.elements[3]!.residues).toEqual([130, 150]);
    expect(params.elements.filter((e) => e.marks === 'plus').map((e) => e.name)).toEqual(['S2', 'S2']);
    expect(params.nTail).toEqual({ residues: 40 });
    expect(params.elements[0]!.after).toEqual({ residues: 9 });
    expect(params.elements[7]!.after).toEqual({ residues: 82 });
    expect(params.source).toMatchObject({ database: 'UniProt', accession: 'X0MADE1', entryName: 'MADE_UPONE', fileName: 'made-up.txt', length: 400 });
    expect(notes[0]).toBe('Read from MADE_UPONE: 6 membrane-crossing segments, 2 that dip into the membrane, 2 repeats.');
    expect(notes.join(' ')).toContain('signal peptide (residues 1 to 12)');
    // a longer loop is drawn longer
    expect(loopSizeFor(82)).toBeGreaterThan(loopSizeFor(9));
    const layout = layoutTopology(params);
    expect(topologyLinkSize(params, 'p8')).toBeGreaterThan(topologyLinkSize(params, 'h1'));
    expect(layout.texts.filter((t) => t.role === 'repeat').map((t) => t.text)).toEqual(['I', 'II']);
    expect(() => topologyFromUniProt({ ...readUniProt(ENTRY), features: [] }, 'x.txt')).toThrow(/no membrane-crossing segment/);
  });

  it('says so when the entry does not name a side, and reads the older two-column form', () => {
    const old = ['ID   MADE_OLD                Reviewed;         120 AA.', 'AC   X0MADE9;', 'FT   TRANSMEM     21     41       Helical.', 'FT   TOPO_DOM     42     60       Lumenal.', 'FT   TRANSMEM     61     81       Helical.', '//'].join('\n');
    const made = topologyFromUniProt(readUniProt(old), 'old.txt');
    // the stretch after the first crossing is outside, so the chain begins inside
    expect(made.params.start).toBe('inside');
    expect(made.params.elements.map((e) => e.residues)).toEqual([[21, 41], [61, 81]]);
    const bare = topologyFromUniProt(readUniProt(old.replace(/FT   TOPO_DOM.*\n/, '')), 'old.txt');
    expect(bare.notes.join(' ')).toContain('does not say which side the chain begins on');
  });

  it('reads the JSON form to the same diagram', () => {
    const entry = readUniProt(ENTRY);
    const names: Record<string, string> = { TRANSMEM: 'Transmembrane', TOPO_DOM: 'Topological domain', INTRAMEM: 'Intramembrane', REPEAT: 'Repeat', SIGNAL: 'Signal', MOD_RES: 'Modified residue', VARIANT: 'Natural variant' };
    const json = JSON.stringify({
      primaryAccession: entry.accession,
      uniProtkbId: entry.entryName,
      proteinDescription: { recommendedName: { fullName: { value: entry.protein } } },
      genes: [{ geneName: { value: entry.gene } }],
      organism: { scientificName: 'Exemplum fictum', commonName: 'Made-up organism' },
      sequence: { length: 400 },
      features: entry.features.map((f) => ({ type: names[f.key], location: { start: { value: f.first, modifier: 'EXACT' }, end: { value: f.last, modifier: 'EXACT' } }, description: f.note })),
    });
    const read = readUniProt(json);
    expect(read).toMatchObject({ accession: 'X0MADE1', entryName: 'MADE_UPONE', organism: 'Exemplum fictum (Made-up organism)', length: 400, license: '' });
    expect(topologyFromUniProt(read, 'made-up.json').params.elements).toEqual(topologyFromUniProt(entry, 'made-up.txt').params.elements);
    expect(readUniProt(JSON.stringify({ results: [JSON.parse(json)] })).accession).toBe('X0MADE1');
    expect(() => readUniProt('{"some":"thing"}')).toThrow(/not a UniProt entry/);
  });

  it('puts a marker at a residue, and names the entry in the Source part and the legend', () => {
    const { params } = topologyFromUniProt(readUniProt(ENTRY), 'made-up.txt');
    expect(topologyResiduePlace(params, 51)).toEqual({ kind: 'helix', id: 'h1', share: 0.5 });
    expect(topologyResiduePlace(params, 66)).toMatchObject({ kind: 'link', id: 'h1' });
    expect(topologyResiduePlace(params, 5)).toMatchObject({ kind: 'link', id: 'n' });
    expect(topologyResiduePlace(params, 399)).toMatchObject({ kind: 'link', id: 'p8' });
    expect(topologyResiduePlace(topologyFromNumbers({ repeats: 1, helices: 2 }), 10)).toBeNull();
    const marked = addTopologyResidueMarker(params, 250, { label: 'R250Q' })!;
    expect(marked.params.markers).toEqual([{ id: 'm1', at: 'h6', share: 0.5, mark: 'dot', color: '#d1495b', label: 'R250Q', residue: 250 }]);
    const { ws } = withTopology(marked.params);
    expect(texts(ws)).toContain('R250Q');
    const drawing = ws.illustrations![0]!;
    expect(describeDrawnParts(drawing)).toBe('Drawn in Panelwise: 1 topology diagram. Topology of Made-up channel subunit read from UniProt entry X0MADE1, MADE_UPONE (file made-up.txt; Distributed under the Creative Commons Attribution (CC BY 4.0) License): a schematic, lengths not to scale.');
    expect(topologyCredit(drawing)).toBe('Topology after UniProt X0MADE1 (MADE_UPONE).');
    // a helix added by hand: the Source part says that the pieces are no longer as read
    const more = addTopologyElement(params, 'p8', 'helix').params;
    expect(more.source!.edited).toBe(true);
    expect(describeDrawnParts(withTopology(more).ws.illustrations![0]!)).toContain('(file made-up.txt; Distributed under the Creative Commons Attribution (CC BY 4.0) License), pieces added or taken away by hand since: a schematic');
    expect(changeTopologyElement(params, 'h1', { color: '#aa3344' }).source).not.toHaveProperty('edited');
  });
});
