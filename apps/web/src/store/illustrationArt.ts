/** Reading a file of art (an SVG) for the drawing page. Nothing is fetched: the user gives the file. */
import type { ArtworkFile } from '@sigcurve/stat-core';
import { convertDiagram } from './figureAssets';

/** The largest file of art that is read, bytes. */
export const ARTWORK_FILE_LIMIT = 10 * 1024 * 1024;
export const ARTWORK_ACCEPT = '.svg,image/svg+xml';

/** Reads an SVG file into art for a drawing. Throws with a sentence a user can read. */
export async function readArtworkFile(file: File): Promise<ArtworkFile> {
  if (!/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') throw new Error(`${file.name} is not an SVG file. Art for a drawing is read from SVG files`);
  if (file.size > ARTWORK_FILE_LIMIT) throw new Error(`${file.name} is larger than 10 MB. Simplify it in a drawing program first`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let drawing;
  try {
    drawing = await convertDiagram(bytes, 'image/svg+xml');
  } catch (err) {
    throw new Error(`${file.name} could not be read as an SVG file${err instanceof Error && err.message ? `: ${err.message}` : ''}`);
  }
  return { fileName: file.name, drawing, bytes };
}
