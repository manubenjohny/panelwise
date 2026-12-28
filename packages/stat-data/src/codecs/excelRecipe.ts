/**
 * Rule-based Excel extraction ("import recipes").
 *
 * A recipe walks every sheet of a workbook (or only sheets whose name matches a pattern),
 * finds the row of column titles (or the column of row titles), and pulls out only the
 * columns/rows the user asked for — by title ("Dose", "Rep*", "Conc | Dose", or a regex)
 * or by position ("B", "C:F", "3:7"). Each sheet becomes a data table, or all sheets are
 * combined side by side / stacked into one table.
 *
 * Pure functions over `XlsxWorkbook`, so the same recipe runs identically in the web app,
 * the desktop app, the CLI and tests. Recipes are plain JSON and can be saved and shared.
 */

import { z } from 'zod';
import type {
  CellValue,
  ColumnTable,
  DataTable,
  MultiVarColumn,
  MultipleVariablesTable,
  XYSeriesColumn,
  XYTable,
} from '@sigcurve/stat-core/schema';
import {
  colIndexToLetters,
  formulasWithoutResultNote,
  type XlsxCellValue,
  type XlsxSheet,
  type XlsxWorkbook,
} from './xlsx.js';
import { maxOfAll, pushAll } from '@sigcurve/stat-core';

// ============================================================================
// Recipe model
// ============================================================================

export type ExcelMatchMode = 'is' | 'contains' | 'regex';
export type ExcelFieldRole = 'x' | 'y' | 'label';
export type ExcelLayout = 'columns' | 'rows';
export type ExcelRecipeTableKind = 'auto' | 'column' | 'xy' | 'multiple_variables';
export type ExcelCombineMode = 'separate' | 'side_by_side' | 'stacked';

export interface ExcelFieldRule {
  id: string;
  /** x = X values of an XY table, y = data values, label = row titles / categorical values. */
  role: ExcelFieldRole;
  /** 'title' matches the column (or row) title; 'position' uses letters (B, C:F) or row numbers (3, 5:9). */
  findBy: 'title' | 'position';
  /** Title pattern or position list. Title patterns accept `*` / `?` wildcards and `|` alternatives. */
  text: string;
  match: ExcelMatchMode;
  /** Optional new name for the extracted column. Fields sharing a name become replicates in XY tables. */
  rename?: string;
}

export interface ExcelImportRecipe {
  version: 1;
  name: string;
  sheets: { include: 'all' | 'matching'; pattern: string };
  /** 'columns': titles across a header row, values down the columns. 'rows': titles down a column, values across. */
  layout: ExcelLayout;
  /** Columns layout: the row holding the titles — 'auto', 'none', or a 1-based row number. */
  headerRow: 'auto' | 'none' | number;
  /** Rows layout: the column holding the titles — 'auto', 'none', or column letters. */
  labelColumn: 'auto' | 'none' | string;
  /** What to extract. Empty means every column (or row) that holds data. */
  fields: ExcelFieldRule[];
  /** Stop reading a sheet at the first completely blank row (column in rows layout). */
  stopAtBlank: boolean;
  tableKind: ExcelRecipeTableKind;
  combine: ExcelCombineMode;
}

export const EXCEL_RECIPE_FORMAT = 'sigcurve-excel-recipe';

const FieldRuleSchema = z.object({
  id: z.string().min(1).max(64),
  role: z.enum(['x', 'y', 'label']),
  findBy: z.enum(['title', 'position']),
  text: z.string().max(500),
  match: z.enum(['is', 'contains', 'regex']),
  rename: z.string().max(200).optional(),
});

export const ExcelImportRecipeSchema = z.object({
  version: z.literal(1),
  name: z.string().max(200),
  sheets: z.object({ include: z.enum(['all', 'matching']), pattern: z.string().max(500) }),
  layout: z.enum(['columns', 'rows']),
  headerRow: z.union([z.literal('auto'), z.literal('none'), z.number().int().min(1).max(1_048_576)]),
  labelColumn: z.union([z.literal('auto'), z.literal('none'), z.string().regex(/^[A-Za-z]{1,3}$/)]),
  fields: z.array(FieldRuleSchema).max(200),
  stopAtBlank: z.boolean(),
  tableKind: z.enum(['auto', 'column', 'xy', 'multiple_variables']),
  combine: z.enum(['separate', 'side_by_side', 'stacked']),
});

export function createDefaultExcelRecipe(name = 'Untitled recipe'): ExcelImportRecipe {
  return {
    version: 1,
    name,
    sheets: { include: 'all', pattern: '' },
    layout: 'columns',
    headerRow: 'auto',
    labelColumn: 'auto',
    fields: [],
    stopAtBlank: true,
    tableKind: 'auto',
    combine: 'separate',
  };
}

/** Parse a recipe from JSON text (a bare recipe or `{ format, recipe }`), returning an error message on failure. */
export function parseExcelRecipeJson(
  text: string,
): { ok: true; recipe: ExcelImportRecipe } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `Not valid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (raw && typeof raw === 'object' && 'recipe' in raw) raw = (raw as { recipe: unknown }).recipe;
  const checked = ExcelImportRecipeSchema.safeParse(raw);
  if (!checked.success) {
    const first = checked.error.issues[0];
    return { ok: false, error: `Not a Panelwise Excel recipe (${first?.path.join('.') || 'root'}: ${first?.message})` };
  }
  return { ok: true, recipe: checked.data as ExcelImportRecipe };
}

export function serializeExcelRecipe(recipe: ExcelImportRecipe): string {
  return JSON.stringify({ format: EXCEL_RECIPE_FORMAT, recipe }, null, 2);
}

// ============================================================================
// Matching helpers
// ============================================================================

function normalizeTitle(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function escapeRegex(value: string): string {
  return value.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

/** Build a matcher for a title pattern. Returns null for an invalid regex. */
export function buildTitleMatcher(text: string, mode: ExcelMatchMode): ((title: string) => boolean) | null {
  const pattern = text.trim();
  if (!pattern) return () => false;
  if (mode === 'regex') {
    try {
      const re = new RegExp(pattern, 'i');
      return (title) => re.test(title.trim());
    } catch {
      return null;
    }
  }
  const alternatives = pattern
    .split('|')
    .map((p) => normalizeTitle(p))
    .filter(Boolean);
  const tests = alternatives.map((alt) => {
    if (mode === 'contains') return (t: string) => t.includes(alt);
    if (/[*?]/.test(alt)) {
      const re = new RegExp(`^${alt.split('').map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : escapeRegex(ch))).join('')}$`);
      return (t: string) => re.test(t);
    }
    return (t: string) => t === alt;
  });
  return (title) => {
    const t = normalizeTitle(title);
    return t !== '' && tests.some((fn) => fn(t));
  };
}

export function sheetMatchesRecipe(sheetName: string, recipe: ExcelImportRecipe): boolean {
  if (recipe.sheets.include === 'all' || !recipe.sheets.pattern.trim()) return true;
  const matcher = buildTitleMatcher(recipe.sheets.pattern, 'is');
  return matcher ? matcher(sheetName) : false;
}

export function columnLettersToIndex(letters: string): number | null {
  const s = letters.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(s)) return null;
  let n = 0;
  for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * Parse a position list into 0-based indices.
 * Columns layout accepts letters or 1-based numbers ("B", "C:F", "2, 4"); rows layout accepts row numbers ("3", "5:9").
 */
export function parsePositionList(text: string, layout: ExcelLayout): { indices: number[]; invalid: string[] } {
  const indices: number[] = [];
  const invalid: string[] = [];
  const toIndex = (token: string): number | null => {
    const t = token.trim();
    if (/^\d+$/.test(t)) {
      const n = Number(t);
      return n >= 1 && n <= 1_048_576 ? n - 1 : null;
    }
    if (layout === 'columns') return columnLettersToIndex(t);
    return null;
  };
  for (const raw of text.split(/[,;\s]+/)) {
    const token = raw.trim();
    if (!token) continue;
    const range = token.split(/[:-]/);
    if (range.length === 2) {
      const a = toIndex(range[0]);
      const b = toIndex(range[1]);
      if (a === null || b === null) {
        invalid.push(token);
        continue;
      }
      const lo = Math.min(a, b);
      const hi = Math.min(Math.max(a, b), lo + 5000);
      for (let i = lo; i <= hi; i++) indices.push(i);
    } else {
      const i = toIndex(token);
      if (i === null) invalid.push(token);
      else indices.push(i);
    }
  }
  return { indices: [...new Set(indices)], invalid };
}

const NUMERIC_TEXT = /^\s*[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?\s*$/;

/** Numbers stay numbers; numeric-looking text ("1.5", "2e-3") becomes a number; everything else is null. */
export function cellToNumber(value: XlsxCellValue | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && NUMERIC_TEXT.test(value)) {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isBlank(value: XlsxCellValue | undefined): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

function isText(value: XlsxCellValue | undefined): boolean {
  return !isBlank(value) && cellToNumber(value) === null;
}

function cellText(value: XlsxCellValue | undefined): string {
  if (isBlank(value)) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value).trim();
}

// ============================================================================
// Sheet extraction
// ============================================================================

export interface ExtractedField {
  /** Final name: the rename, else the title, else the column letter / row number. */
  name: string;
  /** Title text found in the header ('' when there is none). */
  title: string;
  /** Human reference: 'C' (columns layout) or 'row 5' (rows layout). */
  ref: string;
  role: ExcelFieldRole;
  /** 0-based column (columns layout) or row (rows layout) in the sheet. */
  index: number;
  /** Raw cells across the data range. */
  values: XlsxCellValue[];
  /** True when most non-blank cells are numbers. */
  numeric: boolean;
  /** Text cells (e.g. "n.d.", "NA") that become blanks because the field is numeric. */
  textCells: number;
}

export interface SheetExtraction {
  sheetName: string;
  /** The sheet passed the sheet-name filter. */
  included: boolean;
  /** The sheet produced data. */
  ok: boolean;
  /** One-line summary, or why the sheet was skipped. */
  message: string;
  layout: ExcelLayout;
  /** 0-based header row (columns layout) or title column (rows layout); null when there is none. */
  headerIndex: number | null;
  /** Data range along the reading direction (rows for columns layout), 0-based, end exclusive. */
  dataStart: number;
  dataEnd: number;
  /** Units/sub-header lines skipped just after the titles. */
  skippedLines: number;
  fields: ExtractedField[];
  warnings: string[];
  /**
   * Set when formula cells the recipe reads hold no stored result, so they were read as blank.
   * It names the sheet itself and is also the last of `warnings`.
   */
  formulaWarning?: string;
}

/** Grid view that hides the layout: "lines" are columns (columns layout) or rows (rows layout). */
interface Grid {
  /** Number of positions along the reading direction (rows in columns layout). */
  length: number;
  /** Number of lines (columns in columns layout). */
  width: number;
  get: (line: number, pos: number) => XlsxCellValue | undefined;
}

function makeGrid(sheet: XlsxSheet, layout: ExcelLayout): Grid {
  const rows = sheet.rows;
  const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  if (layout === 'columns') {
    return { length: rows.length, width: maxCols, get: (line, pos) => rows[pos]?.[line] };
  }
  return { length: maxCols, width: rows.length, get: (line, pos) => rows[line]?.[pos] };
}

const HEADER_SCAN_LIMIT = 60;

/** Find the header position (a row in columns layout, a column in rows layout). */
function detectHeader(grid: Grid, titleMatchers: Array<(t: string) => boolean>): number | null {
  const limit = Math.min(grid.length, HEADER_SCAN_LIMIT);
  if (titleMatchers.length > 0) {
    let best = -1;
    let bestScore = 0;
    for (let pos = 0; pos < limit; pos++) {
      let score = 0;
      for (const matcher of titleMatchers) {
        for (let line = 0; line < grid.width; line++) {
          const text = cellText(grid.get(line, pos));
          if (text && matcher(text)) {
            score++;
            break;
          }
        }
      }
      if (score > bestScore) {
        best = pos;
        bestScore = score;
      }
    }
    if (best >= 0) return best;
  }
  // Generic: before the first mostly-numeric line, pick the line with the most text cells
  // (skips a lone title such as "Experiment 3 — 2 May" above the real header).
  let best: number | null = null;
  let bestText = 0;
  for (let pos = 0; pos < limit; pos++) {
    let nonBlank = 0;
    let text = 0;
    for (let line = 0; line < grid.width; line++) {
      const v = grid.get(line, pos);
      if (isBlank(v)) continue;
      nonBlank++;
      if (isText(v)) text++;
    }
    if (nonBlank === 0) continue;
    const numeric = nonBlank - text;
    if (numeric > text) break;
    if (text >= bestText) {
      best = pos;
      bestText = text;
    }
  }
  return best;
}

function fieldRef(layout: ExcelLayout, index: number): string {
  return layout === 'columns' ? colIndexToLetters(index) : `row ${index + 1}`;
}

function classifyValues(values: XlsxCellValue[]): { numeric: boolean; textCells: number } {
  let nonBlank = 0;
  let numbers = 0;
  for (const v of values) {
    if (isBlank(v)) continue;
    nonBlank++;
    if (cellToNumber(v) !== null) numbers++;
  }
  const numeric = numbers > 0 && numbers * 2 >= nonBlank;
  return { numeric, textCells: numeric ? nonBlank - numbers : 0 };
}

/** Apply a recipe to one sheet: find titles, resolve the requested fields, and cut the data range. */
export function extractSheetWithRecipe(sheet: XlsxSheet, recipe: ExcelImportRecipe): SheetExtraction {
  const layout = recipe.layout;
  const base: SheetExtraction = {
    sheetName: sheet.name,
    included: sheetMatchesRecipe(sheet.name, recipe),
    ok: false,
    message: '',
    layout,
    headerIndex: null,
    dataStart: 0,
    dataEnd: 0,
    skippedLines: 0,
    fields: [],
    warnings: [],
  };
  if (!base.included) return { ...base, message: 'Skipped: sheet name does not match the filter' };

  const grid = makeGrid(sheet, layout);
  if (grid.length === 0 || grid.width === 0) return { ...base, message: 'Skipped: sheet is empty' };

  const warnings: string[] = [];
  const rules = recipe.fields.filter((r) => r.text.trim() !== '');
  const titleRules: Array<{ rule: ExcelFieldRule; matcher: (t: string) => boolean }> = [];
  for (const rule of rules) {
    if (rule.findBy !== 'title') continue;
    const matcher = buildTitleMatcher(rule.text, rule.match);
    if (!matcher) {
      warnings.push(`"${rule.text}" is not a valid regular expression`);
      continue;
    }
    titleRules.push({ rule, matcher });
  }

  // 1. Where are the titles?
  const headerSetting = layout === 'columns' ? recipe.headerRow : recipe.labelColumn;
  let headerIndex: number | null;
  if (headerSetting === 'none') headerIndex = null;
  else if (headerSetting === 'auto') headerIndex = detectHeader(grid, titleRules.map((t) => t.matcher));
  else if (typeof headerSetting === 'number') headerIndex = headerSetting - 1;
  else headerIndex = columnLettersToIndex(headerSetting);
  if (headerIndex !== null && headerIndex >= grid.length) {
    warnings.push(`Title ${layout === 'columns' ? 'row' : 'column'} is beyond the end of the sheet`);
    headerIndex = null;
  }
  const titleOf = (line: number) => (headerIndex === null ? '' : cellText(grid.get(line, headerIndex)));

  // 2. Which lines (columns / rows) to extract?
  type Candidate = { index: number; role: ExcelFieldRole; rename?: string; auto?: boolean };
  const candidates: Candidate[] = [];
  const claimed = new Set<number>();
  const claim = (c: Candidate) => {
    if (claimed.has(c.index)) return;
    claimed.add(c.index);
    candidates.push(c);
  };
  if (rules.length === 0) {
    for (let line = 0; line < grid.width; line++) {
      let any = false;
      for (let pos = headerIndex === null ? 0 : headerIndex + 1; pos < grid.length && !any; pos++) {
        any = !isBlank(grid.get(line, pos));
      }
      if (any || titleOf(line)) claim({ index: line, role: 'y', auto: true });
    }
  } else {
    for (const rule of rules) {
      if (rule.findBy === 'title') {
        const entry = titleRules.find((t) => t.rule === rule);
        if (!entry) continue;
        if (headerIndex === null) {
          warnings.push(`No title ${layout === 'columns' ? 'row' : 'column'}, so "${rule.text}" cannot be found by title`);
          continue;
        }
        let found = 0;
        for (let line = 0; line < grid.width; line++) {
          const t = titleOf(line);
          if (t && entry.matcher(t)) {
            found++;
            claim({ index: line, role: rule.role, rename: rule.rename });
          }
        }
        if (found === 0) warnings.push(`No ${layout === 'columns' ? 'column' : 'row'} titled "${rule.text}"`);
      } else {
        const { indices, invalid } = parsePositionList(rule.text, layout);
        if (invalid.length > 0) {
          warnings.push(
            `Could not read position${invalid.length > 1 ? 's' : ''} ${invalid.map((t) => `"${t}"`).join(', ')}` +
              (layout === 'rows' ? ' (use row numbers such as 3 or 5:9)' : ' (use letters such as B or C:F)'),
          );
        }
        for (const index of indices) {
          if (index >= grid.width) continue;
          claim({ index, role: rule.role, rename: rule.rename });
        }
      }
    }
  }
  // Rules decide which line wins a conflict; the output keeps the sheet's own order.
  candidates.sort((a, b) => a.index - b.index);

  // 3. Data range along the reading direction.
  let start = headerIndex === null ? 0 : headerIndex + 1;
  const lineIndices = candidates.map((c) => c.index);
  const posBlank = (pos: number) => lineIndices.every((line) => isBlank(grid.get(line, pos)));
  while (start < grid.length && posBlank(start)) start++;
  // Skip units / sub-header lines ("nM", "mean", "% control") between the titles and the numbers:
  // every filled cell is text, and at least one sits in a line that is numeric further down.
  let skippedLines = 0;
  if (headerIndex !== null) {
    const numericBelow = (line: number, from: number) => {
      const sample: XlsxCellValue[] = [];
      for (let pos = from; pos < Math.min(grid.length, from + 50); pos++) sample.push(grid.get(line, pos) ?? null);
      return classifyValues(sample).numeric;
    };
    while (start + 1 < grid.length && skippedLines < 3) {
      const filled = lineIndices.filter((line) => !isBlank(grid.get(line, start)));
      const allText = filled.length > 0 && filled.every((line) => isText(grid.get(line, start)));
      if (!allText || !filled.some((line) => numericBelow(line, start + 1))) break;
      start++;
      skippedLines++;
    }
  }
  let end = start;
  if (recipe.stopAtBlank) {
    while (end < grid.length && !posBlank(end)) end++;
  } else {
    for (let pos = grid.length - 1; pos >= start; pos--) {
      if (!posBlank(pos)) {
        end = pos + 1;
        break;
      }
    }
  }

  // 4. Materialise fields.
  const fields: ExtractedField[] = [];
  for (const c of candidates) {
    const values: XlsxCellValue[] = [];
    for (let pos = start; pos < end; pos++) values.push(grid.get(c.index, pos) ?? null);
    const title = titleOf(c.index);
    const { numeric, textCells } = classifyValues(values);
    let role = c.role;
    if (c.auto && !numeric && values.some((v) => !isBlank(v))) role = 'label';
    const ref = fieldRef(layout, c.index);
    const name = c.rename?.trim() || title || (layout === 'columns' ? `Column ${ref}` : `Row ${c.index + 1}`);
    if (c.auto && values.every(isBlank)) continue;
    fields.push({ name, title, ref, role, index: c.index, values, numeric, textCells });
    if (role !== 'label' && textCells > 0) {
      warnings.push(`${textCells} text cell${textCells === 1 ? '' : 's'} in "${name}" read as blank`);
    }
    if (role !== 'label' && !numeric && values.some((v) => !isBlank(v))) {
      warnings.push(`"${name}" holds text, not numbers`);
    }
  }
  if (recipe.tableKind === 'xy' && rules.length === 0) {
    const firstNumeric = fields.find((f) => f.role === 'y' && f.numeric);
    if (firstNumeric) firstNumeric.role = 'x';
  }

  // 5. Formula cells with no stored result read as blank: say so. With rules, only cells in the
  // picked columns (rows) count, wherever they are, because a blank one can also end the data
  // early. Without rules every column that holds data is taken, and a column of nothing but such
  // formulas looks empty, so every cell of the sheet counts.
  const picked = rules.length > 0 ? new Set(lineIndices) : null;
  const inPicked = picked
    ? (cell: { row: number; col: number }) => picked.has(layout === 'columns' ? cell.col : cell.row)
    : undefined;
  const formulaWarning = formulasWithoutResultNote(sheet, inPicked) ?? undefined;
  if (formulaWarning) warnings.push(formulaWarning);

  const dataFields = fields.filter((f) => f.role !== 'x');
  const ok = end > start && dataFields.some((f) => f.values.some((v) => !isBlank(v)));
  const span =
    end > start
      ? layout === 'columns'
        ? `rows ${start + 1}–${end}`
        : `columns ${colIndexToLetters(start)}–${colIndexToLetters(end - 1)}`
      : 'no data';
  const message = ok
    ? `${fields.length} ${layout === 'columns' ? 'column' : 'row'}${fields.length === 1 ? '' : 's'}, ${span}`
    : rules.length > 0 && fields.length === 0
      ? 'Skipped: none of the requested titles or positions were found'
      : 'Skipped: no data found';
  return {
    ...base,
    ok,
    message,
    headerIndex,
    dataStart: start,
    dataEnd: end,
    skippedLines,
    fields,
    warnings,
    ...(formulaWarning ? { formulaWarning } : {}),
  };
}

// ============================================================================
// Table building
// ============================================================================

interface FrameField {
  name: string;
  /** Title in the sheet's header ('' when there is none); lines replicates up across sheets. */
  title: string;
  values: XlsxCellValue[];
  numeric: boolean;
}

interface Frame {
  name: string;
  sheets: string[];
  rowCount: number;
  x: FrameField | null;
  labels: FrameField[];
  ys: FrameField[];
  /** Stacked MV tables get a categorical "Sheet" column. */
  sheetColumn?: string[];
  /** Aligned labels for tables whose series came from separate sheets. */
  alignedTitles?: string[];
}

function frameFromSheet(ex: SheetExtraction): Frame {
  const toField = (f: ExtractedField): FrameField => ({ name: f.name, title: f.title, values: f.values, numeric: f.numeric });
  const x = ex.fields.find((f) => f.role === 'x') ?? null;
  const extraX = ex.fields.filter((f) => f.role === 'x').slice(1);
  return {
    name: ex.sheetName,
    sheets: [ex.sheetName],
    rowCount: Math.max(0, ex.dataEnd - ex.dataStart),
    x: x ? toField(x) : null,
    labels: ex.fields.filter((f) => f.role === 'label').map(toField),
    ys: [...extraX, ...ex.fields.filter((f) => f.role === 'y')].map(toField),
  };
}

function pad<T>(values: T[], length: number, fill: T): T[] {
  if (values.length >= length) return values.slice(0, length);
  return [...values, ...Array.from({ length: length - values.length }, () => fill)];
}

function blanks(length: number): XlsxCellValue[] {
  return Array.from({ length }, () => null);
}

interface Slot {
  name: string;
  titles: Set<string>;
}

/**
 * Line fields up across sheets without losing any. Fields that share a name (e.g. "Rep 1" and
 * "Rep 2", both renamed "Response") are separate replicates, each with its own slot. A field
 * joins the slot of its name that holds the same header title on another sheet, so reordered
 * columns still line up and a missing one leaves a gap rather than shifting the rest. When none
 * of a sheet's titles for a name were seen before (renamed columns titled differently per sheet),
 * its fields fill that name's slots in order. Returns the slots (grouped by name, in order of
 * first appearance) and, for each sheet, the slot of each of its fields.
 */
function alignFields(lists: Array<Array<{ name: string; title: string }>>): { slots: Slot[]; place: number[][] } {
  const groups = new Map<string, Slot[]>();
  const order: string[] = [];
  const assigned = lists.map((fields) => {
    const at: Array<Slot | undefined> = fields.map(() => undefined);
    const used = new Set<Slot>();
    const titleMatched = new Set<string>();
    fields.forEach((field, i) => {
      const title = normalizeTitle(field.title);
      if (!title) return;
      const key = normalizeTitle(field.name);
      const slot = groups.get(key)?.find((s) => !used.has(s) && s.titles.has(title));
      if (!slot) return;
      used.add(slot);
      at[i] = slot;
      titleMatched.add(key);
    });
    fields.forEach((field, i) => {
      if (at[i]) return;
      const key = normalizeTitle(field.name);
      let group = groups.get(key);
      if (!group) {
        group = [];
        groups.set(key, group);
        order.push(key);
      }
      let slot = titleMatched.has(key) ? undefined : group.find((s) => !used.has(s));
      if (!slot) {
        slot = { name: field.name, titles: new Set() };
        group.push(slot);
      }
      const title = normalizeTitle(field.title);
      if (title) slot.titles.add(title);
      used.add(slot);
      at[i] = slot;
    });
    return at as Slot[];
  });
  const slots = order.flatMap((key) => groups.get(key) ?? []);
  const index = new Map(slots.map((s, i) => [s, i]));
  return { slots, place: assigned.map((at) => at.map((s) => index.get(s)!)) };
}

function resolveKind(recipe: ExcelImportRecipe, frames: Frame[]): Exclude<ExcelRecipeTableKind, 'auto'> {
  if (recipe.tableKind !== 'auto') return recipe.tableKind;
  if (frames.some((f) => f.x)) return 'xy';
  if (frames.some((f) => f.ys.some((y) => !y.numeric))) return 'multiple_variables';
  return 'column';
}

function alignedRowTitles(
  frames: Frame[], rowCount: number, warnings: string[],
  position: (sheet: number, row: number) => number,
): string[] | undefined {
  if (!frames.some((f) => f.labels.length)) return undefined;
  const sources = frames.map(rowTitlesFrom);
  // For each output row: the label ('' when blank) of every sheet that has a source row there.
  const cells: Array<Array<{ sheet: number; label: string }>> = Array.from({ length: rowCount }, () => []);
  frames.forEach((f, sheet) => {
    for (let row = 0; row < f.rowCount; row++) {
      cells[position(sheet, row)].push({ sheet, label: sources[sheet]?.[row] ?? '' });
    }
  });
  let different = 0;
  let partial = 0;
  let populated = false;
  const titles = cells.map((entries) => {
    const labelled = entries.filter((e) => e.label);
    if (labelled.length === 0) return '';
    populated = true;
    const same = labelled.every((e) => e.label === labelled[0].label);
    // A bare label only when every sheet with a row here gave that same label: otherwise a
    // blank cell in one sheet would show another sheet's animal against its measurement.
    if (same && labelled.length === entries.length) return labelled[0].label;
    if (same) partial++;
    else different++;
    return labelled.map((e) => `${frames[e.sheet].name}: ${e.label}`).join(' · ');
  });
  if (different) warnings.push(`Different row labels on ${different} aligned row(s). Sheet names are included in the row titles.`);
  if (partial) warnings.push(`Row labels on ${partial} aligned row(s) come from only some of the sheets. Sheet names are included in the row titles.`);
  return populated ? titles : undefined;
}

function sideBySide(frames: Frame[], kind: string, name: string, warnings: string[]): Frame {
  const prefix = (f: Frame, n: string) => (frames.length > 1 ? `${f.name} · ${n}` : n);
  if (kind === 'xy') {
    // Align rows on X (k-th occurrence of an X value matches the k-th occurrence in other sheets).
    const keyOrder: string[] = [];
    const keyValue = new Map<string, XlsxCellValue>();
    const sheetKeys = frames.map((f) => {
      const seen = new Map<string, number>();
      return Array.from({ length: f.rowCount }, (_, i) => {
        const xv = cellToNumber(f.x?.values[i]);
        const base = xv === null ? `row:${i}` : String(xv);
        const k = (seen.get(base) ?? 0) + 1;
        seen.set(base, k);
        const key = `${base}#${k}`;
        if (!keyValue.has(key)) {
          keyValue.set(key, xv);
          keyOrder.push(key);
        }
        return key;
      });
    });
    const rowOf = new Map(keyOrder.map((k, i) => [k, i]));
    const rowCount = keyOrder.length;
    // Replicates keep the same position in every sheet's series, matched by header title.
    const { slots, place: slotOf } = alignFields(frames.map((f) => f.ys));
    const ys: Frame['ys'] = [];
    const alignedTitles = alignedRowTitles(frames, rowCount, warnings, (fi, i) => rowOf.get(sheetKeys[fi][i])!);
    frames.forEach((f, fi) => {
      const place = (values: XlsxCellValue[]) => {
        const out = blanks(rowCount);
        sheetKeys[fi].forEach((key, i) => {
          out[rowOf.get(key)!] = values[i] ?? null;
        });
        return out;
      };
      const names = new Set(f.ys.map((y) => normalizeTitle(y.name)));
      const bySlot = new Map(slotOf[fi].map((slot, index) => [slot, f.ys[index]]));
      slots.forEach((slot, si) => {
        if (!names.has(normalizeTitle(slot.name))) return;
        const y = bySlot.get(si);
        ys.push(
          y
            ? { ...y, name: prefix(f, y.name), values: place(y.values) }
            : { name: prefix(f, slot.name), title: '', values: blanks(rowCount), numeric: true },
        );
      });
    });
    // With no X column anywhere, rows line up by row number and the table says so.
    const xField = frames.find((f) => f.x)?.x;
    return {
      name,
      sheets: frames.flatMap((f) => f.sheets),
      rowCount,
      x: xField ? { ...xField, values: keyOrder.map((k) => keyValue.get(k) ?? null) } : null,
      labels: [],
      alignedTitles,
      ys,
    };
  }
  const rowCount = maxOfAll(0, frames.map((f) => f.rowCount));
  const variables = kind === 'multiple_variables';
  return {
    name,
    sheets: frames.flatMap((f) => f.sheets),
    rowCount,
    x: null,
    labels: !variables ? [] : frames.flatMap((f) => f.labels.map((l) => ({ ...l, name: prefix(f, l.name), values: pad(l.values, rowCount, null) }))),
    ys: frames.flatMap((f) =>
      [...(f.x ? [{ ...f.x, numeric: true }] : []), ...f.ys].map((y) => ({
        ...y,
        name: prefix(f, y.name),
        values: pad(y.values, rowCount, null),
      })),
    ),
    alignedTitles: variables ? undefined : alignedRowTitles(frames, rowCount, warnings, (_, row) => row),
  };
}

function stacked(frames: Frame[], kind: string, name: string): Frame {
  const rowCount = frames.reduce((n, f) => n + f.rowCount, 0);
  // Every field keeps its own column: same-named fields (renamed replicates) become separate
  // slots matched across sheets by header title, with blanks where a sheet lacks one.
  const gather = (pick: (f: Frame) => FrameField[]): FrameField[] => {
    const lists = frames.map(pick);
    const { slots, place } = alignFields(lists);
    return slots.map((slot, si) => {
      const values: XlsxCellValue[] = [];
      let numeric = true;
      let title = '';
      frames.forEach((f, fi) => {
        const field = lists[fi][place[fi].indexOf(si)];
        if (field && !field.numeric) numeric = false;
        if (field && !title) title = field.title;
        pushAll(values, (field ? pad(field.values, f.rowCount, null) : blanks(f.rowCount)));
      });
      return { name: slot.name, title, values, numeric };
    });
  };
  const xField = frames.find((f) => f.x)?.x;
  const xValues: XlsxCellValue[] = [];
  if (xField) for (const f of frames) pushAll(xValues, pad(f.x?.values ?? [], f.rowCount, null));
  const sheetColumn: string[] = [];
  for (const f of frames) for (let i = 0; i < f.rowCount; i++) sheetColumn.push(f.name);
  return {
    name,
    sheets: frames.flatMap((f) => f.sheets),
    rowCount,
    x: xField ? { ...xField, values: xValues } : null,
    labels: gather((f) => f.labels),
    ys: gather((f) => f.ys),
    sheetColumn: kind === 'multiple_variables' && frames.length > 1 ? sheetColumn : undefined,
  };
}

function toCell(value: XlsxCellValue | undefined): CellValue {
  return cellToNumber(value);
}

/** Row titles: every label field joined per row ("Rat A · Cell 1"), so rows stay distinguishable. */
function rowTitlesFrom(frame: Frame): string[] | undefined {
  if (frame.alignedTitles) return frame.alignedTitles;
  const labels = frame.labels;
  if (labels.length === 0) return undefined;
  const titles = Array.from({ length: frame.rowCount }, (_, r) =>
    labels
      .map((l) => cellText(l.values[r]))
      .filter(Boolean)
      .join(' · '),
  );
  return titles.some((t) => t) ? titles : undefined;
}

function buildTable(
  frame: Frame,
  kind: Exclude<ExcelRecipeTableKind, 'auto'>,
  id: string,
  extras: { sourceFile?: string; notes: string },
): { table: DataTable; warnings: string[] } {
  const warnings: string[] = [];
  const n = frame.rowCount;
  const rowTitles = kind === 'multiple_variables' ? undefined : rowTitlesFrom(frame);
  const common = { id, name: frame.name, exclusions: [], notes: extras.notes, ...(extras.sourceFile ? { sourceFile: extras.sourceFile } : {}) };

  if (kind === 'xy') {
    let xValues: CellValue[];
    if (frame.x) xValues = pad(frame.x.values, n, null).map(toCell);
    else {
      xValues = Array.from({ length: n }, (_, i) => i + 1);
      warnings.push(`"${frame.name}": no X column chosen, so X is the row number`);
    }
    // Y fields sharing a name become replicate subcolumns of one series.
    const groups: Array<{ name: string; columns: CellValue[][] }> = [];
    for (const y of frame.ys) {
      const key = normalizeTitle(y.name);
      let group = groups.find((g) => normalizeTitle(g.name) === key);
      if (!group) {
        group = { name: y.name, columns: [] };
        groups.push(group);
      }
      group.columns.push(pad(y.values, n, null).map(toCell));
    }
    const subcolumnCount = maxOfAll(1, groups.map((g) => g.columns.length));
    const series: XYSeriesColumn[] = groups.map((g, gi) => ({
      id: `${id}-s${gi + 1}`,
      name: g.name,
      subcolumns: Array.from({ length: subcolumnCount }, (_, k) => g.columns[k] ?? Array.from({ length: n }, () => null)),
    }));
    const table: XYTable = {
      ...common,
      kind: 'xy',
      xTitle: frame.x?.name,
      ...(groups.length === 1 ? { yTitle: groups[0].name } : {}),
      xFormat: 'numbers',
      xValues,
      subcolumnFormat: 'replicates',
      subcolumnCount,
      series,
      ...(rowTitles ? { rowTitles } : {}),
    };
    return { table, warnings };
  }

  if (kind === 'multiple_variables') {
    const columns: MultiVarColumn[] = [];
    let ci = 0;
    if (frame.sheetColumn) {
      columns.push({ id: `${id}-v${++ci}`, name: 'Sheet', kind: 'categorical', values: frame.sheetColumn });
    }
    for (const l of frame.labels) {
      columns.push({
        id: `${id}-v${++ci}`,
        name: l.name,
        kind: 'categorical',
        values: pad(l.values, n, null).map((v) => (isBlank(v) ? null : cellText(v))),
      });
    }
    const numericFields = [...(frame.x ? [{ ...frame.x, numeric: true }] : []), ...frame.ys];
    for (const y of numericFields) {
      columns.push(
        y.numeric
          ? { id: `${id}-v${++ci}`, name: y.name, kind: 'numeric', values: pad(y.values, n, null).map(toCell) }
          : {
              id: `${id}-v${++ci}`,
              name: y.name,
              kind: 'categorical',
              values: pad(y.values, n, null).map((v) => (isBlank(v) ? null : cellText(v))),
            },
      );
    }
    const table: MultipleVariablesTable = { ...common, kind: 'multiple_variables', columns };
    return { table, warnings };
  }

  const ys = [...(frame.x ? [{ ...frame.x, numeric: true }] : []), ...frame.ys];
  const textOnly = ys.filter((y) => !y.numeric).map((y) => y.name);
  if (textOnly.length > 0) {
    warnings.push(`"${frame.name}": ${textOnly.map((t) => `"${t}"`).join(', ')} hold text and import as blank columns`);
  }
  const table: ColumnTable = {
    ...common,
    kind: 'column',
    columns: ys.map((y, i) => ({ id: `${id}-c${i + 1}`, name: y.name, values: pad(y.values, n, null).map(toCell) })),
    ...(rowTitles ? { rowTitles } : {}),
  };
  return { table, warnings };
}

/** A cell that holds a number, kept as a number or (in a text column) as its text. */
function isNumberCell(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && cellToNumber(value) !== null;
}

function countNumbers(values: ReadonlyArray<unknown>): number {
  let n = 0;
  for (const v of values) if (isNumberCell(v)) n++;
  return n;
}

/** Numbers on the source sheets that the table is meant to hold (Y values for XY). */
function numbersInFrames(frames: Frame[], kind: Exclude<ExcelRecipeTableKind, 'auto'>): number {
  let n = 0;
  for (const f of frames) {
    for (const field of kind === 'xy' ? f.ys : [...(f.x ? [f.x] : []), ...f.ys]) n += countNumbers(field.values);
  }
  return n;
}

/** Numbers a built table holds, its X–Y pairs, and whether it holds anything at all. */
function countTable(table: DataTable, frame: Frame): { values: number; pairs?: number; hasData: boolean } {
  if (table.kind === 'xy') {
    let values = 0;
    let pairs = 0;
    for (const s of table.series) {
      for (const sub of s.subcolumns) {
        sub.forEach((v, r) => {
          if (!isNumberCell(v)) return;
          values++;
          if (isNumberCell(table.xValues[r])) pairs++;
        });
      }
    }
    return { values, pairs, hasData: values > 0 };
  }
  if (table.kind === 'column') {
    const values = table.columns.reduce((n, c) => n + countNumbers(c.values), 0);
    return { values, hasData: values > 0 };
  }
  if (table.kind === 'multiple_variables') {
    const own = table.columns.slice(frame.sheetColumn ? 1 : 0);
    const values = own.slice(frame.labels.length).reduce((n, c) => n + countNumbers(c.values), 0);
    const hasData = own.some((c) => (c.values as ReadonlyArray<unknown>).some((v) => v !== null && v !== ''));
    return { values, hasData };
  }
  return { values: 0, hasData: true };
}

export interface ExcelTableCounts {
  /** Columns (rows, in the rows layout) the rules picked on the table's sheets. */
  fields: number;
  /** Numbers the table holds (the Y values, in an XY table). */
  values: number;
  /** XY tables only: Y values with a numeric X, i.e. the points a graph or fit can use. */
  pairs?: number;
}

export interface ExcelImportResult {
  sheets: SheetExtraction[];
  tables: DataTable[];
  /** For each table, the sheets it came from. */
  tableSheets: string[][];
  /** For each table, what went into it. */
  tableCounts: ExcelTableCounts[];
  warnings: string[];
}

export interface RunExcelRecipeOptions {
  /** Prefix for generated table ids; keep it unique per import. */
  idPrefix?: string;
  /** File name stored on each table as its source. */
  sourceFile?: string;
  /** Name for the combined table (side by side / stacked). Defaults to the recipe or file name. */
  combinedName?: string;
}

function describeFields(ex: SheetExtraction): string {
  const refs = ex.fields.map((f) => f.ref);
  return refs.length > 6 ? `${refs.slice(0, 6).join(', ')}, …` : refs.join(', ');
}

/** Run a recipe over every sheet of a workbook and build the resulting data tables. */
export function runExcelImportRecipe(
  workbook: XlsxWorkbook,
  recipe: ExcelImportRecipe,
  options: RunExcelRecipeOptions = {},
): ExcelImportResult {
  const idPrefix = options.idPrefix ?? `xl-${Date.now().toString(36)}`;
  const sheets = workbook.sheets.map((sheet) => extractSheetWithRecipe(sheet, recipe));
  const usable = sheets.filter((s) => s.ok);
  const warnings: string[] = [];
  for (const s of sheets) {
    if (s.ok) {
      for (const w of s.warnings) if (w !== s.formulaWarning) warnings.push(`${s.sheetName}: ${w}`);
    } else if (s.included) warnings.push(`${s.sheetName}: ${s.message.replace(/^Skipped: /, 'skipped, ')}`);
    // Said for a skipped sheet too: blank formula cells may be why it holds no data.
    if (s.included && s.formulaWarning) warnings.push(s.formulaWarning);
  }
  if (usable.length === 0) return { sheets, tables: [], tableSheets: [], tableCounts: [], warnings };

  const frames = usable.map(frameFromSheet);
  const kind = resolveKind(recipe, frames);
  const via = recipe.name.trim() ? ` with recipe "${recipe.name.trim()}"` : '';
  const from = options.sourceFile ? ` from ${options.sourceFile}` : '';

  let outFrames: Frame[];
  // Notes about combining are reported only if the combined table is made.
  const combineNotes: string[] = [];
  if (recipe.combine === 'separate' || frames.length === 1) {
    outFrames = frames;
  } else {
    const name = options.combinedName?.trim() || recipe.name.trim() || options.sourceFile?.replace(/\.[^.]+$/, '') || 'Combined';
    outFrames = [recipe.combine === 'side_by_side' ? sideBySide(frames, kind, name, combineNotes) : stacked(frames, kind, name)];
  }

  const tables: DataTable[] = [];
  const tableSheets: string[][] = [];
  const tableCounts: ExcelTableCounts[] = [];
  outFrames.forEach((frame, i) => {
    const sourceSheets = frame.sheets.map((name) => usable.find((s) => s.sheetName === name)!);
    const sources = sourceSheets.map((ex) => `"${ex.sheetName}" (${describeFields(ex)})`).join('; ');
    const notes = `Extracted${from}${via}: sheet${frame.sheets.length === 1 ? '' : 's'} ${sources}.`;
    const built = buildTable(frame, kind, `${idPrefix}-t${i + 1}`, { sourceFile: options.sourceFile, notes });
    const counted = countTable(built.table, frame);

    // A table with nothing in it is not made: the sheets say why instead.
    if (!counted.hasData) {
      const why =
        kind === 'multiple_variables' ? 'no data found' : `no numeric ${recipe.layout === 'columns' ? 'columns' : 'rows'} found`;
      for (const ex of sourceSheets) {
        const k = sheets.indexOf(ex);
        if (k >= 0) sheets[k] = { ...ex, ok: false, message: `Skipped: ${why}` };
      }
      warnings.push(`"${frame.name}": ${why}, so no table was made`);
      return;
    }

    tables.push(built.table);
    tableSheets.push(frame.sheets);
    pushAll(warnings, combineNotes);
    tableCounts.push({
      fields: sourceSheets.reduce((n, ex) => n + ex.fields.length, 0),
      values: counted.values,
      ...(counted.pairs !== undefined ? { pairs: counted.pairs } : {}),
    });
    pushAll(warnings, built.warnings);
    if (counted.pairs !== undefined && counted.pairs < counted.values) {
      const missing = counted.values - counted.pairs;
      warnings.push(
        `"${frame.name}": ${missing} of ${counted.values} Y value${counted.values === 1 ? '' : 's'} ${missing === 1 ? 'has' : 'have'} no X value`,
      );
    }
    // Safety net: every number found under the picked titles must land in the table.
    const found = numbersInFrames(
      frames.filter((f) => f.sheets.some((name) => frame.sheets.includes(name))),
      kind,
    );
    if (counted.values < found) {
      const where = frame.sheets.length === 1 ? 'the sheet' : 'the sheets';
      warnings.push(`"${frame.name}": only ${counted.values} of ${found} numbers on ${where} made it into the table`);
    }
  });
  return { sheets, tables, tableSheets, tableCounts, warnings };
}
