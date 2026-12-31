/**
 * Copying a graph or a figure to the clipboard, to paste into a slide, a document or a message.
 *
 * `picture`: a PNG at 300 dpi, which pastes the same everywhere. `drawing`: the SVG, for programs that can take
 * a pasted drawing apart into its lines, shapes and text (in PowerPoint: paste, then Convert to Shape).
 *
 * The clipboard is asked at once, while the click still counts as the user's; the picture itself is made right
 * after, so a large figure does not lose the right to copy while it is being drawn.
 */
import type { SceneDocument } from '@sigcurve/stat-core';
import { exportSceneToPng, exportSceneToSvg } from '@sigcurve/stat-data';
import { pictureSizePx, pictureSupersample } from './pictureExport';

export type CopyForm = 'picture' | 'drawing';

/** The resolution a copied picture is made at, and the most pixels it may have. */
export const COPY_DPI = 300;
export const COPY_MAX_PIXELS = 24_000_000;

/** The resolution for a copy of a page of this size: 300 dpi, or less for a page too large for that. */
export function copyDpi(widthMm: number, heightMm: number): number {
  const { width, height } = pictureSizePx(widthMm, heightMm, COPY_DPI);
  const pixels = width * height;
  if (pixels <= COPY_MAX_PIXELS) return COPY_DPI;
  return Math.max(72, Math.floor(COPY_DPI * Math.sqrt(COPY_MAX_PIXELS / pixels)));
}

export interface CopyResult {
  form: CopyForm;
  /** Of a picture: its resolution and its size in pixels. */
  dpi?: number;
  width?: number;
  height?: number;
}

/** What copying needs from the window it runs in; replaced in tests. */
export interface CopyDeps {
  /** Whether a picture, or a drawing, can be put on the clipboard here. */
  canCopy: (form: CopyForm) => boolean;
  /** Puts one thing on the clipboard; it may still be on its way when this is called. */
  write: (type: 'image/png' | 'image/svg+xml', data: Promise<Blob>) => Promise<void>;
  /** Runs a job after the window has drawn what the click changed. */
  later: (job: () => void) => void;
}

type ClipboardItemMaker = { new (items: Record<string, Blob | Promise<Blob>>): unknown; supports?: (type: string) => boolean };

/** Copying in the window the app runs in. */
export function browserCopyDeps(): CopyDeps {
  const Item = (globalThis as { ClipboardItem?: ClipboardItemMaker }).ClipboardItem;
  const clipboard = typeof navigator === 'undefined' ? undefined : (navigator.clipboard as (Clipboard & { write?: (items: unknown[]) => Promise<void> }) | undefined);
  return {
    canCopy: (form) => {
      if (!Item || typeof clipboard?.write !== 'function') return false;
      // every window that can copy at all can copy a PNG; a drawing only where the window says so
      return form === 'picture' || (typeof Item.supports === 'function' && Item.supports('image/svg+xml'));
    },
    write: (type, data) => clipboard!.write!([new Item!({ [type]: data })]),
    later: (job) => void setTimeout(job, 0),
  };
}

/** Why something cannot be copied here, in plain words. */
export function cannotCopyMessage(form: CopyForm): string {
  return form === 'picture'
    ? 'This window cannot put a picture on the clipboard. Export it as a file instead.'
    : 'This window cannot put an SVG drawing on the clipboard. Export it as an SVG file instead.';
}

/**
 * Puts a scene on the clipboard as a picture or as a drawing. `makeScene` gives the scene, or the reason there
 * is nothing to copy. Rejects with a message in plain words when it cannot be done.
 */
export async function copyScene(makeScene: () => SceneDocument | string | null, form: CopyForm, deps: CopyDeps = browserCopyDeps()): Promise<CopyResult> {
  if (!deps.canCopy(form)) throw new Error(cannotCopyMessage(form));
  let result: CopyResult = { form };
  const made = new Promise<Blob>((resolve, reject) => {
    deps.later(() => {
      try {
        const scene = makeScene();
        if (!scene || typeof scene === 'string') throw new Error(scene || 'There is nothing to copy.');
        if (form === 'drawing') {
          resolve(new Blob([exportSceneToSvg(scene, { includeGeneratorComment: true })], { type: 'image/svg+xml' }));
          return;
        }
        const dpi = copyDpi(scene.widthMm, scene.heightMm);
        result = { form, dpi, ...pictureSizePx(scene.widthMm, scene.heightMm, dpi) };
        // Below 600 dpi the picture is drawn at twice the size and averaged down, so text and lines stay smooth.
        const png = exportSceneToPng(scene, { dpi, supersample: pictureSupersample(scene.widthMm, scene.heightMm, dpi) });
        resolve(new Blob([png as BlobPart], { type: 'image/png' }));
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
  // a refusal of the clipboard must not leave the failure of `made` unheard
  made.catch(() => {});
  try {
    await deps.write(form === 'drawing' ? 'image/svg+xml' : 'image/png', made);
  } catch (err) {
    // what went wrong while the picture was made says more than what the clipboard says about it
    const own = await made.then(
      () => null,
      (e: Error) => e,
    );
    throw own ?? new Error(`The clipboard did not take it: ${err instanceof Error ? err.message : String(err)}`);
  }
  return result;
}

/** What is said once a graph or a figure is on the clipboard. */
export function copiedMessage(what: 'graph' | 'figure', name: string, result: CopyResult): string {
  if (result.form === 'drawing') return `Copied ${what} "${name}" as an SVG drawing. In PowerPoint, paste it and choose Convert to Shape to change its parts.`;
  return `Copied ${what} "${name}" as a picture (${result.width} × ${result.height} px, ${result.dpi} dpi). Paste it into a slide, a document or a message.`;
}

/** Copies a graph or a figure and says how it went. True when it is on the clipboard. */
export async function copySceneWithNotice(
  notify: (message: string) => void,
  what: 'graph' | 'figure',
  name: string,
  makeScene: () => SceneDocument | string | null,
  form: CopyForm,
  deps: CopyDeps = browserCopyDeps(),
): Promise<boolean> {
  try {
    const result = await copyScene(makeScene, form, deps);
    notify(copiedMessage(what, name, result));
    return true;
  } catch (err) {
    notify(`Could not copy: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}
