/**
 * The settings of a topology diagram in the side panel of the drawing page, as they are first drawn:
 * for a diagram set up with numbers and for one read from a UniProt entry. The entry is made up.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { addTopologyMarker, readUniProt, topologyFromNumbers, topologyFromUniProt, type TopologyParams, type TopologyPart } from '@sigcurve/stat-core';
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
});
