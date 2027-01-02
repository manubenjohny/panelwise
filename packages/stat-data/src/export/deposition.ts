/**
 * Data deposition package (`.zip`): everything a data repository needs for the figures of a
 * project, laid out so a reader can find the data behind each panel.
 *
 *   README.md          title, authors, description, figure list (which file is which panel),
 *                      legends, Methods text, software, licence
 *   manifest.json      for each panel: its data files, the sheet with its numbers, the values
 *                      shown and excluded, the fit or test and how it ended (for programs)
 *   metadata.json      DataCite-style metadata (titles, creators with ORCID, rights, …)
 *   .zenodo.json       Zenodo upload metadata
 *   figures/           each figure as vector PDF and as TIFF (600 dpi by default)
 *   source-data/       each figure's source data workbook (.xlsx, legend included)
 *   data/tables/       every data table as tidy CSV
 *   data/recordings/   every recording channel as CSV (time, one column per sweep / ROI)
 *   data/pictures/     pictures and diagrams as stored in the project (original bytes)
 *   data/structures/   chemical structures as MOL files
 *   scripts/           for each graph panel, an R and a Python script that redraw it and run
 *                      its analysis from the numbers written in the script
 *   project/           the project file, which opens in Panelwise
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  decodeSamples,
  float32Number,
  type DrawnNumbers,
  type TimelineRowSource,
  evaluateWorkspace,
  generateWorkspaceMethodsSection,
  isLetteredPanel,
  layoutPanelLetters,
  panelsInLetterOrder,
  TRACE_TIME_UNIT_LABEL,
  maxOfAll,
  plainText,
  plainTextDeep,
  pushAll,
  PANELWISE_VERSION,
  STRUCTURE_MODEL_MIME,
} from '@sigcurve/stat-core';
import type {
  DepositionAuthor,
  DepositionMetadata,
  LayoutPanel,
  LayoutSpec,
  MoleculePanelContent,
  SigCurveWorkspace,
  TraceSet,
  WorkspaceAsset,
} from '@sigcurve/stat-core/schema';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { serializeTableToTidyCsv, formatCsvField } from '../codecs/csv.js';
import { packWorkspace } from '../codecs/project-package.js';
import { base64ToBytes } from '../image/base64.js';
import { buildExportScene } from './figure-check.js';
import { draftFigureLegend, figureNumberAndTitle } from './figure-legend.js';
import { exportSceneToPdf } from './pdf.js';
import { exportSceneToTiff } from './raster.js';
import { buildFigureSourceData, type ExcludedEntry } from './source-data.js';
import { describeFigureSources, panelSourceLines, type PanelSource, type PanelSourceFit } from './panel-source.js';
import { exportGraphScript, joinScriptNotes, type GraphScript } from './script-export.js';

// ============================================================================
// Licences, ORCID, DOI
// ============================================================================

export interface DepositionLicense {
  /** SPDX id, e.g. `CC-BY-4.0`. */
  id: string;
  /** Short name, e.g. `CC BY 4.0`. */
  label: string;
  /** Full name. */
  name: string;
  url: string;
}

/** Licences offered for data (default first). */
export const DEPOSITION_LICENSES: readonly DepositionLicense[] = [
  { id: 'CC-BY-4.0', label: 'CC BY 4.0', name: 'Creative Commons Attribution 4.0 International', url: 'https://creativecommons.org/licenses/by/4.0/' },
  { id: 'CC0-1.0', label: 'CC0 1.0', name: 'Creative Commons Zero v1.0 Universal', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  { id: 'CC-BY-SA-4.0', label: 'CC BY-SA 4.0', name: 'Creative Commons Attribution Share Alike 4.0 International', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  { id: 'CC-BY-NC-4.0', label: 'CC BY-NC 4.0', name: 'Creative Commons Attribution Non Commercial 4.0 International', url: 'https://creativecommons.org/licenses/by-nc/4.0/' },
];

export const DEFAULT_DEPOSITION_LICENSE = 'CC-BY-4.0';

export function depositionLicense(id: string | undefined): DepositionLicense {
  const key = (id ?? DEFAULT_DEPOSITION_LICENSE).toLowerCase();
  return (
    DEPOSITION_LICENSES.find((l) => l.id.toLowerCase() === key) ?? {
      id: id ?? DEFAULT_DEPOSITION_LICENSE,
      label: id ?? DEFAULT_DEPOSITION_LICENSE,
      name: id ?? DEFAULT_DEPOSITION_LICENSE,
      url: '',
    }
  );
}

/** Bare ORCID iD (`0000-0002-1825-0097`) from an iD or ORCID URL; null when it is not one. */
export function normalizeOrcid(value: string | undefined): string | null {
  const m = /(\d{4})-?(\d{4})-?(\d{4})-?(\d{3}[\dX])/i.exec(value?.trim() ?? '');
  if (!m) return null;
  const id = `${m[1]}-${m[2]}-${m[3]}-${m[4]!.toUpperCase()}`;
  // ISO 7064 11,2 check digit.
  const digits = id.replace(/-/g, '');
  let total = 0;
  for (let i = 0; i < 15; i++) total = (total + Number(digits[i])) * 2;
  const check = (12 - (total % 11)) % 11;
  const expected = check === 10 ? 'X' : String(check);
  return digits[15] === expected ? id : null;
}

/** Bare DOI (`10.1234/abcd`) from a DOI, `doi:` form or doi.org link; null when it is not one. */
export function normalizeDoi(value: string | undefined): string | null {
  const t = (value ?? '').trim().replace(/^doi:\s*/i, '').replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
  return /^10\.\d{4,9}\/\S+$/.test(t) ? t : null;
}

// ============================================================================
// Metadata files
// ============================================================================

export interface DepositionSoftware {
  name: string;
  version: string;
}

const DEFAULT_SOFTWARE: DepositionSoftware = { name: 'Panelwise', version: PANELWISE_VERSION };

/** "Jane Doe" → family "Doe", given "Jane"; "Doe, Jane" is kept as written. */
function splitName(name: string): { full: string; given?: string; family?: string } {
  const t = name.trim().replace(/\s+/g, ' ');
  if (t.includes(',')) {
    const [family, given] = t.split(',', 2).map((s) => s.trim());
    return { full: given ? `${family}, ${given}` : family!, ...(given ? { given } : {}), family };
  }
  const parts = t.split(' ');
  if (parts.length < 2) return { full: t, family: t };
  const family = parts[parts.length - 1]!;
  const given = parts.slice(0, -1).join(' ');
  return { full: `${family}, ${given}`, given, family };
}

function usableAuthors(meta: DepositionMetadata): DepositionAuthor[] {
  return (meta.authors ?? []).filter((a) => a.name.trim());
}

function depositionTitle(ws: SigCurveWorkspace, meta: DepositionMetadata): string {
  return meta.title?.trim() || ws.name;
}

function depositionKeywords(meta: DepositionMetadata): string[] {
  return (meta.keywords ?? []).map((k) => k.trim()).filter(Boolean);
}

/** DataCite-style metadata (Metadata Schema 4) for the package. */
export function buildDataCiteMetadata(
  ws: SigCurveWorkspace,
  meta: DepositionMetadata,
  options: { software?: DepositionSoftware; date?: string; methods?: string; formats?: string[] } = {},
): Record<string, unknown> {
  const software = options.software ?? DEFAULT_SOFTWARE;
  const date = (options.date ?? ws.updatedAt).slice(0, 10);
  const lic = depositionLicense(meta.license);
  const doi = normalizeDoi(meta.relatedDoi);
  const creators = usableAuthors(meta).map((a) => {
    const n = splitName(a.name);
    const orcid = normalizeOrcid(a.orcid);
    return {
      name: n.full,
      nameType: 'Personal',
      ...(n.given ? { givenName: n.given } : {}),
      ...(n.family ? { familyName: n.family } : {}),
      ...(a.affiliation?.trim() ? { affiliation: [{ name: a.affiliation.trim() }] } : {}),
      ...(orcid
        ? { nameIdentifiers: [{ nameIdentifier: `https://orcid.org/${orcid}`, nameIdentifierScheme: 'ORCID', schemeUri: 'https://orcid.org' }] }
        : {}),
    };
  });
  const descriptions: Array<Record<string, string>> = [];
  if (meta.description?.trim()) descriptions.push({ description: meta.description.trim(), descriptionType: 'Abstract' });
  if (options.methods?.trim()) descriptions.push({ description: options.methods.trim(), descriptionType: 'Methods' });
  descriptions.push({ description: `Made with ${software.name} ${software.version}.`, descriptionType: 'TechnicalInfo' });
  return {
    schemaVersion: 'http://datacite.org/schema/kernel-4',
    types: { resourceTypeGeneral: 'Dataset', resourceType: 'Figure data' },
    titles: [{ title: depositionTitle(ws, meta) }],
    creators,
    publicationYear: date.slice(0, 4),
    subjects: depositionKeywords(meta).map((subject) => ({ subject })),
    dates: [{ date, dateType: 'Created' }],
    language: 'en',
    descriptions,
    rightsList: [
      {
        rights: lic.name,
        ...(lic.url ? { rightsUri: lic.url } : {}),
        rightsIdentifier: lic.id.toLowerCase(),
        rightsIdentifierScheme: 'SPDX',
        schemeUri: 'https://spdx.org/licenses/',
      },
    ],
    relatedIdentifiers: doi ? [{ relatedIdentifier: doi, relatedIdentifierType: 'DOI', relationType: 'IsSupplementTo' }] : [],
    ...(options.formats?.length ? { formats: options.formats } : {}),
    version: '1',
  };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Zenodo's upload metadata (`.zenodo.json`). */
export function buildZenodoMetadata(
  ws: SigCurveWorkspace,
  meta: DepositionMetadata,
  options: { software?: DepositionSoftware; date?: string } = {},
): Record<string, unknown> {
  const software = options.software ?? DEFAULT_SOFTWARE;
  const lic = depositionLicense(meta.license);
  const doi = normalizeDoi(meta.relatedDoi);
  const description = meta.description?.trim() || `Data and figures of "${depositionTitle(ws, meta)}".`;
  return {
    upload_type: 'dataset',
    title: depositionTitle(ws, meta),
    description: description
      .split(/\n{2,}/)
      .map((p) => `<p>${escapeHtml(p.trim()).replace(/\n/g, '<br>')}</p>`)
      .join(''),
    creators: usableAuthors(meta).map((a) => {
      const orcid = normalizeOrcid(a.orcid);
      return {
        name: splitName(a.name).full,
        ...(a.affiliation?.trim() ? { affiliation: a.affiliation.trim() } : {}),
        ...(orcid ? { orcid } : {}),
      };
    }),
    keywords: depositionKeywords(meta),
    license: lic.id.toLowerCase(),
    access_right: 'open',
    publication_date: (options.date ?? ws.updatedAt).slice(0, 10),
    ...(doi
      ? { related_identifiers: [{ identifier: doi, relation: 'isSupplementTo', resource_type: 'publication-article', scheme: 'doi' }] }
      : {}),
    notes: `Made with ${software.name} ${software.version}.`,
  };
}

// ============================================================================
// Chemical structures as MOL files
// ============================================================================

/** A MOL (V2000) file for a structure: the file it was read from, or one written from its drawing. */
export function moleculeToMolfile(content: MoleculePanelContent, title?: string): string {
  if (content.format === 'molfile' && /V2000|V3000/.test(content.input)) {
    return content.input.endsWith('\n') ? content.input : `${content.input}\n`;
  }
  const { atoms, bonds } = content.structure;
  const pad = (v: string | number, w: number) => String(v).padStart(w, ' ');
  const coord = (v: number) => pad(v.toFixed(4), 10);
  const lines: string[] = [];
  lines.push((title ?? content.caption ?? '').replace(/[\r\n]+/g, ' ').slice(0, 80));
  lines.push('  Panelwise');
  lines.push(content.format === 'smiles' ? `SMILES ${content.input}`.slice(0, 80) : '');
  lines.push(`${pad(atoms.length, 3)}${pad(bonds.length, 3)}  0  0  0  0  0  0  0  0999 V2000`);
  // Drawing coordinates are in bond lengths with y down; MOL files use about 1.5 Å bonds, y up.
  for (const a of atoms) {
    const el = a.el === '*' ? 'R#' : a.el;
    lines.push(`${coord(a.x * 1.5)}${coord(-a.y * 1.5)}${coord(0)} ${el.padEnd(3, ' ')} 0  0  0  0  0  0  0  0  0  0  0  0`);
  }
  for (const b of bonds) {
    const stereo = b.stereo === 'wedge' ? 1 : b.stereo === 'hash' ? 6 : b.stereo === 'wavy' ? 4 : 0;
    lines.push(`${pad(b.a + 1, 3)}${pad(b.b + 1, 3)}${pad(b.order, 3)}${pad(stereo, 3)}`);
  }
  const prop = (tag: string, entries: Array<[number, number]>) => {
    for (let i = 0; i < entries.length; i += 8) {
      const chunk = entries.slice(i, i + 8);
      lines.push(`M  ${tag}${pad(chunk.length, 3)}${chunk.map(([idx, v]) => `${pad(idx, 4)}${pad(v, 4)}`).join('')}`);
    }
  };
  prop('CHG', atoms.flatMap((a, i): Array<[number, number]> => (a.charge ? [[i + 1, a.charge]] : [])));
  prop('ISO', atoms.flatMap((a, i): Array<[number, number]> => (a.isotope ? [[i + 1, a.isotope]] : [])));
  prop('RAD', atoms.flatMap((a, i): Array<[number, number]> => (a.radicals ? [[i + 1, a.radicals === 1 ? 2 : 3]] : [])));
  lines.push('M  END');
  return `${lines.join('\n')}\n`;
}

// ============================================================================
// Recordings as CSV
// ============================================================================

/**
 * One CSV per channel of a recording: time, then one column per sweep / ROI (raw samples). Each sample is written
 * with as many digits as it takes to read back the same 32-bit number.
 */
export function traceSetToCsvFiles(set: TraceSet): Array<{ channelName: string; csv: string }> {
  const tu = TRACE_TIME_UNIT_LABEL[set.timeUnit] ?? set.timeUnit;
  const out: Array<{ channelName: string; csv: string }> = [];
  for (const ch of set.channels) {
    const columns = set.sweeps.map((_, i) => decodeSamples(ch.data[i] ?? ''));
    const n = maxOfAll(0, columns.map((c) => c.length));
    const unit = ch.unit ? ` (${ch.unit})` : '';
    const header = [`Time (${tu})`, ...set.sweeps.map((s, i) => `${s.label || `Sweep ${i + 1}`}${unit}`)];
    const lines: string[] = [header.map((h) => formatCsvField(h)).join(',')];
    for (let i = 0; i < n; i++) {
      const row: string[] = [String(Number((set.t0 + i * set.samplingInterval).toPrecision(15)))];
      for (const col of columns) {
        const v = i < col.length ? col[i]! : NaN;
        row.push(Number.isFinite(v) ? String(float32Number(v)) : '');
      }
      lines.push(row.join(','));
    }
    out.push({ channelName: ch.name || 'signal', csv: `${lines.join('\n')}\n` });
  }
  return out;
}

// ============================================================================
// The package
// ============================================================================

export interface DepositionPackageOptions {
  software?: DepositionSoftware;
  /** TIFF resolution of the figures. Default 600 dpi. */
  tiffDpi?: number;
  /** Leave the TIFFs out (PDFs only). Default false. */
  skipTiff?: boolean;
  /** Leave out the R and Python scripts of the graph panels. Default false. */
  skipScripts?: boolean;
  /** Date written in the metadata (ISO). Default: the project's last change. */
  date?: string;
  /** Called before each slow step, e.g. "Figure 2 (TIFF)". */
  onProgress?: (step: string) => void;
}

export interface DepositionPackageResult {
  filename: string;
  bytes: Uint8Array;
  /** Paths in the zip, in the order written. */
  files: string[];
  /** Things that could not be included (e.g. a figure too large for a TIFF). */
  warnings: string[];
  /** What `manifest.json` holds. */
  manifest: DepositionManifest;
}

/** A script longer than this is left out (a graph of a very large table). */
const MAX_SCRIPT_CHARS = 3_000_000;

/** The numbers of one part of a schematic in `manifest.json`. */
export interface ManifestNumbers {
  /** The name of the part, and what its file holds: `Steps of the timeline`. */
  name: string;
  holds: string;
  file: string;
  /** The state of the schematic the numbers belong to. */
  state?: string;
  notes?: string[];
  /** A timeline: where the steps of each row come from, with the files of the recording a row follows. */
  from?: Array<TimelineRowSource & { files?: string[] }>;
}

/** One panel in `manifest.json`: where it comes from, for a program or a careful reader. */
export interface DepositionManifestPanel {
  letter: string;
  /** What the panel shows, e.g. "XY graph", "Image". */
  content: string;
  graph?: string;
  /** The table, recording or event file the graph draws. */
  data?: string;
  /** Files of the package that hold the panel's data. */
  dataFiles: string[];
  /** The sheet of the figure's source data workbook with the numbers the panel plots. */
  sourceData?: { file: string; sheet: string };
  /** The calculations between the table and the graph, in order. */
  through?: Array<{ name: string; steps: string[] }>;
  /** A picture's or recording's own file. */
  file?: { name: string; type: string; pixels?: string };
  valuesShown?: number;
  valuesExcluded: number;
  /** The first excluded values with their reasons; the workbook lists every one. */
  excluded?: ExcludedEntry[];
  n?: string;
  errorBars?: string;
  analyses: Array<{ name: string; what: string; result: string; weighting?: string; fits?: PanelSourceFit[] }>;
  /** What was done to a picture or drawing after it was brought in. */
  changes?: string[];
  /** What could not be traced (a graph, table or file that is gone). */
  problems?: string[];
  /** A schematic: the numbers its parts are drawn from, each part in a file of its own. */
  numbers?: ManifestNumbers[];
  /** Scripts that redraw the panel and run the analyses it shows. */
  scripts?: string[];
  /** What those scripts leave out. */
  scriptNotes?: string[];
}

export interface DepositionManifest {
  format: 'panelwise-deposition-manifest';
  version: 1;
  title: string;
  date: string;
  software: { name: string; version: string };
  projectFile: string;
  figures: Array<{ figure: string; title: string; legend: string; files: string[]; panels: DepositionManifestPanel[] }>;
}

function manifestPanel(src: PanelSource, row: { data: string[] } | undefined, sheet: { file: string; sheet: string } | undefined, scripts: string[], scriptNotes: string[], numbers: ManifestNumbers[]): DepositionManifestPanel {
  const through = src.transforms.filter((t) => t.enabled).map((t) => ({ name: t.name, steps: t.steps }));
  return {
    letter: src.letter,
    content: src.content,
    ...(src.graph ? { graph: src.graph.name } : {}),
    ...(src.data ? { data: src.data.name } : {}),
    dataFiles: row?.data ?? [],
    ...(sheet ? { sourceData: sheet } : {}),
    ...(through.length ? { through } : {}),
    ...(src.file ? { file: src.file } : {}),
    ...(src.shown !== undefined ? { valuesShown: src.shown } : {}),
    valuesExcluded: src.excluded,
    ...(src.excludedFirst.length ? { excluded: src.excludedFirst } : {}),
    ...(src.nPerGroup ? { n: src.nPerGroup } : {}),
    ...(src.errorBars ? { errorBars: src.errorBars } : {}),
    analyses: src.analyses.map((a) => ({
      name: a.name,
      what: a.what,
      result: a.text,
      ...(a.weighting ? { weighting: a.weighting } : {}),
      ...(a.fits?.length ? { fits: a.fits } : {}),
    })),
    ...(src.changes.length ? { changes: src.changes } : {}),
    ...(src.problems.length ? { problems: src.problems } : {}),
    ...(numbers.length ? { numbers } : {}),
    ...(scripts.length ? { scripts } : {}),
    ...(scriptNotes.length ? { scriptNotes } : {}),
  };
}

/** A panel's source in one README line: what the panel table does not already say. */
function sourceSentence(src: PanelSource): string {
  const said = new Set(['Graph', 'Table', 'Recording', 'Events', 'File']);
  return panelSourceLines(src)
    .filter((l) => !said.has(l.label))
    .map((l) => `${l.label}: ${l.text.replace(/\s*\n\s*/g, ' ')}`)
    .join('; ');
}

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/tiff': 'tif',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'application/postscript': 'eps',
  'image/emf': 'emf',
  'chemical/x-pdb': 'pdb',
  'chemical/x-mmcif': 'cif',
  'application/gzip': 'gz',
};

const VECTOR_MIME = 'application/vnd.sigcurve.vector+json';

function slug(name: string, fallback: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || fallback;
}

class PathSet {
  private used = new Set<string>();
  /** `dir/base.ext`, with `-2`, `-3`… added when taken. */
  take(dir: string, base: string, ext: string): string {
    let path = `${dir}/${base}.${ext}`;
    for (let k = 2; this.used.has(path.toLowerCase()); k++) path = `${dir}/${base}-${k}.${ext}`;
    this.used.add(path.toLowerCase());
    return path;
  }
}

interface FigureEntry {
  layout: LayoutSpec;
  heading: string;
  title: string;
  legend: string;
  files: string[];
  panels: Array<{ letter: string; content: string; data: string[] }>;
  /** Where each lettered panel comes from. */
  sources: PanelSource[];
  /** The figure's source data workbook and its sheet names (null when it could not be made). */
  sheets: { file: string; names: string[] } | null;
  /** The scripts of each graph panel, by panel id. */
  scripts: Map<string, string[]>;
  /** What those scripts leave out, by panel id. */
  scriptNotes: Map<string, string[]>;
}

/** Build the deposition package of a project (all figures, data, project file, metadata). */
export function buildDepositionPackage(workspace: SigCurveWorkspace, options: DepositionPackageOptions = {}): DepositionPackageResult {
  const software = options.software ?? DEFAULT_SOFTWARE;
  const meta: DepositionMetadata = workspace.deposition ?? {};
  const date = options.date ?? workspace.updatedAt;
  const progress = options.onProgress ?? (() => undefined);
  const files: Zippable = {};
  const order: string[] = [];
  const warnings: string[] = [];
  const paths = new PathSet();
  const put = (path: string, data: Uint8Array | string, compress = true) => {
    files[path] = [typeof data === 'string' ? strToU8(data) : data, { level: compress ? 6 : 0 }];
    order.push(path);
  };

  // Results and resolved tables (for legends, source data, Methods).
  let evaluation: ReturnType<typeof evaluateWorkspace> | null = null;
  try {
    evaluation = evaluateWorkspace(workspace, { generateMethods: false, now: workspace.updatedAt });
  } catch {
    evaluation = null;
  }
  const ws: SigCurveWorkspace = workspace.computedSnapshot || !evaluation ? workspace : { ...workspace, computedSnapshot: evaluation.snapshot };
  // For tables and text files, which can only hold plain characters (`K_{d}` → `Kd`).
  const plain = plainTextDeep(ws);

  // --- Data files -----------------------------------------------------------
  progress('Data tables');
  const tableFiles = new Map<string, string>();
  for (const t of plain.tables) {
    const path = paths.take('data/tables', slug(t.name, t.id), 'csv');
    put(path, serializeTableToTidyCsv(t));
    tableFiles.set(t.id, path);
  }
  progress('Recordings');
  const recordingFiles = new Map<string, string[]>();
  for (const set of plain.traceSets ?? []) {
    const list: string[] = [];
    for (const f of traceSetToCsvFiles(set)) {
      const path = paths.take('data/recordings', `${slug(set.name, set.id)}-${slug(f.channelName, 'signal')}`, 'csv');
      put(path, f.csv);
      list.push(path);
    }
    recordingFiles.set(set.id, list);
  }
  progress('Pictures');
  const assetFiles = new Map<string, string>();
  const derived = derivedAssetIds(ws);
  for (const a of ws.assets ?? []) {
    if (derived.has(a.id) || !a.data || a.mimeType === VECTOR_MIME || a.mimeType === STRUCTURE_MODEL_MIME) continue;
    const path = assetPath(paths, a);
    try {
      put(path, base64ToBytes(a.data), !/^image\/(png|jpeg)$/i.test(a.mimeType));
      assetFiles.set(a.id, path);
    } catch {
      warnings.push(`Could not read the file of ${a.name}.`);
    }
  }
  progress('Structures');
  const structureFiles = new Map<string, string>();
  for (const layout of ws.layouts) {
    for (const panel of layout.panels) {
      const molecules: Array<{ key: string; content: MoleculePanelContent }> = [];
      if (panel.content?.kind === 'molecule') molecules.push({ key: panel.id, content: panel.content });
      for (const inset of panel.insets ?? []) molecules.push({ key: `${panel.id}/${inset.id}`, content: inset.content });
      for (const m of molecules) {
        const name = plainText(m.content.caption?.trim() ?? '') || m.content.identifiers?.formula || m.content.fileName?.replace(/\.[^.]+$/, '') || 'structure';
        const path = paths.take('data/structures', slug(name, 'structure'), 'mol');
        put(path, moleculeToMolfile(m.content, name));
        structureFiles.set(m.key, path);
      }
    }
  }

  // --- Figures --------------------------------------------------------------
  const figures: FigureEntry[] = [];
  const numberFiles = new Map<string, NumbersFile[]>();
  ws.layouts.forEach((layout, index) => {
    const { number, title } = figureNumberAndTitle(layout.name, index + 1);
    const base = slug(`figure-${number}${title ? `-${title}` : ''}`, `figure-${index + 1}`);
    progress(`Figure ${number}`);
    let scene;
    try {
      scene = buildExportScene(ws, layout);
    } catch (err) {
      warnings.push(`Figure ${number} could not be drawn: ${err instanceof Error ? err.message : String(err)}`);
    }
    let legend = plainText(layout.legend?.text?.trim() ?? '');
    if (!legend) {
      try {
        legend = draftFigureLegend(ws, layout.id, scene ? { scene } : {}).text;
      } catch {
        legend = '';
      }
    }
    // Where each panel comes from (names in plain characters, results as the project has them).
    let sources: PanelSource[] = [];
    try {
      sources = describeFigureSources(plain, layout.id, { evaluate: false }).filter((s) => s.letter);
    } catch {
      sources = [];
    }
    // The numbers a schematic is drawn from, in the state its panel shows.
    for (const src of sources) {
      const files = (src.numbers ?? []).map((n): NumbersFile => {
        const path = paths.take('data/schematics', `${slug(`figure-${number}`, `figure-${index + 1}`)}-panel-${slug(src.letter, 'x')}-${slug(n.name, n.type)}`, 'csv');
        put(path, drawnNumbersCsv(n));
        return { path, numbers: n, where: `figure ${number}, panel ${src.letter}${src.state ? `, state "${src.state}"` : ''}` };
      });
      if (files.length) numberFiles.set(src.panelId, files);
    }
    const scripts = new Map<string, string[]>();
    const scriptNotes = new Map<string, string[]>();
    if (!options.skipScripts) {
      for (const src of sources) {
        if (src.kind !== 'graph' || !src.graph || src.problems.length > 0) continue;
        const panel = `Figure ${number}, panel ${src.letter}`;
        const drawn = ws.plots.find((p) => p.id === src.graph!.id)?.kind;
        if (drawn === 'trace' || drawn === 'cytometry') {
          warnings.push(`${panel}: no R or Python script (the scripts cover graphs of data tables, not ${drawn === 'trace' ? 'recordings' : 'flow cytometry events'}).`);
          continue;
        }
        const made: string[] = [];
        const written: Partial<Record<'r' | 'python', GraphScript>> = {};
        for (const [ext, language] of [['R', 'r'], ['py', 'python']] as const) {
          try {
            const script = exportGraphScript(ws, { plotId: src.graph.id }, language);
            const text = script.code;
            if (text.length > MAX_SCRIPT_CHARS) {
              warnings.push(`${panel}: the ${ext === 'R' ? 'R' : 'Python'} script was left out (its table is very large).`);
              continue;
            }
            const path = paths.take('scripts', `${slug(`figure-${number}`, `figure-${index + 1}`)}-panel-${slug(src.letter, 'x')}`, ext);
            put(path, text);
            made.push(path);
            written[language] = script;
          } catch (err) {
            warnings.push(`${panel}: the ${ext === 'R' ? 'R' : 'Python'} script was not made (${err instanceof Error ? err.message : String(err)}).`);
          }
        }
        if (made.length) scripts.set(src.panelId, made);
        const left = joinScriptNotes(written.r?.notIncluded, written.python?.notIncluded);
        warnings.push(...left.map((n) => `${panel}, scripts: ${n}`));
        const notDrawn = joinScriptNotes(written.r?.notDrawn, written.python?.notDrawn).map((n) => `Not drawn by the scripts: ${n}.`);
        if (left.length + notDrawn.length > 0) scriptNotes.set(src.panelId, [...left, ...notDrawn]);
      }
    }
    const figFiles: string[] = [];
    let sheets: { file: string; names: string[] } | null = null;
    if (scene) {
      try {
        const path = paths.take('figures', base, 'pdf');
        put(path, exportSceneToPdf(scene));
        figFiles.push(path);
      } catch (err) {
        warnings.push(`Figure ${number}: PDF not made (${err instanceof Error ? err.message : String(err)}).`);
      }
      if (!options.skipTiff) {
        progress(`Figure ${number} (TIFF)`);
        const dpi = options.tiffDpi ?? 600;
        try {
          const path = paths.take('figures', base, 'tif');
          put(path, exportSceneToTiff(scene, { dpi, supersample: dpi <= 300 ? 2 : 1, compression: 'lzw' }), false);
          figFiles.push(path);
        } catch (err) {
          warnings.push(`Figure ${number}: TIFF not made (${err instanceof Error ? err.message : String(err)}).`);
        }
      }
    }
    try {
      const src = buildFigureSourceData(ws, layout.id, legend ? { legendText: legend } : {});
      const path = paths.take('source-data', `${base}-source-data`, 'xlsx');
      put(path, src.bytes, false);
      figFiles.push(path);
      sheets = { file: path, names: src.sheetNames };
    } catch (err) {
      warnings.push(`Figure ${number}: source data not made (${err instanceof Error ? err.message : String(err)}).`);
    }
    figures.push({
      layout,
      heading: `Figure ${number}`,
      title,
      legend,
      files: figFiles,
      panels: panelRows(plain, plain.layouts[index], { tableFiles, recordingFiles, assetFiles, structureFiles, numberFiles }),
      sources,
      sheets,
      scripts,
      scriptNotes,
    });
  });

  // --- Project file ---------------------------------------------------------
  progress('Project file');
  const projectPath = paths.take('project', slug(ws.name, 'project'), 'panelwise');
  put(projectPath, packWorkspace(workspace, { stripComputedSnapshot: true }), true);

  // --- Text and metadata ----------------------------------------------------
  let methods = '';
  try {
    const results = ws.computedSnapshot?.results ?? {};
    const resolved = evaluation?.resolvedTables ?? Object.fromEntries(ws.tables.map((t) => [t.id, t]));
    methods = generateWorkspaceMethodsSection(plain, results, resolved, {
      softwareVersion: software.version,
      includeExclusions: true,
      includeDataPresentation: true,
    }).fullText;
  } catch {
    methods = '';
  }

  const manifest: DepositionManifest = {
    format: 'panelwise-deposition-manifest',
    version: 1,
    title: depositionTitle(plain, meta),
    date,
    software: { name: software.name, version: software.version },
    projectFile: projectPath,
    figures: figures.map((f) => ({
      figure: f.heading,
      title: f.title,
      legend: f.legend,
      files: f.files,
      panels: f.sources.map((src) =>
        manifestPanel(
          src,
          f.panels.find((p) => p.letter.trim() === src.letter),
          // A panel's sheet carries its letter.
          f.sheets && f.sheets.names.includes(src.letter) ? { file: f.sheets.file, sheet: src.letter } : undefined,
          f.scripts.get(src.panelId) ?? [],
          f.scriptNotes.get(src.panelId) ?? [],
          (numberFiles.get(src.panelId) ?? []).map(({ path, numbers: n }) => ({
            name: n.name,
            holds: n.holds,
            file: path,
            ...(src.state ? { state: src.state } : {}),
            ...(n.notes.length ? { notes: n.notes } : {}),
            ...(n.sources?.length ? { from: n.sources.map((s) => ({ ...s, ...(s.recording?.id && recordingFiles.get(s.recording.id)?.length ? { files: recordingFiles.get(s.recording.id)! } : {}) })) } : {}),
          })),
        ),
      ),
    })),
  };

  const dataFiles = describeDataFiles(plain, { tableFiles, recordingFiles, assetFiles, structureFiles, numberFiles });
  const formats = [...new Set(order.map(formatOf).filter((f): f is string => Boolean(f)))];
  const readme = buildReadme(plain, meta, { software, date, figures, methods, dataFiles, projectPath, warnings });
  const head: Zippable = {};
  head['README.md'] = [strToU8(readme), { level: 6 }];
  head['metadata.json'] = [
    strToU8(`${JSON.stringify(buildDataCiteMetadata(plain, meta, { software, date, methods, formats }), null, 2)}\n`),
    { level: 6 },
  ];
  head['.zenodo.json'] = [strToU8(`${JSON.stringify(buildZenodoMetadata(plain, meta, { software, date }), null, 2)}\n`), { level: 6 }];
  head['manifest.json'] = [strToU8(`${JSON.stringify(manifest, null, 2)}\n`), { level: 6 }];
  const all: Zippable = { ...head, ...files };
  const bytes = zipSync(all, { mtime: new Date('2000-01-01T00:00:00Z') });
  return {
    filename: `${slug(depositionTitle(ws, meta), 'project')}-deposition.zip`,
    bytes,
    files: ['README.md', 'metadata.json', '.zenodo.json', 'manifest.json', ...order],
    manifest,
    warnings,
  };
}

/** Assets made by the app from others (rendered merges, single-channel tiles, converted drawings). */
function derivedAssetIds(ws: SigCurveWorkspace): Set<string> {
  const out = new Set<string>();
  for (const layout of ws.layouts) {
    for (const p of layout.panels) {
      const c = p.content;
      if (c?.kind === 'image' && c.channels?.length) {
        out.add(c.assetId);
        for (const ch of c.channels) if (ch.renderAssetId) out.add(ch.renderAssetId);
      }
      if (c?.kind === 'diagram' && c.drawingAssetId) out.add(c.drawingAssetId);
    }
  }
  return out;
}

function assetPath(paths: PathSet, a: WorkspaceAsset): string {
  const ext = MIME_EXT[a.mimeType.toLowerCase()] ?? 'bin';
  const stem = a.name.replace(/\.[^./\\]+$/, '');
  const dir = a.mimeType === 'image/svg+xml' || a.mimeType === 'image/emf' || a.mimeType === 'application/pdf' || a.mimeType === 'application/postscript' ? 'data/diagrams' : /^chemical\/|gzip$/.test(a.mimeType) ? 'data/structures' : 'data/pictures';
  return paths.take(dir, slug(stem, a.id), ext);
}

/** The file with the numbers of one part of a schematic. */
interface NumbersFile {
  path: string;
  numbers: DrawnNumbers;
  /** `figure 1, panel B, state "Open"`. */
  where: string;
}

function drawnNumbersCsv(n: DrawnNumbers): string {
  const cell = (v: string | number | null): string => (v === null ? '' : typeof v === 'number' ? String(v) : formatCsvField(v));
  return `${[n.columns, ...n.rows].map((row) => row.map(cell).join(',')).join('\n')}\n`;
}

interface FileMaps {
  tableFiles: Map<string, string>;
  recordingFiles: Map<string, string[]>;
  assetFiles: Map<string, string>;
  structureFiles: Map<string, string>;
  /** By panel id. */
  numberFiles: Map<string, NumbersFile[]>;
}

function rootTableId(ws: SigCurveWorkspace, sourceId: string): string | undefined {
  const seen = new Set<string>();
  let cur = sourceId;
  while (!seen.has(cur)) {
    seen.add(cur);
    if (ws.tables.some((t) => t.id === cur)) return cur;
    const t = ws.transforms.find((x) => x.id === cur);
    if (!t) return undefined;
    cur = t.sourceId;
  }
  return undefined;
}

function panelRows(ws: SigCurveWorkspace, layout: LayoutSpec, maps: FileMaps): FigureEntry['panels'] {
  const letters = layoutPanelLetters(layout, { forNavigation: true });
  const rows: FigureEntry['panels'] = [];
  for (const panel of panelsInLetterOrder(layout)) {
    if (panel.unplaced || !isLetteredPanel(panel)) continue;
    const letter = letters.get(panel.id) ?? '';
    const { content, data } = panelContent(ws, panel, maps);
    for (const inset of panel.insets ?? []) {
      const f = maps.structureFiles.get(`${panel.id}/${inset.id}`);
      if (f) data.push(f);
    }
    rows.push({ letter, content, data });
  }
  return rows;
}

function panelContent(ws: SigCurveWorkspace, panel: LayoutPanel, maps: FileMaps): { content: string; data: string[] } {
  const c = panel.content;
  const asset = (id: string | undefined) => (id ? ws.assets?.find((a) => a.id === id) : undefined);
  if (c?.kind === 'image') {
    const ids = c.channels?.length ? c.channels.map((ch) => ch.assetId) : c.pieces?.length ? c.pieces.map((p) => p.assetId) : [c.assetId];
    const data = ids.map((id) => maps.assetFiles.get(id)).filter((p): p is string => Boolean(p));
    const what = c.channels?.length ? `Fluorescence image (${c.channels.map((ch) => ch.name).join(', ')})` : `Image ${asset(c.assetId)?.name ?? ''}`.trim();
    return { content: what, data };
  }
  if (c?.kind === 'diagram') {
    const f = maps.assetFiles.get(c.assetId);
    return { content: `Diagram ${asset(c.assetId)?.name ?? ''}`.trim(), data: f ? [f] : [] };
  }
  if (c?.kind === 'molecule') {
    const f = maps.structureFiles.get(panel.id);
    return { content: `Chemical structure ${c.caption?.trim() || c.identifiers?.formula || ''}`.trim(), data: f ? [f] : [] };
  }
  if (c?.kind === 'illustration') {
    const illustration = ws.illustrations?.find((d) => d.id === c.illustrationId);
    const files = (illustration?.parts ?? []).map((p) => (p.type === 'molecule' ? maps.assetFiles.get(p.source.fileAssetId ?? '') : undefined)).filter((p): p is string => Boolean(p));
    return { content: `Schematic ${illustration?.name ?? ''}`.trim(), data: [...new Set(files), ...(maps.numberFiles.get(panel.id) ?? []).map((f) => f.path)] };
  }
  if (c?.kind === 'text') return { content: 'Text', data: [] };
  if (c?.kind === 'shape') return { content: 'Shape', data: [] };
  const plot = ws.plots.find((p) => p.id === panel.plotId);
  if (!plot) return { content: 'Graph (missing)', data: [] };
  if (plot.kind === 'trace') {
    const set = ws.traceSets?.find((t) => t.id === plot.sourceId);
    return { content: `Recording ${set?.name ?? ''}`.trim(), data: maps.recordingFiles.get(plot.sourceId) ?? [] };
  }
  const root = rootTableId(ws, plot.sourceId);
  const f = root ? maps.tableFiles.get(root) : undefined;
  return { content: `Graph ${plot.name}`, data: f ? [f] : [] };
}

function describeDataFiles(ws: SigCurveWorkspace, maps: FileMaps): string[] {
  const lines: string[] = [];
  for (const t of ws.tables) {
    const f = maps.tableFiles.get(t.id);
    if (f) lines.push(`- \`${f}\`: ${t.name} (${t.kind.replace(/_/g, ' ')} table; one row per value, with excluded values marked)`);
  }
  for (const set of ws.traceSets ?? []) {
    for (const f of maps.recordingFiles.get(set.id) ?? []) {
      lines.push(`- \`${f}\`: recording ${set.name} (${set.sweeps.length} ${set.modality === 'imaging' ? 'ROIs' : 'sweeps'}, raw samples; time in the first column)`);
    }
  }
  for (const a of ws.assets ?? []) {
    const f = maps.assetFiles.get(a.id);
    if (!f) continue;
    const conv = a.sourceMimeType && a.sourceMimeType !== a.mimeType ? `; converted from ${a.sourceMimeType} when added` : '';
    lines.push(`- \`${f}\`: ${a.name}${a.widthPx && a.heightPx ? ` (${a.widthPx} × ${a.heightPx} px${conv})` : conv ? ` (${conv.slice(2)})` : ''}`);
  }
  for (const { path, numbers, where } of [...maps.numberFiles.values()].flat()) {
    lines.push(`- \`${path}\`: ${numbers.holds.charAt(0).toLowerCase()}${numbers.holds.slice(1)} ${numbers.name} (${where}). ${numbers.notes.join(' ')}`.trim());
  }
  for (const f of maps.structureFiles.values()) lines.push(`- \`${f}\`: chemical structure (MOL file)`);
  return lines;
}

function formatOf(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'pdf':
      return 'application/pdf';
    case 'tif':
      return 'image/tiff';
    case 'png':
      return 'image/png';
    case 'jpg':
      return 'image/jpeg';
    case 'svg':
      return 'image/svg+xml';
    case 'csv':
      return 'text/csv';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'mol':
      return 'chemical/x-mdl-molfile';
    case 'panelwise':
      return 'application/zip';
    default:
      return null;
  }
}

function buildReadme(
  ws: SigCurveWorkspace,
  meta: DepositionMetadata,
  info: {
    software: DepositionSoftware;
    date: string;
    figures: FigureEntry[];
    methods: string;
    dataFiles: string[];
    projectPath: string;
    warnings: string[];
  },
): string {
  const lic = depositionLicense(meta.license);
  const doi = normalizeDoi(meta.relatedDoi);
  const out: string[] = [];
  out.push(`# ${depositionTitle(ws, meta)}`, '');
  const authors = usableAuthors(meta);
  if (authors.length) {
    out.push(
      authors
        .map((a) => {
          const orcid = normalizeOrcid(a.orcid);
          const extra = [a.affiliation?.trim(), orcid ? `ORCID ${orcid}` : ''].filter(Boolean).join('; ');
          return `${a.name.trim()}${extra ? ` (${extra})` : ''}`;
        })
        .join(', '),
      '',
    );
  }
  if (meta.description?.trim()) out.push(meta.description.trim(), '');
  const keywords = depositionKeywords(meta);
  if (keywords.length) out.push(`Keywords: ${keywords.join(', ')}`, '');
  if (doi) out.push(`Related paper: https://doi.org/${doi}`, '');
  out.push(`Licence: ${lic.label}${lic.url ? ` (${lic.url})` : ''}`, '');
  out.push(`Made with ${info.software.name} ${info.software.version} on ${info.date.slice(0, 10)}.`, '');

  out.push('## Contents', '');
  out.push('| Folder | What it holds |', '| --- | --- |');
  out.push('| `figures/` | Each figure as vector PDF and as TIFF |');
  out.push('| `source-data/` | The numbers behind each panel, one workbook per figure (one sheet per panel letter) |');
  out.push('| `data/` | Data tables (CSV), recordings (CSV), the numbers schematics are drawn from (CSV), pictures and diagrams (as stored in the project), chemical structures (MOL) |');
  out.push('| `project/` | The project file, with every table, analysis, graph and figure; it opens in Panelwise |');
  if (info.figures.some((f) => f.scripts.size > 0)) {
    out.push('| `scripts/` | For each graph panel, an R and a Python script that redraw it and run the analyses it shows, if any; the numbers are written in the script, and its first lines say what it leaves out |');
  }
  out.push('| `manifest.json` | For each panel: its data files, the sheet with its numbers, the values shown and excluded, the fit or test and how it ended (for programs) |');
  out.push('| `metadata.json`, `.zenodo.json` | Metadata for data repositories |', '');

  out.push('## Figures', '');
  if (info.figures.length === 0) out.push('This project has no figures.', '');
  for (const f of info.figures) {
    out.push(`### ${f.heading}${f.title ? `. ${f.title}` : ''}`, '');
    if (f.files.length) out.push(`Files: ${f.files.map((p) => `\`${p}\``).join(', ')}`, '');
    if (f.panels.length) {
      out.push('| Panel | Content | Data |', '| --- | --- | --- |');
      for (const p of f.panels) {
        out.push(`| ${p.letter} | ${mdCell(p.content)} | ${p.data.length ? p.data.map((d) => `\`${d}\``).join(', ') : 'none'} |`);
      }
      out.push('');
    }
    const traced = f.sources
      .map((src) => {
        const said = sourceSentence(src);
        const scripts = f.scripts.get(src.panelId) ?? [];
        const parts = [said, scripts.length ? `Scripts: ${scripts.map((p) => `\`${p}\``).join(', ')}` : ''].filter(Boolean);
        return parts.length ? `- ${src.letter}: ${mdCell(parts.join('; '))}` : '';
      })
      .filter(Boolean);
    if (traced.length) pushAll(out, ['Where the numbers come from:'], [''], traced, ['']);
    if (f.legend) out.push(`Legend: ${f.legend}`, '');
  }

  if (info.dataFiles.length) {
    pushAll(out, ['## Data files'], [''], info.dataFiles, ['']);
  }
  if (info.methods.trim()) {
    out.push('## Methods', '', info.methods.trim(), '');
  }
  out.push('## Project file', '');
  out.push(`\`${info.projectPath}\` holds the whole project: raw data with excluded values marked (not deleted), analyses, graphs and figures. Open it in ${info.software.name} ${info.software.version} or later.`, '');
  if (info.warnings.length) {
    pushAll(out, ['## Not included'], [''], info.warnings.map((w) => `- ${w}`), ['']);
  }
  out.push('## Licence', '');
  out.push(`${lic.name}${lic.url ? ` (${lic.url})` : ''}.`, '');
  return out.join('\n');
}

function mdCell(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
