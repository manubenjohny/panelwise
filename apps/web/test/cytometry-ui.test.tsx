import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createCytometryPlotSpec, createCytometrySet, createEmptyWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { App } from '../src/App';
import { CytometryPlotInspector } from '../src/components/cytometry/CytometryInspector';
import { closeEarlierVersions, EarlierVersionsHost, openEarlierVersions } from '../src/components/modals/EarlierVersionsDialog';
import { isCytometryImportFile } from '../src/store/cytometryUi';
import { StudioProvider } from '../src/store/workspaceStore';
import { ProjectUiProvider } from '../src/store/projectUi';

function workspaceWithCytometry(): SigCurveWorkspace {
  const n = 2000;
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const fsc = Float32Array.from({ length: n }, () => 20000 + rnd() * 80000);
  const ssc = Float32Array.from({ length: n }, () => 10000 + rnd() * 60000);
  const cd4 = Float32Array.from({ length: n }, (_, i) => (i % 3 === 0 ? 50 : 5000) * (0.5 + rnd()));
  const set = createCytometrySet({
    id: 'cyto1',
    name: 'Spleen 1',
    fileName: 'spleen1.fcs',
    channels: [{ name: 'FSC-A' }, { name: 'SSC-A' }, { name: 'BV421-A', label: 'CD4' }],
    columns: [fsc, ssc, cd4],
  });
  const ws = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
  ws.cytometrySets = [set];
  const plot = createCytometryPlotSpec(set, { id: 'cp1' });
  plot.cytometry = {
    ...plot.cytometry,
    gates: [{ id: 'g1', name: 'Live', kind: 'rectangle', points: [[30000, 20000], [90000, 60000]] }],
  };
  ws.plots = [plot];
  return ws;
}

describe('flow cytometry in the web studio', () => {
  it('opens a project whose graph is a flow cytometry graph', () => {
    const html = renderToStaticMarkup(<App initialWorkspace={workspaceWithCytometry()} />);
    expect(html).toContain('data-testid="cytometry-plot-canvas"');
    expect(html).toContain('data-testid="cytometry-plot-inspector"');
    expect(html).toContain('data-testid="cytometry-draw-rectangle"');
    expect(html).toContain('Flow cytometry');
    // Never saved to a file: a quiet note in the status bar.
    expect(html).toContain('data-testid="status-not-saved"');
    expect(html).toContain('Not saved to a file');
  });

  it('renders the inspector with channels, scales and gate percentages', () => {
    const ws = workspaceWithCytometry();
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={ws}>
        <CytometryPlotInspector plot={ws.plots[0]!} />
      </StudioProvider>,
    );
    expect(html).toContain('data-testid="cytometry-x-channel"');
    expect(html).toContain('data-testid="cytometry-y-scale"');
    expect(html).toContain('data-testid="cytometry-gate"');
    expect(html).toContain('data-testid="cytometry-add-polygon"');
    expect(html).toContain('2,000 events');
    expect(html).toMatch(/\d+\.\d%/);
  });

  it('recognises FCS file names', () => {
    expect(isCytometryImportFile('Tube_001.FCS')).toBe(true);
    expect(isCytometryImportFile('data.csv')).toBe(false);
  });
});

describe('earlier versions', () => {
  it('renders the dialog when opened', () => {
    openEarlierVersions();
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={workspaceWithCytometry()}>
        <ProjectUiProvider disableStartupWelcome>
          <EarlierVersionsHost />
        </ProjectUiProvider>
      </StudioProvider>,
    );
    closeEarlierVersions();
    expect(html).toContain('data-testid="earlier-versions-dialog"');
    expect(html).toContain('Earlier versions');
    expect(html).toContain('data-testid="earlier-versions-save-now"');
  });
});
