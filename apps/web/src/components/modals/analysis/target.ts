/** What the Parameters dialog opens on: a new analysis (form + table + data sets) or an existing one. */
export interface ParamsTarget {
  /** Edit this existing analysis. */
  analysisId?: string;
  /** New analysis: which parameters form, on which table, with which data sets ticked. */
  formId?: string;
  sourceId?: string;
  chosenIds?: string[];
  preset?: Record<string, unknown>;
  /** Analyze Data entry the user picked (for its help text). */
  entryId?: string;
}

let pending: ParamsTarget = {};

export function openAnalysisParams(
  s: { setActiveModal: (id: 'analysis-params') => void },
  target: ParamsTarget,
): void {
  pending = target;
  s.setActiveModal('analysis-params');
}

/** Read without clearing, so React StrictMode's double render sees the same target. */
export function peekParamsTarget(): ParamsTarget {
  return pending;
}

export function clearParamsTarget(): void {
  pending = {};
}

const RECENT_KEY = 'sigcurve.analyze.recent';

export function recentEntryIds(): string[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(RECENT_KEY) : null;
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function rememberEntry(id: string): void {
  try {
    const next = [id, ...recentEntryIds().filter((x) => x !== id)].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: recent list is a convenience only */
  }
}
