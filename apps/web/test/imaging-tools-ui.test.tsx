import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createEmptyWorkspace,
  createTracePlotSpec,
  createTraceSet,
  type ImagePanelContent,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { StudioProvider } from '../src/store/workspaceStore';
import { ExemplarPicker } from '../src/components/traces/ExemplarPicker';
import { TracePlotInspector } from '../src/components/traces/TraceInspectors';
import { ZoomInsetsEditor } from '../src/components/figure/ZoomBoxTool';
import { PictureFields } from '../src/components/figure/PanelPropertiesCard';
import { FrameStripDialogHost } from '../src/components/figure/FrameStripDialog';
import { FrameStripFields } from '../src/components/figure/FrameStripFields';
import { closeFrameStripDialog, openFrameStripDialog } from '../src/store/frameStrip';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
const asset = (id: string) => ({ id, name: `${id}.png`, mimeType: 'image/png', widthPx: 400, heightPx: 200, data: PNG });

function recording() {
  const offsets = [-2, 0, 1, 3];
  return createTraceSet({
    id: 'rec',
    name: 'Cell 1',
    samplingInterval: 0.1,
    timeUnit: 'ms',
    channels: [{ name: 'Vm', unit: 'mV', sweeps: offsets.map((o) => Float32Array.from({ length: 300 }, (_, i) => Math.sin(i / 20) + o)) }],
  });
}

function workspace(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
  const set = recording();
  ws.traceSets = [set];
  ws.plots = [createTracePlotSpec(set, { id: 'tp' })];
  ws.assets = [asset('pic'), asset('raw1'), asset('r1')];
  return ws;
}

const ZOOMED: ImagePanelContent = {
  kind: 'image',
  assetId: 'pic',
  zooms: [
    { id: 'z1', x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    { id: 'z2', x: 0.5, y: 0.5, w: 0.1, h: 0.1, label: 'ii' },
  ],
};

describe('example trace picker', () => {
  it('lists the sweeps closest to the mean first, with a note on the measure', () => {
    const set = recording();
    const plot = createTracePlotSpec(set, { id: 'tp' });
    const html = renderToStaticMarkup(<ExemplarPicker plot={plot} set={set} opts={plot.trace!} setTrace={() => undefined} />);
    expect(html).toContain('data-testid="trace-exemplar"');
    expect(html).toContain('data-testid="trace-exemplar-closest"');
    expect(html).toContain('data-testid="trace-exemplar-show"');
    expect(html).toContain('RMS from mean (mV)');
    expect(html).toContain('root-mean-square difference from the mean');
    // Mean offset 0.5: sweep 2 (offset 0) and sweep 3 (offset 1) tie; sweep 2 comes first.
    expect(html.indexOf('Sweep 2')).toBeLessThan(html.indexOf('Sweep 4'));
    const shown = renderToStaticMarkup(
      <ExemplarPicker plot={plot} set={set} opts={{ ...plot.trace!, sweepIds: ['sw2'] }} setTrace={() => undefined} />,
    );
    expect(shown).toContain('data-testid="trace-exemplar-all"');
    expect(shown).toContain('Showing only Sweep 2');
  });

  it('has its own section in the trace graph inspector', () => {
    const ws = workspace();
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={ws}>
        <TracePlotInspector plot={ws.plots[0]!} />
      </StudioProvider>,
    );
    expect(html).toContain('data-section-id="trace-exemplar"');
    expect(html).toContain('Example trace');
  });
});

describe('zoom insets on the picture card', () => {
  it('lists the zooms with placement, size, colour, lines and label', () => {
    const html = renderToStaticMarkup(<ZoomInsetsEditor content={ZOOMED} onChange={() => undefined} activeId="z2" onActiveChange={() => undefined} />);
    expect(html).toContain('data-testid="zoom-insets-editor"');
    expect(html).toContain('data-testid="zoom-item-1"');
    expect(html).toContain('data-testid="zoom-item-2"');
    expect(html).toContain('data-testid="zoom-placement"');
    expect(html).toContain('data-testid="zoom-connectors"');
    expect(html).toContain('data-testid="zoom-remove"');
  });

  it('shows the zoom count on the figure card', () => {
    const html = renderToStaticMarkup(<PictureFields content={ZOOMED} assets={[asset('pic')]} onContent={() => undefined} onOpenPicture={() => undefined} />);
    expect(html).toContain('data-testid="card-zoom-count"');
    expect(html).toContain('2 zoom insets');
  });
});

describe('frame strips', () => {
  it('opens the "Frame strip from a stack" dialog', () => {
    openFrameStripDialog(null);
    try {
      const html = renderToStaticMarkup(
        <StudioProvider initialWorkspace={workspace()}>
          <FrameStripDialogHost />
        </StudioProvider>,
      );
      expect(html).toContain('data-testid="frame-strip-dialog"');
      expect(html).toContain('data-testid="frame-strip-choose"');
      expect(html).toContain('data-testid="frame-strip-add"');
    } finally {
      closeFrameStripDialog();
    }
    expect(renderToStaticMarkup(<StudioProvider initialWorkspace={workspace()}><FrameStripDialogHost /></StudioProvider>)).not.toContain('frame-strip-dialog');
  });

  it('shows a strip’s range, colours, times and colour bar on its card', () => {
    const content: ImagePanelContent = {
      kind: 'image',
      assetId: 'r1',
      frameStrip: { frames: [{ id: 'f', assetId: 'raw1', index: 5, renderAssetId: 'r1' }], min: 10, max: 900, frameInterval: 0.5, colorBar: true, stackFrames: 60 },
    };
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={workspace()}>
        <FrameStripFields layoutId="l" panelId="p" content={content} />
      </StudioProvider>,
    );
    for (const id of ['frame-strip-fields', 'frame-strip-min', 'frame-strip-auto', 'frame-strip-lut', 'frame-strip-times', 'frame-strip-interval', 'frame-strip-colorbar', 'frame-strip-description']) {
      expect(html).toContain(`data-testid="${id}"`);
    }
    expect(html).toContain('Frames 5 of 60');
  });
});
