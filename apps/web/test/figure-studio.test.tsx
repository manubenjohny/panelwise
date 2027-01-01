import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FIGURE_FONTS,
  applyLayoutTemplate,
  createDefaultLayoutSpec,
  setPanelTitle,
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
import { FigureTextMenu, FigureTextPanel, FontField } from '../src/components/figure/FigureTextMenu';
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

  it('the Text button says the font and the text size of the figure, and its menu sets them', () => {
    const [arial, times, courier] = FIGURE_FONTS.map((f) => f.id);
    const nothing = { onFont: () => {}, onSize: () => {}, onAll: () => {} };
    const button = (l: LayoutSpec) => renderToStaticMarkup(<FigureTextMenu layout={l} own={0} {...nothing} />);
    expect(button(figure())).toContain('data-testid="composer-text-btn"');
    expect(button(figure())).toMatch(/>Text: Arial, 8 pt</);
    expect(button({ ...figure(), fontFamily: times, fontSizePt: 9.5 })).toMatch(/>Text: Times New Roman, 9\.5 pt</);
    expect(button({ ...figure(), fontFamily: courier })).toMatch(/>Text: Courier New, 8 pt</);
    // closed until it is clicked
    expect(button(figure())).not.toContain('figure-text-menu');

    const menu = (l: LayoutSpec, own = 0) => renderToStaticMarkup(<FigureTextPanel layout={l} own={own} {...nothing} />);
    const plain = menu(figure());
    expect(plain).toContain('data-testid="figure-text-menu"');
    // the three fonts, the one of the figure chosen
    for (const f of FIGURE_FONTS) expect(plain).toContain(`>${f.name}</option>`);
    expect(plain).toMatch(new RegExp(`<option value="${arial!.replace(/"/g, '&quot;')}"[^>]*selected=""`));
    expect(plain).toMatch(/data-testid="figure-font-size"[^>]*value="8"/);
    expect(plain).not.toContain('figure-text-all');
    expect(plain).not.toContain('figure-font-size-note');
    const set = menu({ ...figure(), fontFamily: times, fontSizePt: 4.5 }, 3);
    expect(set).toMatch(new RegExp(`<option value="${times!.replace(/"/g, '&quot;')}"[^>]*selected=""`));
    expect(set).toMatch(/data-testid="figure-font-size"[^>]*value="4\.5"/);
    expect(set).toContain('Journals ask for at least 5 pt');
    // what is written otherwise is counted, with one command for all of it
    expect(set).toContain('3 graphs, titles or texts of this figure are in another font or size.');
    expect(set).toContain('data-testid="figure-text-all"');
    expect(menu(figure(), 1)).toContain('1 graph, title or text of this figure is in another font or size.');
  });

  it('a text panel and a panel title have a font of their own, or that of the figure', () => {
    const [, times, courier] = FIGURE_FONTS.map((f) => f.id);
    const field = renderToStaticMarkup(<FontField value={undefined} figureFont={times} ariaLabel="Font" onChange={() => {}} />);
    expect(field).toMatch(/<option value="" selected="">As the figure \(Times New Roman\)<\/option>/);
    expect(renderToStaticMarkup(<FontField value={undefined} ariaLabel="Font" onChange={() => {}} />)).toContain('>As the figure</option>');
    expect(renderToStaticMarkup(<FontField value={courier} ariaLabel="Font" onChange={() => {}} />)).toMatch(/<option value="[^"]*Courier[^"]*"[^>]*selected=""/);

    const l = setPanelTitle({ ...figure(), fontFamily: times, fontSizePt: 10 }, 'img', { text: 'Cells', fontFamily: courier });
    const cardOf = (i: number) =>
      renderToStaticMarkup(<PanelPropertiesCard layout={l} panel={l.panels[i]!} letter="" assets={project(true).assets!} onContent={() => {}} onPanel={() => {}} onLayout={() => {}} onClose={() => {}} />);
    // the text has no font or size of its own: the choice says whose it is, and the size shown is that of the figure
    const text = cardOf(1);
    expect(text).toMatch(/data-testid="panel-text-font"[^>]*>\s*<option value="" selected="">As the figure \(Times New Roman\)/);
    expect(text).toMatch(/aria-label="Text size in points"[^>]*value="10"/);
    // the title of the picture has its own font, and no size of its own
    const picture = cardOf(2);
    const font = picture.slice(picture.indexOf('data-testid="panel-title-font"'));
    expect(font.slice(0, font.indexOf('</select>'))).toMatch(/<option value="[^"]*Courier[^"]*"[^>]*selected=""/);
    expect(picture).toMatch(/data-testid="panel-title-size"[^>]*value="10"/);
  });
});
