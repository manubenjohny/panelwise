/**
 * The data sets of a graph as one list: drag a row to any place, show or hide it, recolour it, and
 * open it for its name, symbol, line, bar and error bar. Every row can give its looks to all.
 *
 * Which settings a row offers comes from `seriesStyleOptions`, so nothing here is without effect on
 * the graph at hand. Order, names and visibility belong to the graph: the data table and its
 * analyses stay as they are.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  graphSeries,
  hasOwnLook,
  hasSeriesBarStyle,
  hiddenSeriesIds,
  inSeriesOrder,
  placeSeries,
  reverseSeries,
  seriesDrawsLine,
  seriesLook,
  seriesStyleOptions,
  withSeriesLookForAll,
  type AnalysisResult,
  type DataTable,
  type PlotMarkerShape,
  type PlotSpec,
  type SeriesStyleOverride,
} from '@sigcurve/stat-core';
import { RichLabel } from '../TextScriptBar';
import { Icon } from '../UI';
import { NumField } from '../traces/traceControls';
import { NESTED_DEFAULTS } from './GraphLookControls';
import { ColourSwatch, SeriesSymbolStyleControls, type SeriesStylePatch } from './SeriesSymbolStyleControls';

const SHAPES: ReadonlyArray<{ id: PlotMarkerShape; label: string }> = [
  { id: 'circle', label: '● Circle' },
  { id: 'square', label: '■ Square' },
  { id: 'triangle', label: '▲ Triangle' },
  { id: 'triangle-down', label: '▼ Triangle down' },
  { id: 'diamond', label: '◆ Diamond' },
  { id: 'cross', label: '× Cross' },
  { id: 'plus', label: '+ Plus' },
];

const FILL_NAMES = { bar: 'Bar', box: 'Box', violin: 'Violin', slice: 'Slice' } as const;

/** Distance (px) a pressed handle moves before it is a drag. */
const DRAG_PX = 4;
/** The panel scrolls while a row is held this close (px) to its top or bottom. */
const SCROLL_EDGE_PX = 36;

export interface DataSetsControlsProps {
  plot: PlotSpec;
  table: DataTable | undefined;
  results: readonly AnalysisResult[];
  /** The graph's palette, for data sets without a colour of their own. */
  palette: readonly string[];
  /** The data set picked on the graph, whose row opens. */
  selectedId?: string;
  onPlot: (fn: (p: PlotSpec) => PlotSpec, summary?: string) => void;
}

/** Values coloured by experiment have no colour of their group: giving a group one switches to it. */
function colouredByGroup(plot: PlotSpec, table: DataTable | undefined): Partial<PlotSpec> {
  return table?.kind === 'nested' ? { superplot: { ...NESTED_DEFAULTS, ...plot.superplot, colorBy: 'group' } } : {};
}

export function DataSetsControls({ plot, table, results, palette, selectedId, onPlot }: DataSetsControlsProps) {
  const all = graphSeries(plot, table, results);
  const options = seriesStyleOptions(plot, table, results);
  const hidden = hiddenSeriesIds(plot, all);
  const rows = inSeriesOrder(all, plot.seriesOrder);
  const [openId, setOpenId] = useState<string | null>(all.length === 1 ? all[0]!.id : null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ id: string; to: number; lineY: number } | null>(null);
  const press = useRef<{ id: string; startY: number; y: number; timer: number } | null>(null);
  /** The press became a drag: the click that ends it does not open the row. */
  const moved = useRef(false);

  useEffect(() => {
    if (!selectedId) return;
    setOpenId(selectedId);
    const row = listRef.current?.querySelector(`[data-series="${CSS.escape(selectedId)}"]`);
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);
  useEffect(() => () => window.clearInterval(press.current?.timer), []);

  const patch = (id: string, p: SeriesStylePatch, summary?: string) =>
    onPlot((spec) => {
      const own = spec.seriesStyles.find((st) => st.seriesId === id);
      const next: SeriesStyleOverride = { ...own, ...p, seriesId: id };
      return {
        ...spec,
        seriesStyles: own ? spec.seriesStyles.map((st) => (st === own ? next : st)) : [...spec.seriesStyles, next],
        ...(p.color ? colouredByGroup(spec, table) : {}),
      };
    }, summary);
  const place = (id: string, to: number, name: string) =>
    onPlot((p) => ({ ...p, seriesOrder: placeSeries(all, p.seriesOrder, id, to) }), `Moved ${name} on the graph`);

  // ── Dragging a row ──────────────────────────────────────────────────────────
  /** Place among the other rows, and where to draw the line, for a pointer at `clientY`. */
  const dropAt = (id: string, clientY: number): { to: number; lineY: number } | null => {
    const list = listRef.current;
    if (!list) return null;
    const top = list.getBoundingClientRect().top;
    const others = [...list.querySelectorAll<HTMLElement>('[data-series]')].filter((el) => el.dataset.series !== id).map((el) => el.getBoundingClientRect());
    const to = others.filter((r) => r.top + r.height / 2 < clientY).length;
    const before = others[to - 1];
    const after = others[to];
    const y = before && after ? (before.bottom + after.top) / 2 : before ? before.bottom + 2 : after ? after.top - 2 : top;
    return { to, lineY: y - top };
  };
  const track = () => {
    const p = press.current;
    if (!p) return;
    const drop = dropAt(p.id, p.y);
    if (drop) setDrag({ id: p.id, ...drop });
  };
  const scrollParent = (): HTMLElement | null => {
    for (let el = listRef.current?.parentElement ?? null; el; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el;
    }
    return null;
  };
  const endDrag = (commit: boolean) => {
    const p = press.current;
    window.clearInterval(p?.timer);
    press.current = null;
    if (commit && p && drag) place(p.id, drag.to, all.find((s) => s.id === p.id)?.name ?? 'data set');
    setDrag(null);
  };
  const dragProps = (id: string) => ({
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      moved.current = false;
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      const panel = scrollParent();
      const timer = window.setInterval(() => {
        const p = press.current;
        if (!p || !panel || Math.abs(p.y - p.startY) < DRAG_PX) return;
        const box = panel.getBoundingClientRect();
        const by = p.y < box.top + SCROLL_EDGE_PX ? -8 : p.y > box.bottom - SCROLL_EDGE_PX ? 8 : 0;
        if (by === 0) return;
        panel.scrollTop += by;
        track();
      }, 16);
      press.current = { id, startY: e.clientY, y: e.clientY, timer };
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      const p = press.current;
      if (!p) return;
      p.y = e.clientY;
      if (!drag && Math.abs(p.y - p.startY) < DRAG_PX) return;
      moved.current = true;
      track();
    },
    onPointerUp: () => {
      endDrag(true);
      // After the click of this press.
      window.setTimeout(() => (moved.current = false), 0);
    },
    onPointerCancel: () => {
      endDrag(false);
      moved.current = false;
    },
  });
  /** Escape gives up a drag. True when there was one. */
  const escaped = (e: KeyboardEvent<HTMLButtonElement>): boolean => {
    if (e.key !== 'Escape' || !press.current) return false;
    e.stopPropagation();
    endDrag(false);
    return true;
  };
  const gripProps = (id: string, name: string, idx: number) => ({
    ...dragProps(id),
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      if (escaped(e)) return;
      const to = e.key === 'ArrowUp' ? idx - 1 : e.key === 'ArrowDown' ? idx + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
      if (to === null) return;
      e.preventDefault();
      e.stopPropagation();
      if (to >= 0 && to < rows.length && to !== idx) place(id, to, name);
    },
  });

  return (
    <>
      {options.reorder && (
        <div className="sc-spread" style={{ gap: 6 }} data-testid="series-order-row">
          <span className="sc-section-muted" style={{ fontSize: 11 }}>
            Drag a row to move it
          </span>
          <div className="sc-row" style={{ gap: 4 }}>
            {hidden.size > 0 && (
              <button
                type="button"
                className="sc-btn sc-btn-ghost sc-btn-sm"
                data-testid="series-show-all"
                onClick={() =>
                  onPlot((p) => ({ ...p, seriesStyles: p.seriesStyles.map((st) => (st.visible === false ? { ...st, visible: undefined } : st)) }), 'Showed all data sets')
                }
              >
                Show all
              </button>
            )}
            {plot.seriesOrder && (
              <button
                type="button"
                className="sc-btn sc-btn-ghost sc-btn-sm"
                data-testid="series-order-reset"
                title="Back to the order of the data table"
                onClick={() => onPlot((p) => ({ ...p, seriesOrder: undefined }), 'Reset the order on the graph')}
              >
                Table order
              </button>
            )}
            <button
              type="button"
              className="sc-btn sc-btn-ghost sc-btn-sm"
              data-testid="series-order-reverse"
              title="Reverse the order"
              onClick={() => onPlot((p) => ({ ...p, seriesOrder: reverseSeries(all, p.seriesOrder) }), 'Reversed the order on the graph')}
            >
              Reverse
            </button>
          </div>
        </div>
      )}
      <div ref={listRef} className="sc-dataset-list" data-testid="data-sets-list">
        {rows.map((ser, idx) => {
          const own = plot.seriesStyles.find((st) => st.seriesId === ser.id);
          const colour = own?.color ?? ser.color ?? palette[all.indexOf(ser) % palette.length] ?? '#0072B2';
          const shownName = own?.label?.trim() || ser.name;
          const isHidden = hidden.has(ser.id);
          const lastShown = !isHidden && hidden.size === all.length - 1;
          const open = openId === ser.id;
          return (
            <div
              key={ser.id}
              data-series={ser.id}
              data-testid={`series-style-row-${idx}`}
              className={`sc-dataset-row${isHidden ? ' off' : ''}${open ? ' open' : ''}${drag?.id === ser.id ? ' dragging' : ''}`}
            >
              <div className="sc-dataset-head">
                {options.reorder && (
                  <button
                    type="button"
                    className="sc-dataset-grip"
                    data-testid={`series-drag-${idx}`}
                    aria-label={`Move ${ser.name}: drag, or press the arrow keys`}
                    title="Drag to move (or press the arrow keys)"
                    {...gripProps(ser.id, ser.name, idx)}
                  >
                    <Icon name="grip" size={14} />
                  </button>
                )}
                {options.hide && (
                  <button
                    type="button"
                    className="sc-dataset-icon"
                    data-testid={`series-visible-${idx}`}
                    aria-pressed={!isHidden}
                    aria-label={`Show ${ser.name} on the graph`}
                    title={lastShown ? 'The graph needs at least one data set' : isHidden ? 'Show on the graph' : 'Hide from the graph. The data table keeps it.'}
                    disabled={lastShown}
                    onClick={() => patch(ser.id, { visible: isHidden ? undefined : false }, `${isHidden ? 'Showed' : 'Hid'} ${ser.name}`)}
                  >
                    <Icon name={isHidden ? 'eye-off' : 'eye'} size={14} />
                  </button>
                )}
                <input
                  type="color"
                  className="sc-dataset-colour"
                  aria-label={`${ser.name} color`}
                  title={`${ser.name} color`}
                  data-testid={`series-color-${idx}`}
                  value={/^#[0-9a-f]{6}$/i.test(colour) ? colour : '#0072B2'}
                  onChange={(e) => patch(ser.id, { color: e.target.value }, `Set ${ser.name} color to ${e.target.value}`)}
                />
                <button
                  type="button"
                  className="sc-dataset-name"
                  data-testid={`series-open-${idx}`}
                  aria-expanded={open}
                  title={shownName === ser.name ? ser.name : `${shownName} (${ser.name} in the data table)`}
                  {...(options.reorder ? { ...dragProps(ser.id), onKeyDown: escaped } : {})}
                  onClick={() => {
                    if (!moved.current) setOpenId(open ? null : ser.id);
                  }}
                >
                  <span>
                    <RichLabel text={shownName} />
                  </span>
                  {hasOwnLook(own) && <span className="sc-dataset-dot" title="Has settings of its own" />}
                  <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
                </button>
              </div>
              {open && (
                <DataSetSettings
                  plot={plot}
                  table={table}
                  results={results}
                  id={ser.id}
                  name={ser.name}
                  index={idx}
                  colour={colour}
                  own={own}
                  several={all.length > 1}
                  onPatch={(p, summary) => patch(ser.id, p, summary)}
                  onPlot={onPlot}
                />
              )}
            </div>
          );
        })}
        {drag && <div className="sc-dataset-drop" data-testid="series-drop-line" style={{ top: drag.lineY }} />}
      </div>
    </>
  );
}

/** Every setting of one data set, grouped by what it draws. */
function DataSetSettings({
  plot,
  table,
  results,
  id,
  name,
  index,
  colour,
  own,
  several,
  onPatch,
  onPlot,
}: {
  plot: PlotSpec;
  table: DataTable | undefined;
  results: readonly AnalysisResult[];
  id: string;
  name: string;
  index: number;
  colour: string;
  own: SeriesStyleOverride | undefined;
  several: boolean;
  onPatch: (p: SeriesStylePatch, summary?: string) => void;
  onPlot: DataSetsControlsProps['onPlot'];
}) {
  const options = seriesStyleOptions(plot, table, results);
  const lineDrawn = seriesDrawsLine(plot, table, id, results);
  // Survival curves mark censored subjects with a tick until a symbol is chosen.
  const symbolDrawn = plot.kind !== 'survival' || Boolean(own?.symbol);
  const symbolSizePt = table?.kind === 'nested' ? { ...NESTED_DEFAULTS, ...plot.superplot }.bioMeanSizePt : (plot.symbolSizePt ?? 4);
  const [label, setLabel] = useState(own?.label ?? '');
  useEffect(() => setLabel(own?.label ?? ''), [own?.label]);
  const commitLabel = () => {
    const next = label.trim();
    if (next !== (own?.label ?? '')) onPatch({ label: next || undefined }, next ? `Named ${name} "${next}" on the graph` : `Reset the name of ${name}`);
  };

  return (
    <div className="sc-dataset-settings" data-testid={`series-settings-${index}`}>
      <div className="sc-dataset-line">
        <span className="sc-field-label">Name</span>
        <input
          className="sc-input"
          data-formatted-text
          aria-label={`Name of ${name} on this graph`}
          data-testid={`series-label-${index}`}
          title="Name on this graph. The data table keeps its own."
          placeholder={name}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={commitLabel}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitLabel();
          }}
        />
      </div>

      {options.symbol && (
        <fieldset className="sc-dataset-group">
          <legend>Symbol</legend>
          <div className="sc-dataset-line">
            <select
              className="sc-select"
              aria-label={`${name} symbol shape`}
              data-testid={`series-symbol-${index}`}
              value={own?.symbol ?? ''}
              onChange={(e) =>
                onPatch({ symbol: e.target.value === '' ? undefined : (e.target.value as PlotMarkerShape) }, `Set ${name} symbol to ${e.target.value || 'automatic'}`)
              }
            >
              <option value="">{plot.kind === 'survival' ? 'Censor tick' : 'Automatic'}</option>
              {SHAPES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            {symbolDrawn && (
              <label className="sc-row" style={{ gap: 2 }} title={`Symbol size of ${name}. Empty: the graph's size (${symbolSizePt} pt).`}>
                <NumField
                  value={own?.symbolSizePt}
                  min={0.5}
                  max={20}
                  step={0.5}
                  width={48}
                  allowEmpty
                  placeholder={String(symbolSizePt)}
                  ariaLabel={`${name} symbol size in points`}
                  testId={`series-symbol-size-${index}`}
                  onCommit={(v) => onPatch({ symbolSizePt: v ?? undefined }, v === null ? `Reset ${name} symbol size` : `Set ${name} symbol size to ${v} pt`)}
                />
                <span className="sc-field-unit">pt</span>
              </label>
            )}
          </div>
          {symbolDrawn && <SeriesSymbolStyleControls name={name} index={index} override={own} seriesColor={colour} onChange={onPatch} />}
        </fieldset>
      )}

      {options.line && (
        <fieldset className="sc-dataset-group">
          <legend>Line</legend>
          <div className="sc-dataset-line">
            <select
              className="sc-select"
              aria-label={`${name} line style`}
              data-testid={`series-line-${index}`}
              value={own?.lineStyle ?? ''}
              onChange={(e) =>
                onPatch({ lineStyle: e.target.value === '' ? undefined : (e.target.value as SeriesStyleOverride['lineStyle']) }, `Set ${name} line to ${e.target.value || 'automatic'}`)
              }
            >
              <option value="">Automatic</option>
              <option value="solid">Solid</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
              {options.line === 'optional' && <option value="none">None</option>}
            </select>
            {lineDrawn && options.symbol && options.line === 'optional' && (
              <ColourSwatch
                label=""
                value={own?.lineColor ?? colour}
                isSet={Boolean(own?.lineColor)}
                title={`${name} line color (default: the data set color)`}
                testId={`series-line-color-${index}`}
                onChange={(hex) => onPatch({ lineColor: hex }, `Set ${name} line color to ${hex}`)}
              />
            )}
            {lineDrawn && (
              <label className="sc-row" style={{ gap: 2 }} title={`Line width of ${name}. Empty: the standard width.`}>
                <NumField
                  value={own?.lineWidthPt}
                  min={0.1}
                  max={10}
                  step={0.25}
                  width={48}
                  allowEmpty
                  placeholder="auto"
                  ariaLabel={`${name} line width in points`}
                  testId={`series-line-width-${index}`}
                  onCommit={(v) => onPatch({ lineWidthPt: v ?? undefined }, v === null ? `Reset ${name} line width` : `Set ${name} line width to ${v} pt`)}
                />
                <span className="sc-field-unit">pt</span>
              </label>
            )}
          </div>
        </fieldset>
      )}

      {options.fill && <BarStyleControls kind={options.fill} name={name} index={index} own={own} colour={colour} onPatch={onPatch} />}

      {options.errorBar && (
        <div className="sc-dataset-line">
          <span className="sc-field-label">Error bar</span>
          <ColourSwatch
            label="Color"
            value={own?.errorBarColor ?? colour}
            isSet={Boolean(own?.errorBarColor)}
            title={`${name} error bar color. Thickness and caps are under Error Bars, for the whole graph.`}
            testId={`series-error-color-${index}`}
            onChange={(hex) => onPatch({ errorBarColor: hex }, `Set ${name} error bar color to ${hex}`)}
          />
        </div>
      )}

      {(several || hasOwnLook(own)) && (
      <div className="sc-dataset-foot">
        {several && (
          <>
            <span>Apply to all:</span>
            {(
              [
                { id: 'symbol', label: 'Style', color: false, title: `Give every data set ${name}'s style: symbol, line, bar and error bar. Each keeps its own color.` },
                { id: 'symbol-color', label: 'Style + color', color: true, title: `Give every data set ${name}'s style and its color` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid={`series-apply-${opt.id}-${index}`}
                title={opt.title}
                onClick={() =>
                  onPlot((p) => {
                    const next = withSeriesLookForAll(p, table, id, { color: opt.color, results });
                    return opt.color ? { ...next, ...colouredByGroup(next, table) } : next;
                  }, `Applied ${name}'s style${opt.color ? ' and color' : ''} to all data sets`)
                }
              >
                {opt.label}
              </button>
            ))}
          </>
        )}
        {hasOwnLook(own) && (
          <button
            type="button"
            className="sc-btn sc-btn-ghost sc-btn-sm"
            data-testid={`series-reset-${index}`}
            style={{ marginLeft: 'auto' }}
            title={`Back to the automatic look of ${name}`}
            onClick={() => onPatch({ ...seriesLook(undefined), color: undefined }, `Reset ${name} style`)}
          >
            Reset
          </button>
        )}
      </div>
      )}
    </div>
  );
}

/** Fill and outline of a bar, box, violin or slice. */
function BarStyleControls({
  kind,
  name,
  index,
  own,
  colour,
  onPatch,
}: {
  kind: keyof typeof FILL_NAMES;
  name: string;
  index: number;
  own: SeriesStyleOverride | undefined;
  colour: string;
  onPatch: (p: SeriesStylePatch, summary?: string) => void;
}) {
  const word = FILL_NAMES[kind];
  const what = `${name} ${word.toLowerCase()}`;
  const hollow = own?.barFill === 'open';
  return (
    <fieldset className="sc-dataset-group" data-testid={`series-bar-style-${index}`}>
      <legend>{word}</legend>
      <div className="sc-dataset-line">
        <div className="sc-subtabs" role="radiogroup" aria-label={`${what} filled or hollow`} style={{ padding: 2 }}>
          {(['filled', 'open'] as const).map((id) => {
            const active = (id === 'open') === hollow;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`series-bar-${id}-${index}`}
                className={`sc-subtab ${active ? 'active' : ''}`}
                style={{ minHeight: 20, padding: '0 6px', fontSize: 11 }}
                onClick={() => {
                  if (!active) onPatch({ barFill: id === 'open' ? 'open' : undefined }, `Made ${what} ${id === 'open' ? 'hollow' : 'filled'}`);
                }}
              >
                {id === 'open' ? 'Hollow' : 'Filled'}
              </button>
            );
          })}
        </div>
        <ColourSwatch
          label="Fill"
          value={own?.barFillColor ?? colour}
          isSet={Boolean(own?.barFillColor)}
          disabled={hollow}
          title={hollow ? 'Hollow: no fill' : `${what} fill color (default: the data set color)`}
          testId={`series-bar-fill-${index}`}
          onChange={(hex) => onPatch({ barFillColor: hex }, `Set ${what} fill to ${hex}`)}
        />
        <label className="sc-row" style={{ gap: 2, opacity: hollow ? 0.45 : 1 }} title="Strength of the fill: 100 is solid, lower is paler.">
          <NumField
            value={own?.barFillOpacity === undefined ? undefined : Math.round(own.barFillOpacity * 100)}
            min={0}
            max={100}
            step={5}
            width={46}
            allowEmpty
            placeholder="auto"
            ariaLabel={`${what} fill strength in percent`}
            testId={`series-bar-opacity-${index}`}
            onCommit={(v) => onPatch({ barFillOpacity: v === null ? undefined : v / 100 }, v === null ? `Reset ${what} fill strength` : `Set ${what} fill strength to ${v}%`)}
          />
          <span className="sc-field-unit">%</span>
        </label>
      </div>
      <div className="sc-dataset-line">
        <ColourSwatch
          label="Outline"
          value={own?.barEdgeColor ?? (kind === 'slice' ? '#FFFFFF' : colour)}
          isSet={Boolean(own?.barEdgeColor)}
          title={`${what} outline color`}
          testId={`series-bar-edge-${index}`}
          onChange={(hex) => onPatch({ barEdgeColor: hex }, `Set ${what} outline to ${hex}`)}
        />
        <label className="sc-row" style={{ gap: 2 }} title="Outline width; 0 is no outline. Empty: the standard width.">
          <NumField
            value={own?.barEdgeWidthPt}
            min={0}
            max={20}
            step={0.25}
            width={46}
            allowEmpty
            placeholder="auto"
            ariaLabel={`${what} outline width in points`}
            testId={`series-bar-edge-width-${index}`}
            onCommit={(v) => onPatch({ barEdgeWidthPt: v ?? undefined }, v === null ? `Reset ${what} outline width` : `Set ${what} outline width to ${v} pt`)}
          />
          <span className="sc-field-unit">pt</span>
        </label>
        {hasSeriesBarStyle(own) && (
          <button
            type="button"
            className="sc-btn sc-btn-ghost sc-btn-sm"
            data-testid={`series-bar-reset-${index}`}
            onClick={() =>
              onPatch({ barFill: undefined, barFillColor: undefined, barFillOpacity: undefined, barEdgeColor: undefined, barEdgeWidthPt: undefined }, `Reset ${what}`)
            }
          >
            Auto
          </button>
        )}
      </div>
    </fieldset>
  );
}
