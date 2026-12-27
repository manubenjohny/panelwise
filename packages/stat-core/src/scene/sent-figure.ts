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

/** Do a table's columns carry exactly the names sent? */
export function hasSentGroups(columns: readonly { name: string }[], sent: SentValuesTable): boolean {
  const names = new Set(columns.map((c) => same(c.name)));
  return names.size === sent.columns.length && sent.columns.every((c) => names.has(same(c.name)));
}

/**
 * The columns after new values arrived, in the order sent. A column whose name was there keeps
 * its id, and with it its colour, its hidden state and its place in every graph.
 */
export function mergeSentColumns(existing: readonly NumericDataColumn[], sent: SentValuesTable): NumericDataColumn[] {
  const byName = new Map(existing.map((c) => [same(c.name), c]));
  const taken = new Set(existing.map((c) => c.id));
  let n = existing.length;
  return sent.columns.map((c) => {
    const old = byName.get(same(c.name));
    if (old) return { ...old, name: c.name, values: [...c.values] };
    let id = `col-${(n += 1)}`;
    while (taken.has(id)) id = `col-${(n += 1)}`;
    taken.add(id);
    return { id, name: c.name, values: [...c.values] };
  });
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
