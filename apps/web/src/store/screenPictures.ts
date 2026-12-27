/**
 * Pictures on screen, loaded once.
 *
 * A figure's drawing is remade at every change. With each picture written into it as text, a
 * figure of micrographs is many megabytes per redraw, and every picture is read again. On screen
 * the drawing names a short address instead, kept here per picture. Exports never use these.
 */
import { parseDataUri } from '@sigcurve/stat-data';

/** Smaller pictures cost nothing to write out. */
const SMALL = 4000;
/** Picture text kept in all; past it, the ones not drawn for a while go first. */
const KEEP_LENGTH = 200_000_000;
const RECENT_MS = 60_000;

const kept = new Map<string, { url: string; usedAt: number }>();
let keptLength = 0;

export function screenPicture(picture: { href: string }): string | undefined {
  const { href } = picture;
  if (href.length < SMALL || !href.startsWith('data:') || typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined;
  const now = Date.now();
  const old = kept.get(href);
  if (old) {
    old.usedAt = now;
    // Last in the list again: the front of the list is what was not drawn for longest.
    kept.delete(href);
    kept.set(href, old);
    return old.url;
  }
  const read = parseDataUri(href);
  if (!read) return undefined;
  const url = URL.createObjectURL(new Blob([new Uint8Array(read.bytes)], { type: read.mimeType }));
  kept.set(href, { url, usedAt: now });
  keptLength += href.length;
  for (const [text, p] of kept) {
    if (keptLength <= KEEP_LENGTH || now - p.usedAt < RECENT_MS) break;
    URL.revokeObjectURL(p.url);
    kept.delete(text);
    keptLength -= text.length;
  }
  return url;
}
