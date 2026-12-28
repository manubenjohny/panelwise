/**
 * The change log of a project (`provenance`) kept short.
 *
 * Dragging a slider or a colour picker changes a graph dozens of times a second, and moving a panel
 * changes the figure with every step. Each of those is one line too many: a run of look-only edits
 * to the same graph or figure is written as ONE line that says how many changes it stands for and
 * when the run began. Everything that touches data, analyses or the list of sheets stays line by line.
 */

import type { ProvenanceEntry } from './types.js';

/** Edits that only change how a graph or a figure looks. */
const LOOK_ONLY_ACTIONS: ReadonlySet<string> = new Set(['edit_plot', 'edit_layout']);

/** Two look-only edits belong to one run when they are at most this far apart. */
export const PROVENANCE_RUN_GAP_MS = 10 * 60 * 1000;

/** How many changes a line of the log stands for (1 unless it is a condensed run). */
export function provenanceChangeCount(entry: ProvenanceEntry): number {
  const n = entry.details?.changes;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : 1;
}

/** When the run a line stands for began (the line's own time unless it is a condensed run). */
export function provenanceRunStart(entry: ProvenanceEntry): string {
  const since = entry.details?.since;
  return typeof since === 'string' && since ? since : entry.timestamp;
}

function continuesRun(prev: ProvenanceEntry, next: ProvenanceEntry): boolean {
  if (!LOOK_ONLY_ACTIONS.has(next.action) || prev.action !== next.action) return false;
  if (prev.actor !== next.actor || prev.targetId !== next.targetId) return false;
  const a = Date.parse(prev.timestamp);
  const b = Date.parse(next.timestamp);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a && b - a <= PROVENANCE_RUN_GAP_MS;
}

function joined(prev: ProvenanceEntry, next: ProvenanceEntry): ProvenanceEntry {
  return {
    ...prev,
    // The line keeps its id; it says what was done last and when.
    timestamp: next.timestamp,
    summary: next.summary,
    details: {
      ...(prev.details ?? {}),
      ...(next.details ?? {}),
      changes: provenanceChangeCount(prev) + provenanceChangeCount(next),
      since: provenanceRunStart(prev),
    },
  };
}

/** The log with `entry` added: as a new line, or folded into the last line when it continues its run. */
export function appendProvenance(log: readonly ProvenanceEntry[], entry: ProvenanceEntry): ProvenanceEntry[] {
  const last = log[log.length - 1];
  if (last && continuesRun(last, entry)) return [...log.slice(0, -1), joined(last, entry)];
  return [...log, entry];
}

/**
 * A log with its runs of look-only edits folded into one line each. Returns the same list when
 * there is nothing to fold, so an unchanged project stays the same object.
 */
export function condenseProvenance<T extends readonly ProvenanceEntry[]>(log: T): T | ProvenanceEntry[] {
  let out: ProvenanceEntry[] | null = null;
  for (let i = 0; i < log.length; i++) {
    const entry = log[i]!;
    const last = out ? out[out.length - 1] : log[i - 1];
    if (last && continuesRun(last, entry)) {
      if (!out) out = log.slice(0, i);
      out[out.length - 1] = joined(out[out.length - 1]!, entry);
    } else if (out) {
      out.push(entry);
    }
  }
  return out ?? log;
}
