/**
 * A timeline: the course of an experiment along an axis of time, in rows. A row holds periods (bars that last:
 * a drug applied, a treatment), events (marks at single times: an injection, a test) or a protocol (a line of
 * steps and ramps: a voltage protocol, a dose). It needs no data: the times are typed in.
 *
 * `layoutTimeline` works out where everything is drawn, in mm from the middle of the rows (x to the right,
 * y down); `drawn-parts.ts` draws it. Text keeps its size when the timeline is made longer or its rows higher.
 */
import { estimateTextWidthMm } from '../scene/layout.js';
import type { TimelineItem, TimelineParams, TimelineRow } from '../schema/illustration-types.js';
import { spreadRow } from './mark-labels.js';

type P = [number, number];
export interface TimelineBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const TEXT_PT = 8;
/** Height of a row of text, mm. */
const ROW = round3(TEXT_PT * (25.4 / 72) * 1.2);
const widthOf = (s: string): number => estimateTextWidthMm(s, TEXT_PT, false);

export const TIMELINE_DEFAULTS = { widthMm: 70, rowMm: 4.5 };
/** Colors of new rows, in turn. */
export const TIMELINE_COLORS = ['#8fa7cf', '#9fc3a8', '#d9b58a', '#c3a0c9', '#d99a9a', '#9cc4cc', '#c8c08a', '#a9a9c9'];
/** The most rows of a timeline, items of a row and levels of one step. */
export const TIMELINE_LIMITS = { rows: 24, items: 200, levels: 40 };
export type TimelineMark = NonNullable<TimelineRow['mark']>;
export const TIMELINE_ROW_KINDS: ReadonlyArray<{ id: TimelineRow['kind']; name: string; note: string }> = [
  { id: 'periods', name: 'Periods', note: 'Bars that last: a drug applied, a treatment, a diet' },
  { id: 'events', name: 'Events', note: 'Marks at single times: an injection, a test, a sample taken' },
  { id: 'protocol', name: 'Protocol', note: 'A line of steps and ramps: a voltage protocol, a stimulus, a dose' },
];

/** A number as it is written on a timeline: a true minus sign, and a plus where the row has numbers below zero. */
export function timelineNumber(v: number, signed = false): string {
  const rounded = Math.round(v * 1000) / 1000;
  const body = String(Math.abs(rounded));
  return rounded < 0 ? `−${body}` : signed && rounded > 0 ? `+${body}` : body;
}

/** A round step (1, 2 or 5 times a power of ten) so that a span has at most `most` of them. */
export function timelineStep(span: number, most: number): number {
  const raw = Math.abs(span) / Math.max(1, most);
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5]) if (m * pow >= raw * (1 - 1e-9)) return m * pow;
  return 10 * pow;
}

export interface TimelineLayout {
  /** Each row from its top to its bottom. */
  rows: { id: string; y0: number; y1: number }[];
  bars: { id: string; row: string; box: TimelineBox; color: string }[];
  marks: { id: string; row: string; at: P; mark: Exclude<TimelineMark, 'arrow' | 'line'>; color: string; sizeMm: number }[];
  /** The arrows of events, each from its tail to its tip. */
  arrows: { id: string; row: string; from: P; to: P; color: string }[];
  /** Lines through two or more points. `family`: the further levels of a step. `scale`: the scale bar. */
  lines: { points: P[]; role: 'axis' | 'protocol' | 'family' | 'leader' | 'event' | 'scale'; color?: string }[];
  /** `on`: the bar a label is written on (it fits inside), for its color. */
  texts: { text: string; at: P; anchor: 'start' | 'middle' | 'end'; role: 'row' | 'item' | 'level' | 'number' | 'unit'; on?: string }[];
  box: TimelineBox;
}

/** The two ends of the axis in order, never the same. */
function ends(p: Pick<TimelineParams, 'from' | 'to'>): [number, number] {
  const [a, b] = [Math.min(p.from, p.to), Math.max(p.from, p.to)];
  return b > a ? [a, b] : [a, a + 1];
}
/** The color of a row: its own, or one by its place among the rows. */
export function timelineRowColor(params: Pick<TimelineParams, 'rows'>, rowId: string): string {
  const i = params.rows.findIndex((r) => r.id === rowId);
  return params.rows[i]?.color ?? TIMELINE_COLORS[Math.max(0, i) % TIMELINE_COLORS.length]!;
}
/** What is written at a step of a protocol when it has no label of its own. */
function levelText(item: TimelineItem, base: number, unit: string, signed: boolean): string {
  const n = (v: number): string => timelineNumber(v, signed);
  const u = unit ? ` ${unit}` : '';
  const value = item.value ?? base;
  if (item.endValue !== undefined) return `${n(value)} to ${n(item.endValue)}${u}`;
  if (item.levels?.length) {
    const all = [value, ...item.levels];
    return `${n(Math.min(...all))} to ${n(Math.max(...all))}${u}`;
  }
  return `${n(value)}${u}`;
}

const EVENT_GAP = 0.5;
const ROW_GAP = 1.8;
const NAME_GAP = 1.6;

export function layoutTimeline(params: TimelineParams): TimelineLayout {
  const W = Math.max(1, params.widthMm);
  const rowMm = Math.max(1, params.rowMm);
  const [t0, t1] = ends(params);
  const span = t1 - t0;
  const x = (t: number): number => -W / 2 + ((Math.max(t0, Math.min(t1, t)) - t0) / span) * W;
  const names = params.names ?? {};
  const out: TimelineLayout = { rows: [], bars: [], marks: [], arrows: [], lines: [], texts: [], box: { x0: -W / 2, y0: 0, x1: W / 2, y1: 0 } };

  // ---- how high each row is ----
  const shown = (r: TimelineRow): TimelineItem[] =>
    r.items
      .map((i) => (i.to !== undefined && i.to < i.from ? { ...i, from: i.to, to: i.from } : i))
      .filter((i) => (i.to ?? i.from) >= t0 && i.from <= t1 && Number.isFinite(i.from))
      .sort((a, b) => a.from - b.from);
  /** Where the label of each bar of a row of periods is written: on it, beside it where there is room, otherwise over it. */
  const labelPlaces = (items: readonly TimelineItem[]): ('on' | 'right' | 'left' | 'over' | null)[] => {
    const boxes = items.map((i) => ({ x0: x(i.from), x1: Math.max(x(i.to ?? i.from), x(i.from) + 0.3) }));
    return items.map((i, k) => {
      if (names.items === false || !i.label) return null;
      const w = widthOf(i.label);
      const b = boxes[k]!;
      if (w + 1.2 <= b.x1 - b.x0) return 'on';
      const [before, after] = [boxes[k - 1], boxes[k + 1]];
      if ((after ? after.x0 : Infinity) - b.x1 >= w + 1.6) return 'right';
      // on the left only inside the axis: the name of the row is written before it
      if (b.x0 - Math.max(before ? before.x1 : -Infinity, -W / 2) >= w + 1.6) return 'left';
      return 'over';
    });
  };
  const plans = params.rows.map((r) => {
    const items = shown(r);
    if (r.kind === 'periods') return { row: r, items, above: labelPlaces(items).includes('over') ? ROW + 0.3 : 0, main: rowMm, below: 0 };
    if (r.kind === 'events') {
      const labeled = names.items !== false && items.some((i) => i.label);
      return { row: r, items, above: labeled ? ROW + EVENT_GAP : 0, main: Math.max(2.4, rowMm * 0.7), below: 0 };
    }
    const base = r.base ?? 0;
    const steps = items.filter((i) => (i.to ?? i.from) > i.from);
    // a step is named over its highest level, or under it when all of it lies under the level between the steps
    const highest = (i: TimelineItem): number => Math.max(i.value ?? base, i.endValue ?? -Infinity, ...(i.levels ?? []));
    const written = names.levels !== false;
    return { row: r, items: steps, above: written && steps.some((i) => highest(i) >= base) ? ROW + 0.3 : 0, main: rowMm * 2, below: written && steps.some((i) => highest(i) < base) ? ROW + 0.3 : 0 };
  });
  const total = plans.reduce((sum, p) => sum + p.above + p.main + p.below, 0) + ROW_GAP * Math.max(0, plans.length - 1);
  let top = -total / 2;

  const text = (t: TimelineLayout['texts'][number]): void => {
    out.texts.push({ ...t, at: [round3(t.at[0]), round3(t.at[1])] });
  };
  for (const plan of plans) {
    const { row, items } = plan;
    const [y0, y1] = [top + plan.above, top + plan.above + plan.main];
    out.rows.push({ id: row.id, y0: round3(top), y1: round3(y1 + plan.below) });
    const color = timelineRowColor(params, row.id);
    if (names.rows !== false && row.name) text({ text: row.name, at: [-W / 2 - NAME_GAP, (y0 + y1) / 2], anchor: 'end', role: 'row' });

    if (row.kind === 'periods') {
      const boxes = items.map((i) => ({ item: i, x0: x(i.from), x1: Math.max(x(i.to ?? i.from), x(i.from) + 0.3) }));
      const places = labelPlaces(items);
      const over: { item: TimelineItem; cx: number; w: number }[] = [];
      boxes.forEach((b, k) => {
        out.bars.push({ id: b.item.id, row: row.id, box: { x0: round3(b.x0), y0: round3(y0), x1: round3(b.x1), y1: round3(y1) }, color: b.item.color ?? color });
        const [label, place] = [b.item.label!, places[k]];
        if (place === 'on') text({ text: label, at: [(b.x0 + b.x1) / 2, (y0 + y1) / 2], anchor: 'middle', role: 'item', on: b.item.id });
        else if (place === 'right') text({ text: label, at: [b.x1 + 0.8, (y0 + y1) / 2], anchor: 'start', role: 'item' });
        else if (place === 'left') text({ text: label, at: [b.x0 - 0.8, (y0 + y1) / 2], anchor: 'end', role: 'item' });
        else if (place === 'over') over.push({ item: b.item, cx: (b.x0 + b.x1) / 2, w: widthOf(label) + 1 });
      });
      // labels over their bars make room for each other
      const at = spreadRow(over);
      over.forEach((l, k) => text({ text: l.item.label!, at: [at[k]!, y0 - 0.3 - ROW / 2], anchor: 'middle', role: 'item' }));
    } else if (row.kind === 'events') {
      const mark = row.mark ?? 'arrow';
      const size = Math.min(2.2, plan.main * 0.8);
      const labeled: { item: TimelineItem; cx: number; w: number }[] = [];
      for (const i of items) {
        const cx = x(i.from);
        const c = i.color ?? color;
        if (mark === 'arrow') out.arrows.push({ id: i.id, row: row.id, from: [round3(cx), round3(y0)], to: [round3(cx), round3(y1)], color: c });
        else if (mark === 'line') out.lines.push({ points: [[round3(cx), round3(y0)], [round3(cx), round3(y1)]], role: 'event', color: c });
        else out.marks.push({ id: i.id, row: row.id, at: [round3(cx), round3(y1 - size / 2)], mark, color: c, sizeMm: round3(size) });
        if (names.items !== false && i.label) labeled.push({ item: i, cx, w: widthOf(i.label) + 1 });
      }
      // the labels stand over their marks; where they would run into each other they make room, with a thin line to the mark
      const places = spreadRow(labeled);
      const markTop = mark === 'arrow' || mark === 'line' ? y0 : y1 - size;
      labeled.forEach((l, k) => {
        const lx = places[k]!;
        const ly = y0 - EVENT_GAP - ROW / 2;
        text({ text: l.item.label!, at: [lx, ly], anchor: 'middle', role: 'item' });
        if (Math.abs(lx - l.cx) > 0.6) out.lines.push({ points: [[round3(lx), round3(ly + ROW / 2 - 0.3)], [round3(l.cx), round3(markTop - 0.1)]], role: 'leader' });
      });
    } else {
      const base = row.base ?? 0;
      const unit = row.unit?.trim() ?? '';
      const every = [base, ...items.flatMap((i) => [i.value ?? base, ...(i.endValue !== undefined ? [i.endValue] : []), ...(i.levels ?? [])])];
      const [low, high] = [Math.min(...every), Math.max(...every)];
      const signed = low < 0;
      const yOf = (v: number): number => (high > low ? y1 - ((v - low) / (high - low)) * plan.main : (y0 + y1) / 2);
      const line: P[] = [[x(t0), yOf(base)]];
      const push = (px: number, py: number): void => {
        line.push([px, py]);
      };
      items.forEach((i, k) => {
        const [a, b] = [i.from, i.to!];
        const value = i.value ?? base;
        const before = items[k - 1];
        // a step that begins where the one before ends goes straight on from its level
        if (!(before && Math.abs(before.to! - a) < span * 1e-9)) push(x(a), yOf(base));
        push(x(a), yOf(value));
        push(x(b), yOf(i.endValue ?? value));
        const after = items[k + 1];
        if (!(after && Math.abs(after.from - b) < span * 1e-9)) push(x(b), yOf(base));
        for (const level of i.levels ?? []) out.lines.push({ points: [[x(a), yOf(base)], [x(a), yOf(level)], [x(b), yOf(level)], [x(b), yOf(base)]].map(([px, py]): P => [round3(px!), round3(py!)]), role: 'family' });
      });
      push(x(t1), yOf(base));
      out.lines.push({ points: line.map(([px, py]): P => [round3(px), round3(py)]), role: 'protocol' });
      if (names.levels !== false) {
        // the level between the steps: before the line where the row has no name there, otherwise over the line
        // where it has room before its first step or after its last
        const baseText = `${timelineNumber(base, signed)}${unit ? ` ${unit}` : ''}`;
        const [firstAt, lastAt] = [items.length ? x(items[0]!.from) : W / 2, items.length ? x(items[items.length - 1]!.to!) : -W / 2];
        const need = widthOf(baseText) + 1;
        const baseY = yOf(base) - ROW / 2 - 0.2 < top ? yOf(base) + ROW / 2 + 0.2 : yOf(base) - ROW / 2 - 0.2;
        if (!(unit || base !== 0)) {
          // a line that rests at zero without a unit says nothing more
        } else if (!(names.rows !== false && row.name)) text({ text: baseText, at: [-W / 2 - 0.8, yOf(base)], anchor: 'end', role: 'level' });
        else if (firstAt - -W / 2 >= need) text({ text: baseText, at: [-W / 2 + 0.4, baseY], anchor: 'start', role: 'level' });
        else if (W / 2 - lastAt >= need) text({ text: baseText, at: [W / 2 - 0.4, baseY], anchor: 'end', role: 'level' });
        // each step, once for steps in a row that say the same
        let said = '';
        for (const i of items) {
          const words = i.label ?? levelText(i, base, unit, signed);
          if (words === said) continue;
          said = words;
          const levels = [i.value ?? base, ...(i.endValue !== undefined ? [i.endValue] : []), ...(i.levels ?? [])];
          const under = Math.max(...levels) < base;
          const at = under ? yOf(Math.min(...levels)) + ROW / 2 + 0.25 : yOf(Math.max(...levels)) - ROW / 2 - 0.25;
          text({ text: words, at: [(x(i.from) + x(i.to!)) / 2, at], anchor: 'middle', role: 'level' });
        }
      }
    }
    top = y1 + plan.below + ROW_GAP;
  }

  // ---- the axis under the rows ----
  const bottom = plans.length ? top - ROW_GAP : 0;
  let low = bottom;
  const unit = params.unit?.trim() ?? '';
  if (params.axis === 'bar') {
    const length = timelineStep(span / 5, 1);
    const y = bottom + 1.8;
    const [bx0, bx1] = [W / 2 - (Math.min(length, span) / span) * W, W / 2];
    out.lines.push({ points: [[round3(bx0), round3(y)], [round3(bx1), round3(y)]], role: 'scale' });
    text({ text: `${timelineNumber(Math.min(length, span))}${unit ? ` ${unit}` : ''}`, at: [(bx0 + bx1) / 2, y + 0.6 + ROW / 2], anchor: 'middle', role: 'number' });
    low = y + 0.6 + ROW;
  } else if (params.axis !== 'none') {
    const y = bottom + 1.4;
    out.lines.push({ points: [[round3(-W / 2), round3(y)], [round3(W / 2), round3(y)]], role: 'axis' });
    const widest = Math.max(widthOf(timelineNumber(t0)), widthOf(timelineNumber(t1)));
    const auto = timelineStep(span, Math.max(1, Math.floor(W / (widest + 3))));
    const asked = params.tickEvery && params.tickEvery > 0 && span / params.tickEvery <= 200 ? params.tickEvery : 0;
    const step = asked || auto;
    let last = -Infinity;
    for (let k = Math.ceil(t0 / step - 1e-9); k * step <= t1 + step * 1e-9; k++) {
      const t = Math.abs(k * step) < step * 1e-9 ? 0 : k * step;
      const tx = x(t);
      out.lines.push({ points: [[round3(tx), round3(y)], [round3(tx), round3(y + 1)]], role: 'axis' });
      const words = timelineNumber(t);
      const w = widthOf(words);
      // a number that would run into the one before it is left out
      if (tx - w / 2 < last + 0.8) continue;
      text({ text: words, at: [tx, y + 1.4 + ROW / 2], anchor: 'middle', role: 'number' });
      last = tx + w / 2;
    }
    low = y + 1.4 + ROW;
    if (unit && names.unit !== false) {
      text({ text: `Time (${unit})`, at: [0, low + 0.2 + ROW / 2], anchor: 'middle', role: 'unit' });
      low += 0.2 + ROW;
    }
  }

  // ---- the box around everything ----
  const box = { x0: -W / 2, y0: plans.length ? -total / 2 : 0, x1: W / 2, y1: low };
  for (const t of out.texts) {
    const w = widthOf(t.text);
    const tx0 = t.anchor === 'start' ? t.at[0] : t.anchor === 'end' ? t.at[0] - w : t.at[0] - w / 2;
    box.x0 = Math.min(box.x0, tx0);
    box.x1 = Math.max(box.x1, tx0 + w);
    box.y0 = Math.min(box.y0, t.at[1] - ROW / 2);
    box.y1 = Math.max(box.y1, t.at[1] + ROW / 2);
  }
  for (const m of out.marks) {
    box.x0 = Math.min(box.x0, m.at[0] - m.sizeMm / 2);
    box.x1 = Math.max(box.x1, m.at[0] + m.sizeMm / 2);
  }
  for (const a of out.arrows) {
    box.x0 = Math.min(box.x0, a.to[0] - 0.9);
    box.x1 = Math.max(box.x1, a.to[0] + 0.9);
  }
  out.box = { x0: round3(box.x0), y0: round3(box.y0), x1: round3(box.x1), y1: round3(Math.max(box.y1, box.y0 + 1)) };
  return out;
}

// ---- changing a timeline ------------------------------------------------------------------------------

const freeId = (taken: readonly string[], prefix: string): string => {
  for (let n = 1; ; n++) if (!taken.includes(`${prefix}${n}`)) return `${prefix}${n}`;
};
/** Without the keys that are set to nothing. */
function tidy<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as T;
}

/** A new row at the bottom, with one thing on it to begin with. */
export function addTimelineRow(params: TimelineParams, kind: TimelineRow['kind']): { params: TimelineParams; id: string } {
  if (params.rows.length >= TIMELINE_LIMITS.rows) throw new Error(`A timeline has at most ${TIMELINE_LIMITS.rows} rows.`);
  const [t0, t1] = ends(params);
  const id = freeId(params.rows.map((r) => r.id), 'r');
  const at = (share: number): number => {
    const step = timelineStep(t1 - t0, 20);
    return Math.round((t0 + (t1 - t0) * share) / step) * step;
  };
  const row: TimelineRow =
    kind === 'periods'
      ? { id, name: 'Treatment', kind, items: [{ id: 'i1', from: at(0.25), to: at(0.75), label: 'Treatment' }] }
      : kind === 'events'
        ? { id, name: 'Events', kind, items: [{ id: 'i1', from: at(0.5), label: 'Event' }] }
        : { id, name: 'Protocol', kind, base: 0, items: [{ id: 'i1', from: at(0.3), to: at(0.7), value: 1 }] };
  return { params: { ...params, rows: [...params.rows, row] }, id };
}
/** A row with something changed. What is set to nothing (or to '') is taken away. */
export function changeTimelineRow(params: TimelineParams, id: string, change: Partial<Omit<TimelineRow, 'id'>>): TimelineParams {
  // steps, levels or a unit typed by hand: the row is no longer the copy of a recording it came as
  const typed = 'items' in change || 'base' in change || 'unit' in change;
  return { ...params, rows: params.rows.map((r) => (r.id === id ? tidy({ ...r, ...change, items: change.items ?? r.items, ...(typed ? { copiedFrom: undefined } : {}) }) : r)) };
}
/**
 * A row as another kind, with what it holds kept as far as that kind has it: an event becomes a short period, a
 * period an event at its start, and either a step of a protocol.
 */
export function changeTimelineRowKind(params: TimelineParams, id: string, kind: TimelineRow['kind']): TimelineParams {
  const [t0, t1] = ends(params);
  const short = timelineStep(t1 - t0, 10);
  return {
    ...params,
    rows: params.rows.map((r) => {
      if (r.id !== id || r.kind === kind) return r;
      const items = r.items.map((i): TimelineItem => {
        const kept = { id: i.id, from: i.from, ...(i.label ? { label: i.label } : {}), ...(i.color ? { color: i.color } : {}) };
        if (kind === 'events') return kept;
        const to = i.to !== undefined && i.to > i.from ? i.to : i.from + short;
        return kind === 'periods' ? { ...kept, to } : { ...kept, to, value: i.value ?? 1 };
      });
      return { id: r.id, ...(r.name ? { name: r.name } : {}), kind, items, ...(r.color ? { color: r.color } : {}), ...(kind === 'protocol' ? { base: 0 } : {}) };
    }),
  };
}
export function removeTimelineRow(params: TimelineParams, id: string): TimelineParams {
  return { ...params, rows: params.rows.filter((r) => r.id !== id) };
}
/** A row one place up (`-1`) or down (`1`). */
export function moveTimelineRow(params: TimelineParams, id: string, by: -1 | 1): TimelineParams {
  const i = params.rows.findIndex((r) => r.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= params.rows.length) return params;
  const rows = [...params.rows];
  [rows[i], rows[j]] = [rows[j]!, rows[i]!];
  return { ...params, rows };
}
/** The two ends of the axis. What lies outside them is kept, and is drawn again when the axis reaches it. */
export function changeTimelineSpan(params: TimelineParams, from: number, to: number): TimelineParams {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return params;
  return { ...params, from: Math.min(from, to), to: Math.max(from, to) > Math.min(from, to) ? Math.max(from, to) : Math.min(from, to) + 1 };
}
/** The settings as a change for `changeDrawnPart`, which keeps what a change does not name: what these settings do not have is taken away. */
export function timelinePatch(params: TimelineParams): Record<string, unknown> {
  return { unit: undefined, axis: undefined, tickEvery: undefined, names: undefined, ...params };
}

// ---- the things of a row as text, one to a line ----------------------------------------------------------

const plain = (v: number): string => String(Math.round(v * 1000) / 1000);
/**
 * The things of a row as lines of text, as they are typed: `0-14 Vehicle` for a period, `7 Injection` for an
 * event, `100-400 10` for a step of a protocol (`-80 to 40` for a ramp, `-60..40/20` for a family of steps).
 * A color of its own stands at the end of a line as `#rrggbb`.
 */
export function timelineItemsText(row: Pick<TimelineRow, 'kind' | 'items'>): string {
  return row.items
    .map((i) => {
      const span = row.kind === 'events' ? plain(i.from) : `${plain(i.from)}-${plain(i.to ?? i.from)}`;
      let level = '';
      if (row.kind === 'protocol') {
        const value = i.value ?? 0;
        const levels = i.levels ?? [];
        const step = levels.length ? levels[0]! - value : 0;
        const even = levels.length > 0 && step !== 0 && levels.every((l, k) => Math.abs(l - (value + step * (k + 1))) < 1e-9);
        level = i.endValue !== undefined ? ` ${plain(value)} to ${plain(i.endValue)}` : even ? ` ${plain(value)}..${plain(levels[levels.length - 1]!)}/${plain(Math.abs(step))}` : levels.length ? ` ${[value, ...levels].map(plain).join(',')}` : ` ${plain(value)}`;
      }
      return `${span}${level}${i.label ? ` ${i.label}` : ''}${i.color ? ` ${i.color}` : ''}`;
    })
    .join('\n');
}

const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)`;
const SPAN = new RegExp(String.raw`^(${NUM})\s*(?:-|to\b|\.\.)\s*(${NUM})(?:\s+|$)(.*)$`, 'i');
const ONE = new RegExp(String.raw`^(${NUM})(?:\s+|$)(.*)$`);
const RAMP = new RegExp(String.raw`^(${NUM})\s+to\s+(${NUM})(?:\s+|$)(.*)$`, 'i');
const FAMILY = new RegExp(String.raw`^(${NUM})\s*\.\.\s*(${NUM})\s*/\s*(${NUM})(?:\s+|$)(.*)$`);
const LIST = new RegExp(String.raw`^(${NUM}(?:\s*,\s*${NUM})+)(?:\s+|$)(.*)$`);
const COLOR = /\s*(#[0-9a-fA-F]{6})\s*$/;

/**
 * The things of a row from lines of text (see `timelineItemsText`). A line that cannot be read is left out and
 * named in `problems`, in plain words; an empty line is skipped.
 */
export function timelineItemsFromText(kind: TimelineRow['kind'], typed: string): { items: TimelineItem[]; problems: string[] } {
  const items: TimelineItem[] = [];
  const problems: string[] = [];
  const lines = typed.split(/\r?\n/);
  lines.forEach((raw, n) => {
    // a typed minus or dash of any kind is a minus
    let line = raw.replace(/[−–—]/g, '-').trim();
    if (!line) return;
    const where = `Line ${n + 1}`;
    if (items.length >= TIMELINE_LIMITS.items) {
      if (items.length === TIMELINE_LIMITS.items && !problems.some((p) => p.startsWith('Only the first'))) problems.push(`Only the first ${TIMELINE_LIMITS.items} lines are kept.`);
      return;
    }
    const color = COLOR.exec(line)?.[1];
    if (color) line = line.replace(COLOR, '').trim();
    const item: TimelineItem = { id: `i${items.length + 1}`, from: 0 };
    let rest = '';
    if (kind === 'events') {
      const m = ONE.exec(line);
      if (!m) return void problems.push(`${where}: "${raw.trim()}" does not begin with a time. Write the time first, then what happens: 7 Injection.`);
      item.from = Number(m[1]);
      rest = m[2]!;
    } else {
      const m = SPAN.exec(line);
      if (!m) return void problems.push(`${where}: "${raw.trim()}" does not begin with two times. Write the start and the end, then ${kind === 'protocol' ? 'the level: 100-400 10' : 'what it is: 0-14 Vehicle'}.`);
      const [a, b] = [Number(m[1]), Number(m[2])];
      if (a === b) return void problems.push(`${where}: it begins and ends at ${plain(a)}. Give it an end after its start.`);
      item.from = Math.min(a, b);
      item.to = Math.max(a, b);
      rest = m[3]!;
      if (kind === 'protocol') {
        const [ramp, family, list, one] = [RAMP.exec(rest), FAMILY.exec(rest), LIST.exec(rest), ONE.exec(rest)];
        if (ramp) {
          item.value = Number(ramp[1]);
          item.endValue = Number(ramp[2]);
          rest = ramp[3]!;
        } else if (family) {
          const [first, last, by] = [Number(family[1]), Number(family[2]), Math.abs(Number(family[3]))];
          if (!(by > 0)) return void problems.push(`${where}: the steps of a family need a size after the slash: -60..40/20.`);
          const count = Math.floor(Math.abs(last - first) / by + 1e-9);
          if (count > TIMELINE_LIMITS.levels) return void problems.push(`${where}: that is ${count + 1} levels. A step has at most ${TIMELINE_LIMITS.levels + 1}.`);
          item.value = first;
          const levels = Array.from({ length: count }, (_, k) => Math.round((first + Math.sign(last - first) * by * (k + 1)) * 1e6) / 1e6);
          if (levels.length) item.levels = levels;
          rest = family[4]!;
        } else if (list) {
          const all = list[1]!.split(',').map((v) => Number(v.trim()));
          if (all.length > TIMELINE_LIMITS.levels + 1) return void problems.push(`${where}: that is ${all.length} levels. A step has at most ${TIMELINE_LIMITS.levels + 1}.`);
          item.value = all[0]!;
          item.levels = all.slice(1);
          rest = list[2]!;
        } else if (one) {
          item.value = Number(one[1]);
          rest = one[2]!;
        } else return void problems.push(`${where}: after the two times comes the level of the step, a number: 100-400 10.`);
      }
    }
    const label = rest.trim();
    if (label) item.label = label.slice(0, 80);
    if (color) item.color = color.toLowerCase();
    items.push(item);
  });
  return { items, problems };
}

// ---- timelines to begin with ---------------------------------------------------------------------------------

export const TIMELINE_STARTS: ReadonlyArray<{ id: string; name: string; note: string }> = [
  { id: 'treatment', name: 'Treatment and tests (days)', note: 'An acclimation period, a treatment with doses, tests before and after' },
  { id: 'application', name: 'Drug application (minutes)', note: 'Control, drug and washout, with the times of the recordings' },
  { id: 'steps', name: 'Voltage steps (ms)', note: 'A family of steps from a holding level, with a scale bar' },
  { id: 'ramp', name: 'Voltage ramp (ms)', note: 'A step down and a ramp up from a holding level' },
  { id: 'pulses', name: 'Pulse train (ms)', note: 'Repeated pulses, with a drug applied part of the time' },
];
const items = (kind: TimelineRow['kind'], typed: string): TimelineItem[] => timelineItemsFromText(kind, typed).items;
/** A ready timeline by its id; the first one for an id that is not known. */
export function timelineStart(id: string): TimelineParams {
  const size = { widthMm: TIMELINE_DEFAULTS.widthMm, rowMm: TIMELINE_DEFAULTS.rowMm };
  switch (id) {
    case 'application':
      return {
        from: 0,
        to: 30,
        unit: 'min',
        ...size,
        rows: [
          { id: 'r1', name: 'Solution', kind: 'periods', items: items('periods', '0-10 Control #c9ced6\n10-20 Drug\n20-30 Washout #c9ced6') },
          { id: 'r2', name: 'Recording', kind: 'events', items: items('events', '8\n18\n28') },
        ],
      };
    case 'steps':
      return { from: 0, to: 500, unit: 'ms', ...size, widthMm: 50, axis: 'bar', rows: [{ id: 'r1', kind: 'protocol', base: -80, unit: 'mV', items: items('protocol', '100-400 -60..40/20') }] };
    case 'ramp':
      return { from: 0, to: 500, unit: 'ms', ...size, widthMm: 50, axis: 'bar', rows: [{ id: 'r1', kind: 'protocol', base: -80, unit: 'mV', items: items('protocol', '50-100 -100\n100-400 -100 to 60') }] };
    case 'pulses':
      return {
        from: 0,
        to: 1000,
        unit: 'ms',
        ...size,
        rows: [
          { id: 'r1', name: 'Drug', kind: 'periods', items: items('periods', '400-1000 Drug') },
          { id: 'r2', name: 'Stimulus', kind: 'protocol', base: 0, items: items('protocol', '100-150 1\n300-350 1\n500-550 1\n700-750 1\n900-950 1') },
        ],
        names: { levels: false },
      };
    default:
      return {
        from: -7,
        to: 28,
        unit: 'days',
        ...size,
        tickEvery: 7,
        rows: [
          { id: 'r1', name: 'Phase', kind: 'periods', items: items('periods', '-7-0 Acclimation #c9ced6\n0-21 Treatment\n21-28 Washout #c9ced6') },
          { id: 'r2', name: 'Doses', kind: 'events', items: items('events', '0\n7\n14') },
          { id: 'r3', name: 'Tests', kind: 'events', mark: 'triangle', items: items('events', '-1 Baseline\n21 Test\n28 Tissue') },
        ],
      };
  }
}
/** The timeline a new part begins with. */
export const defaultTimeline = (): TimelineParams => timelineStart('treatment');
/** New rows and times with the size of a timeline that is there. */
export function timelineWithLook(fresh: TimelineParams, look: TimelineParams): TimelineParams {
  return { ...fresh, widthMm: look.widthMm, rowMm: look.rowMm };
}
