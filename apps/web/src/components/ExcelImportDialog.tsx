/**
 * File ▸ Import Excel… — rule-based, sheet-by-sheet extraction.
 *
 * Left: the recipe (which sheets, where the titles are, which columns/rows to pull, how to
 * build tables). Right: a live preview of each sheet with the picked cells highlighted and
 * the tables that will be created. Recipes can be saved, reused on the next file, and
 * exported/imported as JSON so a lab can share one "subroutine" for its plate layouts.
 *
 * The file is read in a worker (`workers/excelClient.ts`): while that takes time the dialog says
 * that it is reading and can be canceled. A large workbook stays in the worker, which works out
 * each preview, so a rule can be typed meanwhile. A small one is worked out here, at once. Either
 * way Import takes the tables the preview already made.
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import {
  colIndexToLetters,
  createDefaultExcelRecipe,
  parseExcelRecipeJson,
  serializeExcelRecipe,
  type ExcelFieldRole,
  type ExcelFieldRule,
  type ExcelImportRecipe,
  type ExcelTableCounts,
  type RunExcelRecipeOptions,
  type XlsxCellValue,
} from '@sigcurve/stat-data';
import { useStudio, type ExcelImportSession } from '../store/workspaceStore';
import { slugFilename, triggerFileDownload } from '../store/importers';
import { TABLE_KIND_LABEL } from '../store/projectTree';
import { LocalExcelSource, openExcelSource, type ExcelImportSource, type ExcelReadProgress } from '../workers/excelClient';
import { PREVIEW_COLS, PREVIEW_ROWS, type ExcelPreview, type ExcelPreviewSheet } from '../workers/excelPreview';

const RECIPES_KEY = 'sigcurve:excel-recipes:v1';
const LAST_RECIPE_KEY = 'sigcurve:excel-recipe-last:v1';
/**
 * The "Reading…" window shows only when a read takes longer than this. A small file is read in
 * less (most of it is the worker starting), so it opens as before, with nothing shown in between.
 */
const READING_SHOWN_AFTER_MS = 400;

const EMPTY_PREVIEW: ExcelPreview = { sheets: [], tables: [], tableCounts: [], warnings: [] };

const ROLE_LABEL: Record<ExcelFieldRole, string> = { x: 'X values', y: 'Y data', label: 'Row labels' };

function readStoredRecipe(raw: unknown): ExcelImportRecipe | null {
  const parsed = parseExcelRecipeJson(JSON.stringify(raw));
  return parsed.ok ? parsed.recipe : null;
}

function loadSavedRecipes(): ExcelImportRecipe[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const list = JSON.parse(localStorage.getItem(RECIPES_KEY) ?? '[]');
    return Array.isArray(list) ? list.map(readStoredRecipe).filter((r): r is ExcelImportRecipe => r !== null) : [];
  } catch {
    return [];
  }
}

function storeSavedRecipes(list: ExcelImportRecipe[]) {
  try {
    localStorage.setItem(RECIPES_KEY, JSON.stringify(list));
  } catch {
    // storage full or unavailable: recipes still work for this session
  }
}

function loadLastRecipe(): ExcelImportRecipe | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LAST_RECIPE_KEY);
    return raw ? readStoredRecipe(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

let ruleCounter = 0;
const newRuleId = () => `rule-${Date.now().toString(36)}-${++ruleCounter}`;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A rule that finds exactly this title. */
function titleRule(title: string, role: ExcelFieldRole): ExcelFieldRule {
  return /[*?|]/.test(title)
    ? { id: newRuleId(), role, findBy: 'title', match: 'regex', text: `^${escapeRegex(title.trim())}$` }
    : { id: newRuleId(), role, findBy: 'title', match: 'is', text: title.trim() };
}

function sameTitleRule(rule: ExcelFieldRule, title: string): boolean {
  if (rule.findBy !== 'title') return false;
  const t = title.trim().toLowerCase();
  if (rule.match === 'is') return rule.text.trim().toLowerCase() === t;
  if (rule.match === 'regex') return rule.text === `^${escapeRegex(title.trim())}$`;
  return false;
}

function cellDisplay(v: XlsxCellValue | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6)));
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return v;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "3 columns picked, 8 values, 8 X–Y pairs": what went into a table, so nothing goes missing unseen. */
function TableCounts({ counts, columns }: { counts: ExcelTableCounts | undefined; columns: boolean }) {
  if (!counts) return null;
  const short = counts.pairs !== undefined && counts.pairs < counts.values;
  return (
    <span className="xi-muted" data-testid="xi-table-counts">
      {' '}
      · {plural(counts.fields, columns ? 'column' : 'row')} picked, {plural(counts.values, 'value')}
      {counts.pairs !== undefined && (
        <span className={short ? 'xi-warn' : undefined}>, {plural(counts.pairs, 'X–Y pair')}</span>
      )}
    </span>
  );
}

/** Why a recipe gives no table, in the sheet's own words. */
function nothingToImport(sheets: ExcelPreviewSheet[]): string {
  if (sheets.length === 0) return 'the workbook has no sheets';
  const included = sheets.filter((x) => x.included);
  if (included.length === 0) return 'no sheet name matches the filter';
  const skipped = included.find((x) => !x.ok);
  return skipped ? skipped.message.replace(/^Skipped: /, '') : 'no data found';
}

interface Popover {
  x: number;
  y: number;
  /** Title text (title rule) or null for a position rule. */
  title: string | null;
  /** 0-based column (columns layout) or row (rows layout). */
  line: number;
}

/** What the reading window says the reader is doing. */
function readingLine(progress: ExcelReadProgress | null): string {
  if (progress?.stage === 'preview') return 'Preparing the preview…';
  if (progress?.stage !== 'sheet') return 'Reading…';
  const count = progress.sheetCount ?? 1;
  const which = count > 1 ? `sheet ${(progress.sheetIndex ?? 0) + 1} of ${count}` : 'sheet';
  return progress.sheetName ? `Reading ${which} “${progress.sheetName}”…` : `Reading ${which}…`;
}

/** Shown while a file is read: what is being read, how far it has got, and a way to stop. */
function ExcelReadingWindow({
  fileName,
  progress,
  onCancel,
}: {
  fileName: string;
  progress: ExcelReadProgress | null;
  onCancel: () => void;
}) {
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      cancelRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A share is known only while a worksheet is read; it stops short of 100 until the read is over.
  const percent =
    progress?.stage === 'sheet' && progress.fraction !== undefined
      ? Math.max(0, Math.min(99, Math.floor(progress.fraction * 100)))
      : null;
  return (
    <div className="pw-backdrop" role="dialog" aria-modal="true" aria-label={`Reading ${fileName}`} data-testid="excel-reading">
      <div className="pw-window xi-reading">
        <div className="pw-titlebar">
          <span>
            Import Excel — <strong>{fileName}</strong>
          </span>
        </div>
        <div className="xi-reading-body">
          <div className="xi-reading-line">
            <span className="xi-reading-stage" data-testid="xi-reading-stage">
              {readingLine(progress)}
            </span>
            {percent !== null && (
              <span className="xi-muted" data-testid="xi-reading-percent">
                {percent}%
              </span>
            )}
          </div>
          <div
            className={`xi-reading-bar${percent === null ? ' xi-unknown' : ''}`}
            role="progressbar"
            aria-label={`Reading ${fileName}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
          >
            <span style={percent === null ? undefined : { width: `${percent}%` }} />
          </div>
        </div>
        <div className="pw-footer">
          <span />
          <div className="pw-footer-actions">
            <button type="button" className="pw-btn" data-testid="xi-reading-cancel" autoFocus onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The preview of a recipe. A small workbook held in the window gives it at once, as part of the
 * render. Otherwise it arrives a little later: `pending` says the one shown is for an earlier
 * recipe.
 */
function useExcelPreview(
  source: ExcelImportSource,
  recipe: ExcelImportRecipe,
  onError: (message: string) => void,
): { preview: ExcelPreview; pending: boolean } {
  const immediate = source.immediate;
  const now = useMemo(() => (immediate ? source.previewNow(recipe) : null), [immediate, source, recipe]);
  // The last preview that arrived and the recipe it is for.
  const [late, setLate] = useState<{ recipe: ExcelImportRecipe | null; preview: ExcelPreview }>(() => {
    const first = immediate ? null : source.previewNow(recipe);
    return first ? { recipe, preview: first } : { recipe: null, preview: EMPTY_PREVIEW };
  });
  const lateRecipe = useRef(late.recipe);
  const asked = useRef(0);
  const arrived = useRef(0);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (immediate || lateRecipe.current === recipe) return;
    const mine = ++asked.current;
    source.preview(recipe).then(
      (preview) => {
        // Null: a later edit took this request's place. An answer older than the one shown is dropped.
        if (!preview || mine < arrived.current) return;
        arrived.current = mine;
        lateRecipe.current = recipe;
        setLate({ recipe, preview });
      },
      (err) => onErrorRef.current(err instanceof Error ? err.message : String(err)),
    );
  }, [immediate, source, recipe]);

  if (now) return { preview: now, pending: false };
  return { preview: late.preview, pending: late.recipe !== recipe };
}

export function ExcelImportDialog({ session }: { session: ExcelImportSession }) {
  const s = useStudio();
  const sRef = useRef(s);
  sRef.current = s;
  const { fileName, workbook, file } = session;

  const [firstRecipe] = useState<ExcelImportRecipe>(() => loadLastRecipe() ?? createDefaultExcelRecipe(''));
  // One import comes out of this dialog, so every run uses the same table ids: the tables a
  // preview makes are the ones Import takes.
  const [options] = useState<RunExcelRecipeOptions>(() => ({
    idPrefix: `xl-${Date.now().toString(36)}`,
    sourceFile: fileName,
    combinedName: fileName.replace(/\.[^.]+$/, ''),
  }));

  // A workbook that was read already is used as it is.
  const given = useMemo(() => (workbook ? new LocalExcelSource(workbook, options) : null), [workbook, options]);
  useEffect(() => () => given?.dispose(), [given]);

  // A file is read here: in a worker where there is one, so the window stays usable meanwhile.
  const [read, setRead] = useState<ExcelImportSource | null>(null);
  const [progress, setProgress] = useState<ExcelReadProgress | null>(null);
  const [showReading, setShowReading] = useState(false);
  useEffect(() => {
    if (given || !file) return;
    let live = true;
    let opened: ExcelImportSource | null = null;
    const timer = setTimeout(() => setShowReading(true), READING_SHOWN_AFTER_MS);
    const reading = openExcelSource(file, { recipe: firstRecipe, options }, (p) => {
      if (live) setProgress(p);
    });
    reading.done.then(
      (source) => {
        if (!live) {
          source.dispose();
          return;
        }
        if (source.sheets.length === 0) {
          source.dispose();
          sRef.current.notify(`"${fileName}" has no sheets to import`);
          sRef.current.closeExcelImport();
          return;
        }
        opened = source;
        setRead(source);
      },
      (err) => {
        if (!live) return;
        sRef.current.notify(`Could not read "${fileName}": ${err instanceof Error ? err.message : String(err)}`);
        sRef.current.closeExcelImport();
      },
    );
    return () => {
      live = false;
      clearTimeout(timer);
      // Ends the worker: a read that is still going on stops here.
      reading.cancel();
      opened?.dispose();
      setRead(null);
    };
  }, [given, file, fileName, firstRecipe, options]);

  const source = given ?? read;
  if (source) return <ExcelImportWindow fileName={fileName} source={source} firstRecipe={firstRecipe} />;
  if (!file || !showReading) return null;
  return <ExcelReadingWindow fileName={fileName} progress={progress} onCancel={() => s.closeExcelImport()} />;
}

function ExcelImportWindow({
  fileName,
  source,
  firstRecipe,
}: {
  fileName: string;
  source: ExcelImportSource;
  firstRecipe: ExcelImportRecipe;
}) {
  const s = useStudio();
  const sheets = source.sheets;
  const baseName = fileName.replace(/\.[^.]+$/, '');

  const [recipe, setRecipe] = useState<ExcelImportRecipe>(firstRecipe);
  const [saved, setSaved] = useState<ExcelImportRecipe[]>(loadSavedRecipes);
  const [asFigure, setAsFigure] = useState(true);
  const [figureName, setFigureName] = useState(baseName);
  const [popover, setPopover] = useState<Popover | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const loadInputRef = useRef<HTMLInputElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);

  // `pending`: the preview shown is for an earlier recipe, and the one for this recipe is on its way.
  const { preview: result, pending } = useExcelPreview(source, recipe, (message) =>
    setStatus(`Could not update the preview: ${message}`),
  );
  const firstOk = Math.max(0, result.sheets.findIndex((x) => x.ok));
  const [sheetIndex, setSheetIndex] = useState(firstOk);
  const sheet = sheets[Math.min(sheetIndex, sheets.length - 1)];
  const ex: ExcelPreviewSheet | undefined = result.sheets[Math.min(sheetIndex, result.sheets.length - 1)];

  const close = () => s.closeExcelImport();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (popover) setPopover(null);
      else s.closeExcelImport();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [popover, s]);

  const patch = (p: Partial<ExcelImportRecipe>) => setRecipe((r) => ({ ...r, ...p }));
  const updateRule = (id: string, p: Partial<ExcelFieldRule>) =>
    setRecipe((r) => ({ ...r, fields: r.fields.map((f) => (f.id === id ? { ...f, ...p } : f)) }));
  const removeRule = (id: string) => setRecipe((r) => ({ ...r, fields: r.fields.filter((f) => f.id !== id) }));
  const addRule = (role: ExcelFieldRole) =>
    setRecipe((r) => ({
      ...r,
      fields: [...r.fields, { id: newRuleId(), role, findBy: 'title', match: 'is', text: '' }],
    }));

  const positionText = (layout: ExcelImportRecipe['layout'], line: number) =>
    layout === 'columns' ? colIndexToLetters(line) : String(line + 1);
  const targetsRule = (f: ExcelFieldRule, target: Popover, layout: ExcelImportRecipe['layout']) =>
    target.title !== null
      ? sameTitleRule(f, target.title)
      : f.findBy === 'position' && f.text.trim().toUpperCase() === positionText(layout, target.line);

  /** Set (or clear, with role null) the rule for a title / position picked in the preview. */
  const pick = (target: Popover, role: ExcelFieldRole | null) => {
    // The columns found on the sheet are those of an earlier recipe until the preview catches up.
    if (pending) {
      setPopover(null);
      return;
    }
    setRecipe((r) => {
      // With no rules everything is imported: spell that out first so one change keeps the rest.
      let fields: ExcelFieldRule[] =
        r.fields.length > 0
          ? r.fields
          : (ex?.fields ?? []).map((f) =>
              f.title
                ? titleRule(f.title, f.role)
                : { id: newRuleId(), role: f.role, findBy: 'position', match: 'is', text: positionText(r.layout, f.index) },
            );
      const existing = fields.find((f) => targetsRule(f, target, r.layout));
      if (role === null) return existing ? { ...r, fields: fields.filter((f) => f !== existing) } : r;
      if (existing) {
        fields = fields.map((f) => (f === existing ? { ...f, role } : f));
      } else {
        // Exact picks go first so they win over a wildcard or range rule that also covers this line.
        const rule: ExcelFieldRule =
          target.title !== null
            ? titleRule(target.title, role)
            : { id: newRuleId(), role, findBy: 'position', match: 'is', text: positionText(r.layout, target.line) };
        fields = [rule, ...fields];
      }
      return { ...r, fields };
    });
    setPopover(null);
  };
  const canUnpick = (target: Popover) =>
    recipe.fields.length === 0
      ? fieldByLine.has(target.line)
      : recipe.fields.some((f) => targetsRule(f, target, recipe.layout));

  const openPopover = (e: ReactMouseEvent, title: string | null, line: number) => {
    e.stopPropagation();
    if (pending) return;
    // Position inside the dialog window (it may be transformed by its open animation).
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const win = windowRef.current?.getBoundingClientRect();
    const x = rect.left - (win?.left ?? 0);
    const maxX = (win?.width ?? window.innerWidth) - 200;
    setPopover({ x: Math.max(4, Math.min(x, maxX)), y: rect.bottom - (win?.top ?? 0) + 2, title, line });
  };

  // ── Recipes ────────────────────────────────────────────────────────────────
  const savedMatch = saved.find((r) => r.name === recipe.name);
  const saveRecipe = () => {
    const name = recipe.name.trim() || `Recipe ${saved.length + 1}`;
    const next = { ...recipe, name };
    const list = [...saved.filter((r) => r.name !== name), next].sort((a, b) => a.name.localeCompare(b.name));
    setRecipe(next);
    setSaved(list);
    storeSavedRecipes(list);
    setStatus(`Saved recipe "${name}"`);
  };
  const deleteRecipe = () => {
    if (!savedMatch) return;
    const list = saved.filter((r) => r !== savedMatch);
    setSaved(list);
    storeSavedRecipes(list);
    setStatus(`Deleted recipe "${savedMatch.name}"`);
  };
  const exportRecipe = () => {
    const name = recipe.name.trim() || 'excel-recipe';
    triggerFileDownload(slugFilename(name, 'sigcurve-recipe.json'), serializeExcelRecipe({ ...recipe, name }), 'application/json');
  };
  const loadRecipeFile = async (file: File | undefined) => {
    if (!file) return;
    const parsed = parseExcelRecipeJson(await file.text());
    if (!parsed.ok) {
      setStatus(parsed.error);
      return;
    }
    setRecipe(parsed.recipe);
    setStatus(`Loaded recipe "${parsed.recipe.name || file.name}"`);
  };

  // ── Import ─────────────────────────────────────────────────────────────────
  // The tables are the ones the preview made for this recipe. Only when the recipe was edited
  // since (a large workbook, a preview still on its way) is it run once more, for the new recipe.
  const runImport = () => {
    if (importing) return;
    setImporting(true);
    source.tables(recipe).then(
      (tables) => {
        if (tables.length === 0) {
          setImporting(false);
          return;
        }
        try {
          localStorage.setItem(LAST_RECIPE_KEY, JSON.stringify(recipe));
        } catch {
          // ignore
        }
        s.importExcelTables({
          tables,
          fileName,
          recipeName: recipe.name,
          figureName: asFigure ? figureName : undefined,
        });
      },
      (err) => {
        setImporting(false);
        setStatus(`Could not import: ${err instanceof Error ? err.message : String(err)}`);
      },
    );
  };

  // ── Preview grid ───────────────────────────────────────────────────────────
  const rows = sheet?.rows ?? [];
  const rowCount = sheet?.rowCount ?? 0;
  const nRows = Math.min(rows.length, PREVIEW_ROWS);
  const nCols = Math.min(PREVIEW_COLS, rows.slice(0, nRows).reduce((m, r) => Math.max(m, r.length), 0));
  const columns = recipe.layout === 'columns';
  // The grid is colored by what the preview found. While a preview is on its way that is still the
  // earlier recipe's, laid out its way.
  const foundColumns = ex ? ex.layout === 'columns' : columns;
  const fieldByLine = new Map((ex?.fields ?? []).map((f) => [f.index, f]));
  const unitsFrom = ex ? ex.dataStart - ex.skippedLines : 0;

  const cellClass = (r: number, c: number): string => {
    if (!ex || !ex.included) return 'xi-cell xi-out';
    const line = foundColumns ? c : r;
    const pos = foundColumns ? r : c;
    const field = fieldByLine.get(line);
    const classes = ['xi-cell'];
    if (pos === ex.headerIndex) {
      classes.push('xi-hdr');
      if (field) classes.push(`xi-hdr-${field.role}`);
    } else if (ex.ok && pos >= ex.dataStart && pos < ex.dataEnd) {
      classes.push(field ? `xi-role-${field.role}` : 'xi-in');
    } else if (ex.skippedLines > 0 && pos >= unitsFrom && pos < ex.dataStart) {
      classes.push('xi-units');
    } else {
      classes.push('xi-out');
    }
    return classes.join(' ');
  };

  const okSheets = result.sheets.filter((x) => x.ok).length;
  const tableCount = result.tables.length;
  const emptyReason = tableCount === 0 ? nothingToImport(result.sheets) : null;
  const headerChoice =
    columns
      ? recipe.headerRow === 'auto' || recipe.headerRow === 'none'
        ? recipe.headerRow
        : String(recipe.headerRow)
      : recipe.labelColumn;
  const detectedHeader =
    ex && ex.headerIndex !== null ? (columns ? `row ${ex.headerIndex + 1}` : `column ${colIndexToLetters(ex.headerIndex)}`) : 'none';

  return (
    <div
      className="pw-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Import Excel: ${fileName}`}
      data-testid="excel-import-dialog"
      data-preview={pending ? 'updating' : 'ready'}
      onMouseDown={() => setPopover(null)}
    >
      <div className="pw-window xi-window" ref={windowRef}>
        <div className="pw-titlebar">
          <span>
            Import Excel — <strong>{fileName}</strong>{' '}
            <span className="xi-muted">
              ({sheets.length} sheet{sheets.length === 1 ? '' : 's'})
            </span>
          </span>
          <button type="button" className="pw-close" aria-label="Close" onClick={close}>
            ×
          </button>
        </div>

        <div className="xi-body">
          {/* ── Recipe ─────────────────────────────────────────────── */}
          <section className="xi-rules" aria-label="Extraction rules">
            <div className="xi-recipe-bar">
              <select
                className="pw-select xi-grow"
                data-testid="xi-recipe-select"
                value={savedMatch ? savedMatch.name : ''}
                onChange={(e) => {
                  const chosen = saved.find((r) => r.name === e.target.value);
                  setRecipe(chosen ? { ...chosen } : createDefaultExcelRecipe(''));
                  setStatus(chosen ? `Loaded recipe "${chosen.name}"` : null);
                }}
                aria-label="Saved recipes"
              >
                <option value="">{saved.length ? 'Saved recipes…' : 'No saved recipes yet'}</option>
                {saved.map((r) => (
                  <option key={r.name} value={r.name}>
                    {r.name}
                  </option>
                ))}
              </select>
              <button type="button" className="xi-link" data-testid="xi-recipe-load" onClick={() => loadInputRef.current?.click()}>
                Load file…
              </button>
              <input
                ref={loadInputRef}
                type="file"
                accept=".json"
                hidden
                onChange={(e) => {
                  void loadRecipeFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
            <div className="xi-recipe-bar">
              <input
                className="pw-input xi-grow"
                data-testid="xi-recipe-name"
                placeholder="Recipe name, e.g. Kinase plate layout"
                value={recipe.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
              <button type="button" className="pw-btn xi-btn-sm" data-testid="xi-recipe-save" onClick={saveRecipe}>
                {savedMatch ? 'Update' : 'Save'}
              </button>
              <button type="button" className="xi-link" data-testid="xi-recipe-export" onClick={exportRecipe}>
                Export
              </button>
              {savedMatch && (
                <button type="button" className="xi-link xi-danger" data-testid="xi-recipe-delete" onClick={deleteRecipe}>
                  Delete
                </button>
              )}
            </div>
            {status && <div className="xi-status">{status}</div>}

            <div className="pw-section">1. Sheets</div>
            <div className="xi-group">
              <label className="pw-radio" data-testid="xi-sheet-mode-all">
                <input
                  type="radio"
                  checked={recipe.sheets.include === 'all'}
                  onChange={() => patch({ sheets: { ...recipe.sheets, include: 'all' } })}
                />
                Every sheet in the workbook
              </label>
              <label className="pw-radio" data-testid="xi-sheet-mode-matching">
                <input
                  type="radio"
                  checked={recipe.sheets.include === 'matching'}
                  onChange={() => patch({ sheets: { ...recipe.sheets, include: 'matching' } })}
                />
                Only sheets named
                <input
                  className="pw-input xi-grow"
                  data-testid="xi-sheet-pattern"
                  placeholder="Exp* | Plate ?"
                  value={recipe.sheets.pattern}
                  onFocus={() => patch({ sheets: { ...recipe.sheets, include: 'matching' } })}
                  onChange={(e) => patch({ sheets: { include: 'matching', pattern: e.target.value } })}
                />
              </label>
            </div>

            <div className="pw-section">2. Titles</div>
            <div className="xi-group">
              <label className="pw-radio" data-testid="xi-layout-columns">
                <input type="radio" checked={columns} onChange={() => patch({ layout: 'columns' })} />
                In a row across the top, data down the columns
              </label>
              <label className="pw-radio" data-testid="xi-layout-rows">
                <input type="radio" checked={!columns} onChange={() => patch({ layout: 'rows' })} />
                In a column down the side, data across the rows
              </label>
              <label className="pw-field xi-indent">
                {columns ? 'Title row' : 'Title column'}
                <select
                  className="pw-select xi-narrow"
                  data-testid={columns ? 'xi-header-row' : 'xi-label-col'}
                  value={headerChoice}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (columns) patch({ headerRow: v === 'auto' || v === 'none' ? v : Number(v) });
                    else patch({ labelColumn: v });
                  }}
                >
                  <option value="auto">Find it</option>
                  <option value="none">None</option>
                  {Array.from({ length: columns ? 40 : 26 }, (_, i) =>
                    columns ? (
                      <option key={i} value={String(i + 1)}>
                        Row {i + 1}
                      </option>
                    ) : (
                      <option key={i} value={colIndexToLetters(i)}>
                        Column {colIndexToLetters(i)}
                      </option>
                    ),
                  )}
                </select>
                <span className="xi-muted">on this sheet: {detectedHeader}</span>
              </label>
              <label className="pw-check xi-check">
                <input
                  type="checkbox"
                  data-testid="xi-stop-blank"
                  checked={recipe.stopAtBlank}
                  onChange={(e) => patch({ stopAtBlank: e.target.checked })}
                />
                Stop at the first blank {columns ? 'row' : 'column'} (ignores notes and summaries below)
              </label>
            </div>

            <div className="pw-section">3. What to extract</div>
            <div className="xi-group">
              {recipe.fields.length === 0 ? (
                <p className="xi-empty">
                  Nothing listed, so every {columns ? 'column' : 'row'} with data is imported. Click a title in the preview, or add a
                  rule below.
                </p>
              ) : (
                <div className="xi-rule-list">
                  {recipe.fields.map((rule, i) => (
                    <div key={rule.id} className={`xi-rule xi-rule-${rule.role}`} data-testid={`xi-rule-${i}`}>
                      <div className="xi-rule-line">
                        <select
                          className="pw-select xi-sel"
                          aria-label="Use as"
                          data-testid={`xi-rule-${i}-role`}
                          value={rule.role}
                          onChange={(e) => updateRule(rule.id, { role: e.target.value as ExcelFieldRole })}
                        >
                          <option value="y">Y data</option>
                          <option value="x">X values</option>
                          <option value="label">Row labels</option>
                        </select>
                        <span className="xi-muted">from</span>
                        <select
                          className="pw-select xi-sel"
                          aria-label="Find by"
                          data-testid={`xi-rule-${i}-findby`}
                          value={rule.findBy}
                          onChange={(e) => updateRule(rule.id, { findBy: e.target.value as ExcelFieldRule['findBy'] })}
                        >
                          <option value="title">title</option>
                          <option value="position">{columns ? 'column letters' : 'row numbers'}</option>
                        </select>
                        {rule.findBy === 'title' && (
                          <select
                            className="pw-select xi-sel"
                            aria-label="Match"
                            data-testid={`xi-rule-${i}-match`}
                            value={rule.match}
                            onChange={(e) => updateRule(rule.id, { match: e.target.value as ExcelFieldRule['match'] })}
                          >
                            <option value="is">is</option>
                            <option value="contains">contains</option>
                            <option value="regex">regex</option>
                          </select>
                        )}
                        <button
                          type="button"
                          className="xi-remove"
                          aria-label="Remove rule"
                          data-testid={`xi-rule-${i}-remove`}
                          onClick={() => removeRule(rule.id)}
                        >
                          ×
                        </button>
                      </div>
                      <div className="xi-rule-line">
                        <input
                          className="pw-input xi-grow"
                          data-testid={`xi-rule-${i}-text`}
                          placeholder={
                            rule.findBy === 'position'
                              ? columns
                                ? 'B   or   C:F   or   B, D, F'
                                : '3   or   5:9'
                              : rule.match === 'regex'
                                ? '^rep\\s*\\d+$'
                                : 'Dose | Conc*   (* and ? are wildcards)'
                          }
                          value={rule.text}
                          onChange={(e) => updateRule(rule.id, { text: e.target.value })}
                        />
                        <input
                          className="pw-input xi-rename"
                          data-testid={`xi-rule-${i}-rename`}
                          placeholder="rename"
                          title="Optional new name. Y columns that share a name become replicates in an XY table."
                          value={rule.rename ?? ''}
                          onChange={(e) => updateRule(rule.id, { rename: e.target.value || undefined })}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="xi-add-row">
                <span className="xi-muted">Add:</span>
                <button type="button" className="xi-chip xi-chip-x" data-testid="xi-add-x" onClick={() => addRule('x')}>
                  + X values
                </button>
                <button type="button" className="xi-chip xi-chip-y" data-testid="xi-add-y" onClick={() => addRule('y')}>
                  + Y data
                </button>
                <button type="button" className="xi-chip xi-chip-label" data-testid="xi-add-label" onClick={() => addRule('label')}>
                  + Row labels
                </button>
                {recipe.fields.length > 0 && (
                  <button type="button" className="xi-link" onClick={() => patch({ fields: [] })}>
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="pw-section">4. Tables</div>
            <div className="xi-group">
              <label className="pw-field">
                <span className="xi-label">Table type</span>
                <select
                  className="pw-select xi-wide"
                  data-testid="xi-table-kind"
                  value={recipe.tableKind}
                  onChange={(e) => patch({ tableKind: e.target.value as ExcelImportRecipe['tableKind'] })}
                >
                  <option value="auto">Automatic (XY when an X is chosen)</option>
                  <option value="xy">XY</option>
                  <option value="column">Column</option>
                  <option value="multiple_variables">Multiple variables</option>
                </select>
              </label>
              <label className="pw-field">
                <span className="xi-label">Sheets become</span>
                <select
                  className="pw-select xi-wide"
                  data-testid="xi-combine"
                  value={recipe.combine}
                  onChange={(e) => patch({ combine: e.target.value as ExcelImportRecipe['combine'] })}
                >
                  <option value="separate">One table per sheet</option>
                  <option value="side_by_side">One table, sheets side by side</option>
                  <option value="stacked">One table, sheets stacked (pooled)</option>
                </select>
              </label>
            </div>
          </section>

          {/* ── Preview ────────────────────────────────────────────── */}
          <section className={`xi-preview${pending ? ' xi-stale' : ''}`} aria-label="Preview" aria-busy={pending}>
            <div className="xi-sheet-tabs" role="tablist" aria-label="Sheets">
              {sheets.map((sh, i) => {
                const info = result.sheets[i];
                const state = !info?.included ? 'off' : info.ok ? (info.warnings.length ? 'warn' : 'ok') : 'skip';
                return (
                  <button
                    key={`${sh.name}-${i}`}
                    type="button"
                    role="tab"
                    aria-selected={i === sheetIndex}
                    className={`xi-sheet-tab xi-sheet-${state} ${i === sheetIndex ? 'active' : ''}`}
                    data-testid={`xi-sheet-tab-${i}`}
                    title={info?.message}
                    onClick={() => setSheetIndex(i)}
                  >
                    <span className="xi-dot" aria-hidden />
                    {sh.name}
                  </button>
                );
              })}
            </div>

            <div className="xi-sheet-status" data-testid="xi-sheet-status">
              <strong>{sheet?.name}</strong>: {ex?.message ?? ''}
              {ex?.skippedLines ? ` · skipped ${ex.skippedLines} units line${ex.skippedLines === 1 ? '' : 's'}` : ''}
              {ex?.warnings.length ? <span className="xi-warn"> · {ex.warnings.join(' · ')}</span> : null}
            </div>

            <div className="xi-grid-wrap" data-testid="xi-grid">
              {nRows === 0 ? (
                <div className="xi-empty xi-pad">This sheet is empty.</div>
              ) : (
                <table className="xi-grid">
                  <thead>
                    <tr>
                      <th className="xi-corner" />
                      {Array.from({ length: nCols }, (_, c) => {
                        const field = foundColumns ? fieldByLine.get(c) : undefined;
                        return (
                          <th
                            key={c}
                            className={`xi-colhead ${field ? `xi-hdr-${field.role}` : ''} ${columns && !pending ? 'xi-clickable' : ''}`}
                            title={columns ? `Pick column ${colIndexToLetters(c)} by position` : undefined}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={columns ? (e) => openPopover(e, null, c) : undefined}
                          >
                            {colIndexToLetters(c)}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: nRows }, (_, r) => {
                      const field = !foundColumns ? fieldByLine.get(r) : undefined;
                      return (
                        <tr key={r}>
                          <th
                            className={`xi-rowhead ${field ? `xi-hdr-${field.role}` : ''} ${!columns && !pending ? 'xi-clickable' : ''}`}
                            title={!columns ? `Pick row ${r + 1} by position` : undefined}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={!columns ? (e) => openPopover(e, null, r) : undefined}
                          >
                            {r + 1}
                          </th>
                          {Array.from({ length: nCols }, (_, c) => {
                            const v = rows[r]?.[c];
                            const text = cellDisplay(v);
                            const isTitle = !pending && ex?.headerIndex === (foundColumns ? r : c) && text !== '';
                            return (
                              <td
                                key={c}
                                className={`${cellClass(r, c)} ${typeof v === 'number' ? 'xi-num' : ''} ${isTitle ? 'xi-clickable' : ''}`}
                                title={isTitle ? `Click to choose how "${text}" is used` : text.length > 18 ? text : undefined}
                                onMouseDown={isTitle ? (e) => e.stopPropagation() : undefined}
                                onClick={isTitle ? (e) => openPopover(e, text, columns ? c : r) : undefined}
                              >
                                {text}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {rowCount > PREVIEW_ROWS && (
                <div className="xi-muted xi-pad">Showing the first {PREVIEW_ROWS} of {rowCount} rows.</div>
              )}
            </div>

            <div className="xi-legend" aria-hidden>
              <span className="xi-key xi-role-x">X values</span>
              <span className="xi-key xi-role-y">Y data</span>
              <span className="xi-key xi-role-label">Row labels</span>
              <span className="xi-key xi-hdr">Titles</span>
              <span className="xi-key xi-units">Skipped</span>
              <span className="xi-muted">Click a title (or a {columns ? 'column letter' : 'row number'}) to pick it.</span>
            </div>

            <div className="xi-result" data-testid="xi-result">
              <div className="xi-result-head" data-testid="xi-result-head">
                {emptyReason !== null
                  ? `Nothing to import: ${emptyReason}`
                  : `Will create ${tableCount} table${tableCount === 1 ? '' : 's'} from ${okSheets} of ${sheets.length} sheet${sheets.length === 1 ? '' : 's'}`}
                {pending && (
                  <span className="xi-muted" data-testid="xi-updating">
                    {' '}
                    · Updating…
                  </span>
                )}
              </div>
              <ul className="xi-result-list">
                {result.tables.slice(0, 12).map((t, i) => (
                  <li key={t.id}>
                    {asFigure && <span className="xi-panel-badge">{String.fromCharCode(97 + (i % 26))}</span>}
                    <strong>{t.name}</strong> <span className="xi-muted">· {TABLE_KIND_LABEL[t.kind]} · {t.shape}</span>
                    <TableCounts counts={result.tableCounts[i]} columns={columns} />
                  </li>
                ))}
                {tableCount > 12 && <li className="xi-muted">…and {tableCount - 12} more</li>}
              </ul>
              {result.warnings.length > 0 && (
                <details className="xi-warnings">
                  <summary>
                    {result.warnings.length} note{result.warnings.length === 1 ? '' : 's'}
                  </summary>
                  <ul>
                    {result.warnings.slice(0, 40).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </section>
        </div>

        <div className="pw-footer">
          <div className="xi-footer-left">
            <label className="pw-check">
              <input type="checkbox" data-testid="xi-as-figure" checked={asFigure} onChange={(e) => setAsFigure(e.target.checked)} />
              Put the tables in a new figure, one panel each, named
            </label>
            <input
              className="pw-input xi-figure-name"
              data-testid="xi-figure-name"
              value={figureName}
              disabled={!asFigure}
              onChange={(e) => setFigureName(e.target.value)}
            />
          </div>
          <div className="pw-footer-actions">
            <button type="button" className="pw-btn" data-testid="xi-cancel" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="pw-btn pw-btn-primary"
              data-testid="xi-import-btn"
              disabled={tableCount === 0 || importing}
              title={emptyReason !== null ? `Nothing to import: ${emptyReason}` : undefined}
              onClick={runImport}
            >
              {importing ? 'Importing…' : <>Import {tableCount > 0 ? `${tableCount} table${tableCount === 1 ? '' : 's'}` : ''}</>}
            </button>
          </div>
        </div>

        {popover && (
          <div
            className="xi-popover"
            style={{ left: popover.x, top: popover.y }}
            role="menu"
            data-testid="xi-popover"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="xi-popover-head">
              {popover.title !== null
                ? `“${popover.title}”`
                : columns
                  ? `Column ${colIndexToLetters(popover.line)}`
                  : `Row ${popover.line + 1}`}
            </div>
            {(['x', 'y', 'label'] as ExcelFieldRole[]).map((role) => (
              <button
                key={role}
                type="button"
                role="menuitem"
                className={`xi-popover-item xi-chip-${role} ${fieldByLine.get(popover.line)?.role === role ? 'current' : ''}`}
                data-testid={`xi-pick-${role}`}
                onClick={() => pick(popover, role)}
              >
                Use as {ROLE_LABEL[role]}
              </button>
            ))}
            {canUnpick(popover) && (
              <button
                type="button"
                role="menuitem"
                className="xi-popover-item"
                data-testid="xi-pick-none"
                onClick={() => pick(popover, null)}
              >
                Don’t import
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
