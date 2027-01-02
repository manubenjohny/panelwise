import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  countActiveExclusions,
  evaluateExpression,
  getActiveExclusion,
  type CellExclusion,
  type CellRef,
  type DataTable,
  type SubcolumnFormat,
  type SurvivalEventStatus,
  maxOfAll,
} from '@sigcurve/stat-core';
import { downloadWorkspaceExport } from '../store/importers';
import { useStudio } from '../store/workspaceStore';
import { summaryTableFromReplicates, tableHasValues } from '../store/formatChange';
import {
  clipboardText,
  isStockSubcolumnName,
  jumpAlong,
  leadingTitleRows,
  mergeSpans,
  rememberTableCopy,
  renameColumnIn,
  sharedName,
  spansCount,
  spansHave,
  spansList,
  spansWithin,
  spansWithout,
  titleRowsOfOwnCopy,
  type Span,
} from '../store/tableClipboard';
import { FormatChangeDialog } from './modals/FormatChangeDialog';
import { RichLabel } from './TextScriptBar';
import { copyToClipboard, Icon } from './UI';

const ROW_HEIGHT = 26;
const DEFAULT_COL_WIDTH = 98;
const ROW_TITLE_COL_WIDTH = 144;
const ROW_OVERSCAN = 8;
const COL_OVERSCAN = 2;

const EXCLUSION_PRESETS = [
  'Pipetting error',
  'Instrument OVRFLW',
  'ROUT outlier',
] as const;

const SUBCOLUMN_FORMAT_OPTIONS: ReadonlyArray<{
  id: Exclude<SubcolumnFormat, 'mean_ci_n'>;
  label: string;
  desc: string;
}> = [
  {
    id: 'replicates',
    label: 'Replicates',
    desc: 'Raw side-by-side replicate values (Y1, Y2, Y3…)',
  },
  {
    id: 'mean_sd_n',
    label: 'Mean, SD, N',
    desc: 'Pre-summarized Mean, SD, and sample size N',
  },
  {
    id: 'mean_sem_n',
    label: 'Mean, SEM, N',
    desc: 'Pre-summarized Mean, SEM, and sample size N',
  },
];

function formatSubcolumnFormatPill(fmt: SubcolumnFormat): string {
  switch (fmt) {
    case 'mean_sd_n':
      return 'Mean, SD, N';
    case 'mean_sem_n':
      return 'Mean, SEM, N';
    case 'mean_ci_n':
      return 'Mean, CI, N';
    case 'replicates':
    default:
      return 'Replicates';
  }
}

function defaultSummarySubcolumnLabels(fmt: SubcolumnFormat): string[] | null {
  switch (fmt) {
    case 'mean_sd_n':
      return ['Mean', 'SD', 'N'];
    case 'mean_sem_n':
      return ['Mean', 'SEM', 'N'];
    case 'mean_ci_n':
      return ['Mean', 'Lo', 'Hi'];
    default:
      return null;
  }
}

const SR_ONLY_STYLE = {
  position: 'absolute' as const,
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden' as const,
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap' as const,
  border: 0,
};

function formatTableKindPill(kind: DataTable['kind']): string {
  switch (kind) {
    case 'xy':
      return 'XY';
    case 'column':
      return 'Column';
    case 'grouped':
      return 'Grouped';
    case 'nested':
      return 'Nested';
    case 'contingency':
      return 'Contingency';
    case 'survival':
      return 'Survival';
    case 'parts_of_whole':
      return 'Parts';
    case 'multiple_variables':
      return 'Multi-Var';
  }
}

export interface GridColumnDescriptor {
  key: string;
  groupId: string;
  groupTitle: string;
  subTitle: string;
  columnId: string;
  subcolumnIndex: number;
  width: number;
  isText: boolean;
  isRowTitle?: boolean;
  isStatus?: boolean;
  excludable: boolean;
  /** XY / Grouped: index of the data set (A = 0) this column belongs to; -1 for X / row titles. */
  setIndex?: number;
  /** First subcolumn of a data set: draws the heavy divider Prism uses between data sets. */
  setStart?: boolean;
  /** Data-set letter prefix for the subcolumn label, e.g. "A:" in "A:Y1". */
  subPrefix?: string;
  /** Banner text above the title, e.g. "Group A" or "X". */
  banner?: string;
  /** A spare, not-yet-created data set shown to the right of the data; typing in it creates it. */
  spare?: boolean;
}

export interface GridGroupSpan {
  key: string;
  groupId: string;
  title: string;
  span: number;
  editable: boolean;
  banner?: string;
  setIndex?: number;
  spare?: boolean;
}

/** Prism-style data-set letters: A … Z, then AA, AB, … */
export function dataSetLetter(index: number): string {
  let n = index;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** Replicate labels read as Prism's "Y1, Y2, …" (older tables stored "Rep 1, Rep 2"). */
function replicateLabel(stored: string | undefined, sc: number): string {
  const raw = stored?.trim();
  if (!raw) return `Y${sc + 1}`;
  const m = /^rep(?:licate)?\s*(\d+)$/i.exec(raw);
  return m ? `Y${m[1]}` : raw;
}

export function buildGridColumns(table: DataTable): {
  groups: GridGroupSpan[];
  columns: GridColumnDescriptor[];
  rowCount: number;
  /** True when the header has Prism's three rows: data-set banner, title, subcolumn. */
  hasSetBanner: boolean;
} {
  const groups: GridGroupSpan[] = [];
  const columns: GridColumnDescriptor[] = [];
  let rowCount = 0;
  let hasSetBanner = false;

  switch (table.kind) {
    case 'xy': {
      rowCount = maxOfAll(table.xValues.length, table.series.flatMap((s) => s.subcolumns.map((sc) => sc.length)), 1);
      const xTitle = table.xTitle ? (table.xUnits ? `${table.xTitle} (${table.xUnits})` : table.xTitle) : 'X';
      groups.push({ key: 'grp-x', groupId: '__x__', title: xTitle, span: 1, editable: true, banner: 'X', setIndex: -1 });
      columns.push({
        key: 'col-__x__-0',
        groupId: '__x__',
        groupTitle: xTitle,
        subTitle: table.xFormat === 'numbers' ? 'X' : table.xFormat,
        columnId: '__x__',
        subcolumnIndex: 0,
        width: DEFAULT_COL_WIDTH,
        isText: false,
        excludable: true,
        setIndex: -1,
        banner: 'X',
      });
      const subDefaultLabels = defaultSummarySubcolumnLabels(table.subcolumnFormat);
      const isSummary = table.subcolumnFormat !== 'replicates';
      table.series.forEach((s, si) => {
        const letter = dataSetLetter(si);
        const banner = `Group ${letter}`;
        const scCount = isSummary ? 3 : Math.max(1, s.subcolumns.length);
        groups.push({ key: `grp-${s.id}`, groupId: s.id, title: s.name, span: scCount, editable: true, banner, setIndex: si });
        for (let sc = 0; sc < scCount; sc++) {
          columns.push({
            key: `col-${s.id}-${sc}`,
            groupId: s.id,
            groupTitle: s.name,
            subTitle: isSummary
              ? (subDefaultLabels?.[sc] ?? `Y${sc + 1}`)
              : replicateLabel(s.subcolumnLabels?.[sc], sc),
            columnId: s.id,
            subcolumnIndex: sc,
            width: DEFAULT_COL_WIDTH,
            isText: false,
            excludable: true,
            setIndex: si,
            setStart: sc === 0,
            subPrefix: `${letter}:`,
            banner,
          });
        }
      });
      hasSetBanner = true;
      break;
    }

    case 'column': {
      rowCount = maxOfAll(table.columns.map((c) => c.values.length), 1);
      for (const c of table.columns) {
        groups.push({ key: `grp-${c.id}`, groupId: c.id, title: c.name, span: 1, editable: true });
        columns.push({
          key: `col-${c.id}-0`,
          groupId: c.id,
          groupTitle: c.name,
          subTitle: table.yUnits ? `${table.yUnits}` : 'Value',
          columnId: c.id,
          subcolumnIndex: 0,
          width: DEFAULT_COL_WIDTH,
          isText: false,
          excludable: true,
        });
      }
      break;
    }

    case 'grouped': {
      rowCount = maxOfAll(table.rowLabels.length, table.groups.flatMap((g) => g.subcolumns.map((sc) => sc.length)), 1);
      groups.push({
        key: 'grp-row-labels',
        groupId: '__row_label__',
        title: table.rowFactorName ?? 'Row Factor',
        span: 1,
        editable: true,
        banner: 'Row titles',
        setIndex: -1,
      });
      columns.push({
        key: 'col-__row_label__',
        groupId: '__row_label__',
        groupTitle: table.rowFactorName ?? 'Row Factor',
        subTitle: 'Label',
        columnId: '__row_label__',
        subcolumnIndex: 0,
        width: ROW_TITLE_COL_WIDTH,
        isText: true,
        isRowTitle: true,
        excludable: false,
        setIndex: -1,
        banner: 'Row titles',
      });
      const groupedSummaryLabels = defaultSummarySubcolumnLabels(table.subcolumnFormat);
      const groupedIsSummary = table.subcolumnFormat !== 'replicates';
      table.groups.forEach((g, gi) => {
        const letter = dataSetLetter(gi);
        const banner = `Group ${letter}`;
        const scCount = groupedIsSummary ? 3 : Math.max(1, g.subcolumns.length);
        groups.push({ key: `grp-${g.id}`, groupId: g.id, title: g.name, span: scCount, editable: true, banner, setIndex: gi });
        for (let sc = 0; sc < scCount; sc++) {
          columns.push({
            key: `col-${g.id}-${sc}`,
            groupId: g.id,
            groupTitle: g.name,
            subTitle: groupedIsSummary
              ? (groupedSummaryLabels?.[sc] ?? `Y${sc + 1}`)
              : replicateLabel(g.subcolumnLabels?.[sc], sc),
            columnId: g.id,
            subcolumnIndex: sc,
            width: DEFAULT_COL_WIDTH,
            isText: false,
            excludable: true,
            setIndex: gi,
            setStart: sc === 0,
            subPrefix: `${letter}:`,
            banner,
          });
        }
      });
      hasSetBanner = true;
      break;
    }

    case 'nested': {
      rowCount = maxOfAll(table.groups.flatMap((g) => g.replicates.map((r) => r.values.length)), 1);
      for (const g of table.groups) {
        const repCount = Math.max(1, g.replicates.length);
        groups.push({ key: `grp-${g.id}`, groupId: g.id, title: g.name, span: repCount, editable: true });
        for (let r = 0; r < repCount; r++) {
          const rep = g.replicates[r];
          columns.push({
            key: `col-${g.id}-${r}`,
            groupId: g.id,
            groupTitle: g.name,
            subTitle: rep?.name ?? `Bio ${r + 1}`,
            columnId: g.id,
            subcolumnIndex: r,
            width: DEFAULT_COL_WIDTH,
            isText: false,
            excludable: true,
          });
        }
      }
      break;
    }

    case 'contingency': {
      rowCount = maxOfAll(table.rowLabels.length, table.columns.map((c) => c.counts.length), 1);
      groups.push({
        key: 'grp-row',
        groupId: '__row_label__',
        title: table.rowFactorName ?? 'Row',
        span: 1,
        editable: true,
      });
      columns.push({
        key: 'col-__row_label__',
        groupId: '__row_label__',
        groupTitle: table.rowFactorName ?? 'Row',
        subTitle: 'Category',
        columnId: '__row_label__',
        subcolumnIndex: 0,
        width: ROW_TITLE_COL_WIDTH,
        isText: true,
        isRowTitle: true,
        excludable: false,
      });
      for (const c of table.columns) {
        groups.push({ key: `grp-${c.id}`, groupId: c.id, title: c.name, span: 1, editable: true });
        columns.push({
          key: `col-${c.id}-0`,
          groupId: c.id,
          groupTitle: c.name,
          subTitle: 'Count',
          columnId: c.id,
          subcolumnIndex: 0,
          width: DEFAULT_COL_WIDTH,
          isText: false,
          excludable: true,
        });
      }
      break;
    }

    case 'survival': {
      rowCount = maxOfAll(table.arms.map((a) => Math.max(a.times.length, a.status.length)), 1);
      for (const arm of table.arms) {
        groups.push({ key: `grp-${arm.id}`, groupId: arm.id, title: arm.name, span: 2, editable: true });
        columns.push(
          {
            key: `col-${arm.id}-0`,
            groupId: arm.id,
            groupTitle: arm.name,
            subTitle: table.timeUnits ? `Time (${table.timeUnits})` : 'Time',
            columnId: arm.id,
            subcolumnIndex: 0,
            width: DEFAULT_COL_WIDTH,
            isText: false,
            excludable: true,
          },
          {
            key: `col-${arm.id}-1`,
            groupId: arm.id,
            groupTitle: arm.name,
            subTitle: 'Event (1/0)',
            columnId: arm.id,
            subcolumnIndex: 1,
            width: 86,
            isText: false,
            isStatus: true,
            excludable: true,
          },
        );
      }
      break;
    }

    case 'parts_of_whole': {
      rowCount = Math.max(table.slices.length, 1);
      groups.push({ key: 'grp-label', groupId: '__slice_label__', title: 'Slice Label', span: 1, editable: false });
      groups.push({ key: 'grp-val', groupId: 'values', title: table.valueTitle ?? 'Value', span: 1, editable: true });
      columns.push(
        {
          key: 'col-__slice_label__',
          groupId: '__slice_label__',
          groupTitle: 'Slice Label',
          subTitle: 'Category',
          columnId: '__slice_label__',
          subcolumnIndex: 0,
          width: ROW_TITLE_COL_WIDTH,
          isText: true,
          isRowTitle: true,
          excludable: false,
        },
        {
          key: 'col-values-0',
          groupId: 'values',
          groupTitle: table.valueTitle ?? 'Value',
          subTitle: table.valueUnits ?? 'Value',
          columnId: 'values',
          subcolumnIndex: 0,
          width: DEFAULT_COL_WIDTH,
          isText: false,
          excludable: true,
        },
      );
      break;
    }

    case 'multiple_variables': {
      rowCount = maxOfAll(table.columns.map((c) => c.values.length), 1);
      for (const c of table.columns) {
        groups.push({ key: `grp-${c.id}`, groupId: c.id, title: c.name, span: 1, editable: true });
        columns.push({
          key: `col-${c.id}-0`,
          groupId: c.id,
          groupTitle: c.name,
          subTitle: c.units ? `${c.kind} (${c.units})` : c.kind,
          columnId: c.id,
          subcolumnIndex: 0,
          width: c.kind === 'id' || c.kind === 'categorical' ? 114 : DEFAULT_COL_WIDTH,
          isText: c.kind !== 'numeric',
          excludable: c.kind === 'numeric',
        });
      }
      break;
    }
  }

  return { groups, columns, rowCount, hasSetBanner };
}

export function getRawCellValue(
  table: DataTable,
  col: GridColumnDescriptor,
  rowIndex: number,
): number | string | null {
  switch (table.kind) {
    case 'xy':
      if (col.columnId === '__x__') return table.xValues[rowIndex] ?? null;
      return table.series.find((s) => s.id === col.columnId)?.subcolumns[col.subcolumnIndex]?.[rowIndex] ?? null;
    case 'column':
      return table.columns.find((c) => c.id === col.columnId)?.values[rowIndex] ?? null;
    case 'grouped':
      if (col.columnId === '__row_label__') return table.rowLabels[rowIndex] ?? '';
      return table.groups.find((g) => g.id === col.columnId)?.subcolumns[col.subcolumnIndex]?.[rowIndex] ?? null;
    case 'nested':
      return table.groups.find((g) => g.id === col.columnId)?.replicates[col.subcolumnIndex]?.values[rowIndex] ?? null;
    case 'contingency':
      if (col.columnId === '__row_label__') return table.rowLabels[rowIndex] ?? '';
      return table.columns.find((c) => c.id === col.columnId)?.counts[rowIndex] ?? null;
    case 'survival': {
      const arm = table.arms.find((a) => a.id === col.columnId);
      if (!arm) return null;
      return col.subcolumnIndex === 0 ? (arm.times[rowIndex] ?? null) : (arm.status[rowIndex] ?? null);
    }
    case 'parts_of_whole':
      if (col.columnId === '__slice_label__') return table.slices[rowIndex]?.label ?? '';
      return table.slices[rowIndex]?.value ?? null;
    case 'multiple_variables':
      return table.columns.find((c) => c.id === col.columnId)?.values[rowIndex] ?? null;
  }
}

function parseFormulaOrNumber(raw: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (trimmed.startsWith('=')) {
    try {
      const val = evaluateExpression(trimmed.slice(1), {});
      if (Number.isFinite(val)) return { ok: true, value: val };
      return { ok: false };
    } catch {
      return { ok: false };
    }
  }
  const normalized = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(trimmed)
    ? trimmed.replace(/,/g, '')
    : trimmed;
  const n = Number(normalized);
  if (Number.isFinite(n)) return { ok: true, value: n };
  return { ok: false };
}

/**
 * RFC 4180-aware clipboard matrix parser:
 * - Preserves quoted numbers like `"1,234.5"` as a single cell
 * - Strips trailing blank clipboard lines so pasting never wipes rows below
 */
export function parseClipboardMatrix(rawText: string): string[][] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const delimiter = normalized.includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Strip trailing completely blank lines (e.g. Excel / browser trailing newline(s))
  while (rows.length > 0 && rows[rows.length - 1].every((cell) => cell.trim() === '')) {
    rows.pop();
  }
  return rows;
}

function expandTableForPasteCols(table: DataTable, neededTotalCols: number, currentRowCount: number): DataTable {
  let next = table;
  let guard = 0;
  while (buildGridColumns(next).columns.length < neededTotalCols && guard < 100) {
    guard++;
    const suffix = `${Date.now().toString(36).slice(-3)}${guard}`;
    switch (next.kind) {
      case 'xy': {
        const xyLen = Math.max(next.xValues.length, currentRowCount);
        next = {
          ...next,
          series: [
            ...next.series,
            {
              id: `series-${suffix}`,
              name: `Group ${dataSetLetter(next.series.length)}`,
              subcolumns: Array.from({ length: Math.max(1, next.subcolumnCount) }, () =>
                Array.from({ length: xyLen }, () => null),
              ),
            },
          ],
        };
        break;
      }
      case 'column':
        next = {
          ...next,
          columns: [
            ...next.columns,
            {
              id: `col-${suffix}`,
              name: `Group ${dataSetLetter(next.columns.length)}`,
              values: Array.from({ length: currentRowCount }, () => null),
            },
          ],
        };
        break;
      case 'grouped': {
        const grpLen = Math.max(next.rowLabels.length, currentRowCount);
        next = {
          ...next,
          groups: [
            ...next.groups,
            {
              id: `grp-${suffix}`,
              name: `Group ${dataSetLetter(next.groups.length)}`,
              subcolumns: Array.from({ length: Math.max(1, next.subcolumnCount) }, () =>
                Array.from({ length: grpLen }, () => null),
              ),
            },
          ],
        };
        break;
      }
      case 'nested':
        next = {
          ...next,
          groups: [
            ...next.groups,
            {
              id: `ng-${suffix}`,
              name: `Condition ${next.groups.length + 1}`,
              replicates: [
                { id: `rep-${suffix}-1`, name: 'Donor 1', batchId: 'Donor 1', values: Array(currentRowCount).fill(null) },
                { id: `rep-${suffix}-2`, name: 'Donor 2', batchId: 'Donor 2', values: Array(currentRowCount).fill(null) },
              ],
            },
          ],
        };
        break;
      case 'contingency':
        next = {
          ...next,
          columns: [
            ...next.columns,
            { id: `c-${suffix}`, name: `Outcome ${next.columns.length + 1}`, counts: Array(currentRowCount).fill(null) },
          ],
        };
        break;
      case 'survival':
        next = {
          ...next,
          arms: [
            ...next.arms,
            {
              id: `arm-${suffix}`,
              name: `Arm ${next.arms.length + 1}`,
              times: Array(currentRowCount).fill(null),
              status: Array(currentRowCount).fill(null),
            },
          ],
        };
        break;
      case 'multiple_variables':
        next = {
          ...next,
          columns: [
            ...next.columns,
            {
              id: `mv-${suffix}`,
              name: `Var ${next.columns.length + 1}`,
              kind: 'numeric',
              values: Array(currentRowCount).fill(null),
            },
          ],
        };
        break;
      case 'parts_of_whole':
        return next;
    }
  }
  return next;
}

/**
 * Arrays made while one paste, fill or clear writes many cells. Such an array belongs to the
 * table being built and to nothing else yet, so the next cell is written into it instead of
 * into one more copy of the whole column: a large block costs its cells, not cells × rows.
 */
let bulkArrays: WeakSet<object> | null = null;

function bulkCellWrites<T>(write: () => T): T {
  if (bulkArrays) return write();
  bulkArrays = new WeakSet();
  try {
    return write();
  } finally {
    bulkArrays = null;
  }
}

function setRawCellValue(
  table: DataTable,
  col: GridColumnDescriptor,
  rowIndex: number,
  rawStr: string,
): { table: DataTable; parseError: boolean } {
  const padNull = <T,>(arr: T[], idx: number, fill: T): T[] => {
    const next = bulkArrays?.has(arr) ? arr : [...arr];
    bulkArrays?.add(next);
    while (next.length <= idx) next.push(fill);
    return next;
  };

  if (col.isText) {
    switch (table.kind) {
      case 'grouped': {
        const nextLabels = padNull(table.rowLabels, rowIndex, '');
        nextLabels[rowIndex] = rawStr;
        return { table: { ...table, rowLabels: nextLabels }, parseError: false };
      }
      case 'contingency': {
        const nextLabels = padNull(table.rowLabels, rowIndex, '');
        nextLabels[rowIndex] = rawStr;
        return { table: { ...table, rowLabels: nextLabels }, parseError: false };
      }
      case 'parts_of_whole': {
        const slices = [...table.slices];
        while (slices.length <= rowIndex) {
          slices.push({ id: `sl-${slices.length + 1}`, label: `Slice ${slices.length + 1}`, value: null });
        }
        slices[rowIndex] = { ...slices[rowIndex], label: rawStr };
        return { table: { ...table, slices }, parseError: false };
      }
      case 'multiple_variables': {
        return {
          table: {
            ...table,
            columns: table.columns.map((c) => {
              if (c.id !== col.columnId) return c;
              const vals = padNull(c.values, rowIndex, null);
              vals[rowIndex] = rawStr === '' ? null : rawStr;
              return { ...c, values: vals };
            }),
          },
          parseError: false,
        };
      }
      default:
        return { table, parseError: false };
    }
  }

  const parsed = parseFormulaOrNumber(rawStr);
  if (!parsed.ok) {
    return { table, parseError: true };
  }
  const numVal = parsed.value;

  switch (table.kind) {
    case 'xy':
      if (col.columnId === '__x__') {
        const nextX = padNull(table.xValues, rowIndex, null);
        nextX[rowIndex] = numVal;
        return { table: { ...table, xValues: nextX }, parseError: false };
      }
      return {
        table: {
          ...table,
          series: table.series.map((s) => {
            if (s.id !== col.columnId) return s;
            const subs = s.subcolumns.map((sc, i) => {
              if (i !== col.subcolumnIndex) return sc;
              const next = padNull(sc, rowIndex, null);
              next[rowIndex] = numVal;
              return next;
            });
            return { ...s, subcolumns: subs };
          }),
        },
        parseError: false,
      };

    case 'column':
      return {
        table: {
          ...table,
          columns: table.columns.map((c) => {
            if (c.id !== col.columnId) return c;
            const vals = padNull(c.values, rowIndex, null);
            vals[rowIndex] = numVal;
            return { ...c, values: vals };
          }),
        },
        parseError: false,
      };

    case 'grouped':
      return {
        table: {
          ...table,
          groups: table.groups.map((g) => {
            if (g.id !== col.columnId) return g;
            const subs = g.subcolumns.map((sc, i) => {
              if (i !== col.subcolumnIndex) return sc;
              const next = padNull(sc, rowIndex, null);
              next[rowIndex] = numVal;
              return next;
            });
            return { ...g, subcolumns: subs };
          }),
        },
        parseError: false,
      };

    case 'nested':
      return {
        table: {
          ...table,
          groups: table.groups.map((g) => {
            if (g.id !== col.columnId) return g;
            const reps = g.replicates.map((r, i) => {
              if (i !== col.subcolumnIndex) return r;
              const vals = padNull(r.values, rowIndex, null);
              vals[rowIndex] = numVal;
              return { ...r, values: vals };
            });
            return { ...g, replicates: reps };
          }),
        },
        parseError: false,
      };

    case 'contingency':
      return {
        table: {
          ...table,
          columns: table.columns.map((c) => {
            if (c.id !== col.columnId) return c;
            const counts = padNull(c.counts, rowIndex, null);
            counts[rowIndex] = numVal !== null ? Math.max(0, Math.round(numVal)) : null;
            return { ...c, counts };
          }),
        },
        parseError: false,
      };

    case 'survival':
      return {
        table: {
          ...table,
          arms: table.arms.map((a) => {
            if (a.id !== col.columnId) return a;
            if (col.subcolumnIndex === 0) {
              const times = padNull(a.times, rowIndex, null);
              times[rowIndex] = numVal;
              return { ...a, times };
            }
            const status = padNull<SurvivalEventStatus>(a.status, rowIndex, null);
            status[rowIndex] = numVal === null ? null : numVal ? 1 : 0;
            return { ...a, status };
          }),
        },
        parseError: false,
      };

    case 'parts_of_whole': {
      const slices = [...table.slices];
      while (slices.length <= rowIndex) {
        slices.push({ id: `sl-${slices.length + 1}`, label: `Slice ${slices.length + 1}`, value: null });
      }
      slices[rowIndex] = { ...slices[rowIndex], value: numVal };
      return { table: { ...table, slices }, parseError: false };
    }

    case 'multiple_variables':
      return {
        table: {
          ...table,
          columns: table.columns.map((c) => {
            if (c.id !== col.columnId) return c;
            const vals = padNull(c.values, rowIndex, null);
            vals[rowIndex] = numVal;
            return { ...c, values: vals };
          }),
        },
        parseError: false,
      };
  }
}

/** Whether the name of this column's subcolumn can be set (the names of replicates). */
function canNameSubcolumn(table: DataTable, col: GridColumnDescriptor): boolean {
  if (col.columnId === '__x__' || col.columnId === '__row_label__') return false;
  if (table.kind === 'nested') return true;
  return (table.kind === 'xy' || table.kind === 'grouped') && table.subcolumnFormat === 'replicates';
}

/** Titles a table shows where none was given: copied along, they must not become a title. */
function isPlaceholderTitle(col: GridColumnDescriptor, title: string): boolean {
  if (col.columnId === '__x__') return title === 'X';
  if (col.columnId === '__row_label__') return title === 'Row Factor' || title === 'Row';
  return false;
}

/**
 * Some rows and columns of the table as rows of text, for the clipboard. With titles, the block
 * is headed by the titles of its columns: one row, or two (data set, then subcolumn) where a data
 * set of the table has several subcolumns.
 */
export function gridCopyBlock(
  table: DataTable,
  columns: readonly GridColumnDescriptor[],
  rows: readonly number[],
  cols: readonly number[],
  withTitles: boolean,
): { lines: string[][]; titleRows: number } {
  const picked = cols.map((c) => columns[c]).filter((c): c is GridColumnDescriptor => Boolean(c));
  const lines: string[][] = [];
  if (withTitles && picked.length > 0) {
    const width = new Map<string, number>();
    for (const c of columns) width.set(c.groupId, (width.get(c.groupId) ?? 0) + 1);
    const twoRows = picked.some((c) => (width.get(c.groupId) ?? 1) > 1);
    // A data set's title stands over its first subcolumn, as in a sheet with merged title cells.
    lines.push(picked.map((c, j) => (twoRows && j > 0 && picked[j - 1]!.groupId === c.groupId ? '' : c.groupTitle)));
    if (twoRows) lines.push(picked.map((c) => c.subTitle));
  }
  const titleRows = lines.length;
  for (const r of rows) {
    lines.push(
      picked.map((c) => {
        const raw = getRawCellValue(table, c, r);
        return raw === null || raw === '' ? '' : String(raw);
      }),
    );
  }
  return { lines, titleRows };
}

/**
 * A pasted block written into the table, its top left cell at `at`. Leading rows of column
 * titles (`titleRows`; told from the values when not given) name the columns instead of filling
 * cells. Titles head a column: pasted lower down, the columns that are there keep their own, and
 * only the data sets the paste adds are named. Data sets are added to the right as needed.
 */
export function pasteBlockIntoTable(
  table: DataTable,
  at: { row: number; col: number },
  matrix: readonly (readonly string[])[],
  opts: { titleRows?: number } = {},
): { table: DataTable; rows: number; cols: number; badCount: number; addedCols: number; titleRows: number; titled: number } {
  const before = buildGridColumns(table);
  const width = matrix.length > 0 ? maxOfAll(matrix.map((r) => r.length)) : 0;
  const holdsNumbers = (offset: number) => {
    const col = before.columns[at.col + offset];
    return col ? !col.isText : true;
  };
  const twoLevels = table.kind === 'xy' || table.kind === 'grouped' || table.kind === 'nested' || table.kind === 'survival';
  const titleRows = Math.max(
    0,
    Math.min(matrix.length, opts.titleRows ?? leadingTitleRows(matrix, holdsNumbers, twoLevels ? 2 : 1)),
  );
  const body = matrix.slice(titleRows);

  let next =
    at.col + width > before.columns.length
      ? expandTableForPasteCols(table, at.col + width, Math.max(before.rowCount, at.row + body.length))
      : table;
  const target = buildGridColumns(next).columns;

  let titled = 0;
  if (titleRows > 0) {
    const known = new Set(before.columns.map((c) => c.groupId));
    const byGroup = new Map<string, { col: GridColumnDescriptor; top: string; sub: string }[]>();
    for (let j = 0; j < width; j++) {
      const col = target[at.col + j];
      if (!col || (at.row > 0 && known.has(col.groupId))) continue;
      const cell = {
        col,
        top: (matrix[0]![j] ?? '').trim(),
        sub: titleRows > 1 ? (matrix[1]![j] ?? '').trim() : '',
      };
      const cells = byGroup.get(col.groupId);
      if (cells) cells.push(cell);
      else byGroup.set(col.groupId, [cell]);
    }
    for (const cells of byGroup.values()) {
      const tops = cells.map((c) => c.top).filter(Boolean);
      // One title row over a data set with several subcolumns: what the names share names the set.
      const title = titleRows > 1 ? (tops[0] ?? '') : sharedName(tops);
      const first = cells[0]!.col;
      if (title && !isPlaceholderTitle(first, title)) {
        const renamed = renameColumnIn(next, { columnId: first.columnId, level: 'group' }, title);
        if (renamed !== next) {
          next = renamed;
          titled++;
        }
      }
      for (const cell of cells) {
        const name = titleRows > 1 ? cell.sub : cell.top === title ? '' : cell.top;
        if (!name || name === cell.col.subTitle || isStockSubcolumnName(name) || !canNameSubcolumn(next, cell.col)) continue;
        next = renameColumnIn(next, { columnId: cell.col.columnId, subcolumnIndex: cell.col.subcolumnIndex, level: 'sub' }, name);
      }
    }
  }

  let badCount = 0;
  next = bulkCellWrites(() => {
    let filled = next;
    for (let rOff = 0; rOff < body.length; rOff++) {
      const row = body[rOff]!;
      for (let cOff = 0; cOff < row.length; cOff++) {
        const col = target[at.col + cOff];
        if (!col) continue;
        const res = setRawCellValue(filled, col, at.row + rOff, row[cOff]!);
        if (res.parseError) badCount++;
        else filled = res.table;
      }
    }
    return filled;
  });
  return {
    table: next,
    rows: body.length,
    cols: width,
    badCount,
    addedCols: Math.max(0, target.length - before.columns.length),
    titleRows,
    titled,
  };
}

interface GridPoint {
  row: number;
  col: number;
}

/** Whole rows or columns picked on the row numbers or the column headers (or all, at the corner). */
interface HeaderPick {
  mode: 'rows' | 'cols' | 'all';
  /** Rows or columns picked before, kept while more are added with Ctrl. */
  kept: Span[];
  /** The range the pick was made with: it holds only while the selection is still this one. */
  at: GridPoint;
  anchor: GridPoint;
}

function clampPopoverPosition(x: number, y: number, width: number, height: number): { left: number; top: number } {
  if (typeof window === 'undefined') return { left: x, top: y };
  const margin = 12;
  const maxLeft = Math.max(margin, window.innerWidth - width - margin);
  const maxTop = Math.max(margin, window.innerHeight - height - margin);
  return {
    left: Math.max(margin, Math.min(x, maxLeft)),
    top: Math.max(margin, Math.min(y, maxTop)),
  };
}

/** Header cell classes for Prism-style data sets: heavy divider at each set, alternating tint. */
function setHeaderClass(
  base: string,
  setIndex: number | undefined,
  setStart: boolean | undefined,
  spare?: boolean,
): string {
  return setHeaderClassCore(base, setIndex, setStart) + (spare ? ' spare' : '');
}

function setHeaderClassCore(base: string, setIndex: number | undefined, setStart: boolean | undefined): string {
  const parts = [base];
  if (setStart) parts.push('set-start');
  if (setIndex !== undefined && setIndex >= 0) parts.push(setIndex % 2 === 0 ? 'set-even' : 'set-odd');
  return parts.join(' ');
}

export function DataGrid({
  table,
  readOnly = false,
  compactSplit = false,
}: {
  table: DataTable;
  readOnly?: boolean;
  compactSplit?: boolean;
}) {
  const s = useStudio();
  const {
    groups: dataGroups,
    columns: dataColumns,
    rowCount: dataRowCount,
    hasSetBanner,
  } = useMemo(() => buildGridColumns(table), [table]);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const excludeInputRef = useRef<HTMLInputElement | null>(null);
  const formulaInputRef = useRef<HTMLInputElement | null>(null);
  const editHandledRef = useRef(false);
  /** Values are typed by touch: Enter goes on in the next row, so that the keyboard of the phone stays open. */
  const typingByTouch = useRef(false);
  /** The selected cell was pressed again with a finger: that opens it, as a double-click does. */
  const pressedAgain = useRef(false);
  const headerEditHandledRef = useRef(false);
  const isDraggingRangeRef = useRef(false);
  /** A drag over the column headers or the row numbers: the rows or columns it began on, and those kept from before. */
  const headerDragRef = useRef<{ axis: 'rows' | 'cols'; from: number; to: number; kept: Span[] } | null>(null);
  const dragPointRef = useRef<{ x: number; y: number } | null>(null);
  const dragTimerRef = useRef<number | null>(null);
  const dragStepRef = useRef<() => void>(() => {});
  /** The cell a pick on the headers made active: the view is not scrolled to it. */
  const noRevealRef = useRef<string | null>(null);
  const editFlashTimerRef = useRef<number | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportSize, setViewportSize] = useState({ width: 960, height: 540 });

  // Prism-style open-ended sheet: spare empty data sets to the right of the data and spare rows
  // below it. They are not part of the table until a value is typed or pasted into them, and
  // there are always more of them, however far the data grows.
  const spareColTarget =
    readOnly || table.kind === 'parts_of_whole'
      ? 0
      : Math.max(4, Math.ceil(viewportSize.width / DEFAULT_COL_WIDTH) + 2);
  const spareRowTarget = readOnly ? 0 : Math.max(10, Math.ceil(viewportSize.height / ROW_HEIGHT) + 4);
  const { groups, columns } = useMemo(() => {
    if (spareColTarget === 0) return { groups: dataGroups, columns: dataColumns };
    const preview = buildGridColumns(
      expandTableForPasteCols(table, dataColumns.length + spareColTarget, dataRowCount),
    );
    const realGroupIds = new Set(dataGroups.map((g) => g.groupId));
    return {
      groups: preview.groups.map((g) =>
        realGroupIds.has(g.groupId) ? g : { ...g, editable: false, spare: true },
      ),
      columns: preview.columns.map((c, i) => (i < dataColumns.length ? c : { ...c, spare: true })),
    };
  }, [table, dataGroups, dataColumns, dataRowCount, spareColTarget]);
  const rowCount = dataRowCount + spareRowTarget;

  const [selected, setSelected] = useState<{ row: number; col: number }>({ row: 0, col: 0 });
  const [selectionAnchor, setSelectionAnchor] = useState<{ row: number; col: number } | null>(null);
  const [headerPick, setHeaderPick] = useState<HeaderPick | null>(null);
  const [editing, setEditing] = useState<{ row: number; col: number; draft: string } | null>(null);
  const [editingHeader, setEditingHeader] = useState<{
    key: string;
    columnId: string;
    subcolumnIndex?: number;
    level: 'group' | 'sub';
    draft: string;
  } | null>(null);
  const [lastEditedCell, setLastEditedCell] = useState<string | null>(null);
  const [parseErrors, setParseErrors] = useState<Record<string, string>>({});
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [moreMenuPos, setMoreMenuPos] = useState<{ left: number; top: number } | null>(null);
  const [subcolMenuPos, setSubcolMenuPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    setSelectionAnchor(null);
    setHeaderPick(null);
    setEditingHeader(null);
  }, [table.id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const endDrag = () => {
      isDraggingRangeRef.current = false;
      headerDragRef.current = null;
      dragPointRef.current = null;
      if (dragTimerRef.current !== null) {
        window.clearInterval(dragTimerRef.current);
        dragTimerRef.current = null;
      }
    };
    // While a range is dragged, the table scrolls when the pointer reaches an edge of it.
    const onMouseMove = (e: globalThis.MouseEvent) => {
      if (!isDraggingRangeRef.current && !headerDragRef.current) return;
      if (e.buttons === 0) {
        endDrag();
        return;
      }
      dragPointRef.current = { x: e.clientX, y: e.clientY };
      if (dragTimerRef.current === null) dragTimerRef.current = window.setInterval(() => dragStepRef.current(), 60);
    };
    window.addEventListener('mouseup', endDrag);
    window.addEventListener('mousemove', onMouseMove);
    return () => {
      window.removeEventListener('mouseup', endDrag);
      window.removeEventListener('mousemove', onMouseMove);
      endDrag();
      if (editFlashTimerRef.current !== null) window.clearTimeout(editFlashTimerRef.current);
    };
  }, []);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: number;
    col: number;
    /** Opened on a row number or a column header: the menu is about whole rows or columns. */
    on?: 'rows' | 'cols';
  } | null>(null);

  const [excludePopover, setExcludePopover] = useState<{
    cellRef: CellRef;
    reason: string;
    currentVal: string;
    coordLabel: string;
    x: number;
    y: number;
  } | null>(null);

  const safeRow = Math.min(selected.row, Math.max(0, rowCount - 1));
  const safeCol = Math.min(selected.col, Math.max(0, columns.length - 1));
  const selectionBounds = useMemo(() => {
    const aRow = selectionAnchor
      ? Math.min(selectionAnchor.row, Math.max(0, rowCount - 1))
      : safeRow;
    const aCol = selectionAnchor
      ? Math.min(selectionAnchor.col, Math.max(0, columns.length - 1))
      : safeCol;
    const minRow = Math.min(aRow, safeRow);
    const maxRow = Math.max(aRow, safeRow);
    const minCol = Math.min(aCol, safeCol);
    const maxCol = Math.max(aCol, safeCol);
    return {
      minRow,
      maxRow,
      minCol,
      maxCol,
      cellCount: (maxRow - minRow + 1) * (maxCol - minCol + 1),
    };
  }, [selectionAnchor, safeRow, safeCol, rowCount, columns.length]);

  // Whole rows or columns were picked on the headers, and the selection is still that one.
  const livePick =
    headerPick &&
    selectionAnchor &&
    headerPick.at.row === selected.row &&
    headerPick.at.col === selected.col &&
    headerPick.anchor.row === selectionAnchor.row &&
    headerPick.anchor.col === selectionAnchor.col
      ? headerPick
      : null;
  /**
   * What is selected: some rows crossed with some columns. A block of cells; or whole columns
   * (all the rows of data) or whole rows (all its columns), of which there can be several apart.
   */
  /** Rows down to the last one that holds a value: a whole column ends there, not at the table's empty rows. */
  const usedRowCount = useMemo(() => {
    for (let r = dataRowCount - 1; r > 0; r--) {
      for (const c of dataColumns) {
        const v = getRawCellValue(table, c, r);
        if (v !== null && v !== '') return r + 1;
      }
    }
    return Math.min(1, dataRowCount);
  }, [table, dataColumns, dataRowCount]);
  const sel = useMemo(() => {
    const allRows: Span[] = [[0, Math.max(0, usedRowCount - 1)]];
    const allCols: Span[] = [[0, Math.max(0, dataColumns.length - 1)]];
    const rectRows: Span[] = [[selectionBounds.minRow, selectionBounds.maxRow]];
    const rectCols: Span[] = [[selectionBounds.minCol, selectionBounds.maxCol]];
    const mode = livePick?.mode ?? 'cells';
    const rows =
      mode === 'cells'
        ? rectRows
        : mode === 'rows'
          ? mergeSpans([...rectRows, ...spansWithin(livePick!.kept, Math.max(0, rowCount - 1))])
          : allRows;
    const cols =
      mode === 'cells'
        ? rectCols
        : mode === 'cols'
          ? mergeSpans([...rectCols, ...spansWithin(livePick!.kept, Math.max(0, columns.length - 1))])
          : allCols;
    return {
      mode,
      rows,
      cols,
      rowCount: spansCount(rows),
      colCount: spansCount(cols),
      cellCount: spansCount(rows) * spansCount(cols),
      top: rows[0]![0],
      left: cols[0]![0],
    };
  }, [livePick, selectionBounds, usedRowCount, dataColumns.length, rowCount, columns.length]);
  /** The selected rows and columns that hold data, without the spare ones beyond it. */
  const selData = useMemo(
    () => ({
      rows: spansWithin(sel.rows, dataRowCount - 1),
      cols: spansWithin(sel.cols, dataColumns.length - 1),
    }),
    [sel, dataRowCount, dataColumns.length],
  );
  /** First and last column of each data set, for a pick on its title. */
  const groupCols = useMemo(() => {
    const spans = new Map<string, [number, number]>();
    columns.forEach((c, i) => {
      const span = spans.get(c.groupId);
      if (span) span[1] = i;
      else spans.set(c.groupId, [i, i]);
    });
    return spans;
  }, [columns]);

  /** Select whole columns (a…b) or whole rows; `kept` are those picked before and still selected. */
  const setHeaderRange = (axis: 'rows' | 'cols', a: number, b: number, kept: Span[]) => {
    // The cell that takes typing stays in its row (or column), so nothing has to scroll.
    const at = axis === 'cols' ? { row: safeRow, col: b } : { row: b, col: safeCol };
    const anchor = axis === 'cols' ? { row: safeRow, col: a } : { row: a, col: safeCol };
    noRevealRef.current = `${at.row}:${at.col}`;
    setSelected(at);
    setSelectionAnchor(anchor);
    setHeaderPick({ mode: axis, kept, at, anchor });
  };

  /** A press on a column header or a row number, over the columns or rows from…to. */
  const startHeaderPick = (
    axis: 'rows' | 'cols',
    from: number,
    to: number,
    ev: { button: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  ) => {
    if (ev.button !== 0 || editingHeader) return;
    setContextMenu(null);
    setMoreMenuPos(null);
    setSubcolMenuPos(null);
    const live = livePick?.mode === axis ? livePick : null;
    const current: Span =
      axis === 'cols'
        ? [selectionBounds.minCol, selectionBounds.maxCol]
        : [selectionBounds.minRow, selectionBounds.maxRow];
    if (ev.shiftKey) {
      // From where the range began to here.
      const a = axis === 'cols' ? (selectionAnchor?.col ?? safeCol) : (selectionAnchor?.row ?? safeRow);
      const kept = live?.kept ?? [];
      setHeaderRange(axis, a, a <= from ? to : from, kept);
      headerDragRef.current = { axis, from: a, to: a, kept };
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      const all = live ? mergeSpans([current, ...live.kept]) : [];
      let inside = live !== null;
      for (let i = from; inside && i <= to; i++) inside = spansHave(all, i);
      if (inside) {
        // Picked already: Ctrl takes it out again.
        let rest: Span[] = all;
        for (let i = from; i <= to; i++) rest = spansWithout(rest, i);
        headerDragRef.current = null;
        if (rest.length === 0) {
          setSelectionAnchor(null);
          setHeaderPick(null);
          return;
        }
        const [first, ...others] = rest;
        setHeaderRange(axis, first![1], first![0], others);
        return;
      }
      setHeaderRange(axis, to, from, all);
      headerDragRef.current = { axis, from, to, kept: all };
      return;
    }
    setHeaderRange(axis, to, from, []);
    headerDragRef.current = { axis, from, to, kept: [] };
  };

  /** The drag over the headers has reached the columns or rows from…to. */
  const dragHeaderTo = (from: number, to: number) => {
    const drag = headerDragRef.current;
    if (!drag) return;
    const lo = Math.min(drag.from, from);
    const hi = Math.max(drag.to, to);
    if (from < drag.from) setHeaderRange(drag.axis, hi, lo, drag.kept);
    else setHeaderRange(drag.axis, lo, hi, drag.kept);
  };

  /** All the data: every row and column that holds some. */
  const pickAll = () => {
    const at = { row: safeRow, col: safeCol };
    const anchor = { row: Math.max(0, dataRowCount - 1), col: Math.max(0, dataColumns.length - 1) };
    noRevealRef.current = `${at.row}:${at.col}`;
    setContextMenu(null);
    setSelected(at);
    setSelectionAnchor(anchor);
    setHeaderPick({ mode: 'all', kept: [], at, anchor });
  };

  // One step of a drag held at an edge of the table: scroll, and take the range to what is there now.
  dragStepRef.current = () => {
    const vp = viewportRef.current;
    const pt = dragPointRef.current;
    const header = headerDragRef.current;
    if (!vp || !pt || (!isDraggingRangeRef.current && !header)) return;
    const box = vp.getBoundingClientRect();
    const headBottom = vp.querySelector('thead')?.getBoundingClientRect().bottom ?? box.top;
    const numbersRight = vp.querySelector('.sc-grid-th-corner')?.getBoundingClientRect().right ?? box.left;
    const right = box.left + vp.clientWidth;
    const bottom = box.top + vp.clientHeight;
    const EDGE = 14;
    const dy = header?.axis === 'cols' ? 0 : pt.y > bottom - EDGE ? ROW_HEIGHT : pt.y < headBottom + 2 ? -ROW_HEIGHT : 0;
    const dx =
      header?.axis === 'rows' ? 0 : pt.x > right - EDGE ? DEFAULT_COL_WIDTH / 2 : pt.x < numbersRight + 2 ? -DEFAULT_COL_WIDTH / 2 : 0;
    if (dx === 0 && dy === 0) return;
    vp.scrollTop += dy;
    vp.scrollLeft += dx;
    const x = Math.max(numbersRight + 4, Math.min(right - EDGE - 2, pt.x));
    const y = Math.max(headBottom + 4, Math.min(bottom - EDGE - 2, pt.y));
    if (header?.axis === 'rows') {
      const r = Number(document.elementFromPoint(box.left + 6, y)?.closest('[data-row]')?.getAttribute('data-row') ?? NaN);
      if (Number.isInteger(r)) dragHeaderTo(r, r);
    } else if (header?.axis === 'cols') {
      const c = Number(document.elementFromPoint(x, headBottom - 6)?.closest('[data-col]')?.getAttribute('data-col') ?? NaN);
      if (Number.isInteger(c)) dragHeaderTo(c, c);
    } else {
      const cell = document.elementFromPoint(x, y)?.closest('td[data-cell]')?.getAttribute('data-cell');
      const [r, c] = cell ? cell.split(':').map(Number) : [];
      if (Number.isInteger(r) && Number.isInteger(c)) {
        setSelectionAnchor((prev) => prev ?? { row: safeRow, col: safeCol });
        setSelected({ row: r!, col: c! });
      }
    }
  };

  const activeColDesc = columns[safeCol];
  const activeRaw = activeColDesc ? getRawCellValue(table, activeColDesc, safeRow) : null;
  const activeCellRef: CellRef | null = activeColDesc?.excludable
    ? { columnId: activeColDesc.columnId, subcolumnIndex: activeColDesc.subcolumnIndex, rowIndex: safeRow }
    : null;
  const activeExclusion: CellExclusion | undefined = activeCellRef
    ? getActiveExclusion(table, activeCellRef)
    : undefined;

  const focusViewport = useCallback(() => {
    viewportRef.current?.focus({ preventScroll: true });
  }, []);

  /** Bring a cell on screen. One far from the rows on screen is not drawn: scroll to where it will be. */
  const revealCell = useCallback((row: number, col: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const cellEl = vp.querySelector<HTMLElement>(`td[data-cell="${row}:${col}"]`);
    if (cellEl && typeof cellEl.scrollIntoView === 'function') {
      cellEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    if (typeof vp.getBoundingClientRect !== 'function') return;
    const head = vp.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    const top = row * ROW_HEIGHT;
    const room = Math.max(ROW_HEIGHT, vp.clientHeight - head);
    if (top < vp.scrollTop) vp.scrollTop = top;
    else if (top + ROW_HEIGHT > vp.scrollTop + room) vp.scrollTop = top + ROW_HEIGHT - room;
    const left = col * DEFAULT_COL_WIDTH;
    if (left < vp.scrollLeft) vp.scrollLeft = left;
    else if (left + 2 * DEFAULT_COL_WIDTH > vp.scrollLeft + vp.clientWidth) vp.scrollLeft = left + 2 * DEFAULT_COL_WIDTH - vp.clientWidth;
  }, []);

  // Keep the cell the keyboard moved to on screen (not one a pick on the headers made active)
  useEffect(() => {
    const skip = noRevealRef.current === `${safeRow}:${safeCol}`;
    noRevealRef.current = null;
    if (!skip) revealCell(safeRow, safeCol);
  }, [safeRow, safeCol, revealCell]);

  // Row virtualization with 8-row overscan per side
  const visibleRowStart = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - ROW_OVERSCAN);
  const visibleRowEnd = Math.min(
    rowCount,
    Math.ceil((scrollTop + viewportSize.height) / ROW_HEIGHT) + ROW_OVERSCAN,
  );
  const topSpacerHeight = visibleRowStart * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (rowCount - visibleRowEnd) * ROW_HEIGHT);

  // Column virtualization for wide matrices (> 24 cols)
  // Spare columns are few and cheap, so only real data decides when to switch to wide-table mode.
  const shouldVirtCols = dataColumns.length > 24;
  const approxColStart = shouldVirtCols
    ? Math.max(0, Math.floor(scrollLeft / DEFAULT_COL_WIDTH) - COL_OVERSCAN)
    : 0;
  const approxColEnd = shouldVirtCols
    ? Math.min(columns.length, Math.ceil((scrollLeft + viewportSize.width) / DEFAULT_COL_WIDTH) + COL_OVERSCAN)
    : columns.length;

  const commitCellEdit = useCallback(
    (row: number, colIdx: number, rawStr: string) => {
      if (readOnly) return;
      const isSpareCol = colIdx >= dataColumns.length;
      // Clearing a spare cell must not create an empty data set or empty rows.
      if ((isSpareCol || row >= dataRowCount) && rawStr.trim() === '') return;
      const baseTable = isSpareCol
        ? expandTableForPasteCols(table, colIdx + 1, Math.max(dataRowCount, row + 1))
        : table;
      const col = isSpareCol ? buildGridColumns(baseTable).columns[colIdx] : columns[colIdx];
      if (!col) return;
      const key = `${row}:${colIdx}`;
      const res = setRawCellValue(baseTable, col, row, rawStr);
      if (res.parseError) {
        setParseErrors((prev) => ({ ...prev, [key]: rawStr }));
        s.notify(`Invalid value "${rawStr}" — enter a number or =formula`);
        return;
      }
      setParseErrors((prev) => {
        if (!(key in prev)) return prev;
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
      setLastEditedCell(key);
      if (typeof window !== 'undefined') {
        if (editFlashTimerRef.current !== null) window.clearTimeout(editFlashTimerRef.current);
        editFlashTimerRef.current = window.setTimeout(() => {
          setLastEditedCell(null);
          editFlashTimerRef.current = null;
        }, 480);
      }
      s.updateTable(
        table.id,
        () => res.table,
        isSpareCol ? `Added data set ${col.groupTitle} (R${row + 1})` : `Edited R${row + 1} · ${col.groupTitle}`,
      );
    },
    [readOnly, columns, dataColumns.length, dataRowCount, table, s],
  );

  const beginEdit = useCallback(
    (row: number, col: number, draft: string) => {
      if (readOnly) return;
      editHandledRef.current = false;
      setEditing({ row, col, draft });
    },
    [readOnly],
  );

  const advanceTab = useCallback(
    (row: number, col: number, reverse: boolean) => {
      if (columns.length === 0 || rowCount === 0) return;
      if (reverse) {
        if (col > 0) {
          setSelected({ row, col: col - 1 });
        } else if (row > 0) {
          setSelected({ row: row - 1, col: columns.length - 1 });
        }
      } else {
        if (col < columns.length - 1) {
          setSelected({ row, col: col + 1 });
        } else if (row < rowCount - 1) {
          setSelected({ row: row + 1, col: 0 });
        }
      }
    },
    [columns.length, rowCount],
  );

  const applyExclusion = useCallback(
    (cellRef: CellRef, reason: string) => {
      const cleaned = reason.trim() || 'Excluded manually';
      s.toggleCellExclusion(table.id, cellRef, cleaned);
      setExcludePopover(null);
      window.requestAnimationFrame(() => focusViewport());
    },
    [s, table.id, focusViewport],
  );

  const openExcludePopoverFor = useCallback(
    (row: number, colIdx: number, anchorX: number, anchorY: number) => {
      const col = columns[colIdx];
      if (!col || !col.excludable || readOnly) return;
      const ref: CellRef = {
        columnId: col.columnId,
        subcolumnIndex: col.subcolumnIndex,
        rowIndex: row,
      };
      const rawVal = getRawCellValue(table, col, row);
      setSelected({ row, col: colIdx });
      setContextMenu(null);
      setMoreMenuPos(null);
      setSubcolMenuPos(null);
      setExcludePopover({
        cellRef: ref,
        reason: '',
        currentVal: rawVal === null || rawVal === '' ? 'empty' : String(rawVal),
        coordLabel: `R${row + 1} · ${col.subTitle}`,
        x: anchorX,
        y: anchorY,
      });
    },
    [columns, readOnly, table],
  );

  const clearSelectedRange = useCallback(
    (quiet = false) => {
      if (readOnly || columns.length === 0 || rowCount === 0) return;
      if (sel.cellCount <= 1) {
        commitCellEdit(safeRow, safeCol, '');
        return;
      }
      let cleared = 0;
      const nextTable = bulkCellWrites(() => {
        let next = table;
        for (const c of spansList(selData.cols)) {
          const col = columns[c];
          if (!col) continue;
          for (const [a, b] of selData.rows) {
            for (let r = a; r <= b; r++) {
              const res = setRawCellValue(next, col, r, '');
              if (res.parseError) continue;
              next = res.table;
              cleared++;
            }
          }
        }
        return next;
      });
      if (cleared === 0) return;
      s.updateTable(table.id, () => nextTable, `Cleared ${cleared} selected cells`);
      if (!quiet) s.notify(`Cleared ${cleared} cells`);
    },
    [readOnly, columns, rowCount, sel.cellCount, selData, safeRow, safeCol, commitCellEdit, table, s],
  );

  /**
   * Copy the selection. Whole columns go with their titles; a block of cells does when asked
   * (`titles`). Returns what was copied, in words, for the note.
   */
  const copySelection = useCallback(
    (titles?: boolean, quiet = false): string | null => {
      if (columns.length === 0 || rowCount === 0) return null;
      // The spare rows and columns beyond the data stay out, unless the selection lies in them.
      const rows = spansList(spansWithin(sel.rows, Math.max(dataRowCount - 1, sel.top)));
      const cols = spansList(spansWithin(sel.cols, Math.max(dataColumns.length - 1, sel.left)));
      const withTitles = titles ?? (sel.mode === 'cols' || sel.mode === 'all');
      const block = gridCopyBlock(table, columns, rows, cols, withTitles);
      const text = clipboardText(block.lines);
      rememberTableCopy(text, block.titleRows);
      void copyToClipboard(text);
      const size = `${rows.length} row${rows.length === 1 ? '' : 's'} × ${cols.length} column${cols.length === 1 ? '' : 's'}`;
      const what =
        block.titleRows > 0
          ? `${size} with ${cols.length === 1 ? 'its title' : 'their titles'}`
          : rows.length * cols.length > 1
            ? size
            : 'cell value';
      if (!quiet) s.notify(`Copied ${what}`);
      return what;
    },
    [columns, rowCount, dataRowCount, dataColumns.length, sel, table, s],
  );

  const cutSelection = useCallback(() => {
    if (readOnly) return;
    const what = copySelection(undefined, true);
    if (what === null) return;
    clearSelectedRange(true);
    s.notify(`Cut ${what}`);
  }, [readOnly, copySelection, clearSelectedRange, s]);

  // Prism-style 1-keystroke Cmd/Ctrl+E non-destructive exclude/restore for single or range selection
  const instantToggleExclusionForSelection = useCallback(() => {
    if (readOnly) return;
    const refs: CellRef[] = [];
    const pickedCols = spansList(sel.cols);
    for (const [a, b] of sel.rows) {
      for (let r = a; r <= b; r++) {
        for (const c of pickedCols) {
          const col = columns[c];
          if (!col || !col.excludable) continue;
          refs.push({ columnId: col.columnId, subcolumnIndex: col.subcolumnIndex, rowIndex: r });
        }
      }
    }
    if (refs.length === 0) return;

    if (refs.length === 1) {
      const ref = refs[0];
      const existing = getActiveExclusion(table, ref);
      s.toggleCellExclusion(
        table.id,
        ref,
        existing ? existing.reason : 'Excluded manually (⌘E)',
      );
      s.notify(
        existing
          ? `Restored R${ref.rowIndex + 1} (⌘E)`
          : `Excluded R${ref.rowIndex + 1} non-destructively (⌘E to restore)`,
      );
      return;
    }

    const anyNotExcluded = refs.some((ref) => !getActiveExclusion(table, ref));
    const now = new Date().toISOString();
    s.updateTable(
      table.id,
      (t) => {
        const nextExclusions = [...t.exclusions];
        for (const ref of refs) {
          const idx = nextExclusions.findIndex(
            (ex) =>
              ex.cellRef.columnId === ref.columnId &&
              ex.cellRef.subcolumnIndex === ref.subcolumnIndex &&
              ex.cellRef.rowIndex === ref.rowIndex,
          );
          if (idx >= 0) {
            nextExclusions[idx] = {
              ...nextExclusions[idx],
              active: anyNotExcluded,
              timestamp: now,
            };
          } else if (anyNotExcluded) {
            nextExclusions.push({
              id: `ex-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
              cellRef: ref,
              active: true,
              source: 'manual',
              reason: 'Excluded manually (⌘E)',
              timestamp: now,
            });
          }
        }
        return { ...t, exclusions: nextExclusions };
      },
      anyNotExcluded
        ? `Excluded ${refs.length} selected cells (⌘E)`
        : `Restored ${refs.length} selected cells (⌘E)`,
    );
    s.notify(
      anyNotExcluded
        ? `Excluded ${refs.length} cells non-destructively (⌘E to restore)`
        : `Restored ${refs.length} cells`,
    );
  }, [readOnly, sel, columns, table, s]);

  const commitHeaderRename = useCallback(() => {
    if (!editingHeader) return;
    const trimmed = editingHeader.draft.trim();
    if (trimmed) {
      s.renameTableColumn(
        table.id,
        {
          columnId: editingHeader.columnId,
          subcolumnIndex: editingHeader.subcolumnIndex,
          level: editingHeader.level,
        },
        trimmed,
      );
    }
    setEditingHeader(null);
  }, [editingHeader, s, table.id]);

  /**
   * Write copied cells into the table. The block goes in at the top left cell of the selection,
   * wherever the selecting ended; rows of column titles at its head name the columns. One copied
   * value fills every selected cell. Data sets are added to the right as the block needs them.
   */
  const pasteCells = useCallback(
    (matrix: string[][], text: string) => {
      if (readOnly || matrix.length === 0) return;
      const single = matrix.length === 1 && matrix[0]!.length === 1;
      if (single && sel.cellCount <= 1) {
        commitCellEdit(safeRow, safeCol, matrix[0]![0]!);
        return;
      }
      if (single) {
        const value = matrix[0]![0]!;
        const fillCols = spansList(sel.cols);
        const lastCol = fillCols[fillCols.length - 1]!;
        const lastRow = sel.rows[sel.rows.length - 1]![1];
        let filled = 0;
        let bad = 0;
        const nextTable = bulkCellWrites(() => {
          let next =
            lastCol >= dataColumns.length
              ? expandTableForPasteCols(table, lastCol + 1, Math.max(dataRowCount, lastRow + 1))
              : table;
          const target = buildGridColumns(next).columns;
          for (const c of fillCols) {
            const col = target[c];
            if (!col) continue;
            for (const [a, b] of sel.rows) {
              for (let r = a; r <= b; r++) {
                const res = setRawCellValue(next, col, r, value);
                if (res.parseError) bad++;
                else {
                  next = res.table;
                  filled++;
                }
              }
            }
          }
          return next;
        });
        if (filled === 0) {
          s.notify(`"${value}" is not a number: nothing was filled`);
          return;
        }
        s.updateTable(table.id, () => nextTable, `Filled ${filled} selected cells with one pasted value`);
        s.notify(`Filled ${filled} cells${bad > 0 ? ` (${bad} take no such value)` : ''}`);
        return;
      }

      const at = { row: sel.top, col: sel.left };
      const res = pasteBlockIntoTable(table, at, matrix, { titleRows: titleRowsOfOwnCopy(text) ?? undefined });
      const size = `${res.rows} row${res.rows === 1 ? '' : 's'} × ${res.cols} column${res.cols === 1 ? '' : 's'}`;
      const notes: string[] = [];
      if (res.titled > 0) notes.push(res.titled === 1 ? 'with its column title' : 'with the column titles');
      else if (res.titleRows > 0) notes.push('the columns here keep their titles (paste at row 1 to replace them)');
      if (res.addedCols > 0) notes.push(`added ${res.addedCols} column${res.addedCols === 1 ? '' : 's'}`);
      if (res.badCount > 0) {
        notes.push(`${res.badCount} cell${res.badCount === 1 ? ' was' : 's were'} not numbers and left out`);
      }
      s.updateTable(
        table.id,
        () => res.table,
        `Pasted ${res.rows}×${res.cols} block from clipboard${res.titled > 0 ? ' with column titles' : ''}${res.addedCols > 0 ? ` (+${res.addedCols} col)` : ''}`,
      );
      s.notify(`Pasted ${size}${notes.length > 0 ? ` · ${notes.join(' · ')}` : ''}`);
      // Show what was pasted, with the typing cell at its top left.
      if (res.rows > 0 && res.cols > 0) {
        setSelected(at);
        setSelectionAnchor(
          res.rows * res.cols > 1 ? { row: at.row + res.rows - 1, col: at.col + res.cols - 1 } : null,
        );
      }
    },
    [readOnly, sel, safeRow, safeCol, table, dataColumns.length, dataRowCount, commitCellEdit, s],
  );

  // Cells copied in a spreadsheet, or in a data table here, pasted with Ctrl+V
  const handlePaste = useCallback(
    (e: ClipboardEvent<HTMLDivElement>) => {
      if (readOnly || editing || editingHeader || excludePopover) return;
      const text = e.clipboardData?.getData('text/plain');
      if (!text) return;
      const matrix = parseClipboardMatrix(text);
      if (matrix.length === 0) return;
      e.preventDefault();
      pasteCells(matrix, text);
    },
    [readOnly, editing, editingHeader, excludePopover, pasteCells],
  );

  /** Paste from the menu. Where the clipboard may not be read, Ctrl+V still works. */
  const pasteFromClipboard = useCallback(async () => {
    if (readOnly) return;
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      s.notify('Press Ctrl+V to paste here');
      return;
    }
    const matrix = parseClipboardMatrix(text);
    if (matrix.length === 0) {
      s.notify('Nothing to paste: copy some cells first');
      return;
    }
    pasteCells(matrix, text);
  }, [readOnly, pasteCells, s]);

  const handleGridKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing || editingHeader || excludePopover) return;

    const mod = e.metaKey || e.ctrlKey;

    // Prism-style Cmd/Ctrl+E -> instant non-destructive exclude/restore
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      e.stopPropagation();
      instantToggleExclusionForSelection();
      return;
    }

    // Cmd/Ctrl+A -> all the data
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
      if (rowCount > 0 && columns.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        pickAll();
      }
      return;
    }

    // Cmd/Ctrl+C -> copy the selection; with Shift, a block of cells goes with its column titles
    if (mod && !e.altKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      e.stopPropagation();
      copySelection(e.shiftKey ? true : undefined);
      return;
    }

    // Cmd/Ctrl+X -> cut
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'x') {
      if (!readOnly) {
        e.preventDefault();
        e.stopPropagation();
        cutSelection();
      }
      return;
    }

    // Shift+Space -> the whole rows of the selection; Ctrl+Space -> its whole columns
    if (e.key === ' ' && (e.shiftKey || mod) && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey && mod) pickAll();
      else if (mod) setHeaderRange('cols', selectionAnchor?.col ?? safeCol, safeCol, []);
      else setHeaderRange('rows', selectionAnchor?.row ?? safeRow, safeRow, []);
      return;
    }

    const moveSelection = (nextRow: number, nextCol: number, extend: boolean) => {
      if (extend) {
        setSelectionAnchor((prev) => prev ?? { row: safeRow, col: safeCol });
      } else {
        setSelectionAnchor(null);
      }
      setSelected({ row: nextRow, col: nextCol });
    };

    const lastDataRow = Math.max(0, dataRowCount - 1);
    const lastDataCol = Math.max(0, dataColumns.length - 1);
    const filledAt = (r: number, c: number) => {
      const col = columns[c];
      const raw = col ? getRawCellValue(table, col, r) : null;
      return raw !== null && raw !== '';
    };

    if (mod && !e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      // To the end of the run of values, as in a spreadsheet; with Shift the range goes along.
      e.preventDefault();
      e.stopPropagation();
      const last = safeRow > lastDataRow ? rowCount - 1 : lastDataRow;
      moveSelection(jumpAlong(safeRow, e.key === 'ArrowDown' ? 1 : -1, last, (r) => filledAt(r, safeCol)), safeCol, e.shiftKey);
    } else if (mod && !e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      e.stopPropagation();
      const last = safeCol > lastDataCol ? columns.length - 1 : lastDataCol;
      moveSelection(safeRow, jumpAlong(safeCol, e.key === 'ArrowRight' ? 1 : -1, last, (c) => filledAt(safeRow, c)), e.shiftKey);
    } else if (mod && !e.altKey && e.key === 'Home') {
      e.preventDefault();
      moveSelection(0, 0, e.shiftKey);
    } else if (mod && !e.altKey && e.key === 'End') {
      e.preventDefault();
      moveSelection(lastDataRow, lastDataCol, e.shiftKey);
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      const page = Math.max(1, Math.floor(viewportSize.height / ROW_HEIGHT) - 3);
      const to = e.key === 'PageDown' ? Math.min(rowCount - 1, safeRow + page) : Math.max(0, safeRow - page);
      moveSelection(to, safeCol, e.shiftKey);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveSelection(Math.min(rowCount - 1, safeRow + 1), safeCol, e.shiftKey);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveSelection(Math.max(0, safeRow - 1), safeCol, e.shiftKey);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      moveSelection(safeRow, Math.min(columns.length - 1, safeCol + 1), e.shiftKey);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moveSelection(safeRow, Math.max(0, safeCol - 1), e.shiftKey);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      setSelectionAnchor(null);
      advanceTab(safeRow, safeCol, e.shiftKey);
    } else if (e.key === 'Home') {
      e.preventDefault();
      moveSelection(safeRow, 0, e.shiftKey);
    } else if (e.key === 'End') {
      e.preventDefault();
      moveSelection(safeRow, Math.max(0, columns.length - 1), e.shiftKey);
    } else if (e.key === 'Enter' || e.key === 'F2') {
      if (!readOnly) {
        e.preventDefault();
        setSelectionAnchor(null);
        revealCell(safeRow, safeCol);
        beginEdit(safeRow, safeCol, activeRaw === null ? '' : String(activeRaw));
      }
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && !readOnly) {
      e.preventDefault();
      clearSelectedRange();
    } else if (e.key === 'Escape') {
      setSelectionAnchor(null);
      setContextMenu(null);
      setMoreMenuPos(null);
      setSubcolMenuPos(null);
    } else if (
      !readOnly &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      e.key.length === 1
    ) {
      // Direct type-to-edit on focused cell (stopPropagation prevents '?' opening HelpGuideModal)
      e.preventDefault();
      e.stopPropagation();
      setSelectionAnchor(null);
      if (e.key === '=') {
        setFormulaOpen(true);
      }
      revealCell(safeRow, safeCol);
      beginEdit(safeRow, safeCol, e.key);
    }
  };

  const addRow = () => {
    if (readOnly) return;
    s.updateTable(
      table.id,
      (t) => {
        switch (t.kind) {
          case 'xy':
            return {
              ...t,
              xValues: [...t.xValues, null],
              series: t.series.map((ser) => ({
                ...ser,
                subcolumns: ser.subcolumns.map((sc) => [...sc, null]),
              })),
            };
          case 'column':
            return { ...t, columns: t.columns.map((c) => ({ ...c, values: [...c.values, null] })) };
          case 'grouped':
            return {
              ...t,
              rowLabels: [...t.rowLabels, `Row ${t.rowLabels.length + 1}`],
              groups: t.groups.map((g) => ({
                ...g,
                subcolumns: g.subcolumns.map((sc) => [...sc, null]),
              })),
            };
          case 'nested':
            return {
              ...t,
              groups: t.groups.map((g) => ({
                ...g,
                replicates: g.replicates.map((r) => ({ ...r, values: [...r.values, null] })),
              })),
            };
          case 'contingency':
            return {
              ...t,
              rowLabels: [...t.rowLabels, `Row ${t.rowLabels.length + 1}`],
              columns: t.columns.map((c) => ({ ...c, counts: [...c.counts, 0] })),
            };
          case 'survival':
            return {
              ...t,
              arms: t.arms.map((a) => ({
                ...a,
                times: [...a.times, null],
                status: [...a.status, null],
              })),
            };
          case 'parts_of_whole':
            return {
              ...t,
              slices: [
                ...t.slices,
                { id: `sl-${Date.now().toString(36)}`, label: `Slice ${t.slices.length + 1}`, value: 0 },
              ],
            };
          case 'multiple_variables':
            return {
              ...t,
              columns: t.columns.map((c) => ({ ...c, values: [...c.values, null] })),
            };
        }
      },
      'Appended empty row',
    );
  };

  const addGroupOrColumn = () => {
    if (readOnly) return;
    const suffix = Date.now().toString(36).slice(-3);
    s.updateTable(
      table.id,
      (t) => {
        switch (t.kind) {
          case 'xy':
            return {
              ...t,
              series: [
                ...t.series,
                {
                  id: `series-${suffix}`,
                  name: `Group ${dataSetLetter(t.series.length)}`,
                  subcolumns: Array.from({ length: t.subcolumnCount }, () =>
                    Array.from({ length: t.xValues.length }, () => null),
                  ),
                },
              ],
            };
          case 'column':
            return {
              ...t,
              columns: [
                ...t.columns,
                {
                  id: `col-${suffix}`,
                  name: `Group ${dataSetLetter(t.columns.length)}`,
                  values: Array.from({ length: rowCount }, () => null),
                },
              ],
            };
          case 'grouped':
            return {
              ...t,
              groups: [
                ...t.groups,
                {
                  id: `grp-${suffix}`,
                  name: `Group ${dataSetLetter(t.groups.length)}`,
                  subcolumns: Array.from({ length: t.subcolumnCount }, () =>
                    Array.from({ length: t.rowLabels.length }, () => null),
                  ),
                },
              ],
            };
          case 'nested':
            return {
              ...t,
              groups: [
                ...t.groups,
                {
                  id: `ng-${suffix}`,
                  name: `Condition ${t.groups.length + 1}`,
                  replicates: [
                    { id: `rep-${suffix}-1`, name: 'Donor 1', batchId: 'Donor 1', values: Array(rowCount).fill(null) },
                    { id: `rep-${suffix}-2`, name: 'Donor 2', batchId: 'Donor 2', values: Array(rowCount).fill(null) },
                  ],
                },
              ],
            };
          case 'contingency':
            return {
              ...t,
              columns: [
                ...t.columns,
                { id: `c-${suffix}`, name: `Outcome ${t.columns.length + 1}`, counts: Array(rowCount).fill(0) },
              ],
            };
          case 'survival':
            return {
              ...t,
              arms: [
                ...t.arms,
                {
                  id: `arm-${suffix}`,
                  name: `Arm ${t.arms.length + 1}`,
                  times: Array(rowCount).fill(null),
                  status: Array(rowCount).fill(null),
                },
              ],
            };
          case 'multiple_variables':
            return {
              ...t,
              columns: [
                ...t.columns,
                {
                  id: `mv-${suffix}`,
                  name: `Var ${t.columns.length + 1}`,
                  kind: 'numeric',
                  values: Array(rowCount).fill(null),
                },
              ],
            };
          default:
            return t;
        }
      },
      'Added column/group',
    );
  };

  const supportsSubcolumnFormat = table.kind === 'xy' || table.kind === 'grouped';
  const supportsReplicateSubcols =
    (table.kind === 'xy' && table.subcolumnFormat === 'replicates') ||
    (table.kind === 'grouped' && table.subcolumnFormat === 'replicates') ||
    table.kind === 'nested';

  const currentReplicateCount = useMemo(() => {
    if (table.kind === 'xy') return Math.max(1, table.series[0]?.subcolumns.length ?? table.subcolumnCount);
    if (table.kind === 'grouped') return Math.max(1, table.groups[0]?.subcolumns.length ?? table.subcolumnCount);
    if (table.kind === 'nested') return maxOfAll(1, table.groups.map((g) => g.replicates.length));
    return 1;
  }, [table]);

  const addSubcolumnReplicate = () => {
    if (readOnly || !supportsReplicateSubcols) return;
    s.updateTable(
      table.id,
      (t) => {
        if (t.kind === 'xy' && t.subcolumnFormat === 'replicates') {
          const nextCount = maxOfAll(1, t.series.map((ser) => ser.subcolumns.length)) + 1;
          return {
            ...t,
            subcolumnCount: nextCount,
            series: t.series.map((ser) => {
              const subs = [...ser.subcolumns, Array.from({ length: Math.max(t.xValues.length, 1) }, () => null)];
              const labels = Array.from(
                { length: subs.length },
                (_, idx) => ser.subcolumnLabels?.[idx] ?? `Rep ${idx + 1}`,
              );
              return { ...ser, subcolumns: subs, subcolumnLabels: labels };
            }),
          };
        }
        if (t.kind === 'grouped' && t.subcolumnFormat === 'replicates') {
          const nextCount = maxOfAll(1, t.groups.map((g) => g.subcolumns.length)) + 1;
          return {
            ...t,
            subcolumnCount: nextCount,
            groups: t.groups.map((g) => {
              const subs = [...g.subcolumns, Array.from({ length: Math.max(t.rowLabels.length, 1) }, () => null)];
              const labels = Array.from(
                { length: subs.length },
                (_, idx) => g.subcolumnLabels?.[idx] ?? `Rep ${idx + 1}`,
              );
              return { ...g, subcolumns: subs, subcolumnLabels: labels };
            }),
          };
        }
        if (t.kind === 'nested') {
          const suffix = Date.now().toString(36).slice(-3);
          return {
            ...t,
            groups: t.groups.map((g) => {
              const nextIdx = g.replicates.length + 1;
              const label = `${t.bioReplicateLabel || 'Donor'} ${nextIdx}`;
              return {
                ...g,
                replicates: [
                  ...g.replicates,
                  {
                    id: `rep-${g.id}-${suffix}-${nextIdx}`,
                    name: label,
                    batchId: label,
                    values: Array.from({ length: rowCount }, () => null),
                  },
                ],
              };
            }),
          };
        }
        return t;
      },
      'Added replicate subcolumn',
    );
    s.notify(table.kind === 'nested' ? 'Added biological replicate / donor' : 'Added replicate subcolumn');
  };

  const removeSubcolumnReplicate = () => {
    if (readOnly || !supportsReplicateSubcols || currentReplicateCount <= 1) return;
    s.updateTable(
      table.id,
      (t) => {
        if (t.kind === 'xy' && t.subcolumnFormat === 'replicates') {
          const curMax = maxOfAll(1, t.series.map((ser) => ser.subcolumns.length));
          if (curMax <= 1) return t;
          const removedIdx = curMax - 1;
          return {
            ...t,
            subcolumnCount: removedIdx,
            series: t.series.map((ser) => {
              if (ser.subcolumns.length <= 1) return ser;
              const subs = ser.subcolumns.slice(0, -1);
              return {
                ...ser,
                subcolumns: subs,
                subcolumnLabels: ser.subcolumnLabels?.slice(0, subs.length),
              };
            }),
            exclusions: t.exclusions.filter((ex) => ex.cellRef.subcolumnIndex < removedIdx),
          };
        }
        if (t.kind === 'grouped' && t.subcolumnFormat === 'replicates') {
          const curMax = maxOfAll(1, t.groups.map((g) => g.subcolumns.length));
          if (curMax <= 1) return t;
          const removedIdx = curMax - 1;
          return {
            ...t,
            subcolumnCount: removedIdx,
            groups: t.groups.map((g) => {
              if (g.subcolumns.length <= 1) return g;
              const subs = g.subcolumns.slice(0, -1);
              return {
                ...g,
                subcolumns: subs,
                subcolumnLabels: g.subcolumnLabels?.slice(0, subs.length),
              };
            }),
            exclusions: t.exclusions.filter((ex) => ex.cellRef.subcolumnIndex < removedIdx),
          };
        }
        if (t.kind === 'nested') {
          const curMax = maxOfAll(1, t.groups.map((g) => g.replicates.length));
          if (curMax <= 1) return t;
          const removedIdx = curMax - 1;
          return {
            ...t,
            groups: t.groups.map((g) =>
              g.replicates.length > 1 ? { ...g, replicates: g.replicates.slice(0, -1) } : g,
            ),
            exclusions: t.exclusions.filter((ex) => ex.cellRef.subcolumnIndex < removedIdx),
          };
        }
        return t;
      },
      'Removed replicate subcolumn',
    );
    s.notify(table.kind === 'nested' ? 'Removed last donor subcolumn' : 'Removed last replicate subcolumn');
  };

  const deleteRow = (rowIdx: number) => {
    if (readOnly || rowIdx >= dataRowCount) return;
    if (dataRowCount <= 1) {
      s.notify('Table must keep at least 1 row');
      return;
    }
    const spliceAt = <T,>(arr: T[]): T[] =>
      rowIdx < arr.length ? [...arr.slice(0, rowIdx), ...arr.slice(rowIdx + 1)] : arr;
    const remapExclusions = (exclusions: CellExclusion[]): CellExclusion[] =>
      exclusions
        .filter((ex) => ex.cellRef.rowIndex !== rowIdx)
        .map((ex) =>
          ex.cellRef.rowIndex > rowIdx
            ? { ...ex, cellRef: { ...ex.cellRef, rowIndex: ex.cellRef.rowIndex - 1 } }
            : ex,
        );

    s.updateTable(
      table.id,
      (t) => {
        const nextEx = remapExclusions(t.exclusions);
        switch (t.kind) {
          case 'xy':
            return {
              ...t,
              xValues: spliceAt(t.xValues),
              series: t.series.map((ser) => ({
                ...ser,
                subcolumns: ser.subcolumns.map(spliceAt),
              })),
              exclusions: nextEx,
            };
          case 'column':
            return {
              ...t,
              columns: t.columns.map((c) => ({ ...c, values: spliceAt(c.values) })),
              exclusions: nextEx,
            };
          case 'grouped':
            return {
              ...t,
              rowLabels: spliceAt(t.rowLabels),
              groups: t.groups.map((g) => ({
                ...g,
                subcolumns: g.subcolumns.map(spliceAt),
              })),
              exclusions: nextEx,
            };
          case 'nested':
            return {
              ...t,
              groups: t.groups.map((g) => ({
                ...g,
                replicates: g.replicates.map((r) => ({ ...r, values: spliceAt(r.values) })),
              })),
              exclusions: nextEx,
            };
          case 'contingency':
            return {
              ...t,
              rowLabels: spliceAt(t.rowLabels),
              columns: t.columns.map((c) => ({ ...c, counts: spliceAt(c.counts) })),
              exclusions: nextEx,
            };
          case 'survival':
            return {
              ...t,
              arms: t.arms.map((a) => ({
                ...a,
                times: spliceAt(a.times),
                status: spliceAt(a.status),
              })),
              exclusions: nextEx,
            };
          case 'parts_of_whole':
            return {
              ...t,
              slices: spliceAt(t.slices),
              exclusions: nextEx,
            };
          case 'multiple_variables':
            return {
              ...t,
              columns: t.columns.map((c) => ({ ...c, values: spliceAt(c.values) })),
              exclusions: nextEx,
            };
        }
      },
      `Deleted row R${rowIdx + 1}`,
    );
    setSelected((prev) => ({ row: Math.max(0, Math.min(prev.row, dataRowCount - 2)), col: prev.col }));
    setSelectionAnchor(null);
    s.notify(`Deleted row R${rowIdx + 1}`);
  };

  const canDeleteColumnId = (columnId: string): boolean => {
    if (columns.some((c) => c.columnId === columnId && c.spare)) return false;
    if (
      columnId === '__x__' ||
      columnId === '__row_label__' ||
      columnId === '__slice_label__' ||
      columnId === 'values'
    ) {
      return false;
    }
    switch (table.kind) {
      case 'xy':
        return table.series.length > 1;
      case 'column':
        return table.columns.length > 1;
      case 'grouped':
        return table.groups.length > 1;
      case 'nested':
        return table.groups.length > 1;
      case 'contingency':
        return table.columns.length > 1;
      case 'survival':
        return table.arms.length > 1;
      case 'multiple_variables':
        return table.columns.length > 1;
      case 'parts_of_whole':
        return false;
    }
  };

  const deleteGroupOrColumn = (columnId: string, label?: string) => {
    if (readOnly || !canDeleteColumnId(columnId)) {
      s.notify('Table must keep at least 1 data column/group');
      return;
    }
    s.updateTable(
      table.id,
      (t) => {
        const nextEx = t.exclusions.filter((ex) => ex.cellRef.columnId !== columnId);
        switch (t.kind) {
          case 'xy':
            return { ...t, series: t.series.filter((ser) => ser.id !== columnId), exclusions: nextEx };
          case 'column':
            return { ...t, columns: t.columns.filter((c) => c.id !== columnId), exclusions: nextEx };
          case 'grouped':
            return { ...t, groups: t.groups.filter((g) => g.id !== columnId), exclusions: nextEx };
          case 'nested':
            return { ...t, groups: t.groups.filter((g) => g.id !== columnId), exclusions: nextEx };
          case 'contingency':
            return { ...t, columns: t.columns.filter((c) => c.id !== columnId), exclusions: nextEx };
          case 'survival':
            return { ...t, arms: t.arms.filter((a) => a.id !== columnId), exclusions: nextEx };
          case 'multiple_variables':
            return { ...t, columns: t.columns.filter((c) => c.id !== columnId), exclusions: nextEx };
          case 'parts_of_whole':
            return t;
        }
      },
      `Deleted column/group "${label ?? columnId}"`,
    );
    setSelectionAnchor(null);
    s.notify(`Deleted "${label ?? columnId}" — ⌘Z to undo`);
  };

  /** A format switch waiting for the user to choose relabel / new table / cancel (FormatChangeDialog). */
  const [pendingFormat, setPendingFormat] = useState<Exclude<SubcolumnFormat, 'mean_ci_n'> | null>(null);

  const applySubcolumnFormat = useCallback(
    (nextFormat: Exclude<SubcolumnFormat, 'mean_ci_n'>) => {
      if (readOnly || (table.kind !== 'xy' && table.kind !== 'grouped')) return;
      const nextLabel = formatSubcolumnFormatPill(nextFormat);
      const summaryLabels = defaultSummarySubcolumnLabels(nextFormat);
      s.updateTable(
        table.id,
        (t) => {
          if (t.kind === 'xy') {
            const targetRows = Math.max(t.xValues.length, 1);
            const nextSeries = t.series.map((ser) => {
              const subs = ser.subcolumns.map((sc) => [...sc]);
              if (nextFormat !== 'replicates') {
                while (subs.length < 3) {
                  subs.push(Array.from({ length: targetRows }, () => null));
                }
              }
              return {
                ...ser,
                subcolumns: subs,
                subcolumnLabels:
                  summaryLabels ??
                  Array.from({ length: Math.max(1, subs.length) }, (_, idx) => `Rep ${idx + 1}`),
              };
            });
            return {
              ...t,
              subcolumnFormat: nextFormat,
              subcolumnCount:
                nextFormat === 'replicates'
                  ? Math.max(1, nextSeries[0]?.subcolumns.length ?? t.subcolumnCount)
                  : 3,
              series: nextSeries,
            };
          }
          if (t.kind === 'grouped') {
            const targetRows = Math.max(t.rowLabels.length, 1);
            const nextGroups = t.groups.map((grp) => {
              const subs = grp.subcolumns.map((sc) => [...sc]);
              if (nextFormat !== 'replicates') {
                while (subs.length < 3) {
                  subs.push(Array.from({ length: targetRows }, () => null));
                }
              }
              return {
                ...grp,
                subcolumns: subs,
                subcolumnLabels:
                  summaryLabels ??
                  Array.from({ length: Math.max(1, subs.length) }, (_, idx) => `Rep ${idx + 1}`),
              };
            });
            return {
              ...t,
              subcolumnFormat: nextFormat,
              subcolumnCount:
                nextFormat === 'replicates'
                  ? Math.max(1, nextGroups[0]?.subcolumns.length ?? t.subcolumnCount)
                  : 3,
              groups: nextGroups,
            };
          }
          return t;
        },
        `Switched Y subcolumn format to ${nextLabel}`,
      );
      setSubcolMenuPos(null);
      setMoreMenuPos(null);
      s.notify(`Subcolumn format set to ${nextLabel}`);
    },
    [readOnly, s, table.id, table.kind],
  );

  /**
   * A format switch keeps the numbers and changes what each column means (replicates 1, 2, 9 would
   * become mean 1, SD 2, N 9), so a table that holds numbers asks first.
   */
  const setSubcolumnFormat = useCallback(
    (nextFormat: Exclude<SubcolumnFormat, 'mean_ci_n'>) => {
      if (readOnly || (table.kind !== 'xy' && table.kind !== 'grouped')) return;
      if (nextFormat === table.subcolumnFormat) {
        setSubcolMenuPos(null);
        setMoreMenuPos(null);
        return;
      }
      if (tableHasValues(table)) {
        setSubcolMenuPos(null);
        setMoreMenuPos(null);
        setPendingFormat(nextFormat);
        return;
      }
      applySubcolumnFormat(nextFormat);
    },
    [readOnly, table, applySubcolumnFormat],
  );

  const deriveSummaryTable = useCallback(
    (nextFormat: 'mean_sd_n' | 'mean_sem_n') => {
      if (table.kind !== 'xy' && table.kind !== 'grouped') return;
      const newId = `tbl-${table.kind}-${Date.now().toString(36)}`;
      const derived = summaryTableFromReplicates(table, nextFormat, newId);
      s.commitWorkspace(
        (prev) => ({ ...prev, tables: [...prev.tables, derived] }),
        { action: 'create_table', targetId: newId, summary: `Calculated ${derived.name} from the replicates in "${table.name}"` },
        [newId],
      );
      s.setSelection('tables', newId);
      s.notify(`Made "${derived.name}"; "${table.name}" is unchanged`);
    },
    [s, table],
  );

  const activeExclusionsCount = countActiveExclusions(table);
  /** A header cell over the columns from…to: a press selects them, a drag goes on from there. */
  const columnPickProps = (from: number, to: number) => ({
    onMouseDown: (ev: MouseEvent<HTMLElement>) => startHeaderPick('cols', from, to, ev),
    onMouseEnter: () => {
      if (headerDragRef.current?.axis === 'cols') dragHeaderTo(from, to);
    },
    onContextMenu: (ev: MouseEvent<HTMLElement>) => openHeaderMenu(ev, 'cols', from, to),
  });
  const groupPickProps = (groupId: string) => {
    const span = groupCols.get(groupId);
    return span ? columnPickProps(span[0], span[1]) : {};
  };
  const wholeColumns = sel.mode === 'cols' || sel.mode === 'all';
  const wholeRows = sel.mode === 'rows' || sel.mode === 'all';
  const columnPicked = (c: number) => wholeColumns && spansHave(sel.cols, c);
  const groupPicked = (groupId: string) => {
    const span = groupCols.get(groupId);
    if (!span || !wholeColumns) return false;
    for (let c = span[0]; c <= span[1]; c++) if (!spansHave(sel.cols, c)) return false;
    return true;
  };
  /** Right-click on a row number or a column header: the menu for those whole rows or columns. */
  const openHeaderMenu = (ev: MouseEvent<HTMLElement>, axis: 'rows' | 'cols', from: number, to: number) => {
    ev.preventDefault();
    if (editingHeader) return;
    let inside = axis === 'cols' ? wholeColumns : wholeRows;
    const picked = axis === 'cols' ? sel.cols : sel.rows;
    for (let i = from; inside && i <= to; i++) inside = spansHave(picked, i);
    if (!inside) setHeaderRange(axis, to, from, []);
    setMoreMenuPos(null);
    setSubcolMenuPos(null);
    setExcludePopover(null);
    setContextMenu({
      x: ev.clientX,
      y: ev.clientY,
      row: axis === 'rows' ? from : safeRow,
      col: axis === 'cols' ? from : safeCol,
      on: axis,
    });
  };
  const selectionWords =
    sel.mode === 'all'
      ? 'All'
      : sel.mode === 'cols'
        ? `${sel.colCount} Column${sel.colCount === 1 ? '' : 's'}`
        : sel.mode === 'rows'
          ? `${sel.rowCount} Row${sel.rowCount === 1 ? '' : 's'}`
          : sel.cellCount > 1
            ? `${sel.cellCount} Cells`
            : null;
  /** The selection in the box left of the formula bar. */
  const selectionRef =
    sel.cellCount <= 1
      ? `R${safeRow + 1} · ${activeColDesc?.subTitle ?? '—'}`
      : `${sel.rows.length === 1 ? (sel.rowCount === 1 ? `R${sel.top + 1}` : `R${sel.top + 1}–R${sel.rows[0]![1] + 1}`) : `${sel.rowCount} rows`} · ${sel.colCount} col${sel.colCount === 1 ? '' : 's'}`;

  const clampedCtxPos = contextMenu
    ? clampPopoverPosition(contextMenu.x, contextMenu.y, 236, 300)
    : null;
  const clampedExcludePos = excludePopover
    ? clampPopoverPosition(excludePopover.x, excludePopover.y, 312, 198)
    : null;

  return (
    <div
      className="sc-grid-wrap"
      data-testid="data-grid"
      onClick={() => {
        setContextMenu(null);
        setMoreMenuPos(null);
        setSubcolMenuPos(null);
      }}
      onPaste={handlePaste}
    >
      {pendingFormat && (table.kind === 'xy' || table.kind === 'grouped') && (
        <FormatChangeDialog
          table={table}
          next={pendingFormat}
          close={() => setPendingFormat(null)}
          relabel={() => {
            applySubcolumnFormat(pendingFormat);
            setPendingFormat(null);
          }}
          derive={
            table.subcolumnFormat === 'replicates' && pendingFormat !== 'replicates'
              ? () => {
                  deriveSummaryTable(pendingFormat);
                  setPendingFormat(null);
                }
              : undefined
          }
        />
      )}
      {/* Clean, Airy 1-Row Action Bar (streamlined in Split View so badges/actions never collide) */}
      <div className={`sc-grid-actions ${compactSplit ? 'compact-split' : ''}`}>
        <div
          className="sc-row"
          style={{ gap: compactSplit ? 6 : 8, minWidth: 0, flex: '1 1 auto', overflow: 'hidden' }}
        >
          <span className="sc-badge sc-badge-pill sc-badge-accent">{formatTableKindPill(table.kind)}</span>
          <strong
            title={table.name}
            style={{
              color: 'var(--ink)',
              fontSize: compactSplit ? 12.5 : 13,
              fontWeight: 600,
              minWidth: 0,
              flex: '1 1 auto',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {table.name}
          </strong>
          {activeExclusionsCount > 0 && (
            <button
              type="button"
              className="sc-badge sc-badge-pill sc-badge-warn"
              data-testid="grid-exclusion-count"
              title="Open provenance audit log"
              style={{ cursor: 'pointer', flexShrink: 0 }}
              onClick={() => s.setActiveModal('audit-log')}
            >
              <span>{compactSplit ? `${activeExclusionsCount} excl.` : `${activeExclusionsCount} excluded`}</span>
              <span style={SR_ONLY_STYLE}> (non-destructive)</span>
            </button>
          )}
          {sel.cellCount > 1 && (
            <span
              className="sc-badge sc-badge-pill"
              data-testid="grid-selection-ref"
              title="Selected. Ctrl+C copies it (whole columns with their titles), Ctrl+V pastes from its top left cell."
              style={{ flexShrink: 0 }}
            >
              {selectionRef}
            </span>
          )}
        </div>

        <div className="sc-row" style={{ gap: compactSplit ? 4 : 6, flexShrink: 0 }}>
          {!compactSplit && !readOnly && supportsSubcolumnFormat && (
            <button
              type="button"
              className={`sc-btn sc-btn-subtle sc-btn-sm ${subcolMenuPos ? 'sc-btn-active' : ''}`}
              data-testid="grid-subcol-format"
              aria-haspopup="menu"
              aria-expanded={Boolean(subcolMenuPos)}
              style={{ padding: '0 7px', gap: 4 }}
              title="Switch Y subcolumn entry between raw replicates or pre-summarized Mean/SD/N"
              onClick={(e) => {
                e.stopPropagation();
                setContextMenu(null);
                setMoreMenuPos(null);
                if (subcolMenuPos) {
                  setSubcolMenuPos(null);
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                setSubcolMenuPos(clampPopoverPosition(rect.left, rect.bottom + 6, 236, 166));
              }}
            >
              <span>{formatSubcolumnFormatPill(table.subcolumnFormat)}</span>
              <Icon name="chevron-down" size={11} />
            </button>
          )}

          {!compactSplit && !readOnly && (
            <>
              <button
                type="button"
                className="sc-btn sc-btn-ghost sc-btn-sm"
                data-testid="grid-add-row"
                title="Append a new blank data row to this table"
                onClick={addRow}
              >
                <Icon name="plus" size={12} />
                <span>Row</span>
              </button>
              {table.kind !== 'parts_of_whole' && (
                <button
                  type="button"
                  className="sc-btn sc-btn-ghost sc-btn-sm"
                  data-testid="grid-add-col"
                  title="Append a new series, group, or data column"
                  onClick={addGroupOrColumn}
                >
                  <Icon name="plus" size={12} />
                  <span>Col</span>
                </button>
              )}
              {supportsReplicateSubcols && (
                <>
                  <button
                    type="button"
                    className="sc-btn sc-btn-ghost sc-btn-sm"
                    data-testid="grid-add-rep"
                    title={
                      table.kind === 'nested'
                        ? 'Add a biological replicate / donor subcolumn'
                        : 'Add a replicate subcolumn'
                    }
                    onClick={addSubcolumnReplicate}
                  >
                    <span>+ Rep</span>
                  </button>
                  <button
                    type="button"
                    className="sc-btn sc-btn-ghost sc-btn-sm"
                    data-testid="grid-remove-rep"
                    disabled={currentReplicateCount <= 1}
                    title={
                      table.kind === 'nested'
                        ? 'Remove the last donor subcolumn'
                        : 'Remove the last replicate subcolumn'
                    }
                    onClick={removeSubcolumnReplicate}
                  >
                    <span>− Rep</span>
                  </button>
                </>
              )}
            </>
          )}

          {!compactSplit && (
            <button
              type="button"
              className={`sc-btn sc-btn-ghost sc-btn-sm ${formulaOpen ? 'sc-btn-active' : ''}`}
              data-testid="grid-fx-toggle"
              aria-label="Toggle formula bar"
              aria-pressed={formulaOpen}
              title="Show or hide formula bar"
              onClick={() => {
                setFormulaOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    window.requestAnimationFrame(() => formulaInputRef.current?.focus());
                  }
                  return next;
                });
              }}
            >
              <span className="sc-mono" style={{ fontStyle: 'italic', fontWeight: 600, fontSize: 12 }}>
                fx
              </span>
            </button>
          )}

          {!compactSplit && !readOnly && activeColDesc?.excludable && !activeExclusion && (
            <button
              type="button"
              className="sc-btn sc-btn-ghost sc-btn-sm"
              data-testid="grid-exclude-trigger"
              title="Exclude selected cell non-destructively"
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                openExcludePopoverFor(safeRow, safeCol, rect.left - 180, rect.bottom + 6);
              }}
            >
              <span>Exclude</span>
            </button>
          )}

          {!readOnly && (
            <button
              type="button"
              className={`sc-btn sc-btn-ghost sc-btn-icon ${compactSplit ? 'sc-btn-sm' : ''}`}
              data-testid="grid-more-btn"
              aria-label="More table actions"
              title={compactSplit ? 'Row, Col, Formula, Analyze & Export' : 'Transform & export'}
              onClick={(e) => {
                e.stopPropagation();
                setSubcolMenuPos(null);
                if (moreMenuPos) {
                  setMoreMenuPos(null);
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                setMoreMenuPos(
                  clampPopoverPosition(
                    rect.right - 216,
                    rect.bottom + 6,
                    216,
                    compactSplit ? (supportsSubcolumnFormat ? 378 : 276) : 118,
                  ),
                );
              }}
            >
              <span style={{ fontSize: 14, lineHeight: 1, letterSpacing: 1 }}>⋯</span>
            </button>
          )}

          {!compactSplit && <span className="sc-divider-v" />}

          {!readOnly && (
            <button
              type="button"
              className="sc-btn sc-btn-fit sc-btn-sm"
              data-testid="grid-auto-analyze-btn"
              title="1-click optimal statistical test + publication figure"
              style={compactSplit ? { padding: '0 7px' } : undefined}
              onClick={() => s.runAutoAnalyze(table.id)}
            >
              <Icon name="sparkle" size={12} />
              <span>Auto-Analyze</span>
            </button>
          )}

          {!compactSplit && (
            <>
              <button
                type="button"
                className="sc-btn sc-btn-primary sc-btn-sm"
                data-testid="grid-analyze-btn"
                title="Open statistical analysis catalog for this table"
                onClick={() => s.setActiveModal('analyze')}
              >
                <span>Analyze →</span>
              </button>

              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="grid-new-graph-btn"
                title="Create a new publication graph linked to this table"
                onClick={() => s.addPlot(table.id)}
              >
                <span>Plot →</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Collapsible Formula Bar (Hidden by Default so the Grid Breathes) */}
      {formulaOpen && (
        <div className="sc-formula-bar" data-testid="formula-bar">
          <span className="sc-formula-ref">{selectionRef}</span>
          <span
            className="sc-mono"
            style={{ color: 'var(--mute)', fontStyle: 'italic', fontSize: 12, fontWeight: 600 }}
          >
            fx
          </span>
          <input
            ref={formulaInputRef}
            type="text"
            className="sc-formula-input"
            data-formatted-text={activeColDesc?.isText ? '' : undefined}
            aria-label="Formula or cell value"
            readOnly={readOnly}
            value={
              editing && editing.row === safeRow && editing.col === safeCol
                ? editing.draft
                : activeRaw === null
                  ? ''
                  : String(activeRaw)
            }
            placeholder="Value or =formula (e.g. =log10(1e-7))"
            onFocus={() => {
              if (!readOnly && !editing) {
                beginEdit(safeRow, safeCol, activeRaw === null ? '' : String(activeRaw));
              }
            }}
            onChange={(e) => {
              if (!readOnly) setEditing({ row: safeRow, col: safeCol, draft: e.target.value });
            }}
            onBlur={() => {
              if (editing && !editHandledRef.current) {
                commitCellEdit(editing.row, editing.col, editing.draft);
                setEditing(null);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && editing) {
                e.preventDefault();
                editHandledRef.current = true;
                commitCellEdit(editing.row, editing.col, editing.draft);
                setEditing(null);
                window.requestAnimationFrame(() => focusViewport());
              } else if (e.key === 'Escape') {
                e.preventDefault();
                editHandledRef.current = true;
                setEditing(null);
                window.requestAnimationFrame(() => focusViewport());
              }
            }}
          />
          {activeExclusion && activeCellRef && (
            <div className="sc-row" style={{ gap: 6, flexShrink: 0 }}>
              <span className="sc-badge sc-badge-warn" data-testid="formula-exclusion-reason">
                Excluded ({activeExclusion.source.toUpperCase()}): {activeExclusion.reason}
              </span>
              {!readOnly && (
                <button
                  type="button"
                  className="sc-btn sc-btn-sm"
                  data-testid="grid-restore-point-btn"
                  onClick={() => s.toggleCellExclusion(table.id, activeCellRef, activeExclusion.reason)}
                >
                  Restore Point
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Slim Context Strip when an Excluded Cell is Selected (1-Click Restore Point) */}
      {!formulaOpen && activeExclusion && activeCellRef && (
        <div
          className="sc-formula-bar"
          data-testid="excluded-cell-strip"
          style={{
            background: 'var(--warning-bg)',
            borderBottomColor: 'var(--warning-line)',
            justifyContent: 'space-between',
          }}
        >
          <div className="sc-row" style={{ gap: 8, minWidth: 0 }}>
            <span className="sc-formula-ref">
              R{safeRow + 1} · {activeColDesc?.subTitle ?? '—'}
            </span>
            <span
              className="sc-badge sc-badge-warn"
              data-testid="formula-exclusion-reason"
              style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              Excluded ({activeExclusion.source.toUpperCase()}): {activeExclusion.reason}
            </span>
          </div>
          {!readOnly && (
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid="grid-restore-point-btn"
              onClick={() => {
                s.toggleCellExclusion(table.id, activeCellRef, activeExclusion.reason);
                window.requestAnimationFrame(() => focusViewport());
              }}
            >
              <Icon name="undo" size={12} />
              <span>Restore Point</span>
            </button>
          )}
        </div>
      )}

      {/* Virtualized Table Viewport */}
      <div
        ref={viewportRef}
        className="sc-grid-viewport"
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        onScroll={(e) => {
          const el = e.currentTarget;
          setScrollTop(el.scrollTop);
          setScrollLeft(el.scrollLeft);
          setViewportSize({ width: el.clientWidth || 960, height: el.clientHeight || 540 });
        }}
      >
        <table className={`sc-grid-table${hasSetBanner ? ' has-set-banner' : ''}`} role="grid" aria-label={table.name}>
          <thead>
            {hasSetBanner && (
              <tr>
                <th
                  className={`sc-grid-th-corner${sel.mode === 'all' ? ' picked' : ''}`}
                  rowSpan={3}
                  data-testid="grid-select-all"
                  title="Select all the data (Ctrl+A)"
                  onMouseDown={(ev) => {
                    if (ev.button === 0) pickAll();
                  }}
                >
                  #
                </th>
                {shouldVirtCols && approxColStart > 0 && (
                  <th className="sc-grid-th-banner" style={{ width: approxColStart * DEFAULT_COL_WIDTH }} />
                )}
                {!shouldVirtCols
                  ? groups.map((g) => (
                      <th
                        key={`banner-${g.key}`}
                        className={`${setHeaderClass('sc-grid-th-banner', g.setIndex, (g.setIndex ?? -1) >= 0, g.spare)}${groupPicked(g.groupId) ? ' picked' : ''}`}
                        colSpan={g.span}
                        data-testid={`grid-set-banner-${g.groupId}`}
                        {...groupPickProps(g.groupId)}
                      >
                        {g.banner}
                      </th>
                    ))
                  : columns.slice(approxColStart, approxColEnd).map((c) => (
                      <th
                        key={`vb-${c.key}`}
                        className={`${setHeaderClass('sc-grid-th-banner', c.setIndex, c.setStart, c.spare)}${groupPicked(c.groupId) ? ' picked' : ''}`}
                        {...groupPickProps(c.groupId)}
                      >
                        {c.banner}
                      </th>
                    ))}
                {shouldVirtCols && approxColEnd < columns.length && (
                  <th className="sc-grid-th-banner" style={{ width: (columns.length - approxColEnd) * DEFAULT_COL_WIDTH }} />
                )}
              </tr>
            )}
            <tr>
              {!hasSetBanner && (
                <th
                  className={`sc-grid-th-corner${sel.mode === 'all' ? ' picked' : ''}`}
                  rowSpan={2}
                  data-testid="grid-select-all"
                  title="Select all the data (Ctrl+A)"
                  onMouseDown={(ev) => {
                    if (ev.button === 0) pickAll();
                  }}
                >
                  #
                </th>
              )}
              {shouldVirtCols && approxColStart > 0 && (
                <th style={{ width: approxColStart * DEFAULT_COL_WIDTH }} />
              )}
              {!shouldVirtCols
                ? groups.map((g) => {
                    const isEditingGrp =
                      editingHeader?.level === 'group' && editingHeader.key === g.key;
                    return (
                      <th
                        key={g.key}
                        className={`${setHeaderClass('sc-grid-th-group', g.setIndex, (g.setIndex ?? -1) >= 0, g.spare)}${groupPicked(g.groupId) ? ' picked' : ''}`}
                        colSpan={g.span}
                        data-testid={`grid-group-header-${g.groupId}`}
                        title={
                          g.spare
                            ? `${g.banner ?? g.title}: type a value below to start this data set`
                            : !readOnly && g.editable
                              ? `${g.title} — click to select, double-click to rename`
                              : `${g.title} — click to select`
                        }
                        {...groupPickProps(g.groupId)}
                        onDoubleClick={(ev) => {
                          if (readOnly || !g.editable) return;
                          ev.stopPropagation();
                          headerEditHandledRef.current = false;
                          setEditingHeader({
                            key: g.key,
                            columnId: g.groupId,
                            level: 'group',
                            draft: g.title,
                          });
                        }}
                      >
                        {isEditingGrp ? (
                          <input
                            autoFocus
                            className="sc-grid-cell-editor text-cell"
                            data-testid="grid-header-editor"
                            data-formatted-text
                            aria-label={`Rename ${g.title}`}
                            value={editingHeader.draft}
                            style={{ width: '100%', height: 20, fontSize: 11.5, fontWeight: 600, textAlign: 'center' }}
                            onChange={(ev) =>
                              setEditingHeader({ ...editingHeader, draft: ev.target.value })
                            }
                            onBlur={() => {
                              if (!headerEditHandledRef.current) {
                                commitHeaderRename();
                              }
                            }}
                            onKeyDown={(ev) => {
                              ev.stopPropagation();
                              if (ev.key === 'Enter') {
                                ev.preventDefault();
                                headerEditHandledRef.current = true;
                                commitHeaderRename();
                                window.requestAnimationFrame(() => focusViewport());
                              } else if (ev.key === 'Escape') {
                                ev.preventDefault();
                                headerEditHandledRef.current = true;
                                setEditingHeader(null);
                                window.requestAnimationFrame(() => focusViewport());
                              }
                            }}
                          />
                        ) : g.title.trim() && g.title.trim().toLowerCase() !== (g.banner ?? '').toLowerCase() ? (
                          <RichLabel text={g.title} />
                        ) : (
                          // Unnamed (or still the default 'Group A' / 'X'): greyed, like Prism's 'Title'.
                          <span className="sc-grid-th-placeholder">{g.title.trim() || 'Title'}</span>
                        )}
                      </th>
                    );
                  })
                : columns.slice(approxColStart, approxColEnd).map((c) => (
                    <th
                      key={`vg-${c.key}`}
                      className={`${setHeaderClass('sc-grid-th-group', c.setIndex, c.setStart, c.spare)}${groupPicked(c.groupId) ? ' picked' : ''}`}
                      {...groupPickProps(c.groupId)}
                    >
                      {c.groupTitle && c.groupTitle !== c.banner ? (
                        <RichLabel text={c.groupTitle} />
                      ) : (
                        <span className="sc-grid-th-placeholder">{c.groupTitle || 'Title'}</span>
                      )}
                    </th>
                  ))}
              {shouldVirtCols && approxColEnd < columns.length && (
                <th style={{ width: (columns.length - approxColEnd) * DEFAULT_COL_WIDTH }} />
              )}
            </tr>
            <tr>
              {shouldVirtCols && approxColStart > 0 && <th />}
              {columns.slice(approxColStart, approxColEnd).map((col, idxOffset) => {
                const colIdx = approxColStart + idxOffset;
                const isActiveCol = spansHave(sel.cols, colIdx);
                const isPickedCol = columnPicked(colIdx);
                const canRenameSub =
                  !readOnly &&
                  !col.spare &&
                  supportsReplicateSubcols &&
                  col.columnId !== '__x__' &&
                  col.columnId !== '__row_label__';
                const isEditingSub =
                  editingHeader?.level === 'sub' && editingHeader.key === col.key;
                return (
                  <th
                    key={col.key}
                    className={`${setHeaderClass('sc-grid-th-sub', col.setIndex, col.setStart, col.spare)}${isPickedCol ? ' picked' : ''}`}
                    data-testid={`grid-sub-header-${col.key}`}
                    data-col={colIdx}
                    title={
                      col.subPrefix
                        ? `${col.banner}${col.groupTitle ? ` (${col.groupTitle})` : ''}, ${col.subTitle} — click to select the column${canRenameSub ? ', double-click to rename' : ''}`
                        : canRenameSub
                          ? `${col.subTitle} — click to select the column, double-click to rename`
                          : `${col.subTitle} — click to select the column`
                    }
                    style={{
                      width: col.width,
                      minWidth: col.width,
                      color: isActiveCol && !isPickedCol ? 'var(--accent)' : undefined,
                      background: isActiveCol && !isPickedCol ? 'var(--active)' : undefined,
                    }}
                    {...columnPickProps(colIdx, colIdx)}
                    onDoubleClick={(ev) => {
                      if (!canRenameSub) return;
                      ev.stopPropagation();
                      headerEditHandledRef.current = false;
                      setEditingHeader({
                        key: col.key,
                        columnId: col.columnId,
                        subcolumnIndex: col.subcolumnIndex,
                        level: 'sub',
                        draft: col.subTitle,
                      });
                    }}
                  >
                    {isEditingSub ? (
                      <input
                        autoFocus
                        className="sc-grid-cell-editor text-cell"
                        data-testid="grid-sub-header-editor"
                        data-formatted-text
                        aria-label={`Rename subcolumn ${col.subTitle}`}
                        value={editingHeader.draft}
                        style={{ width: '100%', height: 18, fontSize: 11, textAlign: 'center' }}
                        onChange={(ev) =>
                          setEditingHeader({ ...editingHeader, draft: ev.target.value })
                        }
                        onBlur={() => {
                          if (!headerEditHandledRef.current) {
                            commitHeaderRename();
                          }
                        }}
                        onKeyDown={(ev) => {
                          ev.stopPropagation();
                          if (ev.key === 'Enter') {
                            ev.preventDefault();
                            headerEditHandledRef.current = true;
                            commitHeaderRename();
                            window.requestAnimationFrame(() => focusViewport());
                          } else if (ev.key === 'Escape') {
                            ev.preventDefault();
                            headerEditHandledRef.current = true;
                            setEditingHeader(null);
                            window.requestAnimationFrame(() => focusViewport());
                          }
                        }}
                      />
                    ) : (
                      <>
                        {col.subPrefix && <span className="sc-grid-sub-prefix">{col.subPrefix}</span>}
                        <RichLabel text={col.subTitle} />
                      </>
                    )}
                  </th>
                );
              })}
              {shouldVirtCols && approxColEnd < columns.length && <th />}
            </tr>
          </thead>

          <tbody>
            {topSpacerHeight > 0 && (
              <tr aria-hidden>
                <td colSpan={columns.length + 1} style={{ height: topSpacerHeight, padding: 0, border: 0 }} />
              </tr>
            )}

            {Array.from({ length: Math.max(0, visibleRowEnd - visibleRowStart) }, (_, offset) => {
              const r = visibleRowStart + offset;
              const isActiveRow = r === safeRow;
              return (
                <tr key={`row-${r}`} className={isActiveRow ? 'sc-grid-row-active' : undefined}>
                  <td
                    className={`sc-grid-row-idx${wholeRows && spansHave(sel.rows, r) ? ' picked' : ''}`}
                    data-row={r}
                    onMouseDown={(ev) => startHeaderPick('rows', r, r, ev)}
                    onMouseEnter={() => {
                      if (headerDragRef.current?.axis === 'rows') dragHeaderTo(r, r);
                    }}
                    onContextMenu={(ev) => openHeaderMenu(ev, 'rows', r, r)}
                  >
                    {r + 1}
                  </td>
                  {shouldVirtCols && approxColStart > 0 && <td />}
                  {columns.slice(approxColStart, approxColEnd).map((col, idxOffset) => {
                    const c = approxColStart + idxOffset;
                    const raw = getRawCellValue(table, col, r);
                    const cellRef: CellRef | null = col.excludable
                      ? { columnId: col.columnId, subcolumnIndex: col.subcolumnIndex, rowIndex: r }
                      : null;
                    const ex = cellRef ? getActiveExclusion(table, cellRef) : undefined;
                    const isSel = safeRow === r && safeCol === c;
                    const inRange = sel.cellCount > 1 && spansHave(sel.rows, r) && spansHave(sel.cols, c);
                    const isEdit = editing && editing.row === r && editing.col === c;
                    const cellKey = `${r}:${c}`;
                    const errVal = parseErrors[cellKey];
                    const isJustEdited = lastEditedCell === cellKey;
                    const isEmpty = raw === null || raw === '';

                    const displayText = errVal
                      ? `! ${errVal}`
                      : isEmpty
                        ? ''
                        : typeof raw === 'number'
                          ? Object.is(raw, -0)
                            ? '0'
                            : String(raw)
                          : String(raw);

                    const cls = [
                      'sc-grid-cell',
                      col.isText ? 'text-cell' : '',
                      col.isRowTitle ? 'row-title-cell' : '',
                      isSel ? 'selected' : '',
                      inRange ? 'in-range' : '',
                      ex ? 'excluded' : '',
                      errVal ? 'parse-error' : '',
                      isEmpty && !errVal ? 'empty-cell' : '',
                      isJustEdited && !isSel ? 'sc-cell-edited' : '',
                      col.setStart ? 'set-start' : '',
                      col.spare || r >= dataRowCount ? 'spare' : '',
                    ]
                      .filter(Boolean)
                      .join(' ');

                    return (
                      <td
                        key={`${r}-${col.key}`}
                        data-cell={`${r}:${c}`}
                        data-in-range={inRange ? 'true' : undefined}
                        className={cls}
                        style={{
                          width: col.width,
                          minWidth: col.width,
                          height: ROW_HEIGHT,
                          fontVariantNumeric: col.isText ? undefined : 'lining-nums tabular-nums',
                          background: inRange && !isSel ? 'var(--active)' : undefined,
                        }}
                        title={
                          ex
                            ? `Excluded (${ex.source.toUpperCase()}): ${ex.reason}${ex.ruleDetail ? ` · ${ex.ruleDetail}` : ''}`
                            : errVal
                              ? `Parse error: "${errVal}"`
                              : undefined
                        }
                        onMouseDown={(ev) => {
                          if (isEdit || ev.button !== 0) return;
                          if (ev.shiftKey) {
                            setSelectionAnchor((prev) => prev ?? { row: safeRow, col: safeCol });
                            setSelected({ row: r, col: c });
                          } else {
                            setSelectionAnchor(null);
                            setSelected({ row: r, col: c });
                            isDraggingRangeRef.current = true;
                          }
                          setContextMenu(null);
                          setMoreMenuPos(null);
                          setSubcolMenuPos(null);
                        }}
                        onMouseEnter={() => {
                          if (!isDraggingRangeRef.current || editing) return;
                          setSelectionAnchor((prev) => prev ?? { row: safeRow, col: safeCol });
                          setSelected({ row: r, col: c });
                        }}
                        onPointerDown={(ev) => {
                          typingByTouch.current = ev.pointerType === 'touch';
                          pressedAgain.current = ev.pointerType === 'touch' && isSel && !isEdit;
                        }}
                        onClick={() => {
                          if (!pressedAgain.current || readOnly || isEdit) return;
                          pressedAgain.current = false;
                          setSelectionAnchor(null);
                          beginEdit(r, c, raw === null ? '' : String(raw));
                        }}
                        onDoubleClick={() => {
                          if (!readOnly) {
                            setSelectionAnchor(null);
                            beginEdit(r, c, raw === null ? '' : String(raw));
                          }
                        }}
                        onContextMenu={(ev: MouseEvent<HTMLTableCellElement>) => {
                          ev.preventDefault();
                          // Inside the selection the menu is about all of it; elsewhere, about this cell.
                          if (!inRange) {
                            setSelectionAnchor(null);
                            setSelected({ row: r, col: c });
                          }
                          setMoreMenuPos(null);
                          setSubcolMenuPos(null);
                          setExcludePopover(null);
                          setContextMenu({ x: ev.clientX, y: ev.clientY, row: r, col: c });
                        }}
                      >
                        {isEdit ? (
                          <input
                            autoFocus
                            className={`sc-grid-cell-editor ${col.isText ? 'text-cell' : ''}`}
                            data-formatted-text={col.isText ? '' : undefined}
                            value={editing.draft}
                            onChange={(ev) => setEditing({ row: r, col: c, draft: ev.target.value })}
                            onBlur={() => {
                              if (!editHandledRef.current) {
                                commitCellEdit(r, c, editing.draft);
                                setEditing(null);
                              }
                            }}
                            onKeyDown={(ev) => {
                              if (ev.key === '?') {
                                ev.stopPropagation();
                              }
                              if (ev.key === 'Enter') {
                                ev.preventDefault();
                                editHandledRef.current = true;
                                commitCellEdit(r, c, editing.draft);
                                setEditing(null);
                                const nextRow = ev.shiftKey
                                  ? Math.max(0, r - 1)
                                  : Math.min(rowCount - 1, r + 1);
                                setSelected({ row: nextRow, col: c });
                                if (typingByTouch.current && nextRow !== r) {
                                  const next = getRawCellValue(table, col, nextRow);
                                  beginEdit(nextRow, c, next === null ? '' : String(next));
                                  return;
                                }
                                window.requestAnimationFrame(() => focusViewport());
                              } else if (ev.key === 'Tab') {
                                ev.preventDefault();
                                editHandledRef.current = true;
                                commitCellEdit(r, c, editing.draft);
                                setEditing(null);
                                advanceTab(r, c, ev.shiftKey);
                                window.requestAnimationFrame(() => focusViewport());
                              } else if (ev.key === 'Escape') {
                                ev.preventDefault();
                                editHandledRef.current = true;
                                setEditing(null);
                                window.requestAnimationFrame(() => focusViewport());
                              }
                            }}
                          />
                        ) : (
                          col.isText ? <RichLabel text={displayText} /> : displayText
                        )}
                      </td>
                    );
                  })}
                  {shouldVirtCols && approxColEnd < columns.length && <td />}
                </tr>
              );
            })}

            {bottomSpacerHeight > 0 && (
              <tr aria-hidden>
                <td colSpan={columns.length + 1} style={{ height: bottomSpacerHeight, padding: 0, border: 0 }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Subcolumn Entry Format Popover (XY & Grouped Prism Summary Entry) */}
      {subcolMenuPos && supportsSubcolumnFormat && (
        <div
          className="sc-context-menu"
          style={{ left: subcolMenuPos.left, top: subcolMenuPos.top, width: 236 }}
          role="menu"
          aria-label="Y subcolumn entry format"
          data-testid="grid-subcol-format-menu"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sc-popover-label">Y Subcolumn Entry Format</div>
          {SUBCOLUMN_FORMAT_OPTIONS.map((opt) => {
            const active = table.subcolumnFormat === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`sc-context-item ${active ? 'active' : ''}`}
                data-testid={`grid-subcol-opt-${opt.id}`}
                title={opt.desc}
                style={{
                  alignItems: 'flex-start',
                  background: active ? 'var(--active)' : undefined,
                  color: active ? 'var(--accent)' : undefined,
                }}
                onClick={() => setSubcolumnFormat(opt.id)}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                  <span style={{ fontWeight: active ? 600 : 500 }}>{opt.label}</span>
                  <span style={{ fontSize: 10.5, color: 'var(--mute)', fontWeight: 400 }}>
                    {opt.desc}
                  </span>
                </div>
                {active && <Icon name="check" size={12} />}
              </button>
            );
          })}
        </div>
      )}

      {/* Overflow Menu Popover (Compact Split controls + Transform & Export) */}
      {moreMenuPos && (
        <div
          className="sc-context-menu"
          style={{ left: moreMenuPos.left, top: moreMenuPos.top, minWidth: 204 }}
          role="menu"
          data-testid="grid-more-menu"
          onClick={(e) => e.stopPropagation()}
        >
          {compactSplit && (
            <>
              <button
                type="button"
                className="sc-context-item"
                data-testid="grid-add-row"
                onClick={() => {
                  setMoreMenuPos(null);
                  addRow();
                }}
              >
                <span className="sc-row" style={{ gap: 6 }}>
                  <Icon name="plus" size={13} />
                  <span>Add Row</span>
                </span>
              </button>
              {table.kind !== 'parts_of_whole' && (
                <button
                  type="button"
                  className="sc-context-item"
                  data-testid="grid-add-col"
                  onClick={() => {
                    setMoreMenuPos(null);
                    addGroupOrColumn();
                  }}
                >
                  <span className="sc-row" style={{ gap: 6 }}>
                    <Icon name="plus" size={13} />
                    <span>Add Column</span>
                  </span>
                </button>
              )}
              <button
                type="button"
                className="sc-context-item"
                data-testid="grid-fx-toggle"
                onClick={() => {
                  setMoreMenuPos(null);
                  setFormulaOpen((prev) => {
                    const next = !prev;
                    if (next) window.requestAnimationFrame(() => formulaInputRef.current?.focus());
                    return next;
                  });
                }}
              >
                <span className="sc-row" style={{ gap: 6 }}>
                  <span className="sc-mono" style={{ fontStyle: 'italic', fontWeight: 600, fontSize: 12 }}>
                    fx
                  </span>
                  <span>{formulaOpen ? 'Hide Formula Bar' : 'Show Formula Bar'}</span>
                </span>
              </button>
              {activeColDesc?.excludable && !activeExclusion && (
                <button
                  type="button"
                  className="sc-context-item"
                  data-testid="grid-exclude-trigger"
                  onClick={() => {
                    const pos = moreMenuPos;
                    setMoreMenuPos(null);
                    openExcludePopoverFor(safeRow, safeCol, pos.left - 40, pos.top + 8);
                  }}
                >
                  <span className="sc-row" style={{ gap: 6 }}>
                    <Icon name="warning" size={13} />
                    <span>Exclude Selected Cell…</span>
                  </span>
                </button>
              )}
              <button
                type="button"
                className="sc-context-item"
                data-testid="grid-analyze-btn"
                onClick={() => {
                  setMoreMenuPos(null);
                  s.setActiveModal('analyze');
                }}
              >
                <span className="sc-row" style={{ gap: 6 }}>
                  <Icon name="analysis" size={13} />
                  <span>Analyze Catalog…</span>
                </span>
              </button>
              {supportsSubcolumnFormat && (
                <>
                  <div className="sc-popover-sep" />
                  <div className="sc-popover-label" data-testid="grid-subcol-format">
                    Subcolumn Entry
                  </div>
                  {SUBCOLUMN_FORMAT_OPTIONS.map((opt) => {
                    const active = table.subcolumnFormat === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        className="sc-context-item"
                        data-testid={`grid-subcol-opt-${opt.id}`}
                        title={opt.desc}
                        style={{ color: active ? 'var(--accent)' : undefined }}
                        onClick={() => setSubcolumnFormat(opt.id)}
                      >
                        <span>{opt.label}</span>
                        {active && <Icon name="check" size={12} />}
                      </button>
                    );
                  })}
                </>
              )}
              <div className="sc-popover-sep" />
            </>
          )}
          {!readOnly && (
            <>
              {supportsReplicateSubcols && (
                <>
                  <button
                    type="button"
                    className="sc-context-item"
                    onClick={() => {
                      setMoreMenuPos(null);
                      addSubcolumnReplicate();
                    }}
                  >
                    <span>+ Add Replicate Subcolumn</span>
                  </button>
                  <button
                    type="button"
                    className="sc-context-item"
                    disabled={currentReplicateCount <= 1}
                    onClick={() => {
                      setMoreMenuPos(null);
                      removeSubcolumnReplicate();
                    }}
                  >
                    <span>− Remove Replicate Subcolumn</span>
                  </button>
                </>
              )}
              <button
                type="button"
                className="sc-context-item danger"
                data-testid="grid-delete-row-menu"
                disabled={dataRowCount <= 1}
                onClick={() => {
                  setMoreMenuPos(null);
                  deleteRow(safeRow);
                }}
              >
                <span>Delete Selected Row (R{safeRow + 1})</span>
              </button>
              {activeColDesc && canDeleteColumnId(activeColDesc.columnId) && (
                <button
                  type="button"
                  className="sc-context-item danger"
                  data-testid="grid-delete-col-menu"
                  onClick={() => {
                    setMoreMenuPos(null);
                    deleteGroupOrColumn(activeColDesc.columnId, activeColDesc.groupTitle);
                  }}
                >
                  <span>Delete Column "{activeColDesc.groupTitle}"</span>
                </button>
              )}
              <div className="sc-popover-sep" />
            </>
          )}
          <button
            type="button"
            className="sc-context-item"
            onClick={() => {
              setMoreMenuPos(null);
              s.addTransform(table.id);
            }}
          >
            <span className="sc-row" style={{ gap: 6 }}>
              <Icon name="transform" size={13} />
              <span>Transform Pipeline…</span>
            </span>
          </button>
          <button
            type="button"
            className="sc-context-item"
            onClick={() => {
              setMoreMenuPos(null);
              downloadWorkspaceExport(s.workspace, 'sigcurve');
            }}
          >
            <span className="sc-row" style={{ gap: 6 }}>
              <Icon name="download" size={13} />
              <span>Export .panelwise.json</span>
            </span>
          </button>
          <button
            type="button"
            className="sc-context-item"
            onClick={() => {
              setMoreMenuPos(null);
              s.setActiveModal('audit-log');
            }}
          >
            <span className="sc-row" style={{ gap: 6 }}>
              <Icon name="history" size={13} />
              <span>Provenance Audit Log</span>
            </span>
          </button>
        </div>
      )}

      {/* Right-Click Context Menu */}
      {contextMenu && clampedCtxPos && columns[contextMenu.col] && (
        <div
          className="sc-context-menu"
          style={{ left: clampedCtxPos.left, top: clampedCtxPos.top }}
          role="menu"
          data-testid="grid-context-menu"
          onClick={(e) => e.stopPropagation()}
        >
          {(() => {
            const col = columns[contextMenu.col];
            const ref: CellRef = {
              columnId: col.columnId,
              subcolumnIndex: col.subcolumnIndex,
              rowIndex: contextMenu.row,
            };
            const existingEx = col.excludable ? getActiveExclusion(table, ref) : undefined;

            return (
              <>
                {!readOnly && !contextMenu.on && col.excludable && !existingEx && (
                  <button
                    type="button"
                    className="sc-context-item"
                    data-testid="ctx-exclude-cell"
                    onClick={() => {
                      openExcludePopoverFor(contextMenu.row, contextMenu.col, contextMenu.x, contextMenu.y);
                    }}
                  >
                    <span>Exclude Point…</span>
                    <span className="sc-badge sc-badge-warn">⌘E</span>
                  </button>
                )}
                {!readOnly && !contextMenu.on && col.excludable && existingEx && (
                  <button
                    type="button"
                    className="sc-context-item"
                    data-testid="ctx-restore-cell"
                    onClick={() => {
                      s.toggleCellExclusion(table.id, ref, existingEx.reason);
                      setContextMenu(null);
                    }}
                  >
                    <span>Restore Point</span>
                    <span className="sc-badge sc-badge-success">⌘E</span>
                  </button>
                )}
                <button
                  type="button"
                  className="sc-context-item"
                  data-testid="ctx-copy"
                  onClick={() => {
                    copySelection();
                    setContextMenu(null);
                  }}
                >
                  <span>
                    {selectionWords ? `Copy ${selectionWords}${wholeColumns ? ' with Titles' : ''}` : 'Copy Value'}
                  </span>
                  <span className="sc-context-key">Ctrl+C</span>
                </button>
                {!wholeColumns && (
                  <button
                    type="button"
                    className="sc-context-item"
                    data-testid="ctx-copy-titles"
                    onClick={() => {
                      copySelection(true);
                      setContextMenu(null);
                    }}
                  >
                    <span>Copy with Column Titles</span>
                    <span className="sc-context-key">Ctrl+Shift+C</span>
                  </button>
                )}
                {!readOnly && (
                  <>
                    <button
                      type="button"
                      className="sc-context-item"
                      data-testid="ctx-cut"
                      onClick={() => {
                        cutSelection();
                        setContextMenu(null);
                      }}
                    >
                      <span>Cut</span>
                      <span className="sc-context-key">Ctrl+X</span>
                    </button>
                    <button
                      type="button"
                      className="sc-context-item"
                      data-testid="ctx-paste"
                      title="Copied cells go in from the top left cell of the selection; a row of titles at their head names the columns"
                      onClick={() => {
                        setContextMenu(null);
                        void pasteFromClipboard();
                      }}
                    >
                      <span>Paste</span>
                      <span className="sc-context-key">Ctrl+V</span>
                    </button>
                    <button
                      type="button"
                      className="sc-context-item danger"
                      data-testid="ctx-clear"
                      onClick={() => {
                        clearSelectedRange();
                        setContextMenu(null);
                      }}
                    >
                      <span>{selectionWords ? `Clear ${selectionWords}` : 'Clear Cell'}</span>
                      <span className="sc-context-key">Del</span>
                    </button>
                    <div className="sc-popover-sep" />
                    {contextMenu.on !== 'cols' && (
                    <button
                      type="button"
                      className="sc-context-item danger"
                      data-testid="ctx-delete-row"
                      disabled={dataRowCount <= 1}
                      onClick={() => {
                        deleteRow(contextMenu.row);
                        setContextMenu(null);
                      }}
                    >
                      <span>Delete Row R{contextMenu.row + 1}</span>
                    </button>
                    )}
                    {contextMenu.on !== 'rows' && canDeleteColumnId(col.columnId) && (
                      <button
                        type="button"
                        className="sc-context-item danger"
                        data-testid="ctx-delete-col"
                        onClick={() => {
                          deleteGroupOrColumn(col.columnId, col.groupTitle);
                          setContextMenu(null);
                        }}
                      >
                        <span>Delete Group "{col.groupTitle}"</span>
                      </button>
                    )}
                  </>
                )}
              </>
            );
          })()}
        </div>
      )}

      {/* Floating Exclude Popover with 1-Click Preset Chips */}
      {excludePopover && clampedExcludePos && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 85,
          }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setExcludePopover(null);
              window.requestAnimationFrame(() => focusViewport());
            }
          }}
        >
          <div
            className="sc-context-menu"
            role="dialog"
            aria-label="Exclude cell reason"
            data-testid="exclude-reason-dialog"
            style={{
              left: clampedExcludePos.left,
              top: clampedExcludePos.top,
              width: 312,
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setExcludePopover(null);
                window.requestAnimationFrame(() => focusViewport());
              }
            }}
          >
            <div className="sc-spread">
              <div className="sc-row" style={{ gap: 6 }}>
                <strong style={{ fontSize: 12, color: 'var(--ink)' }}>
                  Exclude {excludePopover.coordLabel}
                </strong>
                <span className="sc-badge sc-badge-pill sc-mono">{excludePopover.currentVal}</span>
              </div>
              <button
                type="button"
                className="sc-btn sc-btn-ghost sc-btn-icon"
                aria-label="Close exclude popover"
                onClick={() => {
                  setExcludePopover(null);
                  window.requestAnimationFrame(() => focusViewport());
                }}
              >
                <Icon name="close" size={13} />
              </button>
            </div>

            {/* 1-Click Preset Chips */}
            <div className="sc-popover-chips" style={{ padding: 0 }}>
              {EXCLUSION_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="sc-chip"
                  data-testid={`exclude-preset-${preset.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                  onClick={() => applyExclusion(excludePopover.cellRef, preset)}
                >
                  {preset}
                </button>
              ))}
              <button
                type="button"
                className="sc-chip"
                onClick={() => excludeInputRef.current?.focus()}
              >
                Custom reason…
              </button>
            </div>

            {/* Custom Reason Input + Submit */}
            <div className="sc-row" style={{ gap: 6 }}>
              <input
                ref={excludeInputRef}
                autoFocus
                className="sc-input"
                style={{ flex: 1, minWidth: 0 }}
                placeholder="Custom reason…"
                aria-label="Exclusion rationale"
                value={excludePopover.reason}
                onChange={(e) =>
                  setExcludePopover({ ...excludePopover, reason: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyExclusion(excludePopover.cellRef, excludePopover.reason);
                  }
                }}
              />
              <button
                type="button"
                className="sc-btn sc-btn-primary sc-btn-sm"
                onClick={() => applyExclusion(excludePopover.cellRef, excludePopover.reason)}
              >
                Exclude Cell
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
