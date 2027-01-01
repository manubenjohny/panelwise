/**
 * The settings of a topology diagram in the side panel of the drawing page, as they are first drawn:
 * for a diagram set up with numbers and for one read from a UniProt entry. The entry is made up.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { addTopologyDomain, addTopologyMarker, topologyDomainFrom, addTopologyVariants, addVariantClass, readUniProt, topologyFromNumbers, topologyFromUniProt, type TopologyParams, type TopologyPart } from '@sigcurve/stat-core';
import { siteLabel, TopologySection, type TopologyChoice } from '../src/components/figure/illustration/TopologySection';

const ENTRY = ['ID   MADE_UPTWO               Reviewed;         90 AA.', 'AC   X0MADE7;', 'DE   RecName: Full=Made-up carrier;', 'FT   TOPO_DOM        1..20', 'FT                   /note="Cytoplasmic"', 'FT   TRANSMEM        21..41', 'FT                   /note="Helical"', 'FT   TRANSMEM        50..70', 'FT                   /note="Helical"', '//'].join('\n');
const part = (params: TopologyParams): TopologyPart => ({ id: 'part-1', type: 'topology', name: 'Topology', place: { xMm: 40, yMm: 30 }, params }) as TopologyPart;
const drawn = (params: TopologyParams, chosen: TopologyChoice | null = null): string => renderToStaticMarkup(createElement(TopologySection, { part: part(params), set: () => undefined, chosen, onChoose: () => undefined }));

describe('the topology section of the side panel', () => {
  it('shows the numbers, a button for every piece from N to C, and the way to a UniProt file', () => {
    const html = drawn(topologyFromNumbers({ repeats: 1, helices: 6, poreAfter: 5, chargedHelix: 4 }));
    for (const id of ['topology-start', 'topology-repeats', 'topology-helices', 'topology-pore', 'topology-charged', 'topology-begins-inside', 'topology-begins-outside', 'topology-membrane', 'topology-uniprot-open', 'topology-uniprot-input']) expect(html, id).toContain(`data-testid="${id}"`);
    // N, six helices and a pore loop, each with what follows it
    expect(html.match(/data-testid="topology-piece-/g)).toHaveLength(1 + 7 * 2);
    expect(html).toContain('data-testid="topology-piece-helix-h4"');
    expect(html).toContain('data-testid="topology-piece-pore-p1"');
    expect(html).toContain('Download the entry of the protein from UniProt');
    // nothing is chosen: no fields of a piece, and no field for a residue, which this diagram does not know
    expect(html).not.toContain('topology-piece-fields');
    expect(html).not.toContain('topology-marker-residue');
  });

  it('shows the fields of the piece that is chosen: a helix, a loop, a marker', () => {
    const params = addTopologyMarker(topologyFromNumbers({ repeats: 2, helices: 3 }), { kind: 'helix', id: 'h2', share: 0.5 }, { label: 'here' }).params;
    const helix = drawn(params, { kind: 'helix', id: 'h2', share: 0.5 });
    for (const id of ['topology-piece-name', 'topology-piece-color', 'topology-piece-marks', 'topology-marker-add', 'topology-add-helix', 'topology-add-pore', 'topology-remove-piece', 'topology-repeat-gap', 'topology-names-repeats']) expect(helix, id).toContain(`data-testid="${id}"`);
    const loop = drawn(params, { kind: 'link', id: 'h2', share: 0.5 });
    for (const id of ['topology-link-size', 'topology-link-name', 'topology-link-color']) expect(loop, id).toContain(`data-testid="${id}"`);
    expect(loop).not.toContain('topology-remove-piece');
    const marker = drawn(params, { kind: 'marker', id: 'm1', share: 0 });
    for (const id of ['topology-marker-m1', 'topology-marker-label-m1', 'topology-marker-mark-m1', 'topology-marker-share-m1', 'topology-marker-side-m1', 'topology-marker-remove-m1']) expect(marker, id).toContain(`data-testid="${id}"`);
    expect(marker).toContain('Markers (1)');
  });

  it('names the entry a diagram was read from, with the license line of the file or its absence', () => {
    const made = topologyFromUniProt(readUniProt(ENTRY), 'made-up.txt').params;
    const html = drawn(made);
    expect(html).toContain('X0MADE7 · MADE_UPTWO · Made-up carrier (file made-up.txt).');
    expect(html).toContain('The file carries no license line');
    expect(html).toContain('data-testid="topology-marker-residue"');
    expect(html).toContain('Open another file…');
    expect(drawn({ ...made, source: { ...made.source!, license: 'Distributed under a made-up license', edited: true } })).toContain('Pieces were added or taken away by hand since. Distributed under a made-up license.');
  });

  it('writes a short label for a site of an entry', () => {
    expect(siteLabel({ key: 'VARIANT', first: 250, last: 250, note: 'R -> Q (in a made-up condition)' })).toBe('R250Q');
    expect(siteLabel({ key: 'MOD_RES', first: 25, last: 25, note: 'Phosphoserine; by a made-up kinase' })).toBe('Phosphoserine 25');
    expect(siteLabel({ key: 'SITE', first: 7, last: 7, note: '' })).toBe('7');
  });

  it('offers variants only to a diagram that knows its residue numbers, and says why to one that does not', () => {
    const plain = drawn(topologyFromNumbers({ repeats: 1, helices: 4 }));
    expect(plain).toContain('data-testid="topology-variant-needs-residues"');
    expect(plain).toContain('A variant is placed by its residue number, which this diagram does not know.');
    expect(plain).not.toContain('topology-class-add');
    const read = drawn(topologyFromUniProt(readUniProt(ENTRY), 'made-up.txt').params);
    expect(read).toContain('data-testid="topology-class-add"');
    expect(read).toContain('Type a variant, such as V57E, and choose its class.');
    // no class yet: nothing to type a variant into
    expect(read).not.toContain('topology-variant-typed');
  });

  it('shows the classes with their name, mark and color, the place to type a variant, and the class of each variant', () => {
    let params = addVariantClass(addVariantClass(topologyFromUniProt(readUniProt(ENTRY), 'made-up.txt').params).params).params;
    const empty = drawn(params);
    for (const id of ['topology-class-v1', 'topology-class-name-v1', 'topology-class-mark-v1', 'topology-class-color-v1', 'topology-class-remove-v1', 'topology-class-v2', 'topology-variant-typed', 'topology-variant-class', 'topology-variant-add', 'topology-variant-key']) expect(empty, id).toContain(`data-testid="${id}"`);
    expect(empty).toContain('value="Loss of function"');
    expect(empty).toContain('>Diamond</option>');
    expect(empty).toMatch(/data-testid="topology-variant-add"[^>]*disabled|disabled[^>]*data-testid="topology-variant-add"/);
    expect(empty).not.toContain('Variants (');
    params = addTopologyVariants(params, 'V57E, A30T', 'v1').params;
    const marked = drawn(params);
    expect(marked).toContain('Variants (2)');
    expect(marked).toContain('Markers (2)');
    // a variant shows its class; its mark and color are those of the class, so it has none of its own to set
    expect(marked).toContain('data-testid="topology-marker-class-m1"');
    expect(marked).not.toContain('topology-marker-mark-m1');
    expect(marked).not.toContain('topology-marker-color-m1');
  });


  it('begins with the entry of the protein at UniProt; setting it up by hand and the ready examples come after', () => {
    const html = drawn(topologyFromNumbers({ repeats: 1, helices: 6 }));
    const at = (testId: string): number => html.indexOf(`data-testid="${testId}"`);
    expect(at('drawing-topology-uniprot')).toBeGreaterThan(-1);
    expect(at('drawing-topology-uniprot')).toBeLessThan(at('drawing-kind-topology'));
    expect(at('topology-uniprot-open')).toBeLessThan(at('topology-repeats'));
    // the ready examples are the last thing of setting up by hand, not the first thing of the panel
    expect(at('topology-start')).toBeGreaterThan(at('topology-begins-inside'));
    expect(at('topology-start')).toBeLessThan(at('drawing-topology-pieces'));
    expect(html).toContain('Start with your protein');
    // the membrane and all texts have sections of their own, by name
    for (const id of ['drawing-topology-membrane', 'topology-membrane', 'topology-membrane-color', 'drawing-topology-domains', 'topology-domain-add', 'drawing-topology-texts', 'topology-texts-font', 'topology-texts-size']) expect(at(id), id).toBeGreaterThan(-1);
    expect(html).not.toContain('drawing-topology-chosen');
  });

  it('shows what is chosen above everything else, with its color and how its text is written', () => {
    const params = topologyFromNumbers({ repeats: 1, helices: 6 });
    const html = drawn(params, { kind: 'helix', id: 'h2', share: 0.5 });
    const at = (testId: string): number => html.indexOf(`data-testid="${testId}"`);
    expect(at('drawing-topology-chosen')).toBeGreaterThan(-1);
    for (const id of ['topology-piece-color', 'topology-text-size', 'topology-text-bold', 'topology-text-angle']) {
      expect(at(id), id).toBeGreaterThan(at('drawing-topology-chosen'));
      expect(at(id), id).toBeLessThan(at('drawing-topology-uniprot'));
    }
    // a text that belongs to no piece: how it is written, and nothing else
    const end = drawn(params, { kind: 'text', id: 'end:n', share: 0 });
    expect(end).toContain('data-testid="topology-text-size"');
    expect(end).not.toContain('topology-piece-fields');
  });

  it('lists the domains the entry names, ticked when they are drawn, and offers one of the user', () => {
    const entry = ENTRY.replace('//', 'FT   DOMAIN          2..15\nFT                   /note="Made-up fold"\n//');
    const made = topologyFromUniProt(readUniProt(entry), 'made-up.txt').params;
    const html = drawn(made);
    expect(html).toContain('data-testid="topology-candidate-2-15"');
    expect(html).toContain('Made-up fold (2 to 15)');
    expect(html).toContain('data-testid="topology-domain-add"');
    const ticked = (h: string) => /<input[^>]*(checked=""[^>]*topology-candidate-2-15|topology-candidate-2-15[^>]*checked="")/.test(h);
    expect(ticked(html)).toBe(false);
    const { params, id } = addTopologyDomain(made, { ...topologyDomainFrom(made.source!.domains![0]!), shape: 'oval' });
    expect(ticked(drawn(params))).toBe(true);
    const fields = drawn(params, { kind: 'domain', id, share: 0.5 });
    for (const name of ['topology-domain-name', 'topology-domain-color', 'topology-domain-shape', 'topology-domain-from', 'topology-domain-to', 'topology-domain-width', 'topology-domain-height', 'topology-domain-remove']) expect(fields, name).toContain(`data-testid="${name}"`);
    // a diagram read before the list was kept says how to get it
    const { domains: _none, ...source } = made.source!;
    expect(drawn({ ...made, source })).toContain('get it from UniProt again');
  });

  it('offers the number of variants in the key only while the key is drawn', () => {
    const params = addTopologyVariants(addVariantClass(topologyFromUniProt(readUniProt(ENTRY), 'made-up.txt').params).params, 'V57E, V57G', 'v1').params;
    const withKey = drawn(params);
    expect(withKey).toContain('data-testid="topology-variant-counts"');
    expect(withKey).not.toMatch(/data-testid="topology-variant-counts"[^>]*checked|checked[^>]*data-testid="topology-variant-counts"/);
    expect(drawn({ ...params, variantKey: 'counts' })).toMatch(/data-testid="topology-variant-counts"[^>]*checked|checked[^>]*data-testid="topology-variant-counts"/);
    expect(drawn({ ...params, variantKey: false })).not.toContain('topology-variant-counts');
    expect(withKey).toContain('Variants of one residue stand side by side and share one label');
  });
});
