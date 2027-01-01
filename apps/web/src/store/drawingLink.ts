/**
 * What the window of the project and the window of a drawing say to each other.
 *
 * The window of the project keeps the project: it alone saves it, autosaves it and holds the steps that can be
 * undone. The window of a drawing is given the drawing with the pictures, structures and recordings it uses,
 * shows the drawing page, and sends back each change as the drawing it led to. So a graph can be changed in one
 * window while the drawing is changed in the other, and neither overwrites the other.
 *
 * Every change is numbered. An answer that does not yet know the latest change of the drawing window is not
 * shown there: the drawing would jump back for a moment.
 */
import {
  findIllustration,
  recordingsWithProtocol,
  traceProtocolWaveforms,
  withContentAssets,
  withoutUnusedAssets,
  type Illustration,
  type LayoutSpec,
  type OnlineRequest,
  type SigCurveWorkspace,
  type TraceSet,
  type WorkspaceAsset,
} from '@sigcurve/stat-core';
import type { HeldParts } from './drawingClipboard';
import type { OnlineFile } from './onlineFetch';

/** How the program looks: the same in both windows. */
export interface WindowLook {
  theme: string;
  look: string;
  font: string;
}
/** Whether the program may go online, and whether it is the desktop app (which can reach more sites). */
export interface WindowInternet {
  desktop: boolean;
  on: boolean;
}

/** To the window of one drawing (`window`), or to all of them (`*`). */
export type ToDrawing = { to: 'drawing'; window: string } & (
  | { kind: 'open'; ack: number; project: SigCurveWorkspace; drawingId: string; stateId?: string; look: WindowLook; internet: WindowInternet; canUndo: boolean; canRedo: boolean; held: HeldParts | null }
  | {
      kind: 'update';
      /** The last change of the drawing window that is in the project as told here. */
      ack: number;
      drawing?: Illustration;
      assets?: { add: WorkspaceAsset[]; gone: string[] };
      layout?: LayoutSpec;
      recordings?: TraceSet[];
      look?: WindowLook;
      internet?: WindowInternet;
      canUndo: boolean;
      canRedo: boolean;
    }
  | { kind: 'state'; stateId?: string }
  | { kind: 'notice'; text: string }
  | { kind: 'held'; held: HeldParts | null }
  | { kind: 'fetched'; n: number; file?: OnlineFile; problem?: string }
  /** The window is about to be closed: what is still being typed is stored first. */
  | { kind: 'finish' }
  /** The drawing is not in the project any more. */
  | { kind: 'gone' }
  /** The window of the project is open (again), or is going. */
  | { kind: 'here' }
  | { kind: 'leaving' }
);

export type ToProject = { to: 'project'; window: string } & (
  | { kind: 'hello'; drawingId?: string }
  | { kind: 'change'; n: number; drawing: Illustration; assets: { add: WorkspaceAsset[]; gone: string[] }; summary: string }
  | { kind: 'undo' | 'redo'; n: number }
  | { kind: 'save'; as: boolean }
  | { kind: 'figure' }
  | { kind: 'held'; held: HeldParts | null }
  | { kind: 'fetch'; n: number; request: OnlineRequest }
  | { kind: 'internet' }
  | { kind: 'bye' }
);

export type DrawingMessage = ToDrawing | ToProject;

/** The line between the windows. */
export interface DrawingLine {
  send: (message: DrawingMessage) => void;
  listen: (heard: (message: DrawingMessage) => void) => () => void;
  close: () => void;
}

const isMessage = (data: unknown): data is DrawingMessage => {
  const m = data as Partial<DrawingMessage> | null;
  return typeof m === 'object' && m !== null && (m.to === 'drawing' || m.to === 'project') && typeof m.window === 'string' && typeof m.kind === 'string';
};

/** A line between the windows of this program on this computer. Null where there is none (an old browser). */
export function openDrawingLine(project: string): DrawingLine | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  const channel = new BroadcastChannel(`panelwise-drawing-${project}`);
  return {
    send: (message) => channel.postMessage(message),
    listen: (heard) => {
      const on = (e: MessageEvent) => {
        if (isMessage(e.data)) heard(e.data);
      };
      channel.addEventListener('message', on);
      return () => channel.removeEventListener('message', on);
    },
    close: () => channel.close(),
  };
}

// ---- the address of the window ------------------------------------------------------------------------------

export interface DrawingAddress {
  project: string;
  window: string;
}
const NAME = /^[A-Za-z0-9-]{1,64}$/;

/** `?drawing=…&project=…`: a window of a drawing. Null for every other address. */
export function drawingAddress(search: string): DrawingAddress | null {
  const at = new URLSearchParams(search);
  const [window, project] = [at.get('drawing'), at.get('project')];
  return window && project && NAME.test(window) && NAME.test(project) ? { window, project } : null;
}
export const drawingSearch = (at: DrawingAddress): string => `?drawing=${at.window}&project=${at.project}`;

// ---- what of the project a drawing needs --------------------------------------------------------------------

/** The pictures, structures and files a drawing uses. */
export function assetsOfDrawing(ws: Pick<SigCurveWorkspace, 'assets'>, drawing: Illustration): WorkspaceAsset[] {
  if (!ws.assets?.length) return [];
  const text = JSON.stringify(drawing);
  return ws.assets.filter((a) => text.includes(`"${a.id}"`));
}

/** The figure a drawing is in: the one with this panel, else the first that shows the drawing. */
export function figureOfDrawing(ws: Pick<SigCurveWorkspace, 'layouts'>, drawingId: string, panelId?: string): { layout: LayoutSpec; panelId: string } | null {
  let first: { layout: LayoutSpec; panelId: string } | null = null;
  for (const layout of ws.layouts) {
    for (const p of layout.panels) {
      if (p.content?.kind !== 'illustration' || p.content.illustrationId !== drawingId) continue;
      if (p.id === panelId) return { layout, panelId: p.id };
      first ??= { layout, panelId: p.id };
    }
  }
  return first;
}

/** The figure as the drawing needs it: its fonts, and no panels but those that show the drawing. */
export function figureForDrawing(layout: LayoutSpec, drawingId: string): LayoutSpec {
  return { ...layout, panels: layout.panels.filter((p) => p.content?.kind === 'illustration' && p.content.illustrationId === drawingId) };
}

/**
 * The recordings a timeline can follow, with their protocols and without their samples. A protocol made from a
 * design reaches to the end of the sweeps, so it goes as the steps it comes to.
 */
export function recordingsForDrawing(ws: Pick<SigCurveWorkspace, 'traceSets'>): TraceSet[] {
  return recordingsWithProtocol(ws).map((t) => {
    const { design: _design, ...protocol } = t.protocol!;
    return { ...t, channels: t.channels.map((c) => ({ ...c, data: [] })), protocol: { ...protocol, waveforms: traceProtocolWaveforms(t) }, processing: [] };
  });
}

/** A project that holds one drawing and what it uses. */
export function projectForDrawing(ws: SigCurveWorkspace, drawing: Illustration, layout: LayoutSpec): SigCurveWorkspace {
  const recordings = recordingsForDrawing(ws);
  return {
    schemaVersion: ws.schemaVersion,
    id: ws.id,
    name: ws.name,
    createdAt: ws.createdAt,
    updatedAt: ws.updatedAt,
    tables: [],
    transforms: [],
    analyses: [],
    plots: [],
    layouts: [figureForDrawing(layout, drawing.id)],
    assets: assetsOfDrawing(ws, drawing),
    illustrations: [drawing],
    ...(recordings.length ? { traceSets: recordings } : {}),
    provenance: [],
  };
}

// ---- changes -------------------------------------------------------------------------------------------------

/** What changed in the pictures and structures between two versions of a project. */
export function assetsChanged(before: readonly WorkspaceAsset[] | undefined, after: readonly WorkspaceAsset[] | undefined): { add: WorkspaceAsset[]; gone: string[] } {
  if (before === after) return { add: [], gone: [] };
  const was = new Map((before ?? []).map((a) => [a.id, a]));
  const is = new Set((after ?? []).map((a) => a.id));
  return { add: (after ?? []).filter((a) => was.get(a.id) !== a), gone: [...was.keys()].filter((id) => !is.has(id)) };
}

/** The project with another version of one of its drawings. A drawing it does not have changes nothing. */
export function withDrawing(ws: SigCurveWorkspace, drawing: Illustration, assets: { add: readonly WorkspaceAsset[]; gone: readonly string[] }): SigCurveWorkspace {
  const now = findIllustration(ws, drawing.id);
  if (!now) return ws;
  let next = withContentAssets(ws, assets.add);
  if (now !== drawing) next = { ...next, illustrations: next.illustrations!.map((d) => (d.id === drawing.id ? drawing : d)) };
  return assets.gone.length ? withoutUnusedAssets(next, assets.gone) : next;
}

const BESIDE = new Set(['illustrations', 'assets', 'provenance', 'updatedAt', 'computedSnapshot']);
/** Whether two versions of a project differ in this one drawing (and the files it uses) and in nothing else. */
export function onlyDrawingDiffers(a: SigCurveWorkspace, b: SigCurveWorkspace, drawingId: string): boolean {
  const [x, y] = [a as unknown as Record<string, unknown>, b as unknown as Record<string, unknown>];
  for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) if (!BESIDE.has(key) && x[key] !== y[key]) return false;
  const [p, q] = [a.illustrations ?? [], b.illustrations ?? []];
  return p.length === q.length && p.every((d, n) => d.id === q[n]!.id && (d.id === drawingId || d === q[n]));
}
