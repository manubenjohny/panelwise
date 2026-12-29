/**
 * A lab template: one small file a lab passes around so that everyone's graphs look alike and
 * everyone reads the lab's spreadsheets the same way. It holds a graph style (what Style Copy
 * takes from a graph) and saved Excel import settings. It holds no data: no table, no value, no
 * axis title, no data set name.
 */
import { PlotSpecSchema, GRAPH_LOOK_FIELDS, SERIES_LOOK_FIELDS, type PlotSpec, type SeriesStyleOverride } from '@sigcurve/stat-core';
import { parseExcelRecipeJson, type ExcelImportRecipe } from '@sigcurve/stat-data';

export const LAB_TEMPLATE_FORMAT = 'panelwise-lab-template';
export const LAB_TEMPLATE_VERSION = 1;
/** Ends the name of a template file. Plain JSON, so it can be read and kept under version control. */
export const LAB_TEMPLATE_SUFFIX = '.panelwise-template.json';
/** Where the Excel import window keeps its saved settings (the same key it uses). */
export const EXCEL_RECIPES_KEY = 'sigcurve:excel-recipes:v1';

const MAX_TEMPLATE_CHARS = 2_000_000;
const MAX_EXCEL_IMPORTS = 200;
const MAX_SERIES = 64;

export interface LabTemplate {
  format: typeof LAB_TEMPLATE_FORMAT;
  version: typeof LAB_TEMPLATE_VERSION;
  name: string;
  /** A line about what the template is for. */
  note?: string;
  /** The look of a graph, as Style Copy carries it; data sets go by their place (first, second, …). */
  graphStyle?: Partial<PlotSpec>;
  /** Saved Excel import settings. */
  excelImports?: ExcelImportRecipe[];
}

const AXIS_FIELDS = ['scale', 'showGrid', 'showMinorGrid', 'showMinorTicks', 'tickFormat'] as const;
const LEGEND_FIELDS = ['visible', 'position', 'frame', 'frameOff', 'cornerChosen', 'fontSizePt'] as const;
const PLAIN_FIELDS = [
  'representation',
  'errorBar',
  'palette',
  'widthMm',
  'heightMm',
  'journalPreset',
  'fontFamily',
  'fontSizePt',
  'showExcludedPoints',
  'showConfidenceBands',
  'autoBrackets',
] as const satisfies ReadonlyArray<keyof PlotSpec>;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function pick(from: unknown, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!isRecord(from)) return out;
  for (const f of fields) if (from[f] !== undefined && from[f] !== null) out[f] = from[f];
  return out;
}

/** Only settings that are a plain yes/no, number or short text (nothing nested, nothing long). */
function plainSettings(from: unknown): Record<string, unknown> | undefined {
  if (!isRecord(from)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(from)) {
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The part of a copied graph style that belongs in a template: looks only. Axis titles, the
 * names and ids of data sets, legend labels and the comparison brackets of the graph stay out,
 * so a template says nothing about the data of the project it was made in.
 */
export function graphStyleForTemplate(style: unknown): Partial<PlotSpec> {
  if (!isRecord(style)) return {};
  const out: Record<string, unknown> = { ...pick(style, PLAIN_FIELDS), ...pick(style, GRAPH_LOOK_FIELDS) };
  if (Array.isArray(style.customColors)) {
    out.customColors = style.customColors.filter((c): c is string => typeof c === 'string' && c.length <= 32).slice(0, MAX_SERIES);
  }
  const legend = pick(style.legend, LEGEND_FIELDS);
  if (isRecord(style.legend) && style.legend.position === 'custom' && isRecord(style.legend.offsetMm)) {
    const { x, y } = style.legend.offsetMm;
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) legend.offsetMm = { x, y };
  }
  if (Object.keys(legend).length > 0) out.legend = legend;
  for (const axis of ['xAxis', 'yAxis'] as const) {
    const a = pick(style[axis], AXIS_FIELDS);
    if (Object.keys(a).length > 0) out[axis] = a;
  }
  if (Array.isArray(style.seriesStyles)) {
    out.seriesStyles = style.seriesStyles.slice(0, MAX_SERIES).map((s, i) => ({
      ...pick(s, ['color', ...SERIES_LOOK_FIELDS]),
      // By place: the first data set of a graph takes the first of these, and so on.
      seriesId: `set-${i + 1}`,
    }));
  }
  const bracket = Array.isArray(style.brackets) ? style.brackets[0] : undefined;
  if (isRecord(bracket)) {
    const b = pick(bracket, ['labelMode', 'tipHeightMm']);
    if (Object.keys(b).length > 0) out.brackets = [b];
  }
  for (const group of ['superplot', 'survival'] as const) {
    const g = plainSettings(style[group]);
    if (g) out[group] = g;
  }
  return out as Partial<PlotSpec>;
}

/** What the style of a template sets, in a few plain words (for the window that offers it). */
export function describeGraphStyle(style: Partial<PlotSpec> | undefined): string[] {
  if (!style) return [];
  const out: string[] = [];
  // The first font of a list such as "Arial, Helvetica, sans-serif" is the one that is used.
  const font = style.fontFamily?.split(',')[0]?.trim();
  if (font || style.fontSizePt) out.push(`text ${[font, style.fontSizePt ? `${style.fontSizePt} pt` : ''].filter(Boolean).join(' ')}`);
  if (style.widthMm && style.heightMm) out.push(`size ${style.widthMm} × ${style.heightMm} mm`);
  if (style.errorBar) out.push(`error bars ${String(style.errorBar).toUpperCase()}`);
  const sets = (style.seriesStyles ?? []).filter((s) => Object.keys(s).length > 1).length;
  if (sets > 0) out.push(`${sets} data set look${sets === 1 ? '' : 's'}`);
  else if (style.palette || style.customColors?.length) out.push('colors');
  if (style.legend) out.push('legend');
  if (style.xAxis || style.yAxis) out.push('axes');
  return out;
}

export function buildLabTemplate(input: {
  name: string;
  note?: string;
  graphStyle?: Partial<PlotSpec> | null;
  excelImports?: readonly ExcelImportRecipe[];
}): LabTemplate {
  const style = input.graphStyle ? graphStyleForTemplate(input.graphStyle) : undefined;
  const note = input.note?.trim();
  return {
    format: LAB_TEMPLATE_FORMAT,
    version: LAB_TEMPLATE_VERSION,
    name: input.name.trim() || 'Lab template',
    ...(note ? { note } : {}),
    ...(style && Object.keys(style).length > 0 ? { graphStyle: style } : {}),
    ...(input.excelImports && input.excelImports.length > 0 ? { excelImports: input.excelImports.map((r) => ({ ...r })) } : {}),
  };
}

export function labTemplateJson(template: LabTemplate): string {
  return `${JSON.stringify(template, null, 2)}\n`;
}

export function labTemplateFileName(template: Pick<LabTemplate, 'name'>): string {
  const base = template.name
    .normalize('NFKD')
    .replace(/[^\w\s.-]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60);
  return `${base || 'lab-template'}${LAB_TEMPLATE_SUFFIX}`;
}

export type LabTemplateRead =
  | { ok: true; template: LabTemplate; warnings: string[] }
  | { ok: false; error: string };

/** A graph style from a file, checked setting by setting: a setting this version does not know is left out. */
function readGraphStyle(raw: unknown, warnings: string[]): Partial<PlotSpec> | undefined {
  if (!isRecord(raw)) return undefined;
  const cleaned = graphStyleForTemplate(raw) as Record<string, unknown>;
  const loose = PlotSpecSchema.partial();
  const out: Record<string, unknown> = {};
  let dropped = 0;
  for (const [key, value] of Object.entries(cleaned)) {
    // Nested groups hold only some of their fields here, so each is checked on its own fields.
    if (key === 'legend' || key === 'xAxis' || key === 'yAxis' || key === 'brackets' || key === 'seriesStyles' || key === 'superplot' || key === 'survival') {
      out[key] = value;
      continue;
    }
    if (loose.safeParse({ [key]: value }).success) out[key] = value;
    else dropped += 1;
  }
  const full = PlotSpecSchema.shape;
  for (const axis of ['xAxis', 'yAxis'] as const) {
    if (!isRecord(out[axis])) continue;
    const ok = full[axis].partial().safeParse(out[axis]);
    if (!ok.success) {
      delete out[axis];
      dropped += 1;
    }
  }
  if (isRecord(out.legend) && !full.legend.partial().safeParse(out.legend).success) {
    delete out.legend;
    dropped += 1;
  }
  if (Array.isArray(out.seriesStyles)) {
    const kept = (out.seriesStyles as unknown[]).filter((s) => full.seriesStyles.element.safeParse(s).success);
    dropped += (out.seriesStyles as unknown[]).length - kept.length;
    // Places must stay as they were: a data set whose look could not be read keeps its own.
    out.seriesStyles = (out.seriesStyles as SeriesStyleOverride[]).map((s) => (kept.includes(s) ? s : { seriesId: s.seriesId }));
  }
  if (dropped > 0) warnings.push(`${dropped} setting${dropped === 1 ? '' : 's'} of the graph style could not be read and ${dropped === 1 ? 'was' : 'were'} left out.`);
  return Object.keys(out).length > 0 ? (out as Partial<PlotSpec>) : undefined;
}

/** Read a template file. Nothing in it is trusted: every part is checked before it is used. */
export function parseLabTemplateJson(text: string): LabTemplateRead {
  if (text.length > MAX_TEMPLATE_CHARS) return { ok: false, error: 'This file is too large to be a lab template.' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This file is not a lab template (it is not valid JSON).' };
  }
  if (!isRecord(raw) || raw.format !== LAB_TEMPLATE_FORMAT) {
    return { ok: false, error: 'This file is not a lab template.' };
  }
  if (typeof raw.version !== 'number' || raw.version > LAB_TEMPLATE_VERSION) {
    return { ok: false, error: 'This lab template was saved by a newer version of the program.' };
  }
  const warnings: string[] = [];
  const excelImports: ExcelImportRecipe[] = [];
  if (Array.isArray(raw.excelImports)) {
    let unread = 0;
    for (const item of raw.excelImports.slice(0, MAX_EXCEL_IMPORTS)) {
      const parsed = parseExcelRecipeJson(JSON.stringify(item));
      if (parsed.ok) excelImports.push(parsed.recipe);
      else unread += 1;
    }
    if (unread > 0) warnings.push(`${unread} Excel import setting${unread === 1 ? '' : 's'} could not be read and ${unread === 1 ? 'was' : 'were'} left out.`);
  }
  const graphStyle = readGraphStyle(raw.graphStyle, warnings);
  if (!graphStyle && excelImports.length === 0) {
    return { ok: false, error: 'This lab template holds no graph style and no Excel import settings.' };
  }
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : 'Lab template';
  const note = typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim().slice(0, 500) : undefined;
  return {
    ok: true,
    warnings,
    template: {
      format: LAB_TEMPLATE_FORMAT,
      version: LAB_TEMPLATE_VERSION,
      name,
      ...(note ? { note } : {}),
      ...(graphStyle ? { graphStyle } : {}),
      ...(excelImports.length > 0 ? { excelImports } : {}),
    },
  };
}

/** The saved list with a template's settings added; one of the same name is replaced. */
export function mergeExcelImports(
  saved: readonly ExcelImportRecipe[],
  incoming: readonly ExcelImportRecipe[],
): { list: ExcelImportRecipe[]; added: number; replaced: number } {
  const list = [...saved];
  let added = 0;
  let replaced = 0;
  for (const recipe of incoming) {
    const at = list.findIndex((r) => r.name === recipe.name);
    if (at >= 0) {
      list[at] = recipe;
      replaced += 1;
    } else {
      list.push(recipe);
      added += 1;
    }
  }
  return { list, added, replaced };
}

/** The Excel import settings saved on this computer. */
export function loadSavedExcelImports(): ExcelImportRecipe[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const list: unknown = JSON.parse(localStorage.getItem(EXCEL_RECIPES_KEY) ?? '[]');
    if (!Array.isArray(list)) return [];
    const out: ExcelImportRecipe[] = [];
    for (const item of list) {
      const parsed = parseExcelRecipeJson(JSON.stringify(item));
      if (parsed.ok) out.push(parsed.recipe);
    }
    return out;
  } catch {
    return [];
  }
}

/** False when they could not be kept (storage full or switched off). */
export function storeSavedExcelImports(list: readonly ExcelImportRecipe[]): boolean {
  try {
    localStorage.setItem(EXCEL_RECIPES_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
