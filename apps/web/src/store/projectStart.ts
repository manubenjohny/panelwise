/**
 * What Panelwise starts with, and whether the welcome window shows at start-up.
 *
 * A start with nothing from the last session opens an empty project (one figure, no panels) with
 * the welcome window over it. A project that came back opens as it was, with no window.
 */
import { BUILTIN_JOURNAL_ARTBOARDS, createDefaultLayoutSpec, createEmptyWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { workspaceHasBackupContent } from './backupSchedule';

export const UNTITLED_PROJECT = 'Untitled project';

/** The width of a new project's first figure: the figure page's 1, 1.5 and 2 column sizes. */
export type FirstFigureWidth = 'single' | 'one-and-half' | 'double';

/** What a new project gets when no width is chosen. */
export const DEFAULT_FIRST_FIGURE_WIDTH: FirstFigureWidth = 'double';

/** The three widths, named as on the figure page, with the millimeters the app defines for them. */
export const FIRST_FIGURE_WIDTHS: ReadonlyArray<{ id: FirstFigureWidth; label: string; widthMm: number }> = (
  [
    ['single', '1 column'],
    ['one-and-half', '1.5 column'],
    ['double', '2 column'],
  ] as const
).map(([id, label]) => ({ id, label, widthMm: BUILTIN_JOURNAL_ARTBOARDS[id].widthMm }));

/** The page starts one row of panels tall at every width, and grows as panels are added. */
const FIRST_FIGURE_HEIGHT_MM = 72;

/**
 * A project with one empty figure and nothing else: no data table, no graph, no panel.
 * `width` is the figure's width (2 columns unless another is chosen).
 */
export function buildEmptyProject(
  name?: string,
  stamp: string = Date.now().toString(36),
  width: FirstFigureWidth = DEFAULT_FIRST_FIGURE_WIDTH,
): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: `ws-${stamp}`, name: name?.trim() || UNTITLED_PROJECT });
  const size = FIRST_FIGURE_WIDTHS.find((w) => w.id === width) ?? FIRST_FIGURE_WIDTHS.find((w) => w.id === DEFAULT_FIRST_FIGURE_WIDTH)!;
  const figure = createDefaultLayoutSpec({
    id: `layout-${stamp}`,
    name: 'Figure 1',
    journalPreset: size.id,
    widthMm: size.widthMm,
    heightMm: FIRST_FIGURE_HEIGHT_MM,
  });
  return { ...ws, layouts: [figure] };
}

/**
 * Is a project open? Yes when it has a file, or holds anything: a data table, a graph, an
 * analysis, a recording, flow cytometry events, a picture, or a figure with a panel.
 */
export function projectIsOpen(ws: SigCurveWorkspace, fileName: string | null | undefined): boolean {
  return Boolean(fileName) || workspaceHasBackupContent(ws) || ws.analyses.length > 0 || ws.transforms.length > 0;
}

export interface StartupWelcomeInput {
  /** `projectIsOpen` of what the start brought back. */
  hasOpenProject: boolean;
  /** `window.location.search` and `window.location.hash`. */
  search: string;
  hash: string;
  /** `navigator.webdriver`: an automated browser, as in the browser tests. */
  webdriver: boolean;
  /** The last session's newest changes wait in Earlier versions, and a note on the page offers them. */
  latestChangesKept?: boolean;
}

/**
 * Show the welcome window at start-up? Only when no project is open. An address that asks for
 * something (an example, an embedded view, a graph, a figure, a handoff) gets that and no window.
 * An automated browser gets no window either, unless the address says `?welcome=1`.
 */
export function shouldShowWelcomeAtStartup(input: StartupWelcomeInput): boolean {
  const params = new URLSearchParams(input.search);
  if (['fixture', 'embed', 'plot', 'layout', 'handoff'].some((k) => params.has(k))) return false;
  if (input.hash.includes('handoff=')) return false;
  if (input.hasOpenProject || input.latestChangesKept) return false;
  if (input.webdriver && params.get('welcome') !== '1') return false;
  return true;
}
