/**
 * Where one figure panel comes from: its graph, the table behind it and the steps between them,
 * how many values it shows and leaves out, and the fits and tests drawn on it; for a picture or a
 * drawing, its file and what was changed in it.
 *
 * One set of facts for the Source card on the figure page, the project check and the manifest of
 * a data deposition package. They come from the code that writes the Source data workbook
 * (`graphPanelFacts`), so the screen and the exported files cannot disagree.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  artOrigins,
  timelineUnitProblems,
  artOriginText,
  describeDrawnParts,
  describeIllustration,
  type ArtOrigin,
  type TimelineUnitProblem,
  drawnNumbers,
  type DrawnNumbers,
  stateDifferences,
  stateLabel,
  describePictureLevels,
  isSplicedPicture,
  layoutPanelLetters,
  pictureLevelsLinear,
  plainText,
  type PartOrigin,
} from '@sigcurve/stat-core';
import type { AnalysisResult, LayoutPanel, LayoutSpec, SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import { describeTestForLegend } from './figure-legend.js';
import { cytometrySourceRows } from './source-data-cytometry.js';
import {
  describeDrawingChanges,
  describeFitEnd,
  describeWeighting,
  graphPanelFacts,
  recordingSweepsShown,
  type ExcludedEntry,
  type GraphPanelFactsOptions,
} from './source-data.js';

/** A sheet of the project a source line leads to. */
export interface PanelSourceRef {
  section: 'tables' | 'transforms' | 'analyses' | 'graphs' | 'traces';
  id: string;
}

export interface PanelSourceFit {
  dataSet: string;
  converged: boolean;
  ambiguous: boolean;
  points: number;
  excluded: number;
  rSquared: number;
}

export interface PanelSourceAnalysis {
  id: string;
  name: string;
  /** What it is: the test's name, or the fitted equation. */
  what: string;
  /** `ok`: it has a result; `check`: a fit did not converge or is ambiguous; `none`: no result. */
  state: 'ok' | 'check' | 'none';
  /** How it ended, in one line. */
  text: string;
  weighting?: string;
  fits?: PanelSourceFit[];
}

export type PanelSourceKind = 'graph' | 'recording' | 'cytometry' | 'picture' | 'drawing' | 'structure' | 'illustration' | 'text' | 'shape';

export interface PanelSource {
  panelId: string;
  /** The panel's letter ('' when it has none). */
  letter: string;
  kind: PanelSourceKind;
  /** What the panel shows, e.g. "XY graph", "Image". */
  content: string;
  graph?: { id: string; name: string };
  /** The table, recording or event file the graph draws. */
  data?: { id: string; name: string; section: 'tables' | 'traces' | null };
  transforms: Array<{ id: string; name: string; steps: string[]; enabled: boolean }>;
  file?: { name: string; type: string; pixels?: string };
  /** Plotted values that are not excluded (absent where that count means nothing, e.g. entered means). */
  shown?: number;
  /** Values of the table that are excluded. */
  excluded: number;
  /** The first excluded values (all of them are in the Source data workbook). */
  excludedFirst: ExcludedEntry[];
  nPerGroup?: string;
  errorBars?: string;
  analyses: PanelSourceAnalysis[];
  /** Illustrations: what each part shown came from, from back to front. */
  origins?: PartOrigin[];
  /** Illustrations: art from files and art placed from a library, with its terms of use. */
  art?: ArtOrigin[];
  /** Illustrations: timelines that follow a recording while they count in no unit of time. */
  timelineUnits?: TimelineUnitProblem[];
  /** Illustrations: the numbers its parts are drawn from (steps of a timeline, residues), in the state shown. */
  numbers?: DrawnNumbers[];
  /** Illustrations: the name of the state shown, when it has states. */
  state?: string;
  /** What was done to a picture or drawing after it was brought in. */
  changes: string[];
  /** What stops the panel from being traced: a graph, table or file that is gone. */
  problems: string[];
  notes: string[];
}

/** How many excluded values a source lists itself. */
export const PANEL_SOURCE_EXCLUDED_LISTED = 12;

function humanize(id: string): string {
  const s = id.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function tidy(v: number): string {
  return Number.isFinite(v) ? String(Number(v.toPrecision(4))) : 'not available';
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function analysisOf(a: { id: string; name: string; enabled: boolean; result?: AnalysisResult; error?: string }): PanelSourceAnalysis {
  const base = { id: a.id, name: plainText(a.name) };
  const r = a.result;
  if (!r) {
    return {
      ...base,
      what: base.name,
      state: 'none',
      text: !a.enabled ? 'Switched off' : a.error ? `No result: ${a.error}` : 'No result yet',
    };
  }
  if (r.kind === 'nonlinear_regression') {
    const fits: PanelSourceFit[] = r.fits.map((f) => ({
      dataSet: plainText(f.seriesName),
      converged: f.converged,
      ambiguous: f.ambiguous,
      points: f.nPoints,
      excluded: f.nExcluded,
      rSquared: f.rSquared,
    }));
    const weighting = describeWeighting(r.weighting);
    const each = r.fits.map((f) => {
      const parts = [
        describeFitEnd(f),
        ...(f.converged ? [`R² ${tidy(f.rSquared)}`] : []),
        `${count(f.nPoints, 'point', 'points')}${f.nExcluded > 0 ? `, ${f.nExcluded} excluded` : ''}`,
      ];
      return `${r.fits.length > 1 ? `${plainText(f.seriesName)}: ` : ''}${parts.join('; ')}`;
    });
    return {
      ...base,
      what: plainText(r.equationName),
      state: fits.some((f) => !f.converged || f.ambiguous) ? 'check' : 'ok',
      text: `${each.join('. ')}. Weighting: ${weighting}`,
      weighting,
      fits,
    };
  }
  return { ...base, what: describeTestForLegend(r) ?? humanize(r.kind), state: 'ok', text: '' };
}

export interface PanelSourceOptions extends GraphPanelFactsOptions {}

/**
 * The source of one panel of a figure. Null when the figure or the panel is not in the project.
 * With `evaluate: false` nothing is calculated: an analysis the project carries no result for
 * reads "No result yet".
 */
export function describePanelSource(
  workspace: SigCurveWorkspace,
  layoutId: string,
  panelId: string,
  options: PanelSourceOptions = {},
): PanelSource | null {
  const layout = workspace.layouts.find((l) => l.id === layoutId);
  const panel = layout?.panels.find((p) => p.id === panelId);
  if (!layout || !panel) return null;
  const letter = (layoutPanelLetters(layout, { forNavigation: true }).get(panel.id) ?? '').trim();
  return panelSource(workspace, layout, panel, letter, options);
}

/** The sources of every panel of a figure, in the figure's own panel order. */
export function describeFigureSources(workspace: SigCurveWorkspace, layoutId: string, options: PanelSourceOptions = {}): PanelSource[] {
  const layout = workspace.layouts.find((l) => l.id === layoutId);
  if (!layout) return [];
  const letters = layoutPanelLetters(layout, { forNavigation: true });
  return layout.panels
    .filter((p) => !p.unplaced)
    .map((p) => panelSource(workspace, layout, p, (letters.get(p.id) ?? '').trim(), options));
}

function panelSource(
  ws: SigCurveWorkspace,
  layout: LayoutSpec,
  panel: LayoutPanel,
  letter: string,
  options: PanelSourceOptions,
): PanelSource {
  const base: PanelSource = {
    panelId: panel.id,
    letter,
    kind: 'graph',
    content: 'Graph',
    transforms: [],
    excluded: 0,
    excludedFirst: [],
    analyses: [],
    changes: [],
    problems: [],
    notes: [],
  };
  const c = panel.content;
  if (c?.kind === 'text') return { ...base, kind: 'text', content: 'Text' };
  if (c?.kind === 'shape') return { ...base, kind: 'shape', content: 'Shape' };
  if (c?.kind === 'molecule') {
    return { ...base, kind: 'structure', content: 'Chemical structure', notes: ['Drawn in the project; it has no data table.'] };
  }
  if (c?.kind === 'illustration') {
    const illustration = ws.illustrations?.find((d) => d.id === c.illustrationId);
    const found = { ...base, kind: 'illustration' as const, content: 'Schematic' };
    if (!illustration) return { ...found, problems: ['The illustration of this panel is not in the project.'] };
    const origins = describeIllustration(ws, illustration, c.stateId);
    const drawn = describeDrawnParts(illustration, c.stateId);
    const state = stateLabel(illustration, c.stateId);
    const differs = stateDifferences(illustration, c.stateId);
    const art = artOrigins(illustration, c.stateId, ws);
    const timelineUnits = timelineUnitProblems(illustration, c.stateId, ws);
    const numbers = drawnNumbers(illustration, c.stateId, ws);
    const notes = [...(state ? [`State shown: ${state}${differs ? ` (${differs})` : ''}`] : []), ...(drawn ? [drawn] : origins.length ? [] : ['Nothing is drawn in it yet.'])];
    return { ...found, origins, ...(art.length ? { art } : {}), ...(timelineUnits.length ? { timelineUnits } : {}), ...(numbers.length ? { numbers } : {}), ...(state ? { state } : {}), ...(notes.length ? { notes } : {}) };
  }
  if (c?.kind === 'diagram') {
    const asset = ws.assets?.find((a) => a.id === c.assetId);
    if (!asset) return { ...base, kind: 'drawing', content: 'Diagram', problems: ['The drawing file is not in the project.'] };
    const changed = describeDrawingChanges(ws, panel);
    return {
      ...base,
      kind: 'drawing',
      content: 'Diagram',
      file: { name: asset.name, type: asset.sourceMimeType || asset.mimeType },
      changes: changed ? [changed] : [],
    };
  }
  if (c?.kind === 'image') {
    const asset = ws.assets?.find((a) => a.id === c.assetId);
    if (!asset) return { ...base, kind: 'picture', content: 'Image', problems: ['The picture file is not in the project.'] };
    const changes: string[] = [];
    if (isSplicedPicture(c)) changes.push(`Spliced from ${count(c.pieces?.length ?? 0, 'picture', 'pictures')}; a line marks each cut`);
    else {
      if (c.crop) changes.push('Cropped');
      if (pictureLevelsLinear(c.levels)) changes.push(`Levels: ${describePictureLevels(c.levels)}`);
    }
    if (c.channels?.length) changes.push(`${count(c.channels.length, 'fluorescence channel', 'fluorescence channels')}, kept with their raw values`);
    if (c.frameStrip?.frames.length) changes.push(`Strip of ${count(c.frameStrip.frames.length, 'frame', 'frames')}`);
    return {
      ...base,
      kind: 'picture',
      content: 'Image',
      file: {
        name: asset.name,
        type: asset.sourceMimeType || asset.mimeType,
        ...(asset.widthPx !== undefined && asset.heightPx !== undefined ? { pixels: `${asset.widthPx} × ${asset.heightPx} px` } : {}),
      },
      changes,
    };
  }

  const plot = ws.plots.find((p) => p.id === panel.plotId);
  if (!plot) return { ...base, problems: ['The graph of this panel is not in the project.'] };
  const graph = { id: plot.id, name: plainText(plot.name) };

  if (plot.kind === 'trace') {
    const set = ws.traceSets?.find((t) => t.id === plot.sourceId);
    if (!set) return { ...base, kind: 'recording', content: 'Recording', graph, problems: ['The recording of this graph is not in the project.'] };
    const n = recordingSweepsShown(set);
    return {
      ...base,
      kind: 'recording',
      content: 'Recording',
      graph,
      data: { id: set.id, name: plainText(set.name), section: 'traces' },
      ...(set.sourceFile?.trim() ? { file: { name: set.sourceFile.trim(), type: 'recording' } } : {}),
      notes: [n.shown === n.total ? `${n.total} ${n.noun}` : `${n.shown} of ${n.total} ${n.noun} shown`],
    };
  }
  if (plot.kind === 'cytometry') {
    const cyto = cytometrySourceRows(ws, plot);
    const found = ws.cytometrySets?.some((s) => s.id === plot.sourceId) === true;
    return {
      ...base,
      kind: 'cytometry',
      content: cyto.content,
      graph,
      ...(found ? { data: { id: plot.sourceId, name: plainText(cyto.tableName), section: null } } : {}),
      problems: found ? [] : ['The flow cytometry events of this graph are not in the project.'],
    };
  }

  const facts = graphPanelFacts(ws, layout, plot, options);
  return {
    ...base,
    content: facts.graphType,
    graph,
    ...(facts.table ? { data: { id: facts.table.id, name: plainText(facts.table.name), section: 'tables' as const } } : {}),
    transforms: facts.transforms.map((t) => ({
      id: t.id,
      name: plainText(t.name),
      steps: t.steps.map((s) => s.kind.replace(/_/g, ' ')),
      enabled: t.enabled,
    })),
    ...(facts.included !== undefined ? { shown: facts.included } : {}),
    excluded: facts.excluded.length,
    excludedFirst: facts.excluded.slice(0, PANEL_SOURCE_EXCLUDED_LISTED),
    ...(facts.nPerGroup ? { nPerGroup: plainText(facts.nPerGroup) } : {}),
    ...(facts.errorBars ? { errorBars: facts.errorBars } : {}),
    analyses: facts.analyses.map(analysisOf),
    problems: facts.table ? [] : ['The data table of this graph is not in the project.'],
    notes: facts.notes.map((n) => plainText(n)),
  };
}

/** One line of a Source card. */
export interface PanelSourceLine {
  label: string;
  text: string;
  /** Where a click on the line leads. */
  ref?: PanelSourceRef;
  /** `check`: something to look at before the figure goes out. */
  tone?: 'check';
}

/** One part of an illustration. `who` goes before each text when there are several. */
function originLines(o: PartOrigin, who: string): PanelSourceLine[] {
  const lines: PanelSourceLine[] = [];
  const add = (label: string, text: string, tone?: 'check'): void => {
    lines.push({ label, text: `${who}${text}`, ...(tone ? { tone } : {}) });
  };
  if (o.picture !== 'ok') add('Check', o.picture === 'missing' ? 'the picture is not in the project' : 'the picture is damaged and cannot be read', 'check');
  if (o.structure === 'missing') add('Check', 'the structure data is not in the project', 'check');
  add('File', `${o.fileName}${o.structure === 'removed' ? ' (kept as a picture only: the structure and the file were taken out of the project)' : o.originalFile === 'kept' ? '' : o.originalFile === 'removed' ? ' (taken out of the project)' : ' (missing from the project)'}`);
  add('Structure', [o.entryId ? `ID ${o.entryId}` : 'no ID in the file', o.title, o.chains].filter(Boolean).join(', '));
  add('Read', `${count(o.read.atoms, 'atom', 'atoms')}, ${count(o.read.residues, 'residue', 'residues')}, ${count(o.read.chains, 'chain', 'chains')}`);
  add('Drawn by', `${o.method}, version ${o.version}${o.olderMethod ? ' (a newer version is there)' : ''}`);
  for (const ch of o.changes) add('Changed', ch);
  if (o.reference) add('Reference', o.reference);
  if (o.entryDoi) add('Entry DOI', o.entryDoi);
  if (o.emdbId) add('Map', `EMDB ${o.emdbId}`);
  add('License', o.license);
  add('Credit', o.credit);
  return lines;
}

/** A panel's source as short labelled lines, top to bottom. */
export function panelSourceLines(src: PanelSource): PanelSourceLine[] {
  const lines: PanelSourceLine[] = [];
  for (const p of src.problems) lines.push({ label: 'Check', text: p, tone: 'check' });
  if (src.graph) lines.push({ label: 'Graph', text: src.graph.name, ref: { section: 'graphs', id: src.graph.id } });
  if (src.data) {
    lines.push({
      label: src.kind === 'recording' ? 'Recording' : src.kind === 'cytometry' ? 'Events' : 'Table',
      text: src.data.name,
      ...(src.data.section ? { ref: { section: src.data.section, id: src.data.id } } : {}),
    });
  }
  for (const t of src.transforms) {
    lines.push({
      label: 'Through',
      text: `${t.name}${t.steps.length ? ` (${t.steps.join(', ')})` : ''}${t.enabled ? '' : ', switched off'}`,
      ref: { section: 'transforms', id: t.id },
    });
  }
  if (src.file) lines.push({ label: 'File', text: [src.file.name, src.file.pixels].filter(Boolean).join(', ') });
  if (src.shown !== undefined) {
    lines.push({
      label: 'Values',
      text: `${src.shown} shown${src.excluded > 0 ? `, ${src.excluded} excluded` : ', none excluded'}`,
    });
  } else if (src.excluded > 0) {
    lines.push({ label: 'Values', text: `${src.excluded} excluded` });
  }
  if (src.nPerGroup) lines.push({ label: 'n', text: src.nPerGroup });
  if (src.errorBars && src.kind === 'graph') lines.push({ label: 'Error bars', text: src.errorBars });
  for (const a of src.analyses) {
    lines.push({
      label: a.fits ? 'Fit' : 'Analysis',
      text: a.text ? `${a.what}: ${a.text}` : a.what,
      ref: { section: 'analyses', id: a.id },
      ...(a.state !== 'ok' ? { tone: 'check' as const } : {}),
    });
  }
  for (const o of src.origins ?? []) lines.push(...originLines(o, (src.origins ?? []).length > 1 ? `${o.partName}: ` : ''));
  for (const a of src.art ?? []) {
    lines.push({ label: 'Art', text: artOriginText(a) });
    if (a.warning) lines.push({ label: 'License', text: a.warning, tone: 'check' as const });
  }
  for (const ch of src.changes) lines.push({ label: 'Changed', text: ch });
  for (const n of src.notes) lines.push({ label: 'Note', text: n });
  return lines;
}
