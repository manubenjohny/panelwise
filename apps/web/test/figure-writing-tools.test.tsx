import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildLayoutScene } from '@sigcurve/stat-core';
import { createMultiPanelShowcaseWorkspace } from '@sigcurve/stat-data';
import { StudioProvider } from '../src/store/workspaceStore';
import { FigureLegendCard } from '../src/components/figure/FigureLegendCard';
import { FigureCheckPanel } from '../src/components/figure/FigureCheckPanel';
import { DepositionDialog } from '../src/components/modals/DepositionDialog';

function workspace() {
  const ws = createMultiPanelShowcaseWorkspace();
  ws.deposition = {
    title: 'Migration data',
    authors: [{ name: 'Ada Lovelace', orcid: '0000-0002-1825-0098' }],
    keywords: ['migration', 'pharmacology'],
    relatedDoi: 'not a doi',
  };
  return ws;
}

describe('figure writing tools render', () => {
  it('shows the legend and check buttons in the figure float bar', () => {
    const ws = workspace();
    const layout = ws.layouts[0]!;
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={ws}>
        <FigureLegendCard layout={layout} buildScene={() => buildLayoutScene(layout, ws)} />
        <FigureCheckPanel layout={layout} buildScene={() => buildLayoutScene(layout, ws)} />
      </StudioProvider>,
    );
    expect(html).toContain('data-testid="figure-legend-btn"');
    expect(html).toContain('>Legend<');
    expect(html).toContain('data-testid="figure-check-btn"');
    expect(html).toContain('>Check<');
  });

  it('deposition dialog shows the saved details, checks ORCID and DOI, and notes NWB', () => {
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={workspace()}>
        <DepositionDialog close={() => {}} />
      </StudioProvider>,
    );
    expect(html).toContain('data-testid="deposition-dialog"');
    expect(html).toContain('value="Migration data"');
    expect(html).toContain('value="migration, pharmacology"');
    expect(html).toContain('Not a valid ORCID iD');
    expect(html).toContain('Not a DOI');
    expect(html).toMatch(/<option value="CC-BY-4.0" selected="">CC BY 4.0<\/option>/);
    expect(html).toContain('1 figure, 2 data tables');
    expect(html).toContain('DANDI needs recordings as NWB files');
    expect(html).toContain('data-testid="deposition-download"');
  });
});
