import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createEmptyWorkspace,
  createTraceMeasurementNode,
  createTracePlotSpec,
  createTraceSet,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { App } from '../src/App';
import { TraceView } from '../src/components/traces/TraceView';
import { TraceImportModalHost } from '../src/components/traces/TraceImportModal';
import { TracePlotInspector } from '../src/components/traces/TraceInspectors';
import { closeTraceImport, openTraceImport } from '../src/store/traceUi';
import { StudioProvider } from '../src/store/workspaceStore';

function workspaceWithRecording(): SigCurveWorkspace {
  const steps = [-80, -60, -40];
  const set = createTraceSet({
    id: 'rec1',
    name: 'Cell 1 IV',
    samplingInterval: 0.05,
    timeUnit: 'ms',
    channels: [
      {
        name: 'Im',
        unit: 'pA',
        sweeps: steps.map((v) => Float32Array.from({ length: 2000 }, (_, i) => (i > 400 && i < 1600 ? (v + 70) * 5 * Math.exp(-(i - 400) / 200) : 0))),
      },
    ],
    sweepValues: steps,
    sweepValueName: 'Step voltage',
    sweepValueUnit: 'mV',
    group: 'WT',
  });
  set.measure = { start: 20, end: 80, baselineStart: 0, baselineEnd: 15, polarity: 'abs' };
  const ws = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
  ws.traceSets = [set];
  ws.traceMeasurements = [createTraceMeasurementNode(['rec1'], 'per_sweep', 'amplitude', 'Cell 1 IV: measurements')];
  ws.plots = [{ ...createTracePlotSpec(set, { id: 'tp1' }), eventBars: [{ id: 'e', start: 20, end: 80, label: 'TTX' }] }];
  return ws;
}

describe('recordings (traces) in the web studio', () => {
  it('opens a project whose graph is a trace graph without crashing', () => {
    const html = renderToStaticMarkup(<App initialWorkspace={workspaceWithRecording()} />);
    expect(html).toContain('data-testid="trace-plot-canvas"');
    expect(html).toContain('data-testid="trace-plot-inspector"');
    expect(html).toContain('data-testid="nav-traces"');
    expect(html).toContain('Cell 1 IV');
  });

  it('renders the recording view with sweeps, processing, measurements and Methods text', () => {
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={workspaceWithRecording()}>
        <TraceView />
      </StudioProvider>,
    );
    expect(html).toContain('data-testid="trace-view"');
    expect(html).toContain('data-testid="trace-sweep-list"');
    expect(html).toContain('data-testid="trace-processing"');
    expect(html).toContain('data-testid="trace-measure-grid"');
    expect(html).toContain('Amplitude');
    expect(html).toContain('20 kHz');
    expect(html).toContain('Step voltage'.toLowerCase());
  });

  it('renders the trace graph inspector controls', () => {
    const ws = workspaceWithRecording();
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={ws}>
        <TracePlotInspector plot={ws.plots[0]!} />
      </StudioProvider>,
    );
    expect(html).toContain('data-testid="trace-display"');
    expect(html).toContain('data-testid="trace-error"');
    expect(html).toContain('data-testid="trace-axis-style"');
    expect(html).toContain('Scale bars');
  });

  it('renders the import dialog when opened', () => {
    openTraceImport();
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={workspaceWithRecording()}>
        <TraceImportModalHost />
      </StudioProvider>,
    );
    closeTraceImport();
    expect(html).toContain('Import recordings');
    expect(html).toContain('data-testid="trace-import-choose"');
  });
});
