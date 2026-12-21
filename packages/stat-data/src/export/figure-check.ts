/**
 * Pre-submission check of a figure: measures the built figure scene (what will be printed) and
 * lists what a production editor would send back.
 *
 * - text smaller than 5 pt (error) or 6 pt (warning) at the printed size;
 * - lines thinner than 0.25 pt;
 * - pictures below 300 ppi at their placed size (warning; below 150 ppi an error);
 * - series colours that readers with colour-blindness cannot tell apart (simulated
 *   protanopia, deuteranopia and tritanopia, compared pairwise with CIEDE2000);
 * - missing, duplicate or skipped panel letters, and letters out of reading order;
 * - a figure wider than 2 columns, or not at the 1, 1.5 or 2 column widths;
 * - a statistic shown (brackets, P values) with no n available for the legend;
 * - text or marks running past the edge of the figure.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  BUILTIN_JOURNAL_ARTBOARDS,
  buildLayoutScene,
  describePictureResolution,
  evaluateWorkspace,
  isLetteredPanel,
  layoutPanelLetters,
  maxWidthMmAt,
  pictureResolutionsByPanel,
  PRINT_MIN_PPI,
  PT_TO_MM,
  sceneNodeBounds,
  type SceneDocument,
} from '@sigcurve/stat-core';
import type { CvdSimulationMode, DataTable, LayoutPanel, LayoutSpec, PlotSpec, SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import { hexToRgb, simulateCvdHex } from '../catalogs/palettes.js';
import { draftFigureLegend, type FigureLegendDraft } from './figure-legend.js';
import { walkFigureScene } from './figure-scene-walk.js';

// ============================================================================
// Public API
// ============================================================================

export type FigureIssueSeverity = 'error' | 'warning' | 'note';

export type FigureIssueCode =
  | 'text_too_small'
  | 'line_too_thin'
  | 'picture_resolution'
  | 'colours_alike'
  | 'panel_letters'
  | 'figure_width'
  | 'figure_height'
  | 'statistic_without_n'
  | 'outside_figure';

export interface FigureIssue {
  /** Stable within one check (code and panel). */
  id: string;
  code: FigureIssueCode;
  severity: FigureIssueSeverity;
  /** Panel the issue is on (absent for the whole figure). */
  panelId?: string;
  message: string;
  detail?: string;
}

export interface FigureCheckOptions {
  /** The built figure scene, as exported (no colour-blindness preview). Default: built here. */
  scene?: SceneDocument;
  /** The drafted legend (tells which panels have a known n). Default: drafted here. */
  legend?: FigureLegendDraft;
}

/** Smallest text size accepted at the printed size (pt); smaller is an error. */
export const FIGURE_TEXT_MIN_PT = 5;
/** Text size below which a warning is given (pt). */
export const FIGURE_TEXT_WARN_PT = 6;
/** Thinnest line that prints reliably (pt). */
export const FIGURE_LINE_MIN_PT = 0.25;
/** Pictures below this many pixels per inch at their size are an error (warning below 300). */
export const PICTURE_MIN_ERROR_PPI = 150;

/** Figure widths the app offers (mm): 1, 1.5 and 2 columns. */
export const FIGURE_COLUMN_WIDTHS_MM: ReadonlyArray<{ label: string; widthMm: number }> = [
  { label: '1 column', widthMm: BUILTIN_JOURNAL_ARTBOARDS.single?.widthMm ?? 85 },
  { label: '1.5 column', widthMm: BUILTIN_JOURNAL_ARTBOARDS['one-and-half']?.widthMm ?? 120 },
  { label: '2 column', widthMm: BUILTIN_JOURNAL_ARTBOARDS.double?.widthMm ?? 174 },
];
/** Tallest figure that fits a page (mm). */
export const FIGURE_MAX_HEIGHT_MM = BUILTIN_JOURNAL_ARTBOARDS['full-page']?.heightMm ?? 225;

const SEVERITY_ORDER: Record<FigureIssueSeverity, number> = { error: 0, warning: 1, note: 2 };

/**
 * Check a figure before submission.
 *
 * @throws Error when `layoutId` does not name a figure of the workspace.
 */
export function checkFigure(workspace: SigCurveWorkspace, layoutId: string, options: FigureCheckOptions = {}): FigureIssue[] {
  const layout = workspace.layouts.find((l) => l.id === layoutId);
  if (!layout) throw new Error(`Figure "${layoutId}" was not found in the project.`);
  const ws = withSnapshot(workspace);
  const scene = options.scene ?? buildExportScene(ws, layout);
  const letters = layoutPanelLetters(layout, { forNavigation: true });
  const name = (panelId: string | undefined) => panelName(layout, letters, panelId);

  const issues: FigureIssue[] = [
    ...checkText(scene, name),
    ...checkLines(scene, name),
    ...checkPictures(layout, scene, name),
    ...checkColours(ws, layout, scene, name),
    ...checkLetters(layout),
    ...checkSize(layout),
    ...checkStatistics(ws, layout, scene, options.legend, name),
    ...checkOutside(layout, scene, name),
  ];

  const order = new Map(layout.panels.map((p, i) => [p.id, i]));
  return issues.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (a.panelId ? (order.get(a.panelId) ?? 0) + 1 : 0) - (b.panelId ? (order.get(b.panelId) ?? 0) + 1 : 0) ||
      a.code.localeCompare(b.code),
  );
}

/** One line for the figure page, e.g. "2 errors, 1 warning" or "No problems found". */
export function summarizeFigureIssues(issues: readonly FigureIssue[]): string {
  const n = (s: FigureIssueSeverity) => issues.filter((i) => i.severity === s).length;
  const parts: string[] = [];
  const e = n('error');
  const w = n('warning');
  const o = n('note');
  if (e) parts.push(`${e} error${e === 1 ? '' : 's'}`);
  if (w) parts.push(`${w} warning${w === 1 ? '' : 's'}`);
  if (o) parts.push(`${o} note${o === 1 ? '' : 's'}`);
  return parts.length ? parts.join(', ') : 'No problems found';
}

/**
 * The figure as it is exported: graphs without the colour-blindness preview, with the
 * project's computed results (evaluated here when the project carries none).
 */
export function buildExportScene(workspace: SigCurveWorkspace, layout: LayoutSpec): SceneDocument {
  const ws = withSnapshot(workspace);
  return buildLayoutScene(layout, { ...ws, plots: ws.plots.map((p) => ({ ...p, cvdSimulation: 'none' as const })) });
}

function withSnapshot(ws: SigCurveWorkspace): SigCurveWorkspace {
  if (ws.computedSnapshot) return ws;
  try {
    return { ...ws, computedSnapshot: evaluateWorkspace(ws, { generateMethods: false, now: ws.updatedAt }).snapshot };
  } catch {
    return ws;
  }
}

// ============================================================================
// Names
// ============================================================================

type PanelNamer = (panelId: string | undefined) => string;

function panelName(layout: LayoutSpec, letters: ReadonlyMap<string, string>, panelId: string | undefined): string {
  if (!panelId) return 'the figure';
  const letter = letters.get(panelId)?.trim();
  if (letter) return `panel ${letter}`;
  const p = layout.panels.find((x) => x.id === panelId);
  const kind = p?.content?.kind;
  return kind === 'text' ? 'a text panel' : kind === 'shape' ? 'a shape' : 'an unlettered panel';
}

function fmt(v: number, digits = 2): string {
  return String(Number(v.toFixed(digits)));
}

function upperFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function quote(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return `“${t.length > 40 ? `${t.slice(0, 39)}…` : t}”`;
}

// ============================================================================
// Text and lines
// ============================================================================

function checkText(scene: SceneDocument, name: PanelNamer): FigureIssue[] {
  interface Small {
    min: number;
    example: string;
    below5: number;
    below6: number;
  }
  const byPanel = new Map<string, Small>();
  walkFigureScene(scene, (w) => {
    const n = w.node;
    if (n.kind !== 'text' || !n.text.trim()) return;
    if (w.roles.includes('panel-placeholder')) return;
    if (n.opacity === 0 || n.fill === 'none') return;
    const size = n.fontSizePt;
    if (!(size < FIGURE_TEXT_WARN_PT - 1e-6)) return;
    const key = w.panelId ?? '';
    const s = byPanel.get(key) ?? { min: Infinity, example: '', below5: 0, below6: 0 };
    if (size < s.min) {
      s.min = size;
      s.example = n.text;
    }
    if (size < FIGURE_TEXT_MIN_PT - 1e-6) s.below5 += 1;
    else s.below6 += 1;
    byPanel.set(key, s);
  });
  const out: FigureIssue[] = [];
  for (const [key, s] of byPanel) {
    const panelId = key || undefined;
    const error = s.below5 > 0;
    const count = s.below5 + s.below6;
    out.push({
      id: `text_too_small:${key || 'figure'}`,
      code: 'text_too_small',
      severity: error ? 'error' : 'warning',
      ...(panelId ? { panelId } : {}),
      message: `${upperFirst(name(panelId))}: text at ${fmt(s.min, 1)} pt`,
      detail: `${count} label${count === 1 ? '' : 's'} below ${FIGURE_TEXT_WARN_PT} pt at the printed size, e.g. ${quote(s.example)}. Use at least ${FIGURE_TEXT_WARN_PT} pt (${FIGURE_TEXT_MIN_PT} pt at the very least).`,
    });
  }
  return out;
}

function checkLines(scene: SceneDocument, name: PanelNamer): FigureIssue[] {
  const minMm = FIGURE_LINE_MIN_PT * PT_TO_MM;
  const byPanel = new Map<string, { thinnest: number; count: number }>();
  walkFigureScene(scene, (w) => {
    const n = w.node;
    if (n.kind === 'text' || n.kind === 'image' || n.kind === 'vector' || n.kind === 'group') return;
    if (w.roles.includes('panel-placeholder')) return;
    const stroke = n.stroke?.trim().toLowerCase();
    if (!stroke || stroke === 'none' || stroke === 'transparent') return;
    const width = n.strokeWidth;
    if (width === undefined || !(width > 0)) return;
    if ((n.strokeOpacity ?? 1) <= 0 || (n.opacity ?? 1) <= 0) return;
    // A hairline in the fill colour only closes seams between cells (heat maps, bars).
    const fill = n.fill?.trim().toLowerCase();
    if (fill && fill !== 'none' && fill === stroke) return;
    if (width >= minMm - 1e-9) return;
    const key = w.panelId ?? '';
    const e = byPanel.get(key) ?? { thinnest: Infinity, count: 0 };
    e.thinnest = Math.min(e.thinnest, width);
    e.count += 1;
    byPanel.set(key, e);
  });
  const out: FigureIssue[] = [];
  for (const [key, e] of byPanel) {
    const panelId = key || undefined;
    out.push({
      id: `line_too_thin:${key || 'figure'}`,
      code: 'line_too_thin',
      severity: 'warning',
      ...(panelId ? { panelId } : {}),
      message: `${upperFirst(name(panelId))}: lines thinner than ${FIGURE_LINE_MIN_PT} pt`,
      detail: `${e.count} line${e.count === 1 ? '' : 's'}, the thinnest ${fmt(e.thinnest / PT_TO_MM, 2)} pt. Lines under ${FIGURE_LINE_MIN_PT} pt may disappear in print.`,
    });
  }
  return out;
}

// ============================================================================
// Pictures
// ============================================================================

function checkPictures(layout: LayoutSpec, scene: SceneDocument, name: PanelNamer): FigureIssue[] {
  const ids = layout.panels.filter((p) => !p.unplaced && p.content?.kind === 'image').map((p) => p.id);
  if (ids.length === 0) return [];
  const out: FigureIssue[] = [];
  for (const [panelId, r] of pictureResolutionsByPanel(scene, ids)) {
    if (!(r.ppi < PRINT_MIN_PPI - 0.5)) continue;
    const error = r.ppi < PICTURE_MIN_ERROR_PPI - 0.5;
    out.push({
      id: `picture_resolution:${panelId}`,
      code: 'picture_resolution',
      severity: error ? 'error' : 'warning',
      panelId,
      message: `${upperFirst(name(panelId))}: picture at ${Math.round(r.ppi)} ppi`,
      detail: `${describePictureResolution(r)}. Pictures need ${PRINT_MIN_PPI} ppi at their printed size: place it at most ${fmt(maxWidthMmAt(r), 0)} mm wide or use a higher-resolution original.`,
    });
  }
  return out;
}

// ============================================================================
// Colours (colour-blind readers)
// ============================================================================

const CVD_MODES: ReadonlyArray<{ mode: CvdSimulationMode; label: string; threshold: number }> = [
  { mode: 'deuteranopia', label: 'deuteranopia (red–green)', threshold: 10 },
  { mode: 'protanopia', label: 'protanopia (red–green)', threshold: 10 },
  { mode: 'tritanopia', label: 'tritanopia (blue–yellow)', threshold: 8 },
];
/** Colours closer than this (CIEDE2000) are the same colour on purpose and not compared. */
const DISTINCT_DE = 15;
const SERIES_KEYS = ['seriesId', 'groupId', 'curveId', 'sliceId'] as const;

function checkColours(ws: SigCurveWorkspace, layout: LayoutSpec, scene: SceneDocument, name: PanelNamer): FigureIssue[] {
  // Most frequent colour of each data set, per panel.
  const tally = new Map<string, Map<string, Map<string, number>>>();
  walkFigureScene(scene, (w) => {
    if (!w.panelId) return;
    const n = w.node;
    if (n.kind === 'group' || n.kind === 'image' || n.kind === 'vector') return;
    const attrs = n.dataAttr;
    if (!attrs) return;
    const keyName = SERIES_KEYS.find((k) => attrs[k] !== undefined);
    if (!keyName) return;
    const raw = n.kind === 'text' ? n.fill : n.fill && n.fill !== 'none' ? n.fill : n.stroke;
    const colour = normaliseHex(raw);
    if (!colour) return;
    const series = attrs[keyName]!;
    const panel = tally.get(w.panelId) ?? new Map<string, Map<string, number>>();
    const counts = panel.get(series) ?? new Map<string, number>();
    counts.set(colour, (counts.get(colour) ?? 0) + 1);
    panel.set(series, counts);
    tally.set(w.panelId, panel);
  });

  const out: FigureIssue[] = [];
  for (const panel of layout.panels) {
    const perSeries = tally.get(panel.id);
    if (!perSeries || perSeries.size < 2 || panel.content) continue;
    const plot = ws.plots.find((p) => p.id === panel.plotId);
    const names = seriesNames(ws, plot);
    const colours = [...perSeries].map(([id, counts]) => ({
      id,
      label: names.get(id) ?? id,
      colour: [...counts].sort((a, b) => b[1] - a[1])[0]![0],
    }));
    const pairs: string[] = [];
    let worst: { mode: string; de: number } | null = null;
    for (let i = 0; i < colours.length; i++) {
      for (let j = i + 1; j < colours.length; j++) {
        const a = colours[i]!;
        const b = colours[j]!;
        if (deltaE2000(a.colour, b.colour) < DISTINCT_DE) continue;
        for (const m of CVD_MODES) {
          const de = deltaE2000(simulateCvdHex(a.colour, m.mode), simulateCvdHex(b.colour, m.mode));
          if (de < m.threshold) {
            pairs.push(`${a.label} and ${b.label}`);
            if (!worst || de < worst.de) worst = { mode: m.label, de };
            break;
          }
        }
      }
    }
    if (pairs.length === 0) continue;
    const shown = pairs.slice(0, 3).join('; ') + (pairs.length > 3 ? `; and ${pairs.length - 3} more` : '');
    out.push({
      id: `colours_alike:${panel.id}`,
      code: 'colours_alike',
      severity: 'warning',
      panelId: panel.id,
      message: `${upperFirst(name(panel.id))}: colours colour-blind readers cannot tell apart`,
      detail: `${shown}${worst ? ` (closest under ${worst.mode})` : ''}. Choose a colour-blind-safe palette, or tell the data sets apart by symbol or line style too.`,
    });
  }
  return out;
}

/** Names of the data sets of a graph's table, by id (columns, series, groups, arms, slices). */
function seriesNames(ws: SigCurveWorkspace, plot: PlotSpec | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!plot) return out;
  const table: DataTable | undefined =
    ws.tables.find((t) => t.id === plot.sourceId) ?? ws.computedSnapshot?.derivedTables?.[plot.sourceId];
  const add = (id: string, nm: string) => out.set(id, plot.seriesStyles?.find((s) => s.seriesId === id)?.label?.trim() || nm);
  if (table) {
    switch (table.kind) {
      case 'column':
        table.columns.forEach((c) => add(c.id, c.name));
        break;
      case 'xy':
        table.series.forEach((s) => add(s.id, s.name));
        break;
      case 'grouped':
        table.groups.forEach((g) => add(g.id, g.name));
        break;
      case 'nested':
        table.groups.forEach((g) => add(g.id, g.name));
        break;
      case 'survival':
        table.arms.forEach((a) => add(a.id, a.name));
        break;
      case 'parts_of_whole':
        table.slices.forEach((s) => add(s.id, s.label));
        break;
      case 'multiple_variables':
        table.columns.forEach((c) => add(c.id, c.name));
        break;
      default:
        break;
    }
  }
  return out;
}

function normaliseHex(c: string | undefined): string | null {
  if (!c) return null;
  const t = c.trim();
  if (/^#[0-9a-f]{3}$/i.test(t)) return `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`.toUpperCase();
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(t)) return t.slice(0, 7).toUpperCase();
  return null;
}

function srgbToLinear(c: number): number {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

function hexToLab(hex: string): [number, number, number] {
  const [r8, g8, b8] = hexToRgb(hex);
  const r = srgbToLinear(r8);
  const g = srgbToLinear(g8);
  const b = srgbToLinear(b8);
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** CIEDE2000 colour difference between two hex colours. */
export function deltaE2000(hexA: string, hexB: string): number {
  const [L1, a1, b1] = hexToLab(hexA);
  const [L2, a2, b2] = hexToLab(hexB);
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hue = (x: number, y: number) => {
    if (x === 0 && y === 0) return 0;
    const h = Math.atan2(y, x) / rad;
    return h < 0 ? h + 360 : h;
  };
  const h1p = hue(a1p, b1);
  const h2p = hue(a2p, b2);
  const dL = L2 - L1;
  const dC = C2p - C1p;
  let dh = 0;
  if (C1p * C2p !== 0) {
    dh = h2p - h1p;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh * rad) / 2);
  const Lb = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hb = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hb = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
    else hb = (h1p + h2p) / 2;
  }
  const T =
    1 -
    0.17 * Math.cos((hb - 30) * rad) +
    0.24 * Math.cos(2 * hb * rad) +
    0.32 * Math.cos((3 * hb + 6) * rad) -
    0.2 * Math.cos((4 * hb - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hb - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh));
}

// ============================================================================
// Panel letters
// ============================================================================

function checkLetters(layout: LayoutSpec): FigureIssue[] {
  const placed = layout.panels.filter((p) => !p.unplaced);
  const lettered = placed.filter((p) => isLetteredPanel(p));
  const out: FigureIssue[] = [];
  if (lettered.length === 0) return out;
  if (layout.panelLabelStyle === 'none') {
    if (lettered.length > 1) {
      out.push({
        id: 'panel_letters:off',
        code: 'panel_letters',
        severity: 'warning',
        message: 'Panel letters are turned off',
        detail: `The figure has ${lettered.length} panels; the legend refers to each by its letter.`,
      });
    }
    return out;
  }
  const letters = layoutPanelLetters(layout);
  const seen = new Map<string, LayoutPanel[]>();
  for (const p of lettered) {
    const l = (letters.get(p.id) ?? '').trim();
    if (!l) {
      out.push({
        id: `panel_letters:missing:${p.id}`,
        code: 'panel_letters',
        severity: 'warning',
        panelId: p.id,
        message: 'A panel has no letter',
        detail: 'Give it a letter so the legend can refer to it.',
      });
      continue;
    }
    const key = l.toLowerCase();
    seen.set(key, [...(seen.get(key) ?? []), p]);
  }
  for (const [l, ps] of seen) {
    if (ps.length < 2) continue;
    out.push({
      id: `panel_letters:duplicate:${l}`,
      code: 'panel_letters',
      severity: 'error',
      panelId: ps[1]!.id,
      message: `${ps.length} panels are lettered ${letters.get(ps[0]!.id)}`,
      detail: 'Each panel needs its own letter.',
    });
  }
  // Skipped letters (a, b, d): only for single-letter labels.
  const singles = [...seen.keys()].filter((k) => /^[a-z]$/.test(k)).sort();
  if (singles.length === seen.size && singles.length > 1) {
    const last = singles[singles.length - 1]!.charCodeAt(0);
    const missing: string[] = [];
    for (let c = 'a'.charCodeAt(0); c <= last; c++) {
      const ch = String.fromCharCode(c);
      if (!seen.has(ch)) missing.push(ch);
    }
    if (missing.length > 0) {
      const upper = /^[A-Z]/.test(letters.get(lettered[0]!.id) ?? '');
      const shown = missing.map((m) => (upper ? m.toUpperCase() : m));
      out.push({
        id: 'panel_letters:skipped',
        code: 'panel_letters',
        severity: 'warning',
        message: `Panel letter${shown.length > 1 ? 's' : ''} ${shown.join(', ')} ${shown.length > 1 ? 'are' : 'is'} missing`,
        detail: 'Letters should run without gaps.',
      });
    }
  }
  // Letters out of reading order (rows top to bottom, left to right in each row).
  if (lettered.length > 2) {
    const reading = readingOrder(lettered);
    const order = lettered.map((p) => p.id);
    if (reading.some((id, i) => id !== order[i])) {
      const seq = reading.map((id) => letters.get(id) ?? '?').join(', ');
      out.push({
        id: 'panel_letters:order',
        code: 'panel_letters',
        severity: 'note',
        message: 'Panel letters do not follow reading order',
        detail: `Read row by row, the letters come as ${seq}.`,
      });
    }
  }
  return out;
}

/** Panels row by row (rows grouped by overlapping top edges), left to right in each row. */
function readingOrder(panels: readonly LayoutPanel[]): string[] {
  const sorted = [...panels].sort((a, b) => a.yMm - b.yMm || a.xMm - b.xMm);
  const rows: LayoutPanel[][] = [];
  for (const p of sorted) {
    const row = rows[rows.length - 1];
    const tol = Math.max(3, Math.min(p.heightMm, row?.[0]?.heightMm ?? p.heightMm) * 0.25);
    if (row && Math.abs(p.yMm - row[0]!.yMm) <= tol) row.push(p);
    else rows.push([p]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.xMm - b.xMm).map((p) => p.id));
}

// ============================================================================
// Size
// ============================================================================

function checkSize(layout: LayoutSpec): FigureIssue[] {
  const out: FigureIssue[] = [];
  const w = layout.widthMm;
  const widest = FIGURE_COLUMN_WIDTHS_MM[FIGURE_COLUMN_WIDTHS_MM.length - 1]!;
  const tol = 0.5;
  if (w > widest.widthMm + tol) {
    out.push({
      id: 'figure_width:wide',
      code: 'figure_width',
      severity: 'error',
      message: `The figure is ${fmt(w, 1)} mm wide, wider than 2 columns (${widest.widthMm} mm)`,
      detail: 'It will be shrunk to fit, and its text and lines with it. Choose the 2 column width.',
    });
  } else if (!FIGURE_COLUMN_WIDTHS_MM.some((c) => Math.abs(c.widthMm - w) <= tol)) {
    const list = FIGURE_COLUMN_WIDTHS_MM.map((c) => `${c.widthMm} mm`).join(', ');
    out.push({
      id: 'figure_width:off',
      code: 'figure_width',
      severity: 'warning',
      message: `The figure is ${fmt(w, 1)} mm wide, not a column width`,
      detail: `1, 1.5 and 2 columns are ${list}. A figure of another width is scaled when placed, so text and lines change size.`,
    });
  }
  if (layout.heightMm > FIGURE_MAX_HEIGHT_MM + tol) {
    out.push({
      id: 'figure_height:tall',
      code: 'figure_height',
      severity: 'warning',
      message: `The figure is ${fmt(layout.heightMm, 1)} mm tall, taller than a page (${FIGURE_MAX_HEIGHT_MM} mm)`,
      detail: 'Leave room for the legend under the figure.',
    });
  }
  return out;
}

// ============================================================================
// Statistics without n
// ============================================================================

function checkStatistics(
  ws: SigCurveWorkspace,
  layout: LayoutSpec,
  scene: SceneDocument,
  given: FigureLegendDraft | undefined,
  name: PanelNamer,
): FigureIssue[] {
  let legend = given;
  if (!legend) {
    try {
      legend = draftFigureLegend(ws, layout.id, { scene });
    } catch {
      return [];
    }
  }
  const out: FigureIssue[] = [];
  for (const p of legend.panels) {
    if (!p.showsStatistics || p.nText || (p.kind !== 'graph' && p.kind !== 'recording')) continue;
    out.push({
      id: `statistic_without_n:${p.panelId}`,
      code: 'statistic_without_n',
      severity: 'warning',
      panelId: p.panelId,
      message: `${upperFirst(name(p.panelId))}: shows a statistic but n is not known`,
      detail: 'Report n with every test. Enter the replicate values (or N with summary data) so the legend can state it.',
    });
  }
  return out;
}

// ============================================================================
// Outside the figure
// ============================================================================

function checkOutside(layout: LayoutSpec, scene: SceneDocument, name: PanelNamer): FigureIssue[] {
  const W = scene.widthMm || layout.widthMm;
  const H = scene.heightMm || layout.heightMm;
  const tol = 0.5;
  const worst = new Map<string, { by: number; what: string }>();
  walkFigureScene(scene, (w) => {
    if (w.layerId === 'background' || w.clipped) return;
    const n = w.node;
    if (w.roles.includes('panel-placeholder')) return;
    if (n.kind === 'text' && !n.text.trim()) return;
    const b = sceneNodeBounds(n, w.tx, w.ty);
    if (!b) return;
    const by = Math.max(-b.minX, -b.minY, b.maxX - W, b.maxY - H);
    if (!(by > tol)) return;
    const key = w.panelId ?? '';
    const cur = worst.get(key);
    if (!cur || by > cur.by) worst.set(key, { by, what: n.kind === 'text' ? `text ${quote(n.text)}` : 'marks' });
  });
  const out: FigureIssue[] = [];
  for (const [key, e] of worst) {
    const panelId = key || undefined;
    out.push({
      id: `outside_figure:${key || 'figure'}`,
      code: 'outside_figure',
      severity: 'warning',
      ...(panelId ? { panelId } : {}),
      message: `${upperFirst(name(panelId))}: runs past the edge of the figure`,
      detail: `${upperFirst(e.what)} ${fmt(e.by, 1)} mm beyond the edge will be cut off. Move the panel in or make the figure larger.`,
    });
  }
  return out;
}
