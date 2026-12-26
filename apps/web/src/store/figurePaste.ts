/**
 * Pasting onto a figure page (Ctrl+V): what the clipboard offers and which form to use.
 *
 * Vector first. In the desktop app, the drawing as the other program copied it: SVG, PDF
 * (Illustrator, Prism) or a Windows metafile (Canvas X, PowerPoint and Excel charts). A web
 * page may not see those: a paste event lists an SVG without giving its content, and the browser
 * then hands over a cleaned copy. Last comes the picture of the drawing.
 */
import type { VectorItem } from '@sigcurve/stat-core';
import { invokeDesktop, isDesktopRuntime } from './desktopBridge';
import { importFigureFile, type ImportedFigureAsset } from './figureAssets';

export interface FigurePaste {
  /** Files copied in the file manager. */
  files: File[];
  /** A copied picture (screenshot, plot, "Copy image"). */
  bitmap: File | null;
  /** SVG source copied as text. */
  svgText: string | null;
  /** The clipboard also holds the drawing as SVG. */
  svgListed: boolean;
  /** Spreadsheet cells: these also carry a picture of themselves, which nobody wants in a figure. */
  cells: boolean;
  /**
   * Formatted text was copied (plain and HTML together). Word adds a metafile of the text, which
   * is not a drawing. A drawing copied with the words in it comes without the HTML.
   */
  text: boolean;
}

export interface PastedFigureFiles {
  files: File[];
  /** The only file, already read. */
  imported?: ImportedFigureAsset;
  /** Something the user should know about how it was pasted. */
  note: string | null;
}

const SVG_MIME = 'image/svg+xml';

/** Does the text start as an SVG document (after an XML header, comments and a doctype)? */
export function isSvgSource(text: string): boolean {
  const head = text.slice(0, 20_000).trimStart();
  if (!head.startsWith('<')) return false;
  const at = head.search(/<svg[\s>]/i);
  if (at < 0) return false;
  // Only markup that may come before the root element, so an HTML page with an icon is not one.
  return !/<(?!\?xml|!--|!DOCTYPE|!ENTITY|!\[|svg[\s>])[a-z]/i.test(head.slice(0, at).replace(/<!--[\s\S]*?-->/g, ''));
}

/** Read a paste event. Must run while the event is being handled: the browser empties it after. */
export function readFigurePaste(data: DataTransfer | null): FigurePaste | null {
  if (!data) return null;
  const types = Array.from(data.types ?? []);
  const all = Array.from(data.files ?? []);
  // Browsers name a copied picture "image.png"; files from the file manager keep their names.
  const isBitmap = (f: File) => /^image\.(png|jpe?g|tiff?)$/i.test(f.name) && f.type.startsWith('image/');
  const bitmap = all.length === 1 && isBitmap(all[0]) ? all[0] : null;
  const files = bitmap ? [] : all;
  const text = types.includes('text/plain') ? data.getData('text/plain') : '';
  const html = types.includes('text/html') ? data.getData('text/html') : '';
  const svgText = isSvgSource(text) ? text : null;
  const svgListed = types.includes(SVG_MIME);
  const cells = files.length === 0 && !svgText && !svgListed && /<table[\s>]/i.test(html);
  // The desktop app can look further than the browser, so there an "empty" paste is worth a try.
  if (files.length === 0 && !bitmap && !svgText && !svgListed && !cells && !isDesktopRuntime()) return null;
  return { files, bitmap, svgText, svgListed, cells, text: !svgText && text.trim() !== '' && html.trim() !== '' };
}

/**
 * True when the browser's cleaned copy of an SVG has lost its style sheet: classes with nothing
 * to style them, or the default text settings Chrome writes on the root in its place. Such a
 * drawing would come in with the wrong colours and lines.
 */
export function lostItsStyles(svg: string): boolean {
  if (/<style[\s>]/i.test(svg)) return false;
  const root = /<svg[^>]*>/i.exec(svg)?.[0] ?? '';
  return /\sstyle="[^"]*\borphans\s*:/i.test(root) || /<[a-z][^>]*\sclass\s*=/i.test(svg);
}

const DRAWING_MIME: Record<string, string> = { svg: SVG_MIME, pdf: 'application/pdf', emf: 'image/emf' };

/** Is the drawing nothing but a picture (a screenshot wrapped in a metafile)? */
function holdsOnlyPictures(imported: ImportedFigureAsset): boolean {
  const asset = imported.assets[1];
  if (!asset) return false;
  try {
    const { items } = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(asset.data), (c) => c.charCodeAt(0)))) as { items: VectorItem[] };
    const plain = (list: VectorItem[]): boolean => list.every((i) => i.type === 'image' || (i.type === 'group' && plain(i.items)));
    return plain(items);
  } catch {
    return false;
  }
}

/** The drawing the desktop app finds on the clipboard, in the best form that can be read. */
async function readDesktopDrawing(
  kinds: readonly string[],
  paste: FigurePaste,
  taken: ReadonlySet<string>,
): Promise<{ found: PastedFigureFiles | null; problem: string | null }> {
  let problem: string | null = null;
  for (const kind of kinds) {
    try {
      const data = await invokeDesktop<ArrayBuffer | number[]>('read_clipboard_drawing', { format: kind });
      const bytes = new Uint8Array(data);
      if (bytes.length === 0) continue;
      const file = new File([bytes], freeAssetName(`Pasted drawing.${kind}`, taken), { type: DRAWING_MIME[kind] });
      const imported = await importFigureFile(file);
      // The picture itself is better: it can be labelled, cropped and spliced.
      if (kind === 'emf' && paste.bitmap && holdsOnlyPictures(imported)) return { found: null, problem: null };
      return { found: { files: [file], imported, note: null }, problem: null };
    } catch (err) {
      problem ??= err instanceof Error ? err.message : String(err);
    }
  }
  return { found: null, problem };
}

async function readCopiedSvg(listed: boolean): Promise<string | null> {
  if (!listed || typeof navigator === 'undefined' || !navigator.clipboard?.read) return null;
  try {
    for (const item of await navigator.clipboard.read()) {
      if (!item.types.includes(SVG_MIME)) continue;
      const svg = await (await item.getType(SVG_MIME)).text();
      if (isSvgSource(svg) && !lostItsStyles(svg)) return svg;
    }
  } catch {
    // Clipboard access refused.
  }
  return null;
}

/** The files to add for a paste, best form first. `taken`: asset names already in use. */
export async function figurePasteFiles(paste: FigurePaste, taken: ReadonlySet<string> = new Set()): Promise<PastedFigureFiles> {
  if (paste.files.length > 0) return { files: paste.files, note: null };
  const svgFile = (text: string) => new File([text], freeAssetName('Pasted drawing.svg', taken), { type: SVG_MIME });

  let kinds: string[] = [];
  let problem: string | null = null;
  if (isDesktopRuntime()) {
    try {
      kinds = await invokeDesktop<string[]>('clipboard_drawing_formats');
    } catch {
      // Use what the browser gives.
    }
    const exact = await readDesktopDrawing(kinds.filter((k) => k !== 'emf'), paste, taken);
    if (exact.found) return exact.found;
    problem = exact.problem;
  }
  if (paste.svgText) return { files: [svgFile(paste.svgText)], note: null };
  if (kinds.includes('emf') && !paste.text) {
    const metafile = await readDesktopDrawing(['emf'], paste, taken);
    if (metafile.found) return metafile.found;
    problem ??= metafile.problem;
  }
  const svg = await readCopiedSvg(paste.svgListed);
  if (svg) return { files: [svgFile(svg)], note: null };

  const hadDrawing = paste.svgListed || problem !== null;
  if (paste.bitmap) {
    const ext = /\.[a-z]+$/i.exec(paste.bitmap.name)?.[0] ?? '.png';
    return {
      files: [new File([paste.bitmap], freeAssetName(`Pasted picture${ext}`, taken), { type: paste.bitmap.type })],
      note: hadDrawing ? 'Pasted as a picture, not vector: save the drawing as SVG or PDF and drop that file on the page to keep it sharp at any size' : null,
    };
  }
  return {
    files: [],
    note: hadDrawing ? 'Could not read the copied drawing: save it as SVG or PDF and drop that file on the page' : null,
  };
}

/** A name no other asset has: "Pasted picture.png", "Pasted picture 2.png"… */
export function freeAssetName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 2;
  while (taken.has(`${stem} ${n}${ext}`)) n += 1;
  return `${stem} ${n}${ext}`;
}

/** Is the paste meant for a text field (or a dialog on top of the figure)? */
export function pasteBelongsElsewhere(target: EventTarget | null): boolean {
  if (typeof document === 'undefined') return true;
  if (document.querySelector('[aria-modal="true"]')) return true;
  if (!(target instanceof Element)) return false;
  if ((target as HTMLElement).isContentEditable) return true;
  const field = target.closest('input, textarea, select');
  if (!field) return false;
  // A slider or checkbox keeps the focus after a click but takes no text.
  return !(field instanceof HTMLInputElement && /^(checkbox|radio|range|button|color|submit|reset|file)$/.test(field.type));
}
