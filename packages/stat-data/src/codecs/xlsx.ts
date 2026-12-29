/**
 * Pure-TS Multi-Sheet OOXML `.xlsx` Reader & Writer via `fflate` + XXE-Safe XML Parser.
 *
 * Zero DOM / Zero Node builtins / Zero external SheetJS dependency.
 * CRITICAL SCIENTIFIC GUARANTEE:
 * - String headers and gene symbols (e.g., `SEPT7`, `MARCH1`, `OCT4`, `DEC1`) are strictly
 *   written as OOXML shared strings (`t="s"`) and read back verbatim as strings — NEVER
 *   silently converted into Excel calendar dates!
 */

import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import {
  createEmptyWorkspace,
  type ColumnTable,
  type DataTable,
  type MultipleVariablesTable,
  type SigCurveWorkspace,
  type TableKind,
  type XYTable,
} from '@sigcurve/stat-core/schema';
import {
  assertXmlSafe,
  decodeXmlEntities,
  escapeXml,
  findChild,
  findChildren,
  getAllText,
  parseXml,
  parseXmlAttrs,
  type XmlElement,
} from './xml.js';
import { maxOfAll, plainTextDeep } from '@sigcurve/stat-core';

export type XlsxCellValue = string | number | boolean | null;

/** Where a cell is: 0-based row and column. */
export interface XlsxCellPosition {
  row: number;
  col: number;
}

/**
 * Formula cells that hold no stored result. A workbook written by a script (not saved by Excel)
 * has none, and formulas are not worked out here, so these cells read as blank.
 */
export interface XlsxFormulasWithoutResult {
  /** How many such cells the sheet has. */
  count: number;
  /** The first of them, in file order (at most `MAX_XLSX_FORMULA_CELLS_LISTED`). */
  cells: XlsxCellPosition[];
}

export interface XlsxSheet {
  name: string;
  rows: XlsxCellValue[][];
  /** Present only when the sheet has formula cells with no stored result. */
  formulasWithoutResult?: XlsxFormulasWithoutResult;
}

export interface XlsxWorkbook {
  sheets: XlsxSheet[];
}

export interface ReadXlsxOptions {
  maxUncompressedBytes?: number;
  /** Optional predicate selecting which sheets to parse (receives sheet name and 0-based index). */
  sheetFilter?: (name: string, index: number) => boolean;
  /** Optional list of sheet names (exact case-insensitive string or RegExp) to skip parsing. */
  skipSheets?: ReadonlyArray<string | RegExp>;
  /** Optional maximum number of rows (1-based Excel row count) to parse per sheet. */
  maxRows?: number;
  /**
   * Called as the read goes on: once when the file is unpacked, then now and then while each
   * worksheet is read. It changes nothing about what is read.
   */
  onProgress?: (progress: XlsxReadProgress) => void;
}

/** How far a workbook read has got. */
export interface XlsxReadProgress {
  /** 'unpacked': the file is unzipped and its sheets are known. 'sheet': a worksheet is being read. */
  stage: 'unpacked' | 'sheet';
  /** With 'sheet': the worksheet being read and its 0-based place among the sheets that are read. */
  sheetName?: string;
  sheetIndex?: number;
  /** How many worksheets are read in all. */
  sheetCount: number;
  /** Share of all the worksheet data read so far, from 0 to 1. */
  fraction: number;
}

/** A worksheet reports its position once in this many rows. */
const PROGRESS_EVERY_ROWS = 4096;

const MAX_XLSX_BYTES = 100 * 1024 * 1024;
const MAX_XLSX_ENTRIES = 10_000;
const MAX_XLSX_RATIO = 200;
const RATIO_CHECK_MIN_BYTES = 1024 * 1024;
const MAX_EXCEL_ROW = 1_048_576;
const MAX_EXCEL_COL = 16_384;
const MAX_XLSX_MATERIALIZED_CELLS = 5_000_000;
/** Formula cells with no stored result are counted in full; this many are listed by position. */
export const MAX_XLSX_FORMULA_CELLS_LISTED = 100_000;
/** Cell names spelled out in the note about formula cells with no stored result. */
const FORMULA_CELLS_NAMED = 5;

/** Convert 0-based column index to Excel column letters (0 -> 'A', 25 -> 'Z', 26 -> 'AA'). */
export function colIndexToLetters(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/** Convert Excel cell reference (e.g., `AB12`) to 0-based `{ row, col }`. */
export function parseCellReference(ref: string): { row: number; col: number } | null {
  const m = /^([A-Za-z]{1,3})(\d{1,7})$/.exec(ref.trim());
  if (!m) return null;
  const colLetters = m[1].toUpperCase();
  const rowNum = Number.parseInt(m[2], 10);
  if (!Number.isFinite(rowNum) || rowNum < 1 || rowNum > MAX_EXCEL_ROW) return null;
  let col = 0;
  for (let i = 0; i < colLetters.length; i++) {
    col = col * 26 + (colLetters.charCodeAt(i) - 64);
  }
  if (col < 1 || col > MAX_EXCEL_COL) return null;
  return { row: rowNum - 1, col: col - 1 };
}

function assertSafeXlsxPath(name: string): void {
  const normalized = name.replace(/\\/g, '/');
  if (
    normalized.includes('\0') ||
    normalized.startsWith('/') ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.split('/').some((seg) => seg === '..')
  ) {
    throw new Error(`XLSX security error: forbidden path "${name}"`);
  }
}

function safeUnzipXlsx(
  bytes: Uint8Array,
  maxUncompressedBytes = MAX_XLSX_BYTES,
): Record<string, Uint8Array> {
  let plannedBytes = 0;
  let plannedCompressedBytes = 0;
  let entryCount = 0;
  const archiveCompressedBytes = bytes.byteLength;
  const entries = unzipSync(bytes, {
    filter(file) {
      assertSafeXlsxPath(file.name);
      entryCount++;
      if (entryCount > MAX_XLSX_ENTRIES) {
        throw new Error(`XLSX security error: entry count exceeds limit (${MAX_XLSX_ENTRIES})`);
      }
      if (file.originalSize > maxUncompressedBytes) {
        throw new Error('XLSX security error: entry decompressed size exceeds limit');
      }
      plannedBytes += file.originalSize;
      plannedCompressedBytes += file.size;
      if (plannedBytes > maxUncompressedBytes) {
        throw new Error('XLSX security error: decompressed workbook exceeds size limit');
      }
      if (
        file.originalSize >= RATIO_CHECK_MIN_BYTES &&
        file.size > 0 &&
        file.originalSize / file.size > MAX_XLSX_RATIO
      ) {
        throw new Error('XLSX security error: suspicious decompression ratio (ZIP bomb protection)');
      }
      if (
        plannedBytes >= RATIO_CHECK_MIN_BYTES &&
        ((plannedCompressedBytes > 0 && plannedBytes / plannedCompressedBytes > MAX_XLSX_RATIO) ||
          (archiveCompressedBytes > 0 && plannedBytes / archiveCompressedBytes > MAX_XLSX_RATIO))
      ) {
        throw new Error('XLSX security error: suspicious archive decompression ratio (ZIP bomb protection)');
      }
      return true;
    },
  });
  let total = 0;
  for (const [k, v] of Object.entries(entries)) {
    assertSafeXlsxPath(k);
    total += v.byteLength;
    if (total > maxUncompressedBytes) {
      throw new Error('XLSX security error: decompressed workbook exceeds size limit');
    }
  }
  if (
    total >= RATIO_CHECK_MIN_BYTES &&
    archiveCompressedBytes > 0 &&
    total / archiveCompressedBytes > MAX_XLSX_RATIO
  ) {
    throw new Error('XLSX security error: suspicious archive decompression ratio (ZIP bomb protection)');
  }
  return entries;
}

function normalizeZipPath(baseDir: string, target: string): string {
  const raw = target.replace(/\\/g, '/');
  const rawParts = raw.startsWith('/')
    ? raw.replace(/^\/+/, '').split('/')
    : raw.startsWith('xl/')
      ? raw.split('/')
      : (baseDir ? `${baseDir}/${raw}` : raw).split('/');
  const resolved: string[] = [];
  for (const seg of rawParts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  return resolved.join('/');
}

function extractSharedStringText(si: XmlElement): string {
  const rChildren = findChildren(si, 'r');
  if (rChildren.length > 0) {
    return rChildren
      .map((r) => {
        const t = findChild(r, 't');
        return t ? getAllText(t) : '';
      })
      .join('');
  }
  const tChild = findChild(si, 't');
  if (tChild) return getAllText(tChild);
  return getAllText(si);
}

const MAX_WORKSHEET_XML_DEPTH = 128;

/**
 * The files inside a workbook, found by name. Excel treats these names without regard to letter
 * case, and other programs write `xl/SharedStrings.xml` or `xl/Worksheets/Sheet1.xml`: a name is
 * looked up as written first, then with its case ignored.
 */
interface XlsxParts {
  get(path: string): Uint8Array | undefined;
  names: string[];
}

function indexXlsxParts(entries: Record<string, Uint8Array>): XlsxParts {
  const exact = new Map<string, Uint8Array>();
  const lower = new Map<string, Uint8Array>();
  for (const [name, bytes] of Object.entries(entries)) {
    exact.set(name, bytes);
    const key = name.toLowerCase();
    if (!lower.has(key)) lower.set(key, bytes);
  }
  return {
    get: (path) => exact.get(path) ?? lower.get(path.toLowerCase()),
    names: [...exact.keys()],
  };
}

const SHARED_STRINGS_PATH = 'xl/sharedStrings.xml';

interface XlsxWorkbookLayout {
  sheetDefs: Array<{ name: string; path: string }>;
  /** The shared-strings file the workbook's relationships name, else the usual place. */
  sharedStringsPath: string;
}

function resolveWorkbookLayout(parts: XlsxParts): XlsxWorkbookLayout {
  // Parse workbook relationships (rId -> worksheet target path)
  const relMap = new Map<string, string>();
  let sharedStringsPath = SHARED_STRINGS_PATH;
  const relBytes = parts.get('xl/_rels/workbook.xml.rels');
  if (relBytes) {
    const relRoot = parseXml(strFromU8(relBytes));
    for (const rel of findChildren(relRoot, 'Relationship')) {
      if (!rel.attrs.Target) continue;
      const target = normalizeZipPath('xl', rel.attrs.Target);
      if (rel.attrs.Id) relMap.set(rel.attrs.Id, target);
      if (/\/sharedStrings$/i.test(rel.attrs.Type ?? '') && rel.attrs.TargetMode !== 'External' && parts.get(target)) {
        sharedStringsPath = target;
      }
    }
  }

  // Parse workbook.xml for sheet names & order
  const sheetDefs: Array<{ name: string; path: string }> = [];
  const workbookBytes = parts.get('xl/workbook.xml');
  if (workbookBytes) {
    const wbRoot = parseXml(strFromU8(workbookBytes));
    const sheetsEl = findChild(wbRoot, 'sheets');
    if (sheetsEl) {
      let idx = 1;
      for (const sh of findChildren(sheetsEl, 'sheet')) {
        const name = sh.attrs.name || `Sheet${idx}`;
        const rId = sh.attrs['r:id'] ?? sh.attrs.id ?? '';
        const target = relMap.get(rId) ?? `xl/worksheets/sheet${idx}.xml`;
        sheetDefs.push({ name, path: target });
        idx++;
      }
    }
  } else {
    // Fallback: scan xl/worksheets/sheet*.xml
    const wsPaths = parts.names
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
      .sort();
    wsPaths.forEach((path, i) => sheetDefs.push({ name: `Sheet${i + 1}`, path }));
  }
  return { sheetDefs, sharedStringsPath };
}

function shouldSkipSheet(
  name: string,
  index: number,
  options: ReadXlsxOptions,
): boolean {
  if (options.sheetFilter && !options.sheetFilter(name, index)) {
    return true;
  }
  if (options.skipSheets && options.skipSheets.length > 0) {
    const lower = name.trim().toLowerCase();
    for (const rule of options.skipSheets) {
      if (typeof rule === 'string') {
        if (lower === rule.trim().toLowerCase()) return true;
      } else if (rule.test(name)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Fast, streaming, XXE-safe OOXML `<sheetData>` cell extractor.
 * Avoids allocating full DOM `XmlElement` trees for hundreds of thousands of
 * worksheet cells (e.g., high-frequency Agilent Seahorse Raw sensor sheets)
 * while preserving strict XXE/DOCTYPE blocking, nesting-depth caps, and
 * sparse-cell materialization bounds protection.
 */
function parseWorksheetSheetData(
  wsXml: string,
  sharedStrings: readonly string[],
  sheetName: string,
  maxRows?: number,
  /** Told the share of this worksheet's text read so far (0 to 1), once in a few thousand rows. */
  onPosition?: (fraction: number) => void,
): { rows: XlsxCellValue[][]; formulasWithoutResult?: XlsxFormulasWithoutResult } {
  assertXmlSafe(wsXml);

  const src = wsXml.charCodeAt(0) === 0xfeff ? wsXml.slice(1) : wsXml;
  const len = src.length;
  let pos = 0;
  let depth = 0;

  const rowMap = new Map<number, Map<number, XlsxCellValue>>();
  let maxRow = -1;
  let maxCol = -1;

  let inSheetData = false;
  let sheetDataDepth = -1;
  let inRow = false;
  let rowDepth = -1;
  let currentRowIdx = -1;
  let implicitRow = 0;
  let implicitCol = 0;
  let rowTags = 0;

  let inCell = false;
  let cellDepth = -1;
  let cellRow = 0;
  let cellCol = 0;
  let cellType = 'n';
  let cellValueBuf = '';
  let hasValueTag = false;
  let hasFormulaTag = false;
  let formulaCount = 0;
  const formulaCells: XlsxCellPosition[] = [];
  let inInlineStr = false;
  let inlineStrDepth = -1;
  let inRPh = false;
  let rPhDepth = -1;
  let capturingText = false;
  let captureDepth = -1;

  const recordCell = (r: number, c: number, value: XlsxCellValue): void => {
    if (r < 0 || c < 0) return;
    if (r > maxRow) maxRow = r;
    if (c > maxCol) maxCol = c;
    const projectedCells = (maxRow + 1) * (maxCol + 1);
    if (projectedCells > MAX_XLSX_MATERIALIZED_CELLS) {
      throw new Error(
        `XLSX security error: worksheet "${sheetName}" bounds (${maxRow + 1}x${maxCol + 1} = ${projectedCells} cells) exceed safe materialization limit (${MAX_XLSX_MATERIALIZED_CELLS})`,
      );
    }
    let colMap = rowMap.get(r);
    if (!colMap) {
      colMap = new Map();
      rowMap.set(r, colMap);
    }
    colMap.set(c, value);
  };

  const resolveCellValue = (): XlsxCellValue => {
    if (cellType === 's') {
      const idx = hasValueTag ? Number.parseInt(cellValueBuf.trim(), 10) : Number.NaN;
      return Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length
        ? sharedStrings[idx]
        : '';
    }
    if (cellType === 'inlineStr') {
      return cellValueBuf;
    }
    if (cellType === 'str' || cellType === 'e') {
      return hasValueTag ? cellValueBuf : '';
    }
    if (cellType === 'b') {
      return hasValueTag ? cellValueBuf.trim() === '1' : false;
    }
    const raw = hasValueTag ? cellValueBuf.trim() : '';
    if (raw === '') return null;
    const num = Number(raw);
    return Number.isFinite(num) ? num : raw;
  };

  /**
   * A formula whose result was never stored: no `<v>` at all, or an empty one. An empty `<v>` in a
   * text cell (`t="str"`) is a stored result, the empty text Excel writes for `=""`.
   */
  const noteFormulaWithoutResult = (r: number, c: number): void => {
    if (!hasFormulaTag || cellType === 'inlineStr' || r < 0 || c < 0) return;
    if (hasValueTag && (cellType === 'str' || cellValueBuf.trim() !== '')) return;
    formulaCount++;
    if (formulaCells.length < MAX_XLSX_FORMULA_CELLS_LISTED) formulaCells.push({ row: r, col: c });
  };

  while (pos < len) {
    const lt = src.indexOf('<', pos);
    if (lt === -1) break;

    if (capturingText && lt > pos) {
      const rawChunk = src.slice(pos, lt);
      cellValueBuf += rawChunk.includes('&') ? decodeXmlEntities(rawChunk) : rawChunk;
    }

    // Comment <!-- ... -->
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      if (end === -1) throw new Error('Malformed XML: unterminated comment');
      pos = end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      if (end === -1) throw new Error('Malformed XML: unterminated CDATA');
      if (capturingText) {
        cellValueBuf += src.slice(lt + 9, end);
      }
      pos = end + 3;
      continue;
    }

    // Processing instruction <? ... ?>
    if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2);
      if (end === -1) throw new Error('Malformed XML: unterminated processing instruction');
      pos = end + 2;
      continue;
    }

    // Find closing `>` respecting quotes
    let gt = lt + 1;
    let inQuote: '"' | "'" | null = null;
    while (gt < len) {
      const ch = src[gt];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      }
      gt++;
    }
    if (gt >= len) {
      throw new Error('Malformed XML: unterminated tag');
    }

    const inner = src.slice(lt + 1, gt).trim();
    pos = gt + 1;
    if (!inner) continue;

    // Closing tag </tag>
    if (inner.charCodeAt(0) === 47) {
      if (capturingText && depth === captureDepth) {
        capturingText = false;
        captureDepth = -1;
      }
      if (inRPh && depth === rPhDepth) {
        inRPh = false;
        rPhDepth = -1;
      }
      if (inInlineStr && depth === inlineStrDepth) {
        inInlineStr = false;
        inlineStrDepth = -1;
      }
      if (inCell && depth === cellDepth) {
        recordCell(cellRow, cellCol, resolveCellValue());
        noteFormulaWithoutResult(cellRow, cellCol);
        inCell = false;
        cellDepth = -1;
      }
      if (inRow && depth === rowDepth) {
        inRow = false;
        rowDepth = -1;
      }
      if (inSheetData && depth === sheetDataDepth) {
        inSheetData = false;
        sheetDataDepth = -1;
        break;
      }
      if (depth > 0) depth--;
      continue;
    }

    const selfClosing = inner.charCodeAt(inner.length - 1) === 47;
    const body = selfClosing ? inner.slice(0, -1).trim() : inner;
    let spaceIdx = -1;
    for (let k = 0; k < body.length; k++) {
      if (body.charCodeAt(k) <= 32) {
        spaceIdx = k;
        break;
      }
    }
    const rawTag = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
    const colonIdx = rawTag.indexOf(':');
    const localTag = colonIdx >= 0 ? rawTag.slice(colonIdx + 1) : rawTag;
    const attrStr = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1);

    const elemDepth = depth + 1;
    if (!selfClosing) {
      if (elemDepth > MAX_WORKSHEET_XML_DEPTH) {
        throw new Error(`XML security error: exceeded maximum nesting depth (${MAX_WORKSHEET_XML_DEPTH})`);
      }
      depth = elemDepth;
    }

    if (!inSheetData) {
      if (localTag === 'sheetData' && !selfClosing) {
        inSheetData = true;
        sheetDataDepth = elemDepth;
      }
      continue;
    }

    if (!inRow) {
      if (localTag === 'row') {
        if (onPosition && ++rowTags % PROGRESS_EVERY_ROWS === 0) onPosition(pos / len);
        const attrs = attrStr ? parseXmlAttrs(attrStr) : {};
        const rowIdx = attrs.r ? Number.parseInt(attrs.r, 10) - 1 : implicitRow;
        implicitRow = rowIdx + 1;
        if (maxRows !== undefined && rowIdx >= maxRows) {
          break;
        }
        currentRowIdx = rowIdx;
        implicitCol = 0;
        if (!selfClosing && rowIdx >= 0) {
          inRow = true;
          rowDepth = elemDepth;
        }
      }
      continue;
    }

    if (!inCell) {
      if (localTag === 'c') {
        const attrs = attrStr ? parseXmlAttrs(attrStr) : {};
        const parsedRef = attrs.r ? parseCellReference(attrs.r) : null;
        cellRow = parsedRef ? parsedRef.row : currentRowIdx;
        cellCol = parsedRef ? parsedRef.col : implicitCol;
        implicitCol = cellCol + 1;
        cellType = attrs.t ?? 'n';
        cellValueBuf = '';
        hasValueTag = false;
        hasFormulaTag = false;
        inInlineStr = false;
        inlineStrDepth = -1;
        inRPh = false;
        rPhDepth = -1;
        capturingText = false;
        captureDepth = -1;

        if (maxRows !== undefined && cellRow >= maxRows) {
          if (!selfClosing) {
            // Still consume until matching </c> without recording
            inCell = false;
          }
          continue;
        }

        if (selfClosing) {
          recordCell(cellRow, cellCol, resolveCellValue());
        } else {
          inCell = true;
          cellDepth = elemDepth;
        }
      }
      continue;
    }

    // Inside <c ...> ... </c>
    if (localTag === 'f' && elemDepth === cellDepth + 1) {
      hasFormulaTag = true;
    } else if (localTag === 'v' && !inInlineStr) {
      hasValueTag = true;
      if (!selfClosing) {
        capturingText = true;
        captureDepth = elemDepth;
      }
    } else if (localTag === 'is' && cellType === 'inlineStr' && !selfClosing) {
      inInlineStr = true;
      inlineStrDepth = elemDepth;
    } else if (localTag === 'rPh' && inInlineStr && !selfClosing) {
      inRPh = true;
      rPhDepth = elemDepth;
    } else if (localTag === 't' && inInlineStr && !inRPh && !selfClosing) {
      capturingText = true;
      captureDepth = elemDepth;
    }
  }

  const rows: XlsxCellValue[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const colMap = rowMap.get(r);
    const rowArr = new Array<XlsxCellValue>(maxCol + 1).fill(null);
    if (colMap) {
      for (const [c, v] of colMap.entries()) {
        rowArr[c] = v;
      }
    }
    rows.push(rowArr);
  }
  return formulaCount > 0 ? { rows, formulasWithoutResult: { count: formulaCount, cells: formulaCells } } : { rows };
}

/**
 * The note about a sheet's formula cells that hold no stored result, or null when it has none.
 * With `reads`, only the cells it accepts count (the ones an import takes its data from); cells
 * past the listed ones cannot be placed, so they always count.
 */
export function formulasWithoutResultNote(
  sheet: XlsxSheet,
  reads?: (cell: XlsxCellPosition) => boolean,
): string | null {
  const info = sheet.formulasWithoutResult;
  if (!info || !(info.count > 0)) return null;
  const listed = reads ? info.cells.filter(reads) : info.cells;
  const count = listed.length + Math.max(0, info.count - info.cells.length);
  if (count === 0) return null;
  const names = listed.slice(0, FORMULA_CELLS_NAMED).map((cell) => `${colIndexToLetters(cell.col)}${cell.row + 1}`);
  if (count > names.length && names.length > 0) names.push('…');
  const where = names.length > 0 ? ` (${names.join(', ')})` : '';
  const what =
    count === 1
      ? `1 formula cell in "${sheet.name}" has no stored result and was read as blank`
      : `${count} formula cells in "${sheet.name}" have no stored result and were read as blank`;
  return `${what}${where}. Open the workbook in Excel, save it, and import again.`;
}

/**
 * Quickly read only the sheet names of an `.xlsx` workbook without parsing any worksheet XML.
 */
export function readXlsxSheetNames(
  bytes: Uint8Array,
  options: { maxUncompressedBytes?: number } = {},
): string[] {
  const parts = indexXlsxParts(safeUnzipXlsx(bytes, options.maxUncompressedBytes));
  return resolveWorkbookLayout(parts).sheetDefs.map((d) => d.name);
}

/**
 * Read a multi-sheet OOXML `.xlsx` `Uint8Array` into raw `XlsxWorkbook` sheets.
 * Preserves all strings verbatim without date mangling.
 * Supports selective sheet reading (`sheetFilter`, `skipSheets`) and `maxRows` for fast detection.
 */
export function readXlsxWorkbook(
  bytes: Uint8Array,
  options: ReadXlsxOptions = {},
): XlsxWorkbook {
  const parts = indexXlsxParts(safeUnzipXlsx(bytes, options.maxUncompressedBytes));

  // 1. Resolve sheet names & paths first so we can skip parsing sharedStrings if 0 sheets match
  const { sheetDefs, sharedStringsPath } = resolveWorkbookLayout(parts);
  const selectedDefs = sheetDefs.filter((def, idx) => !shouldSkipSheet(def.name, idx, options));

  if (selectedDefs.length === 0) {
    return { sheets: [] };
  }

  // Progress goes by the size of each worksheet's text: reading that text is where the time goes.
  const report = options.onProgress;
  const present = selectedDefs.filter((def) => parts.get(def.path));
  const totalBytes = report ? present.reduce((n, def) => n + (parts.get(def.path)?.byteLength ?? 0), 0) : 0;
  let doneBytes = 0;
  report?.({ stage: 'unpacked', sheetCount: present.length, fraction: 0 });

  // 2. Parse optional sharedStrings.xml
  const sharedStrings: string[] = [];
  const sharedStringsBytes = parts.get(sharedStringsPath) ?? parts.get(SHARED_STRINGS_PATH);
  if (sharedStringsBytes) {
    const sstRoot = parseXml(strFromU8(sharedStringsBytes));
    for (const si of findChildren(sstRoot, 'si')) {
      sharedStrings.push(extractSharedStringText(si));
    }
  }

  // 3. Stream-parse each selected worksheet `<sheetData>` cleanly without building huge DOM trees
  const sheets: XlsxSheet[] = [];
  for (const def of present) {
    const rawSheet = parts.get(def.path);
    if (!rawSheet) continue;
    const sheetIndex = sheets.length;
    const sheetBytes = rawSheet.byteLength;
    /** `within`: the share of this worksheet read so far. */
    const sheetProgress = report
      ? (within: number) =>
          report({
            stage: 'sheet',
            sheetName: def.name,
            sheetIndex,
            sheetCount: present.length,
            fraction: totalBytes > 0 ? Math.min(1, (doneBytes + within * sheetBytes) / totalBytes) : 1,
          })
      : undefined;
    sheetProgress?.(0);
    const parsed = parseWorksheetSheetData(
      strFromU8(rawSheet),
      sharedStrings,
      def.name,
      options.maxRows,
      sheetProgress,
    );
    sheets.push({ name: def.name, ...parsed });
    sheetProgress?.(1);
    doneBytes += sheetBytes;
  }

  return { sheets };
}

function sanitizeSheetName(name: string, index: number, used: Set<string>): string {
  // Excel rules: max 31 chars, forbidden chars \ / ? * [ ] :, no leading/trailing apostrophe
  let clean = name
    .replace(/[\\/?*[\]:]/g, '_')
    .trim()
    .replace(/^'+|'+$/g, '')
    .trim();
  if (!clean) clean = `Sheet${index + 1}`;
  clean = clean.slice(0, 31).replace(/^'+|'+$/g, '').trim() || `Sheet${index + 1}`;
  if (!used.has(clean.toLowerCase())) {
    used.add(clean.toLowerCase());
    return clean;
  }
  let counter = index + 1;
  while (true) {
    const suffix = `_${counter}`;
    const base = clean.slice(0, 31 - suffix.length).replace(/^'+|'+$/g, '') || 'Sheet';
    const dedup = `${base}${suffix}`;
    if (!used.has(dedup.toLowerCase())) {
      used.add(dedup.toLowerCase());
      return dedup;
    }
    counter++;
  }
}

/**
 * Write a multi-sheet `XlsxWorkbook` to a standards-compliant OOXML `.xlsx` `Uint8Array`.
 * All strings are explicitly encoded in `xl/sharedStrings.xml` (`t="s"`) to prevent
 * Excel from auto-converting gene symbols like `SEPT7` or `MARCH1` into dates.
 */
export function writeXlsxWorkbook(workbook: XlsxWorkbook): Uint8Array {
  const sheets = workbook.sheets.length > 0 ? workbook.sheets : [{ name: 'Sheet1', rows: [] }];
  const sharedStrings: string[] = [];
  const ssIndex = new Map<string, number>();

  const internString = (s: string): number => {
    const existing = ssIndex.get(s);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(s);
    ssIndex.set(s, idx);
    return idx;
  };

  const files: Zippable = {};
  const usedNames = new Set<string>();
  const sheetEntries: Array<{ name: string; sheetId: number; rId: string; file: string }> = [];

  for (let si = 0; si < sheets.length; si++) {
    const sh = sheets[si];
    const safeName = sanitizeSheetName(sh.name, si, usedNames);
    const sheetNum = si + 1;
    const file = `worksheets/sheet${sheetNum}.xml`;
    sheetEntries.push({ name: safeName, sheetId: sheetNum, rId: `rId${sheetNum}`, file });

    const rowXmlParts: string[] = [];
    for (let r = 0; r < sh.rows.length; r++) {
      const row = sh.rows[r];
      const cellsXml: string[] = [];
      for (let c = 0; c < row.length; c++) {
        const val = row[c];
        if (val === null || val === undefined || val === '') continue;
        const ref = `${colIndexToLetters(c)}${r + 1}`;
        if (typeof val === 'number') {
          if (Number.isFinite(val)) {
            cellsXml.push(`<c r="${ref}"><v>${val}</v></c>`);
          }
        } else if (typeof val === 'boolean') {
          cellsXml.push(`<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`);
        } else {
          const idx = internString(String(val));
          cellsXml.push(`<c r="${ref}" t="s"><v>${idx}</v></c>`);
        }
      }
      if (cellsXml.length > 0) {
        rowXmlParts.push(`<row r="${r + 1}">${cellsXml.join('')}</row>`);
      }
    }

    const wsXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      '<sheetData>',
      ...rowXmlParts,
      '</sheetData>',
      '</worksheet>',
    ].join('');

    files[`xl/${file}`] = strToU8(wsXml);
  }

  // xl/sharedStrings.xml
  const sstItems = sharedStrings
    .map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`)
    .join('');
  files['xl/sharedStrings.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">` +
      sstItems +
      '</sst>',
  );

  // xl/styles.xml (minimal valid stylesheet)
  files['xl/styles.xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="1"><font><sz val="11"/><name val="Arial"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
      '</styleSheet>',
  );

  // xl/workbook.xml
  const wbSheetsXml = sheetEntries
    .map(
      (s) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${s.sheetId}" r:id="${s.rId}"/>`,
    )
    .join('');
  files['xl/workbook.xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      `<sheets>${wbSheetsXml}</sheets>` +
      '</workbook>',
  );

  // xl/_rels/workbook.xml.rels
  const wbRels = [
    ...sheetEntries.map(
      (s) =>
        `<Relationship Id="${s.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${s.file}"/>`,
    ),
    `<Relationship Id="rIdSharedStrings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`,
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ].join('');
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels}</Relationships>`,
  );

  // _rels/.rels
  files['_rels/.rels'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>',
  );

  // [Content_Types].xml
  const sheetOverrides = sheetEntries
    .map(
      (s) =>
        `<Override PartName="/xl/${s.file}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('');
  files['[Content_Types].xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheetOverrides +
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>',
  );

  return zipSync(files, { level: 6 });
}

/** Convert a `DataTable` into a clean `XlsxSheet` preserving all string identifiers verbatim. */
export function dataTableToXlsxSheet(source: DataTable): XlsxSheet {
  // Names are written without the `_{…}` notation of small characters.
  const table = plainTextDeep(source);
  const rows: XlsxCellValue[][] = [];
  switch (table.kind) {
    case 'xy': {
      const header: XlsxCellValue[] = [table.xTitle ?? 'X'];
      for (const s of table.series) {
        if (s.subcolumns.length <= 1) header.push(s.name);
        else s.subcolumns.forEach((_, idx) => header.push(`${s.name} (${idx + 1})`));
      }
      rows.push(header);
      const nRows = maxOfAll(table.xValues.length, table.series.flatMap((s) => s.subcolumns.map((sc) => sc.length)));
      for (let r = 0; r < nRows; r++) {
        const row: XlsxCellValue[] = [table.xValues[r] ?? null];
        for (const s of table.series) {
          for (const sc of s.subcolumns) row.push(sc[r] ?? null);
        }
        rows.push(row);
      }
      break;
    }
    case 'column': {
      rows.push(table.columns.map((c) => c.name));
      const nRows = maxOfAll(0, table.columns.map((c) => c.values.length));
      for (let r = 0; r < nRows; r++) {
        rows.push(table.columns.map((c) => c.values[r] ?? null));
      }
      break;
    }
    case 'grouped': {
      const header: XlsxCellValue[] = [table.rowFactorName ?? 'Row'];
      for (const g of table.groups) {
        g.subcolumns.forEach((_, idx) => header.push(`${g.name} (${idx + 1})`));
      }
      rows.push(header);
      for (let r = 0; r < table.rowLabels.length; r++) {
        const row: XlsxCellValue[] = [table.rowLabels[r]];
        for (const g of table.groups) {
          for (const sc of g.subcolumns) row.push(sc[r] ?? null);
        }
        rows.push(row);
      }
      break;
    }
    case 'nested': {
      const header: XlsxCellValue[] = [];
      let maxRows = 0;
      for (const g of table.groups) {
        for (const rep of g.replicates) {
          header.push(`${g.name} — ${rep.name}`);
          if (rep.values.length > maxRows) maxRows = rep.values.length;
        }
      }
      rows.push(header);
      for (let r = 0; r < maxRows; r++) {
        const row: XlsxCellValue[] = [];
        for (const g of table.groups) {
          for (const rep of g.replicates) row.push(rep.values[r] ?? null);
        }
        rows.push(row);
      }
      break;
    }
    case 'contingency': {
      rows.push([table.rowFactorName ?? 'Row', ...table.columns.map((c) => c.name)]);
      for (let r = 0; r < table.rowLabels.length; r++) {
        rows.push([table.rowLabels[r], ...table.columns.map((c) => c.counts[r] ?? null)]);
      }
      break;
    }
    case 'survival': {
      const header: XlsxCellValue[] = [];
      let maxRows = 0;
      for (const arm of table.arms) {
        header.push(`${arm.name} Time`, `${arm.name} Event`);
        maxRows = Math.max(maxRows, arm.times.length, arm.status.length);
      }
      rows.push(header);
      for (let r = 0; r < maxRows; r++) {
        const row: XlsxCellValue[] = [];
        for (const arm of table.arms) row.push(arm.times[r] ?? null, arm.status[r] ?? null);
        rows.push(row);
      }
      break;
    }
    case 'parts_of_whole': {
      rows.push(['Category', table.valueTitle ?? 'Value']);
      for (const sl of table.slices) rows.push([sl.label, sl.value]);
      break;
    }
    case 'multiple_variables': {
      rows.push(table.columns.map((c) => c.name));
      const nRows = maxOfAll(0, table.columns.map((c) => c.values.length));
      for (let r = 0; r < nRows; r++) {
        rows.push(table.columns.map((c) => c.values[r] ?? null));
      }
      break;
    }
  }
  return { name: table.name, rows };
}

/** Export every `DataTable` in a `SigCurveWorkspace` into a multi-sheet `.xlsx` archive. */
export function exportWorkspaceToXlsx(workspace: SigCurveWorkspace): Uint8Array {
  return writeXlsxWorkbook({
    sheets: workspace.tables.map((t) => dataTableToXlsxSheet(t)),
  });
}

/** Import an `.xlsx` file into a `SigCurveWorkspace`, preserving all string columns/headers verbatim. */
export function importXlsxToWorkspace(
  bytes: Uint8Array,
  options: { tableKind?: TableKind; workspaceName?: string; now?: string } = {},
): SigCurveWorkspace {
  const wb = readXlsxWorkbook(bytes);
  const now = options.now ?? new Date().toISOString();
  const ws = createEmptyWorkspace({
    id: 'ws-xlsx-import',
    name: options.workspaceName ?? (wb.sheets[0]?.name || 'Excel Import'),
    now,
  });

  for (let si = 0; si < wb.sheets.length; si++) {
    const sheet = wb.sheets[si];
    if (sheet.rows.length === 0) continue;
    const headerRow = sheet.rows[0].map((v, i) => (v !== null && String(v).trim() !== '' ? String(v) : `Col ${i + 1}`));
    const dataRows = sheet.rows.slice(1);
    const nCols = headerRow.length;

    // Inspect each column to see if numeric or string/gene IDs
    const colIsNumeric = Array.from({ length: nCols }, (_, c) => {
      let numCount = 0;
      let nonEmpty = 0;
      for (const r of dataRows) {
        const v = r[c];
        if (v === null || v === undefined || v === '') continue;
        nonEmpty++;
        if (typeof v === 'number' && Number.isFinite(v)) numCount++;
      }
      return nonEmpty > 0 && numCount === nonEmpty;
    });

    const hasStringDataCol = colIsNumeric.some((isNum) => !isNum);
    const targetKind: TableKind =
      options.tableKind ?? (hasStringDataCol ? 'multiple_variables' : 'column');

    if (targetKind === 'xy' && nCols >= 2) {
      const xy: XYTable = {
        id: `xlsx-tbl-${si + 1}`,
        name: sheet.name,
        kind: 'xy',
        xTitle: headerRow[0],
        xFormat: 'numbers',
        xValues: dataRows.map((r) => (typeof r[0] === 'number' ? r[0] : null)),
        subcolumnFormat: 'replicates',
        subcolumnCount: 1,
        series: headerRow.slice(1).map((h, idx) => ({
          id: `ser-${idx}`,
          name: h,
          subcolumns: [dataRows.map((r) => (typeof r[idx + 1] === 'number' ? (r[idx + 1] as number) : null))],
        })),
        exclusions: [],
      };
      ws.tables.push(xy);
    } else if (targetKind === 'multiple_variables') {
      const mv: MultipleVariablesTable = {
        id: `xlsx-tbl-${si + 1}`,
        name: sheet.name,
        kind: 'multiple_variables',
        columns: headerRow.map((h, c) => ({
          id: `var-${c}`,
          name: h,
          kind: colIsNumeric[c] ? 'numeric' : 'categorical',
          values: dataRows.map((r) => {
            const v = r[c];
            if (v === null || v === undefined) return null;
            if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
            return v;
          }),
        })),
        exclusions: [],
      };
      ws.tables.push(mv);
    } else {
      const colTable: ColumnTable = {
        id: `xlsx-tbl-${si + 1}`,
        name: sheet.name,
        kind: 'column',
        columns: headerRow.map((h, c) => ({
          id: `col-${c}`,
          name: h,
          values: dataRows.map((r) => (typeof r[c] === 'number' ? (r[c] as number) : null)),
        })),
        exclusions: [],
      };
      ws.tables.push(colTable);
    }
  }

  // This import returns the project only, so what was read as blank is said in its change log.
  const notes = wb.sheets
    .filter((sheet) => sheet.rows.length > 0)
    .map((sheet) => formulasWithoutResultNote(sheet))
    .filter((note): note is string => note !== null);
  ws.provenance.push({
    id: 'prov-import-xlsx',
    timestamp: now,
    actor: 'importer',
    action: 'import_xlsx',
    summary:
      `Imported ${ws.tables.length} sheet(s) from OOXML .xlsx (strings preserved verbatim)` +
      (notes.length > 0 ? `. ${notes.join(' ')}` : ''),
    ...(notes.length > 0 ? { details: { warnings: notes } } : {}),
  });
  return ws;
}

/**
 * What `importXlsxToWorkspace` had to say about the workbook it read (formula cells without a
 * stored result, read as blank), for a caller that shows import notes.
 */
export function xlsxImportWarnings(ws: SigCurveWorkspace): string[] {
  const warnings = ws.provenance.find((entry) => entry.id === 'prov-import-xlsx')?.details?.warnings;
  return Array.isArray(warnings) ? warnings.filter((w): w is string => typeof w === 'string') : [];
}
