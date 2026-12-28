import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  applyLayoutTemplate,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  findLayoutTemplate,
  type LayoutSpec,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { readProjectBytes } from '@sigcurve/stat-data';
import { panelDisplayLabel } from '../src/store/projectTree';
import { projectSavePayload } from '../src/store/projectFile';
import { fillAssetData } from '../src/store/assetStore';
import { LayoutGallery } from '../src/components/figure/LayoutGallery';
import { FigureSpacingMenu } from '../src/components/figure/FigureSpacingMenu';
import { PanelPropertiesCard } from '../src/components/figure/PanelPropertiesCard';

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';

function figure(): LayoutSpec {
  const l = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 183, heightMm: 120 });
  l.panels = [
    { id: 'a', plotId: 'p1', xMm: 4, yMm: 4, widthMm: 60, heightMm: 50, zIndex: 9 },
    { id: 'note', plotId: '', xMm: 70, yMm: 4, widthMm: 30, heightMm: 8, content: { kind: 'text', text: 'n = 6' } },
    { id: 'img', plotId: '', xMm: 4, yMm: 60, widthMm: 60, heightMm: 50, zIndex: 1, content: { kind: 'image', assetId: 'x' } },
  ];
  return l;
}

function project(withAsset: boolean): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Paper' });
  return {
    ...ws,
    layouts: [figure()],
    assets: withAsset ? [{ id: 'x', name: 'cells.png', mimeType: 'image/png', widthPx: 2, heightPx: 1, data: PNG_B64 }] : undefined,
  };
}

describe('figure studio: navigator letters', () => {
  it('match the rendered figure (reading order, text panels unlettered)', () => {
    const l = figure();
    expect(panelDisplayLabel(l, l.panels[0], 0)).toBe('a');
    expect(panelDisplayLabel(l, l.panels[1], 1)).toBe('Text');
    expect(panelDisplayLabel(l, l.panels[2], 2)).toBe('b');
  });
});

describe('figure studio: one project file', () => {
  it('saves a project with pictures as a .sigcurve package and one without as JSON', async () => {
    const pkg = await projectSavePayload(project(true), null);
    expect(pkg.asPackage).toBe(true);
    expect([pkg.bytes[0], pkg.bytes[1]]).toEqual([0x50, 0x4b]);
    const back = readProjectBytes(pkg.bytes);
    expect(back.workspace.assets?.[0].data).toBe(PNG_B64);

    const json = await projectSavePayload(project(false), 'old.sigcurve.json');
    expect(json.asPackage).toBe(false);
    expect(new TextDecoder().decode(json.bytes).trimStart().startsWith('{')).toBe(true);
    // A project already in a package stays a package.
    expect((await projectSavePayload(project(false), 'paper.sigcurve')).asPackage).toBe(true);
  });

  it('fills asset bytes back in after a reload without touching other fields', () => {
    const stripped = { ...project(true), assets: [{ ...project(true).assets![0], data: '' }] };
    const filled = fillAssetData(stripped, new Map([['x', PNG_B64]]));
    expect(filled.assets?.[0].data).toBe(PNG_B64);
    expect(fillAssetData(filled, new Map([['x', 'other']]))).toBe(filled);
  });
});

describe('figure studio: composer pieces render', () => {
  it('layout gallery lists fitting layouts first and marks the current one', () => {
    const l = applyLayoutTemplate(figure(), findLayoutTemplate('grid-1x2')!);
    const html = renderToStaticMarkup(
      <LayoutGallery panelCount={2} currentTemplateId={l.template?.id} recentTemplateIds={l.recentTemplates} onPreview={() => {}} onApply={() => {}} />,
    );
    expect(html).toContain('data-testid="layout-template-grid-1x2"');
    expect(html.indexOf('For 2 panels')).toBeLessThan(html.indexOf('With room to add'));
    expect(html).toMatch(/aria-pressed="true"[^>]*>|data-testid="layout-template-grid-1x2"[^>]*aria-pressed="true"/);
  });

  it('spacing menu and panel properties render', () => {
    const l = figure();
    const spacing = renderToStaticMarkup(
      <FigureSpacingMenu layout={l} onMargins={() => {}} onGap={() => {}} onReserveLabelSpace={() => {}} onLabelPadding={() => {}} onGrid={() => {}} />,
    );
    expect(spacing).toContain('Gap between panels');
    const props = renderToStaticMarkup(
      <PanelPropertiesCard
        layout={l}
        panel={{ ...l.panels[2], content: { kind: 'image', assetId: 'x', scaleBar: { visible: true, umPerPixel: 0.5, lengthUm: 50 } } }}
        letter="b"
        assets={project(true).assets!}
        onContent={() => {}}
        onPanel={() => {}}
        onClose={() => {}}
      />,
    );
    expect(props).toContain('Picture b');
    expect(props).toContain('µm per pixel');
    expect(props).toContain('Crop');
  });
});
