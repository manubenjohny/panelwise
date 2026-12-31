// The starter set: ready items and scenes drawn with Panelwise's own shapes.
import { describe, expect, it } from 'vitest';
import {
  STARTER_SET,
  STARTER_SOURCE,
  addIllustration,
  addStarterScene,
  artOriginText,
  artOrigins,
  checkLibraryItem,
  createEmptyWorkspace,
  illustrationInState,
  illustrationOf,
  missingItemAssets,
  parseWorkspace,
  placeLibraryItem,
  stateDifferences,
  starterItem,
  statesOf,
  type Illustration,
  type IllustrationPart,
  type SigCurveWorkspace,
  startFromStarterScene,
} from '../src/index.js';

const empty = (): SigCurveWorkspace => createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' });
const named = (d: Illustration, name: string): IllustrationPart => d.parts.find((p) => p.name === name)!;
/** Only what a user can draw with the tools: nothing that needs a file or a picture. */
const OWN_KINDS = ['shape', 'label', 'arrow', 'ion', 'membrane', 'strand', 'organelle', 'domains', 'protein', 'ptm'];

describe('the starter set', () => {
  it('lists items and scenes, each with a name, a note and words to find it by', () => {
    expect(STARTER_SET.length).toBeGreaterThanOrEqual(10);
    expect(new Set(STARTER_SET.map((e) => e.id)).size).toBe(STARTER_SET.length);
    expect(STARTER_SET.some((e) => e.kind === 'item')).toBe(true);
    expect(STARTER_SET.filter((e) => e.kind === 'scene').map((e) => e.id)).toEqual(['gating', 'gene-to-protein', 'cell-named', 'signal', 'receptor-activation', 'ligand-gating', 'alternating-access']);
    for (const e of STARTER_SET) {
      expect(e.name.length).toBeGreaterThan(3);
      expect(e.note.length).toBeGreaterThan(10);
      expect(e.keywords.length).toBeGreaterThan(1);
    }
    expect(() => starterItem('no-such-thing')).toThrow('The starter set has nothing of this name');
  });

  it('builds every one as a whole library item from its own shapes, the same each time', () => {
    for (const e of STARTER_SET) {
      const item = starterItem(e.id);
      expect(checkLibraryItem(JSON.parse(JSON.stringify(item)))).toEqual(item);
      expect(item.id).toBe(`panelwise-starter-${e.id}`);
      expect(item.name).toBe(e.name);
      expect(item.source).toBe(STARTER_SOURCE);
      expect(item.license).toBeUndefined();
      // a ready protein shape is one part; everything else is several
      expect(item.parts.length).toBeGreaterThan(item.parts[0]!.type === 'protein' ? 0 : 1);
      expect(item.parts.every((p) => OWN_KINDS.includes(p.type))).toBe(true);
      expect(missingItemAssets(item, [])).toEqual([]);
      // a page a figure panel can hold
      expect(item.widthMm).toBeLessThan(110);
      expect(item.heightMm).toBeLessThan(80);
      expect(starterItem(e.id)).toBe(item);
    }
  });

  it('is placed on a drawing like an item of the library, and says where it is from', () => {
    const ws = addIllustration(empty(), { id: 'ill', name: 'Scheme', widthMm: 100, heightMm: 60 });
    const placed = placeLibraryItem(ws, 'ill', starterItem('channel'), []);
    const d = illustrationOf(placed.workspace, 'ill');
    expect(placed.partIds).toHaveLength(4);
    expect(d.parts.map((p) => p.name)).toEqual(['Membrane, left', 'Membrane, right', 'Subunit, left', 'Subunit, right']);
    expect(artOrigins(d).map(artOriginText)).toEqual([`Ion channel in a membrane, placed from the library. Source: ${STARTER_SOURCE}.`]);
    // the pore between the subunits is open
    const gap = named(d, 'Subunit, right').place.xMm - named(d, 'Subunit, left').place.xMm - 5;
    expect(gap).toBeCloseTo(2.4, 6);
  });

  it('opens a scene as a drawing of its own, with states where it has them', () => {
    const made = addStarterScene(empty(), 'gating', 'ill-2');
    const d = illustrationOf(made.workspace, 'ill-2');
    expect(d.name).toBe('Ion channel: closed and open');
    expect(statesOf(d).map((s) => s.name)).toEqual(['Closed', 'Open']);
    const open = statesOf(d)[1].id;

    // closed: the subunits touch and no ion is in the pore
    const width = (x: Illustration): number => named(x, 'Subunit, right').place.xMm - named(x, 'Subunit, left').place.xMm;
    expect(width(d)).toBeCloseTo(5.2, 6);
    expect(named(d, 'Ion in the pore 2').hidden).toBe(true);
    // open: they stand apart and the ions show
    const shown = illustrationInState(made.workspace, d, open);
    expect(width(shown)).toBeCloseTo(8, 6);
    expect(named(shown, 'Ion in the pore 2').hidden).toBeUndefined();
    expect(stateDifferences(d, open)).toContain('Subunit, left moved');

    // a scene without states is the drawing alone
    const plain = illustrationOf(addStarterScene(made.workspace, 'gene-to-protein', 'ill-3').workspace, 'ill-3');
    expect(plain.states).toBeUndefined();
    expect(() => addStarterScene(made.workspace, 'gating', 'ill-2')).toThrow();
  });

  it('gives a state its own looks and places, and the project with it is saved and read back', () => {
    const made = addStarterScene(empty(), 'signal', 'ill-2');
    const d = illustrationOf(made.workspace, 'ill-2');
    expect(statesOf(d).map((s) => s.name)).toEqual(['Resting', 'Stimulated']);
    const lit = illustrationInState(made.workspace, d, statesOf(d)[1].id);
    expect(named(lit, 'Kinase A').style?.fill).not.toBe(named(d, 'Kinase A').style?.fill);
    expect(named(lit, 'Ligand').place).not.toEqual(named(d, 'Ligand').place);
    // on the receptor: over its middle
    expect(named(lit, 'Ligand').place.xMm).toBeCloseTo(named(d, 'Receptor').place.xMm, 6);
    const read = parseWorkspace(JSON.parse(JSON.stringify(made.workspace)));
    expect(read.illustrations![0].states).toEqual(d.states);
    expect(read.illustrations![0].parts).toEqual(d.parts);
  });
});

describe('the ready protein shapes of the starter set', () => {
  const kindsOf = (id: string): string[] => starterItem(id).parts.flatMap((p) => (p.type === 'protein' ? [p.params.kind] : []));

  it('are there for each kind, one click each', () => {
    const items = STARTER_SET.filter((e) => e.kind === 'item').map((e) => e.id);
    for (const id of ['gpcr', 'receptor-pair', 'ligand-channel', 'transporter', 'pump', 'igg', 'fab', 'nanobody', 'fluorescent-protein', 'fluorescent-colors', 'fret-pair']) expect(items, id).toContain(id);
    expect(kindsOf('gpcr')).toEqual(['gpcr', 'g-protein']);
    expect(kindsOf('receptor-pair')).toEqual(['receptor', 'receptor']);
    expect(kindsOf('ligand-channel')).toEqual(['ligand-channel']);
    expect(kindsOf('transporter')).toEqual(['transporter']);
    expect(kindsOf('pump')).toEqual(['pump']);
    expect(kindsOf('igg')).toEqual(['igg']);
    expect(kindsOf('fab')).toEqual(['fab']);
    expect(kindsOf('nanobody')).toEqual(['nanobody']);
    expect(kindsOf('fluorescent-protein')).toEqual(['barrel']);
    expect(kindsOf('fluorescent-colors')).toHaveLength(5);
    expect(kindsOf('fret-pair')).toEqual(['barrel', 'barrel']);
    // five barrels of five colors, and a donor and an acceptor that differ
    const colors = (id: string): (string | undefined)[] => starterItem(id).parts.flatMap((p) => (p.type === 'protein' ? [p.params.color] : []));
    expect(new Set(colors('fluorescent-colors')).size).toBe(5);
    expect(new Set(colors('fret-pair')).size).toBe(2);
    expect(starterItem('fret-pair').parts.map((p) => p.name)).toEqual(['Donor', 'Acceptor', 'Excitation', 'Energy transfer', 'Emission', 'FRET']);
  });

  it('stand in their membrane, so that they ride it when it is moved', () => {
    for (const id of ['gpcr', 'receptor-pair', 'ligand-channel', 'transporter', 'pump']) {
      const item = starterItem(id);
      const membrane = item.parts.find((p) => p.type === 'membrane')!;
      const seated = item.parts.filter((p) => p.type === 'protein' && p.attach);
      expect(seated.length, id).toBeGreaterThan(0);
      expect(seated.every((p) => p.attach!.to === membrane.id && p.attach!.anchor.kind === 'path'), id).toBe(true);
    }
    // placed on a drawing, the receptor is attached to the membrane that came with it
    const placed = placeLibraryItem(addIllustration(empty(), { id: 'ill', name: 'Drawing', widthMm: 80, heightMm: 60 }), 'ill', starterItem('gpcr'), []);
    const d = illustrationOf(placed.workspace, 'ill');
    const receptor = d.parts.find((p) => p.type === 'protein' && p.params.kind === 'gpcr')!;
    expect(d.parts.find((p) => p.id === receptor.attach!.to)!.type).toBe('membrane');
  });

  it('show a pair of receptors apart, and together with a phosphate on each', () => {
    const ws = addStarterScene(empty(), 'receptor-activation', 'ill').workspace;
    const d = illustrationOf(ws, 'ill');
    expect(statesOf(d).map((s) => s.name)).toEqual(['Apart', 'Together']);
    const marks = d.parts.filter((p) => p.type === 'ptm');
    expect(marks.map((p) => p.name)).toEqual(['Phosphate', 'Phosphate']);
    expect(marks.every((p) => p.hidden === true)).toBe(true);
    const together = illustrationInState(ws, d, d.states![0]!.id);
    const shown = together.parts.filter((p) => p.type === 'ptm');
    expect(shown.every((p) => !p.hidden)).toBe(true);
    // the receptors have come together, and each phosphate has gone with its receptor
    const gap = (x: Illustration): number => Math.abs(named(x, 'Receptor, left').place.xMm - named(x, 'Receptor, right').place.xMm);
    expect(gap(d)).toBeGreaterThan(15);
    expect(gap(together)).toBeLessThan(7);
    for (const mark of shown) {
      const host = together.parts.find((p) => p.id === mark.attach!.to)!;
      expect(Math.abs(mark.place.xMm - host.place.xMm)).toBeLessThan(4);
    }
  });

  it('show a channel shut and open, and a transporter open to one side and to the other', () => {
    for (const [id, name, first, second] of [['ligand-gating', 'Ligand-gated channel', undefined, 'open'], ['alternating-access', 'Transporter', undefined, 'inward']] as const) {
      const ws = addStarterScene(empty(), id, 'ill').workspace;
      const d = illustrationOf(ws, 'ill');
      expect(d.states).toHaveLength(1);
      const form = (x: Illustration): unknown => (named(x, name) as { params: { form?: string } }).params.form;
      expect(form(d)).toBe(first);
      expect(form(illustrationInState(ws, d, d.states![0]!.id))).toBe(second);
      // it still stands in its membrane in both
      expect(named(illustrationInState(ws, d, d.states![0]!.id), name).attach?.anchor.kind).toBe('path');
    }
  });
});

describe('a ready scene onto a drawing that is still empty', () => {
  it('fills the drawing whole, with its page and its states, under the same id, and refuses a drawing that holds parts', () => {
    for (const entry of STARTER_SET.filter((e) => e.kind === 'scene')) {
      const fresh = addStarterScene(createEmptyWorkspace({ id: 'ws', name: 'Paper' }), entry.id, 'ill').workspace.illustrations![0]!;
      const empty = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper' }), { id: 'ill', name: 'Drawing', widthMm: 80, heightMm: 60 });
      const filled = startFromStarterScene(empty, entry.id, 'ill').workspace;
      expect(filled.illustrations).toHaveLength(1);
      const d = filled.illustrations![0]!;
      expect(d.id).toBe('ill');
      expect(d.name).toBe(fresh.name);
      expect([d.widthMm, d.heightMm]).toEqual([fresh.widthMm, fresh.heightMm]);
      expect(d.parts.map((p) => p.type)).toEqual(fresh.parts.map((p) => p.type));
      expect(JSON.stringify(Object.keys(d).sort())).toBe(JSON.stringify(Object.keys(fresh).sort()));
      expect(() => startFromStarterScene(filled, entry.id, 'ill')).toThrow(/already holds parts/);
    }
  });
});
