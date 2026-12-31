// A topology diagram in a figure: the legend names the entry it was read from. The entry is made up.
import { describe, expect, it } from 'vitest';
import { addDrawnPart, addIllustration, createDefaultLayoutSpec, createEmptyWorkspace, defaultPart, readUniProt, topologyFromNumbers, topologyFromUniProt, type SigCurveWorkspace, type TopologyParams } from '@sigcurve/stat-core';
import { checkFigure, draftFigureLegend } from '../src/index.js';

const ENTRY = ['ID   MADE_UPTWO               Reviewed;         90 AA.', 'AC   X0MADE7;', 'DE   RecName: Full=Made-up carrier;', 'FT   TOPO_DOM        1..20', 'FT                   /note="Cytoplasmic"', 'FT   TRANSMEM        21..41', 'FT                   /note="Helical"', 'FT   TRANSMEM        50..70', 'FT                   /note="Helical"', '//'].join('\n');

function figure(params: TopologyParams): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 90, heightMm: 50 });
  let ws: SigCurveWorkspace = { ...createEmptyWorkspace({ id: 'ws', name: 'Paper' }), layouts: [layout] };
  ws = addIllustration(ws, { id: 'ill', name: 'Scheme', widthMm: 80, heightMm: 40 });
  const part = defaultPart('topology', [40, 20]);
  ws = addDrawnPart(ws, 'ill', { ...part, params } as typeof part).workspace;
  const panels = [{ id: 'a', plotId: '', xMm: 2, yMm: 2, widthMm: 84, heightMm: 44, content: { kind: 'illustration' as const, illustrationId: 'ill' } }];
  return { ...ws, layouts: ws.layouts.map((l) => ({ ...l, panels })) } as SigCurveWorkspace;
}

describe('a topology diagram in a figure', () => {
  it('is credited in the legend when it was read from an entry, and passes the check', () => {
    const read = figure(topologyFromUniProt(readUniProt(ENTRY), 'made-up.txt').params);
    expect(draftFigureLegend(read, 'L').panels[0]!.text).toBe('Illustration. Topology after UniProt X0MADE7 (MADE_UPTWO).');
    // the made-up figure is not as wide as a journal column: that note is not about the diagram
    const issues = (ws: SigCurveWorkspace): string[] => checkFigure(ws, 'L').map((i) => i.id).filter((id) => !id.startsWith('figure_width'));
    expect(issues(read)).toEqual([]);
    const byHand = figure(topologyFromNumbers({ repeats: 1, helices: 6, poreAfter: 5, chargedHelix: 4 }));
    expect(draftFigureLegend(byHand, 'L').panels[0]!.text).toBe('Illustration.');
    expect(issues(byHand)).toEqual([]);
  });
});
