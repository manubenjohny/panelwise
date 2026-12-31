// The domain map: a protein as a bar with its domains, begun from nothing, read from a UniProt entry, or taken
// from the groups of a molecule. Every entry and structure here is made up.
import { describe, expect, it } from 'vitest';
import {
  addDomain,
  addDomainMarker,
  addDrawnPart,
  addIllustration,
  buildIllustrationPanelScene,
  changeDomain,
  changeDomainMapEnds,
  changeDomainMarker,
  createEmptyWorkspace,
  defaultDomainMap,
  defaultPart,
  describeDrawnParts,
  DOMAIN_COLORS,
  domainAt,
  domainMapFromChain,
  domainMapFromUniProt,
  domainMapResidueAt,
  layoutDomainMap,
  parseWorkspace,
  partAt,
  partBox,
  readUniProt,
  removeDomain,
  removeDomainMarker,
  resizePart,
  safeParseWorkspace,
  topologyCredit,
  type DomainMapParams,
  type DomainMapPart,
  type SceneNode,
  type SigCurveWorkspace,
} from '../src/index.js';
import { helixChain, modelOf } from './support/made-up-structures.js';

const empty = (): SigCurveWorkspace => addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper' }), { id: 'ill', name: 'Scheme', widthMm: 160, heightMm: 60 });
const withMap = (params?: DomainMapParams): { ws: SigCurveWorkspace; id: string } => {
  const part = defaultPart('domains', [80, 30]);
  const added = addDrawnPart(empty(), 'ill', params ? ({ ...part, params } as typeof part) : part);
  return { ws: added.workspace, id: added.partId };
};
const mapOf = (ws: SigCurveWorkspace): DomainMapPart => ws.illustrations![0]!.parts.find((p): p is DomainMapPart => p.type === 'domains')!;
const leaves = (v: unknown): SceneNode[] => {
  if (!v || typeof v !== 'object') return [];
  if (Array.isArray(v)) return v.flatMap(leaves);
  const kind = (v as { kind?: unknown }).kind;
  if (kind === 'text' || kind === 'path') return [v as SceneNode];
  return Object.values(v).flatMap(leaves);
};
const drawn = (ws: SigCurveWorkspace): SceneNode[] => leaves(buildIllustrationPanelScene(ws, 'p', { kind: 'illustration', illustrationId: 'ill' }, 160, 60));
const texts = (ws: SigCurveWorkspace): string[] => drawn(ws).flatMap((n) => (n.kind === 'text' ? [n.text] : []));

/** A made-up entry: a signal peptide, two domains, two repeats, a membrane-crossing helix, a domain inside one of the others. */
const ENTRY = `ID   MADE_UPKIN              Reviewed;         820 AA.
AC   X0MADE9;
DE   RecName: Full=Made-up receptor kinase;
OS   Exemplum fictum (Made-up organism).
CC   Distributed under the Creative Commons Attribution (CC BY 4.0) License
FT   SIGNAL          1..24
FT   DOMAIN          40..130
FT                   /note="Ig-like 1"
FT   DOMAIN          150..240
FT                   /note="Ig-like 2"
FT   REPEAT          250..272
FT                   /note="LRR 1"
FT   REPEAT          275..297
FT                   /note="LRR 2"
FT   TRANSMEM        330..352
FT                   /note="Helical"
FT   DOMAIN          420..700
FT                   /note="Protein kinase"
FT   REGION          500..520
FT                   /note="Activation loop"
FT   DOMAIN          650..690
FT                   /note="Inner piece"
FT   MOD_RES         505
FT                   /note="Phosphotyrosine"
SQ   SEQUENCE   820 AA;
//
`;

describe('a domain map', () => {
  it('begins as a chain of 600 residues with two domains, each at its residues', () => {
    const { ws } = withMap();
    const p = mapOf(ws).params;
    expect([p.first, p.last, p.domains.length]).toEqual([1, 600, 2]);
    const l = layoutDomainMap(p);
    // residue 60 begins 59/600 of the way along a bar of 70 mm
    expect(l.domains[0]!.box.x0).toBeCloseTo(-35 + (59 / 600) * 70, 3);
    expect(l.domains[0]!.box.x1).toBeCloseTo(-35 + (210 / 600) * 70, 3);
    expect([l.domains[0]!.box.y0, l.domains[0]!.box.y1]).toEqual([-2.25, 2.25]);
    // the chain is a thin bar from end to end
    expect([l.chain.x0, l.chain.x1]).toEqual([-35, 35]);
    expect(l.chain.y1 - l.chain.y0).toBeLessThan(1.3);
    expect(texts(ws)).toEqual(expect.arrayContaining(['Domain 1', 'Domain 2', 'N', 'C', '1', '600', '60', '300', '210', '480']));
    // names that fit are written on their domain
    expect(l.texts.filter((t) => t.role === 'domain').every((t) => t.on && t.at[1] === 0)).toBe(true);
    expect(l.leaders).toEqual([]);
  });

  it('is one thing to take hold of, and its text keeps its size when the bar is made longer and higher', () => {
    const { ws, id } = withMap();
    const part = mapOf(ws);
    expect(partAt(ws, ws.illustrations![0]!, [80, 30])).toBe(id);
    expect(partAt(ws, ws.illustrations![0]!, [80, 30 + partBox(part).y1 + 3])).toBeNull();
    const after = mapOf(resizePart(ws, 'ill', id, 2, 1.5)).params;
    expect([after.widthMm, after.heightMm]).toEqual([140, 6.75]);
    expect(after.domains).toEqual(part.params.domains);
    const size = (w: SigCurveWorkspace): number[] => [...new Set(drawn(w).flatMap((n) => (n.kind === 'text' ? [n.fontSizePt] : [])))];
    expect(size(resizePart(ws, 'ill', id, 2, 1.5))).toEqual([8]);
  });

  it('writes a name that does not fit above its domain, and spreads out names that would run into each other', () => {
    let p = defaultDomainMap();
    p = { ...p, domains: [] };
    for (const [name, from, to] of [['A long name', 100, 110], ['Another long name', 118, 128], ['Short', 300, 500]] as const) p = addDomain(p, { name, from, to }).params;
    const l = layoutDomainMap(p);
    const [a, b, c] = ['A long name', 'Another long name', 'Short'].map((t) => l.texts.find((x) => x.text === t)!);
    expect(c!.on).toBe('d3');
    expect(a!.on ?? b!.on).toBeUndefined();
    // both above the bar in one row, side by side
    expect(a!.at[1]).toBe(b!.at[1]);
    expect(a!.at[1]).toBeLessThan(-2.25);
    expect(b!.at[0] - a!.at[0]).toBeGreaterThan(20);
    // a thin line from each to its domain
    expect(l.leaders.length).toBe(2);
    expect(l.leaders[0]![0]![1]).toBe(-2.25);
    // and the box of the part holds them
    expect(l.box.y0).toBeLessThan(a!.at[1] - 1);
    // switched off, no names are written
    expect(layoutDomainMap({ ...p, names: { domains: false } }).texts.some((t) => t.role === 'domain')).toBe(false);
  });

  it('writes the residue numbers of the ends first and leaves out those that would run into another', () => {
    const p: DomainMapParams = { ...defaultDomainMap(), domains: [{ id: 'd1', from: 5, to: 300, color: '#8fa7cf' }, { id: 'd2', from: 302, to: 596, color: '#9fc3a8' }] };
    const numbers = (q: DomainMapParams): string[] => layoutDomainMap(q).texts.filter((t) => t.role === 'number').map((t) => t.text);
    expect(numbers(p)).toEqual(['1', '600', '302']);
    expect(numbers({ ...p, names: { numbers: 'ends' } })).toEqual(['1', '600']);
    expect(numbers({ ...p, names: { numbers: false } })).toEqual([]);
    expect(layoutDomainMap({ ...p, names: { ends: false } }).texts.some((t) => t.role === 'end')).toBe(false);
  });

  it('puts marks on stems above the bar, spreads out those that are near each other, and then writes the names below', () => {
    let p = addDomain({ ...defaultDomainMap(), domains: [] }, { name: 'A name that is too long', from: 100, to: 120 }).params;
    const alone = layoutDomainMap(p).texts.find((t) => t.role === 'domain')!;
    expect(alone.at[1]).toBeLessThan(0);
    const first = addDomainMarker(p, 110, { label: 'G110R' });
    p = addDomainMarker(first.params, 113, { label: 'L113P', mark: 'star', color: '#3b6fb6' }).params;
    p = addDomainMarker(p, 400).params;
    const l = layoutDomainMap(p);
    expect(l.markers.map((m) => [m.id, m.mark, m.color])).toEqual([['m1', 'dot', '#d1495b'], ['m2', 'star', '#3b6fb6'], ['m3', 'dot', '#d1495b']]);
    // all at one height above the bar
    expect(new Set(l.markers.map((m) => m.at[1])).size).toBe(1);
    expect(l.markers[0]!.at[1]).toBeLessThan(-2.25 - 2.4);
    // the two near each other stand apart by the width of their labels; their stems lean
    expect(l.markers[1]!.at[0] - l.markers[0]!.at[0]).toBeGreaterThan(6);
    const stems = l.leaders.filter((s) => s[0]![1] <= 0 && s[s.length - 1]![1] < -3);
    expect(stems.map((s) => s.length)).toEqual([4, 4, 2]);
    // a stem begins on the domain it stands on, or on the thin bar of the chain
    expect(stems[0]![0]![1]).toBe(-2.25);
    expect(stems[2]![0]![1]).toBeGreaterThan(-1);
    // the name moved under the numbers
    expect(layoutDomainMap(p).texts.find((t) => t.role === 'domain')!.at[1]).toBeGreaterThan(2.25 + 3);
    // changed and taken away
    const moved = changeDomainMarker(p, 'm3', { residue: 9999, label: ' ' });
    expect(moved.markers![2]).toEqual({ id: 'm3', residue: 600, mark: 'dot', color: '#d1495b' });
    expect(removeDomainMarker(removeDomainMarker(removeDomainMarker(p, 'm1'), 'm2'), 'm3').markers).toBeUndefined();
  });

  it('adds a domain in the longest free stretch, keeps the ends of a domain in order and on the chain, and removes it', () => {
    const p = defaultDomainMap();
    const added = addDomain(p);
    // free stretches: 1 to 59, 211 to 299, 481 to 600: the last is the longest
    expect(added.params.domains[2]).toEqual({ id: 'd3', name: 'Domain 3', from: 505, to: 576, color: DOMAIN_COLORS[2] });
    const changed = changeDomain(added.params, 'd3', { from: 700, to: 490, name: '  ', shape: 'oval' });
    expect(changed.domains[2]).toEqual({ id: 'd3', from: 490, to: 600, color: DOMAIN_COLORS[2], shape: 'oval' });
    expect(removeDomain(changed, 'd1').domains.map((d) => d.id)).toEqual(['d2', 'd3']);
    // with new ends, a domain that falls off the chain is not drawn, and is kept
    const shorter = changeDomainMapEnds(changed, 1, 250);
    expect(shorter.domains.length).toBe(3);
    expect(layoutDomainMap(shorter).domains.map((d) => d.id)).toEqual(['d1']);
    // an oval is drawn with curves only
    const { ws } = withMap(changed);
    const paths = drawn(ws).filter((n) => n.kind === 'path');
    expect(paths.length).toBe(4);
  });

  it('can be pointed at: the residue and the domain under a point', () => {
    const p = defaultDomainMap();
    expect(domainMapResidueAt(p, [-35, 0])).toBe(1);
    expect(domainMapResidueAt(p, [34.99, 0])).toBe(600);
    expect(domainMapResidueAt(p, [0, 0])).toBe(301);
    expect(domainMapResidueAt(p, [0, 6])).toBeNull();
    expect(domainAt(p, [0, 0])).toBe('d2');
    expect(domainAt(p, [-34, 0])).toBeNull();
  });

  it('is kept in a project, and a map that is not well formed is refused', () => {
    const p = addDomainMarker(defaultDomainMap(), 88, { label: 'G88R' }).params;
    const { ws } = withMap({ ...p, names: { numbers: 'ends' }, color: '#aabbcc' });
    const again = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(mapOf(again).params).toEqual(mapOf(ws).params);
    const wrong = JSON.parse(JSON.stringify(ws));
    wrong.illustrations[0].parts[0].params.domains[0].from = 60.5;
    expect(safeParseWorkspace(wrong).success).toBe(false);
    expect(describeDrawnParts(ws.illustrations![0]!)).toBe('Drawn in Panelwise: 1 domain map.');
  });
});

describe('a domain map from a UniProt entry', () => {
  const read = domainMapFromUniProt(readUniProt(ENTRY), 'made-up.txt');

  it('has the length of the entry and a domain for each feature that is one, without those inside another', () => {
    const p = read.params;
    expect([p.first, p.last]).toEqual([1, 820]);
    expect(p.domains.map((d) => [d.name ?? '', d.from, d.to])).toEqual([
      ['Signal', 1, 24],
      ['Ig-like 1', 40, 130],
      ['Ig-like 2', 150, 240],
      ['LRR 1', 250, 272],
      ['LRR 2', 275, 297],
      ['', 330, 352],
      ['Protein kinase', 420, 700],
    ]);
    // one color for one kind of domain
    const color = (name: string): string => p.domains.find((d) => d.name === name)!.color;
    expect(color('Ig-like 1')).toBe(color('Ig-like 2'));
    expect(color('LRR 1')).toBe(color('LRR 2'));
    expect(color('Ig-like 1')).not.toBe(color('Protein kinase'));
    expect(read.notes).toEqual([
      'Made-up receptor kinase: 820 residues, 7 domains read from made-up.txt.',
      '1 membrane-crossing segment is drawn in one color, without names.',
      '1 feature that overlaps another was left out: Inner piece.',
    ]);
  });

  it('names its entry in the source of the drawing and in the legend, and says when it was changed by hand', () => {
    const { ws } = withMap(read.params);
    expect(describeDrawnParts(ws.illustrations![0]!)).toBe('Drawn in Panelwise: 1 domain map. Domains of Made-up receptor kinase read from UniProt entry X0MADE9, MADE_UPKIN (file made-up.txt; Distributed under the Creative Commons Attribution (CC BY 4.0) License).');
    expect(topologyCredit(ws.illustrations![0]!)).toBe('Domains after UniProt X0MADE9 (MADE_UPKIN).');
    const changed = withMap(removeDomain(read.params, 'd1')).ws;
    expect(mapOf(changed).params.source!.edited).toBe(true);
    expect(describeDrawnParts(changed.illustrations![0]!)).toContain('changed by hand since.');
    // marks are not a change of what was read
    expect(addDomainMarker(read.params, 505).params.source!.edited).toBeUndefined();
  });

  it('reads the JSON form too, and says so when an entry gives no length', () => {
    const json = JSON.stringify({ primaryAccession: 'X0MADE8', uniProtkbId: 'MADE_JSON', sequence: { length: 300 }, features: [{ type: 'Domain', description: 'SH2', location: { start: { value: 20 }, end: { value: 110 } } }, { type: 'Zinc finger', description: '', location: { start: { value: 150 }, end: { value: 180 } } }, { type: 'Coiled coil', description: '', location: { start: { value: 200 }, end: { value: 260 } } }] });
    expect(domainMapFromUniProt(readUniProt(json), 'made-up.json').params.domains.map((d) => d.name)).toEqual(['SH2', 'Zinc finger', 'Coiled coil']);
    expect(() => domainMapFromUniProt(readUniProt('ID   MADE_NONE               Reviewed;\nAC   X0MADE0;\n//\n'), 'none.txt')).toThrow('does not give the length of its sequence');
  });
});

describe('a domain map from a molecule', () => {
  // one chain of three helices, residues 1 to 40
  const model = modelOf(helixChain([12, 12, 12], { chain: 'A' }));
  const numbers = model.residues.filter((r) => r.chainId === 'A').map((r) => r.number);
  const [first, last] = [Math.min(...numbers), Math.max(...numbers)];

  it('has the residues of the chain, and the groups of the molecule as its domains, in their colors', () => {
    const groups = [
      { id: 'n-lobe', name: 'N lobe', parts: [{ chainId: 'A', first: { number: first }, last: { number: first + 11 } }], color: '#5f83b8' },
      { id: 'rest', parts: [{ chainId: 'A', first: { number: first + 20 } }], color: '#d3a45c' },
      { id: 'other', parts: [{ chainId: 'B' }], color: '#777777' },
    ];
    const p = domainMapFromChain(model, 'A', groups)!;
    expect([p.first, p.last]).toEqual([first, last]);
    expect(p.domains).toEqual([
      { id: 'd1', name: 'N lobe', from: first, to: first + 11, color: '#5f83b8' },
      { id: 'd2', name: 'rest', from: first + 20, to: last, color: '#d3a45c' },
    ]);
    expect(p.color).toBeUndefined();
  });

  it('takes the color of the bar from a group that is the whole chain, and is null for a chain that is not there', () => {
    expect(domainMapFromChain(model, 'A', [{ id: 'chain-A', parts: [{ chainId: 'A' }], color: '#5f83b8' }])).toMatchObject({ color: '#5f83b8', domains: [] });
    expect(domainMapFromChain(model, 'Z')).toBeNull();
  });
});
