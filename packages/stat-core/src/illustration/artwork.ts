/**
 * Art from a file as a part of a drawing. The file (an SVG) is read by Panelwise's own importer into a
 * `VectorDrawing`, which is stored in the project; the part names it and states where the art is from, who made
 * it, its license and the line to credit it with. Nothing is fetched: the user gives the file and the terms.
 */

import { VECTOR_DRAWING_MIME } from '../scene/figure-scene.js';
import { storedDrawing } from '../scene/stored-drawing.js';
import { PT_TO_MM } from '../scene/types.js';
import { multiplyMatrix2D, type Matrix2D, type VectorDrawing, type VectorPaint } from '../scene/vector.js';
import type { ArtworkPart, Illustration, IllustrationPart, LabelPart, LibraryRef, PartPathCommand, ShapePart } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { contentAsset, withContentAssets } from './content-assets.js';
import { addDrawnPart, changeDrawnPart } from './drawing-page.js';
import { partToPage, pathRuns } from './part-geometry.js';
import { illustrationOf, partOf, removePart, withIllustration } from './project.js';
import { sha256Hex } from './sha256.js';

type OmitId<T> = Omit<T, 'id'>;
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const words = (text: string | undefined): string | undefined => {
  const t = text?.replace(/\s+/g, ' ').trim();
  return t ? t : undefined;
};

/** The licenses offered for art, with what each asks for in a few words. The user may also type another. */
export const ARTWORK_LICENSES: ReadonlyArray<{ license: string; means: string }> = [
  { license: 'CC0', means: 'No conditions' },
  { license: 'Public domain', means: 'No conditions' },
  { license: 'CC BY 4.0', means: 'Credit the maker; say what you changed' },
  { license: 'CC BY 3.0', means: 'Credit the maker; say what you changed' },
  { license: 'CC BY-SA 4.0', means: 'Credit the maker; share changed versions under the same license' },
  { license: 'CC BY-SA 3.0', means: 'Credit the maker; share changed versions under the same license' },
  { license: 'CC BY-NC 4.0', means: 'Credit the maker; no commercial use' },
  { license: 'CC BY-ND 4.0', means: 'Credit the maker; no changed versions' },
  { license: 'CC BY-NC-SA 4.0', means: 'Credit the maker; no commercial use; same license for changed versions' },
  { license: 'CC BY-NC-ND 4.0', means: 'Credit the maker; no commercial use; no changed versions' },
  { license: 'MIT', means: 'Keep the copyright notice and the license text with it' },
  { license: 'BSD', means: 'Keep the copyright notice and the license text with it; no endorsement in the name of its owner' },
  { license: 'Own work', means: 'Made by you or your lab' },
  { license: 'With permission', means: 'The owner allowed this use: keep the letter' },
];

export interface ArtworkFile {
  fileName: string;
  /** The art as the importer read it. */
  drawing: VectorDrawing;
  /** The bytes of the file, for its hash. Without them the hash is of the drawing as read. */
  bytes?: Uint8Array;
}
export interface ArtworkTerms {
  source?: string;
  author?: string;
  license?: string;
  credit?: string;
}
export interface AddArtworkOptions extends ArtworkTerms {
  /** The middle of the art on the page, mm. Default: the middle of the page. */
  at?: readonly [number, number];
  /** Default: the size the file states, and no more than 60% of the page either way. */
  widthMm?: number;
  name?: string;
}

/** The size of the art on the page. */
export function artworkSize(part: Pick<ArtworkPart, 'art' | 'params'>): { widthMm: number; heightMm: number } {
  return { widthMm: part.params.widthMm, heightMm: round3(part.params.widthMm * part.art.ratio) };
}

/** The picture of the art; null when it is missing from the project or damaged. */
export function artworkPicture(ws: Pick<SigCurveWorkspace, 'assets'>, part: Pick<ArtworkPart, 'art'>): VectorDrawing | null {
  return storedDrawing(ws.assets?.find((a) => a.id === part.art.assetId));
}

/** How many filled or outlined paths, pieces of text and pictures a drawing holds. */
export function artworkCounts(drawing: Pick<VectorDrawing, 'items'>): { paths: number; texts: number; pictures: number } {
  const n = { paths: 0, texts: 0, pictures: 0 };
  const walk = (items: VectorDrawing['items']): void => {
    for (const i of items) {
      if (i.type === 'group') walk(i.items);
      else if (i.type === 'path') n.paths += 1;
      else if (i.type === 'text') n.texts += 1;
      else n.pictures += 1;
    }
  };
  walk(drawing.items);
  return n;
}

/**
 * Puts art from a file on a drawing. The drawing as read is stored in the project; equal art is stored once.
 * Refused when there is nothing to see in it.
 */
export function addArtwork(ws: SigCurveWorkspace, illustrationId: string, file: ArtworkFile, options: AddArtworkOptions = {}): { workspace: SigCurveWorkspace; partId: string } {
  const d: Illustration = illustrationOf(ws, illustrationId);
  const drawing = trimmedArtwork(file.drawing);
  const { viewBox } = drawing;
  const counts = artworkCounts(drawing);
  if (!(viewBox.width > 0) || !(viewBox.height > 0) || counts.paths + counts.texts + counts.pictures === 0) throw new Error(`There is nothing to see in ${file.fileName}`);
  const ratio = viewBox.height / viewBox.width;
  const stated = drawing.intrinsicWidthMm && drawing.intrinsicWidthMm > 0 ? drawing.intrinsicWidthMm : 25;
  const widthMm = round3(Math.max(1, options.widthMm ?? Math.min(stated, d.widthMm * 0.6, (d.heightMm * 0.6) / ratio)));
  const json = new TextEncoder().encode(JSON.stringify(drawing));
  const asset = contentAsset('drawing', `${file.fileName} (art)`, VECTOR_DRAWING_MIME, json);
  const notes = [...drawing.warnings, ...(drawing.rasterizedElements ?? []).map((r) => `Drawn as a picture: ${r}`)];
  const name = words(options.name) ?? file.fileName.replace(/\.[A-Za-z0-9]+$/, '');
  const terms = Object.fromEntries((['source', 'author', 'license', 'credit'] as const).flatMap((k) => (words(options[k]) ? [[k, words(options[k])]] : [])));
  const made = addDrawnPart(withContentAssets(ws, [asset]), illustrationId, {
    type: 'artwork',
    name,
    place: { xMm: round3(options.at?.[0] ?? d.widthMm / 2), yMm: round3(options.at?.[1] ?? d.heightMm / 2) },
    art: { assetId: asset.id, fileName: file.fileName, fileHash: sha256Hex(file.bytes ?? json), ratio, ...(notes.length ? { notes } : {}) },
    params: { widthMm, ...terms },
  });
  return made;
}

/** Changes what is stated about a piece of art. An empty text takes the statement away. */
export function changeArtworkTerms(ws: SigCurveWorkspace, illustrationId: string, partId: string, terms: ArtworkTerms): SigCurveWorkspace {
  const part = partOf(ws, illustrationId, partId);
  if (part.type !== 'artwork') throw new Error('This part is not art from a file');
  const params: Record<string, unknown> = {};
  for (const k of ['source', 'author', 'license', 'credit'] as const) if (k in terms) params[k] = words(terms[k]);
  return changeDrawnPart(ws, illustrationId, partId, { params });
}

/** Art with more pieces than this is not converted: that many loose parts make a drawing slow to work with. */
export const ARTWORK_SHAPES_LIMIT = 400;

export interface ArtworkShapes {
  workspace: SigCurveWorkspace;
  /** The parts that took the place of the art, from back to front. */
  partIds: string[];
  /** Plain sentences on what did not come across as it was. */
  notes: string[];
}

const IDENTITY: Matrix2D = [1, 0, 0, 1, 0, 0];
const at = (m: Matrix2D, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
/** A color for a paint: the paint itself when it is plain, the middle of a blend. */
function plainColor(paint: VectorPaint | null | undefined, blended: () => void): string {
  if (!paint) return 'none';
  if (paint.type === 'solid') return paint.color;
  blended();
  const stops = paint.stops;
  return stops.length ? stops[Math.floor((stops.length - 1) / 2)]!.color : 'none';
}

/**
 * Takes art from a file apart: each of its outlines becomes a shape with its own fill and line, each piece of
 * text a label, where the art was and in its order. The art itself goes. What the user stated about the art
 * (its file, source, maker, license and credit) stays on record with every piece. One step.
 *
 * Refused for art with more than `ARTWORK_SHAPES_LIMIT` pieces, or whose picture is missing.
 */
export function artworkToShapes(ws: SigCurveWorkspace, illustrationId: string, partId: string): ArtworkShapes {
  const d = illustrationOf(ws, illustrationId);
  const part = partOf(ws, illustrationId, partId);
  if (part.type !== 'artwork') throw new Error('This part is not art from a file');
  const picture = artworkPicture(ws, part);
  if (!picture) throw new Error('The picture of this art is missing, so it cannot be converted');
  const counts = artworkCounts(picture);
  if (counts.paths + counts.texts > ARTWORK_SHAPES_LIMIT) {
    throw new Error(`This art has ${counts.paths + counts.texts} pieces. More than ${ARTWORK_SHAPES_LIMIT} loose pieces make a drawing slow to work with: keep it as art, or simplify it in a drawing program first`);
  }
  const { widthMm: w, heightMm: h } = artworkSize(part);
  const s = w / picture.viewBox.width;
  const flip = part.place.flipped ? -1 : 1;
  /** From the units of the art, through the transforms of its groups, to mm on the page. */
  const toPage = (m: Matrix2D, x: number, y: number): [number, number] => {
    const [ux, uy] = at(m, x, y);
    return partToPage(part.place, [(ux - picture.viewBox.x) * s - w / 2, (uy - picture.viewBox.y) * s - h / 2]);
  };
  const seen = { blends: false, clips: false, pictures: 0, faint: false };
  const ref: LibraryRef = {
    id: `art-${part.art.fileHash.slice(0, 24)}`,
    name: part.name,
    fileName: part.art.fileName,
    ...(part.params.source ? { source: part.params.source } : {}),
    ...(part.params.author ? { author: part.params.author } : {}),
    ...(part.params.license ? { license: part.params.license } : {}),
    ...(part.params.credit ? { credit: part.params.credit } : {}),
  };
  type Made = OmitId<ShapePart> | OmitId<LabelPart>;
  const made: Made[] = [];
  const walk = (items: VectorDrawing['items'], parent: Matrix2D, opacity: number): void => {
    for (const item of items) {
      const m = item.transform ? multiplyMatrix2D(parent, item.transform) : parent;
      const o = opacity * (item.opacity ?? 1);
      if (item.type === 'group') {
        if (item.clip) seen.clips = true;
        walk(item.items, m, o);
        continue;
      }
      if (item.type === 'image') {
        seen.pictures += 1;
        continue;
      }
      // how much the transforms scale a length
      const grow = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * s;
      if (item.type === 'text') {
        if (!item.text.trim()) continue;
        const sizeMm = item.fontSize * grow;
        const [x, y] = toPage(m, item.x, item.y);
        // the turn of the text on the page: that of its transforms and that of the art
        const turn = (Math.atan2(m[1], m[0]) * 180) / Math.PI * flip + (part.place.turnDeg ?? 0);
        const up = ((turn - 90) * Math.PI) / 180;
        const color = plainColor(item.fill ?? { type: 'solid', color: '#000000' }, () => (seen.blends = true));
        made.push({
          type: 'label',
          name: item.text.trim().slice(0, 40),
          // a label is placed by the middle of its height; the art gave the line the letters stand on
          place: { xMm: round3(x + Math.cos(up) * sizeMm * 0.35), yMm: round3(y + Math.sin(up) * sizeMm * 0.35), ...(Math.abs(turn % 360) > 0.01 ? { turnDeg: round3(((turn % 360) + 360) % 360) } : {}) },
          ...(o * (item.fillOpacity ?? 1) < 0.999 ? { style: { opacity: round3(o * (item.fillOpacity ?? 1)) } } : {}),
          params: {
            text: item.text.trim(),
            sizePt: Math.max(1, Math.round((sizeMm / PT_TO_MM) * 10) / 10),
            ...(color !== 'none' ? { color } : {}),
            ...(item.fontWeight === 'bold' ? { bold: true } : {}),
            ...(item.fontStyle === 'italic' ? { italic: true } : {}),
            align: item.anchor === 'middle' ? 'center' : item.anchor === 'end' ? (flip < 0 ? 'left' : 'right') : flip < 0 ? 'right' : 'left',
          },
          libraryRef: ref,
        });
        continue;
      }
      const fill = plainColor(item.fill, () => (seen.blends = true));
      const stroke = item.stroke && item.stroke.width > 0 ? plainColor(item.stroke.paint, () => (seen.blends = true)) : 'none';
      if (fill === 'none' && stroke === 'none') continue;
      const onPage = item.commands.map((c): PartPathCommand => {
        if (c.op === 'Z') return c;
        const [x, y] = toPage(m, c.x, c.y);
        if (c.op === 'C') return { op: 'C', x1: toPage(m, c.x1, c.y1)[0], y1: toPage(m, c.x1, c.y1)[1], x2: toPage(m, c.x2, c.y2)[0], y2: toPage(m, c.x2, c.y2)[1], x, y };
        if (c.op === 'Q') return { op: 'Q', x1: toPage(m, c.x1, c.y1)[0], y1: toPage(m, c.x1, c.y1)[1], x, y };
        return { op: c.op, x, y };
      });
      const points = pathRuns(onPage).flatMap((r) => r.points);
      if (points.length < 2) continue;
      const [cx, cy] = [(Math.min(...points.map((p) => p[0])) + Math.max(...points.map((p) => p[0]))) / 2, (Math.min(...points.map((p) => p[1])) + Math.max(...points.map((p) => p[1]))) / 2];
      const rel = (x: number, y: number): [number, number] => [round3(x - cx), round3(y - cy)];
      const commands = onPage.map((c): PartPathCommand => {
        if (c.op === 'Z') return c;
        const [x, y] = rel(c.x, c.y);
        if (c.op === 'C') return { op: 'C', x1: rel(c.x1, c.y1)[0], y1: rel(c.x1, c.y1)[1], x2: rel(c.x2, c.y2)[0], y2: rel(c.x2, c.y2)[1], x, y };
        if (c.op === 'Q') return { op: 'Q', x1: rel(c.x1, c.y1)[0], y1: rel(c.x1, c.y1)[1], x, y };
        return { op: c.op, x, y };
      });
      // one opacity for a shape: that of its fill, or of its line when it has no fill
      const own = fill !== 'none' ? (item.fillOpacity ?? 1) : (item.stroke?.opacity ?? 1);
      if (fill !== 'none' && stroke !== 'none' && Math.abs((item.fillOpacity ?? 1) - (item.stroke?.opacity ?? 1)) > 0.01) seen.faint = true;
      made.push({
        type: 'shape',
        name: `${part.name} ${made.length + 1}`,
        place: { xMm: round3(cx), yMm: round3(cy) },
        style: {
          fill,
          stroke,
          ...(stroke !== 'none' ? { strokeWidthPt: Math.max(0.05, Math.round(((item.stroke!.width * grow) / PT_TO_MM) * 100) / 100) } : {}),
          ...(stroke !== 'none' && item.stroke!.dash?.length ? { dashed: true } : {}),
          ...(o * own < 0.999 ? { opacity: round3(o * own) } : {}),
        },
        params: { shape: 'path', commands, ...(item.fillRule === 'evenodd' ? { evenOdd: true } : {}) },
        libraryRef: ref,
      });
    }
  };
  walk(picture.items, IDENTITY, part.style?.opacity ?? 1);
  if (!made.length) throw new Error('There is nothing in this art that can become a shape');

  // the pieces take the place of the art in the order of the drawing
  const index = d.parts.findIndex((p) => p.id === partId);
  const without = illustrationOf(removePart(ws, illustrationId, partId), illustrationId);
  let next = d.nextPart;
  const parts = made.map((p) => ({ ...p, id: `part-${next++}` }) as IllustrationPart);
  const all = [...without.parts];
  all.splice(index, 0, ...parts);
  const notes = [
    seen.blends ? 'Color blends became plain colors.' : '',
    seen.clips ? 'Clipping was dropped: some pieces may show more than they did.' : '',
    seen.pictures ? `${seen.pictures} ${seen.pictures === 1 ? 'picture' : 'pictures'} inside the art ${seen.pictures === 1 ? 'was' : 'were'} left out.` : '',
    seen.faint ? 'A piece whose fill and line were faint by different amounts now has one opacity.' : '',
    counts.texts ? 'Text became labels in the font of the figure.' : '',
  ].filter(Boolean);
  return { workspace: withIllustration(removePart(ws, illustrationId, partId), { ...without, nextPart: next, parts: all }), partIds: parts.map((p) => p.id), notes };
}

/**
 * The art without the empty margins of its page. Art from a drawing program often sits in the middle of a
 * large empty page, which would make the part far larger than what is seen of it. Only for a file that
 * states no size of its own and holds outlines only: a stated size is kept as it is, and text, pictures
 * and clipped groups have no outline to measure.
 */
export function trimmedArtwork(drawing: VectorDrawing): VectorDrawing {
  if (drawing.intrinsicWidthMm && drawing.intrinsicWidthMm > 0) return drawing;
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  let measurable = true;
  const walk = (items: VectorDrawing['items'], parent: Matrix2D): void => {
    for (const item of items) {
      const m = item.transform ? multiplyMatrix2D(parent, item.transform) : parent;
      if (item.type === 'group') {
        if (item.clip) measurable = false;
        walk(item.items, m);
        continue;
      }
      if (item.type === 'image' || item.type === 'text') {
        measurable = false;
        continue;
      }
      const lined = !!item.stroke && item.stroke.width > 0 && !!item.stroke.paint;
      if (!item.fill && !lined) continue;
      // half the line, as wide as the transforms make it
      const half = lined ? (item.stroke!.width / 2) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) : 0;
      const take = (x: number, y: number): void => {
        const [ux, uy] = at(m, x, y);
        box.x0 = Math.min(box.x0, ux - half);
        box.y0 = Math.min(box.y0, uy - half);
        box.x1 = Math.max(box.x1, ux + half);
        box.y1 = Math.max(box.y1, uy + half);
      };
      for (const c of item.commands) {
        if (c.op === 'Z') continue;
        take(c.x, c.y);
        // the handles of a curve lie around it, so they bound it
        if (c.op === 'C') take(c.x2, c.y2);
        if (c.op === 'C' || c.op === 'Q') take(c.x1, c.y1);
      }
    }
  };
  walk(drawing.items, IDENTITY);
  if (!measurable || !(box.x1 > box.x0) || !(box.y1 > box.y0)) return drawing;
  const v = drawing.viewBox;
  const margin = 0.02 * Math.max(box.x1 - box.x0, box.y1 - box.y0);
  const left = Math.max(v.x, box.x0 - margin);
  const top = Math.max(v.y, box.y0 - margin);
  const right = Math.min(v.x + v.width, box.x1 + margin);
  const bottom = Math.min(v.y + v.height, box.y1 + margin);
  if (!(right > left) || !(bottom > top)) return drawing;
  // a page that the art nearly fills is left alone
  if (right - left > 0.95 * v.width && bottom - top > 0.95 * v.height) return drawing;
  return { ...drawing, viewBox: { ...v, x: round3(left), y: round3(top), width: round3(right - left), height: round3(bottom - top) } };
}
