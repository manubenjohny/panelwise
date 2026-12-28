/**
 * Figures another program sends with a link.
 *
 * An analysis program (FlowFRET) writes one line of JSON into the SVG it hands over, in a
 * `<metadata id="panelwise-link">` element. `key` is the same whenever the same plot is sent, so
 * a plot that arrives again replaces the one already in the figure, in its place and size. A link
 * of the kind `values` carries a table instead: it becomes a graph drawn here, and new values
 * fill the same table, so the graph keeps its look.
 */
import type { ColumnTable, NumericDataColumn, WorkspaceAsset } from '../schema/types.js';

export interface SentValuesTable {
  title: string;
  /** Axis title, written as labels are written here (`𝘒_{d}`). */
  yTitle?: string;
  log?: boolean;
  /** Some of the program's values only: fills a table that holds the same groups, never another. */
  part?: boolean;
  columns: Array<{ name: string; values: number[] }>;
  /** Entries the program left out (no measured value). */
  leftOut?: number;
}

export interface SentFigureLink {
  app: string;
  version?: string;
  kind: 'plot' | 'values';
  key: string;
  /** Finds the plot when its key is new (files loaded again in the other program). */
  alt?: string;
  name?: string;
  table?: SentValuesTable;
}

/** What an asset remembers of the link it arrived with. */
export type AssetSource = NonNullable<WorkspaceAsset['source']>;

const MARK = /<metadata\s+id="panelwise-link"\s*>([\s\S]*?)<\/metadata>/;
const MAX_COLUMNS = 256;
const MAX_VALUES = 5000;

const text = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined;

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(x?)([0-9a-fA-F]+);/g, (_, hex: string, n: string) => String.fromCodePoint(parseInt(n, hex ? 16 : 10)))
    .replace(/&amp;/g, '&');
}

function readTable(raw: unknown): SentValuesTable | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Record<string, unknown>;
  if (!Array.isArray(t.columns) || t.columns.length === 0 || t.columns.length > MAX_COLUMNS) return undefined;
  const columns: SentValuesTable['columns'] = [];
  const names = new Set<string>();
  for (const c of t.columns as Array<Record<string, unknown>>) {
    const name = text(c?.name, 200)?.trim();
    if (!name || names.has(name) || !Array.isArray(c.values) || c.values.length > MAX_VALUES) return undefined;
    if (!c.values.every((v) => typeof v === 'number' && Number.isFinite(v))) return undefined;
    names.add(name);
    columns.push({ name, values: c.values as number[] });
  }
  return {
    title: text(t.title, 200) ?? 'Values',
    yTitle: text(t.yTitle, 200),
    log: t.log === true,
    part: t.part === true,
    columns,
    leftOut: typeof t.leftOut === 'number' && t.leftOut > 0 ? Math.round(t.leftOut) : undefined,
  };
}

/** The link an SVG carries, or null. Anything unexpected in it means no link: the SVG is then a plain drawing. */
export function readSentFigureLink(svgText: string): SentFigureLink | null {
  const found = MARK.exec(svgText.length > 400_000 ? svgText.slice(0, 400_000) : svgText);
  if (!found) return null;
  try {
    const raw = JSON.parse(unescapeXml(found[1])) as Record<string, unknown>;
    const app = text(raw.app, 64);
    const key = text(raw.key, 300);
    if (raw.panelwise !== 1 || !app || !key) return null;
    const table = raw.kind === 'values' ? readTable(raw.table) : undefined;
    if (raw.kind === 'values' && !table) return null;
    return {
      app,
      key,
      kind: table ? 'values' : 'plot',
      version: text(raw.version, 32),
      alt: text(raw.alt, 400),
      name: text(raw.name, 200),
      table,
    };
  } catch {
    return null;
  }
}

export function sentAssetSource(link: SentFigureLink): AssetSource {
  return { app: link.app, key: link.key, ...(link.alt ? { alt: link.alt } : {}) };
}

/** Is the asset the same plot as the link: by key, or by the other name when the key is new? */
export function isSentSource(source: WorkspaceAsset['source'], link: SentFigureLink): boolean {
  if (!source || source.app !== link.app) return false;
  return source.key === link.key || (Boolean(link.alt) && source.alt === link.alt);
}

const same = (a: string) => a.trim().toLowerCase();

/** Per column id, the name its values were sent under: a column the user renamed still takes them. */
export function sentColumnNames(table: Pick<ColumnTable, 'metadata'> | undefined): Record<string, string> {
  const raw = table?.metadata?.sentNames;
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [id, name] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof name === 'string' && name) out[id] = name;
    }
    return out;
  } catch {
    return {};
  }
}

/** Do a table's columns carry exactly the groups sent? By the name each was sent under, where that is known. */
export function hasSentGroups(
  columns: readonly { id?: string; name: string }[],
  sent: SentValuesTable,
  known: Readonly<Record<string, string>> = {},
): boolean {
  const names = new Set(columns.map((c) => same((c.id !== undefined && known[c.id]) || c.name)));
  return names.size === sent.columns.length && sent.columns.every((c) => names.has(same(c.name)));
}

export interface SentColumnsMerge {
  columns: NumericDataColumn[];
  /** Per column id, the name its values were sent under. */
  sentNames: Record<string, string>;
  /** Groups that went into a column of another name, found by its place in the table. */
  paired: Array<{ sent: string; kept: string }>;
}

/**
 * The columns after new values arrived, in the order sent. A group goes into the column that
 * took it before (`known`), also when the user has renamed that column; else into the column of
 * its name. The column keeps its id and its name, and so its colour, its hidden state and its
 * place in every graph.
 *
 * A table filled by hand (nothing known) with as many columns, in the same order, of which a few
 * have other names: those are the user's names for the same groups, and they take the groups
 * that stand in their places. Two thirds of the names must agree for that.
 */
export function mergeSentColumnsNamed(
  existing: readonly NumericDataColumn[],
  sent: SentValuesTable,
  known: Readonly<Record<string, string>> = {},
): SentColumnsMerge {
  const used = new Set<string>();
  const pick: Array<NumericDataColumn | undefined> = sent.columns.map(() => undefined);
  const take = (i: number, c: NumericDataColumn | undefined) => {
    if (!c || pick[i] || used.has(c.id)) return;
    pick[i] = c;
    used.add(c.id);
  };
  sent.columns.forEach((c, i) => take(i, existing.find((e) => !used.has(e.id) && known[e.id] !== undefined && same(known[e.id]) === same(c.name))));
  sent.columns.forEach((c, i) => take(i, existing.find((e) => !used.has(e.id) && same(e.name) === same(c.name))));

  const paired: SentColumnsMerge['paired'] = [];
  const matched = pick.filter(Boolean).length;
  const inPlace = pick.every((p, i) => !p || p === existing[i]);
  if (
    Object.keys(known).length === 0 &&
    existing.length === sent.columns.length &&
    matched < existing.length &&
    matched * 3 >= existing.length * 2 &&
    inPlace
  ) {
    sent.columns.forEach((c, i) => {
      if (pick[i]) return;
      paired.push({ sent: c.name, kept: existing[i].name });
      take(i, existing[i]);
    });
  }

  const taken = new Set(existing.map((c) => c.id));
  let n = existing.length;
  const sentNames: Record<string, string> = {};
  const columns = sent.columns.map((c, i) => {
    const old = pick[i];
    if (old) {
      sentNames[old.id] = c.name;
      return { ...old, values: [...c.values] };
    }
    let id = `col-${(n += 1)}`;
    while (taken.has(id)) id = `col-${(n += 1)}`;
    taken.add(id);
    sentNames[id] = c.name;
    return { id, name: c.name, values: [...c.values] };
  });
  return { columns, sentNames, paired };
}

/** The columns alone, of {@link mergeSentColumnsNamed}. */
export function mergeSentColumns(
  existing: readonly NumericDataColumn[],
  sent: SentValuesTable,
  known: Readonly<Record<string, string>> = {},
): NumericDataColumn[] {
  return mergeSentColumnsNamed(existing, sent, known).columns;
}

/** Table metadata that says where its values come from. */
export function sentTableMetadata(link: SentFigureLink): Record<string, string | boolean> {
  return { sentFromApp: link.app, sentFromKey: link.key, sentFromPart: link.table?.part === true };
}

/** Does the table hold values of this link (the same program, analysis and kind of selection)? */
export function isSentTable(table: Pick<ColumnTable, 'metadata'>, link: SentFigureLink): boolean {
  const m = table.metadata;
  return m?.sentFromApp === link.app && m?.sentFromKey === link.key && (m?.sentFromPart === true) === (link.table?.part === true);
}
