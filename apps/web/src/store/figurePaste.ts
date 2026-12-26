/**
 * Pasting onto a figure page (Ctrl+V): what the clipboard offers and which form to use.
 *
 * Vector first: a copied SVG, then files copied in the file manager, then the picture. A paste
 * event lists an SVG but does not give its content, so it is read separately: through the
 * desktop app, unchanged, or through the browser, which hands over a cleaned copy.
 */
import { invokeDesktop, isDesktopRuntime } from './desktopBridge';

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
}

export interface PastedFigureFiles {
  files: File[];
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
  if (files.length === 0 && !bitmap && !svgText && !svgListed && !cells) return null;
  return { files, bitmap, svgText, svgListed, cells };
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

async function readCopiedSvg(listed: boolean): Promise<string | null> {
  if (isDesktopRuntime()) {
    try {
      const svg = await invokeDesktop<string | null>('read_clipboard_svg');
      if (svg && isSvgSource(svg)) return svg;
    } catch {
      // Fall through to the browser's copy.
    }
  }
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

const svgFile = (text: string) => new File([text], 'Pasted drawing.svg', { type: SVG_MIME });

/** The files to add for a paste, best form first. */
export async function figurePasteFiles(paste: FigurePaste): Promise<PastedFigureFiles> {
  if (paste.files.length > 0) return { files: paste.files, note: null };
  if (paste.svgText) return { files: [svgFile(paste.svgText)], note: null };
  const svg = await readCopiedSvg(paste.svgListed);
  if (svg) return { files: [svgFile(svg)], note: null };
  if (paste.bitmap) {
    const ext = /\.[a-z]+$/i.exec(paste.bitmap.name)?.[0] ?? '.png';
    return {
      files: [new File([paste.bitmap], `Pasted picture${ext}`, { type: paste.bitmap.type })],
      note: paste.svgListed ? 'Pasted as a picture, not vector: drop the SVG file on the page to keep it sharp at any size' : null,
    };
  }
  return {
    files: [],
    note: paste.svgListed ? 'Could not read the copied drawing: save it as an SVG file and drop that on the page' : null,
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
