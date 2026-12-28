/**
 * Multi-Panel Publication Figure Composer (`SceneDocument` Combiner).
 *
 * Composes multiple panel `SceneDocument`s onto a single exact-mm journal artboard
 * (Nature 89/183mm lowercase bold 8pt `a, b, c`; Cell 85/174mm uppercase 12pt `A, B, C`;
 * Science 57/184mm; PNAS 87/178mm; eLife 90/180mm) with automatic panel labels,
 * zero clip-ID collisions, and optional shared figure title / legend.
 */

import type { LayoutPanel, LayoutSpec, PanelLabelStyle } from '../schema/types.js';
import {
  DEFAULT_TYPOGRAPHY,
  renderLegendToScene,
  type LegendItem,
  type TypographySpec,
} from './layout.js';
import {
  createEmptySceneDocument,
  getOrCreateLayer,
  type SceneDocument,
  type SceneNode,
} from './types.js';

export interface JournalFigureMetrics {
  presetId: string;
  widthMm: number;
  heightMm: number;
  panelLabelStyle: PanelLabelStyle;
  panelLabelSizePt: number;
  fontFamily: string;
}

export const BUILTIN_JOURNAL_ARTBOARDS: Readonly<Record<string, JournalFigureMetrics>> = {
  'single': {
    presetId: 'single',
    widthMm: 85,
    heightMm: 65,
    panelLabelStyle: 'lowercase-bold',
    panelLabelSizePt: 8,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'narrow': {
    presetId: 'narrow',
    widthMm: 57,
    heightMm: 50,
    panelLabelStyle: 'lowercase-bold',
    panelLabelSizePt: 8,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'one-and-half': {
    presetId: 'one-and-half',
    widthMm: 120,
    heightMm: 80,
    panelLabelStyle: 'lowercase-bold',
    panelLabelSizePt: 8,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'double': {
    presetId: 'double',
    widthMm: 174,
    heightMm: 120,
    panelLabelStyle: 'lowercase-bold',
    panelLabelSizePt: 8,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'full-page': {
    presetId: 'full-page',
    widthMm: 174,
    heightMm: 225,
    panelLabelStyle: 'lowercase-bold',
    panelLabelSizePt: 8,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'nature-1col': {
    presetId: 'nature-1col',
    widthMm: 89,
    heightMm: 65,
    panelLabelStyle: 'lowercase-bold',
    panelLabelSizePt: 8,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'nature-1.5col': {
    presetId: 'nature-1.5col',
    widthMm: 120,
    heightMm: 80,
    panelLabelStyle: 'lowercase-bold',
    panelLabelSizePt: 8,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'nature-2col': {
    presetId: 'nature-2col',
    widthMm: 183,
    heightMm: 120,
    panelLabelStyle: 'lowercase-bold',
    panelLabelSizePt: 8,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'cell-1col': {
    presetId: 'cell-1col',
    widthMm: 85,
    heightMm: 65,
    panelLabelStyle: 'uppercase-bold',
    panelLabelSizePt: 12,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'cell-2col': {
    presetId: 'cell-2col',
    widthMm: 174,
    heightMm: 125,
    panelLabelStyle: 'uppercase-bold',
    panelLabelSizePt: 12,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'science-1col': {
    presetId: 'science-1col',
    widthMm: 57,
    heightMm: 50,
    panelLabelStyle: 'uppercase-bold',
    panelLabelSizePt: 9,
    fontFamily: 'Helvetica, Arial, sans-serif',
  },
  'science-2col': {
    presetId: 'science-2col',
    widthMm: 184,
    heightMm: 120,
    panelLabelStyle: 'uppercase-bold',
    panelLabelSizePt: 9,
    fontFamily: 'Helvetica, Arial, sans-serif',
  },
  'pnas-1col': {
    presetId: 'pnas-1col',
    widthMm: 87,
    heightMm: 65,
    panelLabelStyle: 'uppercase-bold',
    panelLabelSizePt: 9,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'pnas-2col': {
    presetId: 'pnas-2col',
    widthMm: 178,
    heightMm: 120,
    panelLabelStyle: 'uppercase-bold',
    panelLabelSizePt: 9,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'elife-1col': {
    presetId: 'elife-1col',
    widthMm: 90,
    heightMm: 68,
    panelLabelStyle: 'uppercase-bold',
    panelLabelSizePt: 10,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'elife-2col': {
    presetId: 'elife-2col',
    widthMm: 180,
    heightMm: 120,
    panelLabelStyle: 'uppercase-bold',
    panelLabelSizePt: 10,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  'presentation-16x9': {
    presetId: 'presentation-16x9',
    widthMm: 160,
    heightMm: 90,
    panelLabelStyle: 'uppercase-bold',
    panelLabelSizePt: 12,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
  custom: {
    presetId: 'custom',
    widthMm: 100,
    heightMm: 75,
    panelLabelStyle: 'lowercase-bold',
    panelLabelSizePt: 9,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
};

export interface MultiPanelPlacement {
  id: string;
  /** Optional explicit badge label (defaults to auto a,b,c or A,B,C from journal preset) */
  label?: string;
  xMm: number;
  yMm: number;
  scene: SceneDocument;
  /** Where the panel letter goes (default: the placement origin). */
  labelXMm?: number;
  labelYMm?: number;
  /** Panel rectangle reported in metadata (default: placement origin + scene size). */
  frame?: { xMm: number; yMm: number; widthMm: number; heightMm: number };
  /** The panel's title (figure mm). */
  title?: SceneNode[];
}

export interface MultiPanelComposeInput {
  title?: string;
  journalPreset?: string;
  widthMm?: number;
  heightMm?: number;
  panelLabelStyle?: PanelLabelStyle;
  panelLabelSizePt?: number;
  backgroundColor?: string;
  panels: MultiPanelPlacement[];
  sharedLegend?: {
    items: LegendItem[];
    xMm: number;
    yMm: number;
  };
  typography?: Partial<TypographySpec>;
}

/** Rewrite all clipId references inside a panel subtree so panels never collide in `<defs>`. */
function namespaceClipIds(node: SceneNode, prefix: string): SceneNode {
  const clone: SceneNode = { ...node };
  if ('clipId' in clone && clone.clipId) {
    clone.clipId = `${prefix}-${clone.clipId}`;
  }
  if (clone.id) {
    clone.id = `${prefix}-${clone.id}`;
  }
  if (clone.kind === 'group') {
    clone.children = clone.children.map((c) => namespaceClipIds(c, prefix));
  }
  return clone;
}

function autoPanelBadge(index: number, style: PanelLabelStyle): string {
  if (style === 'none') return '';
  const ch = String.fromCharCode(65 + (index % 26));
  const suffix = index >= 26 ? String(Math.floor(index / 26)) : '';
  const raw = ch + suffix;
  return style === 'lowercase-bold' || style === 'lowercase-regular' ? raw.toLowerCase() : raw.toUpperCase();
}

/** Whether a figure panel carries a panel letter (text and shape panels do not, by default). */
export function isLetteredPanel(panel: Pick<LayoutPanel, 'content' | 'showLabel' | 'label'>): boolean {
  if (panel.showLabel !== undefined) return panel.showLabel;
  const kind = panel.content?.kind;
  return kind !== 'text' && kind !== 'shape';
}

/**
 * Panels in the order a reader meets them: in rows by their top edges, left to right in a row.
 * A panel is in a row when its top is within a quarter of the shorter panel's height (at least
 * 3 mm) of the top of the row's first panel, so panels a little out of line still read as one
 * row. Panels at the same place keep their order.
 */
export function panelsInReadingOrder<T extends Pick<LayoutPanel, 'xMm' | 'yMm' | 'heightMm'>>(panels: readonly T[]): T[] {
  const byTop = panels.map((p, i) => ({ p, i })).sort((a, b) => a.p.yMm - b.p.yMm || a.p.xMm - b.p.xMm || a.i - b.i);
  const rows: Array<Array<{ p: T; i: number }>> = [];
  for (const e of byTop) {
    const row = rows[rows.length - 1];
    const first = row?.[0]?.p;
    if (row && first && e.p.yMm - first.yMm <= Math.max(3, Math.min(e.p.heightMm, first.heightMm) * 0.25)) row.push(e);
    else rows.push([e]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.p.xMm - b.p.xMm || a.i - b.i).map((e) => e.p));
}

/**
 * The panels of a figure in the order of their letters, which is the order of the list beside
 * the figure. A layout grid keeps `layout.panels` in the order of its cells. A figure arranged
 * by hand is in the order panels were added, until the user reorders them (`letterOrder`):
 * then the named panels come in that order and any other panel after them. Where a panel sits
 * on the page plays no part. The order of `layout.panels` itself stays the order panels are
 * drawn in.
 */
export function panelsInLetterOrder<P extends Pick<LayoutPanel, 'id'>>(layout: {
  panels: readonly P[];
  template?: unknown;
  letterOrder?: readonly string[];
}): P[] {
  if (layout.template || !layout.letterOrder?.length) return [...layout.panels];
  const rank = new Map(layout.letterOrder.map((id, i) => [id, i] as const));
  const named = layout.panels.filter((p) => rank.has(p.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return [...named, ...layout.panels.filter((p) => !rank.has(p.id))];
}

/**
 * Panel letters in the order of the list (`panelsInLetterOrder`, not z-order), shared by the rendered
 * figure and the project navigator so the two always agree. Panels without a letter
 * map to `''`. With `forNavigation`, letters are produced even when the style is `'none'`.
 */
export function layoutPanelLetters(
  layout: Pick<LayoutSpec, 'panels' | 'panelLabelStyle' | 'template' | 'letterOrder'>,
  options: { forNavigation?: boolean } = {},
): Map<string, string> {
  const out = new Map<string, string>();
  const style: PanelLabelStyle =
    options.forNavigation && layout.panelLabelStyle === 'none' ? 'uppercase-bold' : layout.panelLabelStyle;
  let index = 0;
  for (const panel of panelsInLetterOrder(layout)) {
    if (panel.unplaced) {
      out.set(panel.id, '');
      continue;
    }
    if (!isLetteredPanel(panel)) {
      out.set(panel.id, panel.label?.trim() ?? '');
      continue;
    }
    const explicit = panel.label?.trim();
    out.set(panel.id, explicit ? explicit : autoPanelBadge(index, style));
    index += 1;
  }
  return out;
}

/**
 * Compute uniform grid placement rects for `count` panels on an artboard.
 */
export function computePanelGrid(
  artboardWidthMm: number,
  artboardHeightMm: number,
  cols: number,
  rows: number,
  options: { marginMm?: number; gapMm?: number; headerMm?: number } = {},
): Array<{ xMm: number; yMm: number; widthMm: number; heightMm: number }> {
  const margin = options.marginMm ?? 3.0;
  const gap = options.gapMm ?? 4.0;
  const header = options.headerMm ?? 0;
  const usableW = Math.max(10, artboardWidthMm - 2 * margin - (cols - 1) * gap);
  const usableH = Math.max(10, artboardHeightMm - 2 * margin - header - (rows - 1) * gap);
  const cellW = usableW / cols;
  const cellH = usableH / rows;
  const cells: Array<{ xMm: number; yMm: number; widthMm: number; heightMm: number }> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cells.push({
        xMm: margin + c * (cellW + gap),
        yMm: margin + header + r * (cellH + gap),
        widthMm: cellW,
        heightMm: cellH,
      });
    }
  }
  return cells;
}

/**
 * Compose multiple panel `SceneDocument`s into one unified journal-ready `SceneDocument`.
 */
export function composeMultiPanelFigure(input: MultiPanelComposeInput): SceneDocument {
  const preset =
    (input.journalPreset && BUILTIN_JOURNAL_ARTBOARDS[input.journalPreset]) ||
    BUILTIN_JOURNAL_ARTBOARDS['nature-2col'];
  const widthMm = input.widthMm ?? preset.widthMm;
  const heightMm = input.heightMm ?? preset.heightMm;
  const labelStyle = input.panelLabelStyle ?? preset.panelLabelStyle;
  const labelSizePt = input.panelLabelSizePt ?? preset.panelLabelSizePt;
  const typo: TypographySpec = {
    ...DEFAULT_TYPOGRAPHY,
    fontFamily: preset.fontFamily,
    ...input.typography,
  };
  const bgColor = input.backgroundColor ?? typo.backgroundColor;

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: bgColor,
    defaultFontFamily: typo.fontFamily,
    metadata: {
      title: input.title ?? 'Multi-Panel Figure',
      journalPreset: input.journalPreset ?? preset.presetId,
      panels: [],
    },
  });

  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: widthMm,
    height: heightMm,
    fill: bgColor,
  });

  const panelMeta: NonNullable<SceneDocument['metadata']>['panels'] = [];
  const annLayer = getOrCreateLayer(doc, 'annotations');

  for (let i = 0; i < input.panels.length; i++) {
    const p = input.panels[i];
    const prefix = `p${i}_${p.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const badge = p.label ?? autoPanelBadge(i, labelStyle);

    // Namespace clip rects in local panel coordinates (child nodes sit inside translated `<g>`).
    for (const c of p.scene.clips ?? []) {
      if (!doc.clips) doc.clips = [];
      doc.clips.push({
        id: `${prefix}-${c.id}`,
        x: c.x,
        y: c.y,
        width: c.width,
        height: c.height,
      });
    }

    // Merge each semantic layer into the corresponding top-level semantic layer
    // so Illustrator / Figma retain clean semantic layers across the whole multi-panel figure!
    for (const childLayer of p.scene.layers) {
      if (childLayer.nodes.length === 0) continue;
      // Skip opaque child panel background rects if identical to artboard background
      const nodes =
        childLayer.id === 'background'
          ? childLayer.nodes.filter(
              (n) => !(n.kind === 'rect' && n.x === 0 && n.y === 0 && n.fill === bgColor),
            )
          : childLayer.nodes;
      if (nodes.length === 0) continue;

      const targetLayer = getOrCreateLayer(doc, childLayer.id);
      targetLayer.nodes.push({
        kind: 'group',
        id: `${prefix}-${childLayer.id}`,
        translateX: p.xMm,
        translateY: p.yMm,
        dataAttr: { panelId: p.id, panelLabel: badge },
        children: nodes.map((n) => namespaceClipIds(n, prefix)),
      });
    }

    if (p.title) for (const n of p.title) annLayer.nodes.push(n);

    // Panel label badge (e.g., bold lowercase `a` for Nature, uppercase 12pt `A` for Cell)
    if (badge) {
      annLayer.nodes.push({
        kind: 'text',
        id: `panel-label-${p.id}`,
        x: (p.labelXMm ?? p.xMm) + 0.8,
        y: (p.labelYMm ?? p.yMm) + 0.6,
        text: badge,
        fontFamily: typo.fontFamily,
        fontSizePt: labelSizePt,
        fontWeight:
          labelStyle === 'uppercase-regular' || labelStyle === 'lowercase-regular'
            ? 'normal'
            : 'bold',
        fill: typo.inkColor,
        textAnchor: 'start',
        dominantBaseline: 'hanging',
        dataAttr: { role: 'panel-label', panelId: p.id },
      });
    }

    panelMeta.push({
      panelId: p.id,
      label: badge,
      xMm: p.frame?.xMm ?? p.xMm,
      yMm: p.frame?.yMm ?? p.yMm,
      widthMm: p.frame?.widthMm ?? p.scene.widthMm,
      heightMm: p.frame?.heightMm ?? p.scene.heightMm,
      plotBoxMm: p.scene.metadata?.plotBoxMm
        ? {
            x: p.scene.metadata.plotBoxMm.x + p.xMm,
            y: p.scene.metadata.plotBoxMm.y + p.yMm,
            width: p.scene.metadata.plotBoxMm.width,
            height: p.scene.metadata.plotBoxMm.height,
          }
        : undefined,
    });
  }

  if (input.sharedLegend && input.sharedLegend.items.length > 0) {
    renderLegendToScene(
      doc,
      input.sharedLegend.items,
      { x: 0, y: 0, width: widthMm, height: heightMm },
      typo,
      {
        overrideXMm: input.sharedLegend.xMm,
        overrideYMm: input.sharedLegend.yMm,
      },
    );
  }

  doc.metadata = {
    ...doc.metadata,
    panels: panelMeta,
  };

  return doc;
}
