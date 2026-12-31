/**
 * Pictures of illustration parts, read back from the project. A picture is checked once when it is read, so
 * that a damaged one is reported and never breaks the page or an export.
 */

import type { Illustration, IllustrationPart, PartDrawing, PartOverride } from '../schema/illustration-types.js';
import type { WorkspaceAsset } from '../schema/types.js';
import { base64ToBytes } from '../traces/samples.js';
import { multiplyMatrix2D, type Matrix2D, type VectorDrawing, type VectorItem } from './vector.js';

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function isPaint(p: unknown): boolean {
  if (p === undefined || p === null) return true;
  const { type, color, stops } = p as { type?: unknown; color?: unknown; stops?: unknown };
  return type === 'solid' ? typeof color === 'string' : (type === 'linear' || type === 'radial') && Array.isArray(stops);
}
function isPath(commands: unknown): boolean {
  return (
    Array.isArray(commands) &&
    commands.every((c: { op?: string } & Record<string, unknown>) => {
      const numbers = c?.op === 'Z' ? [] : c?.op === 'M' || c?.op === 'L' ? ['x', 'y'] : c?.op === 'C' ? ['x1', 'y1', 'x2', 'y2', 'x', 'y'] : c?.op === 'Q' ? ['x1', 'y1', 'x', 'y'] : null;
      return !!numbers && numbers.every((k) => isNumber(c[k]));
    })
  );
}
function isItem(item: VectorItem | null): boolean {
  if (!item || typeof item !== 'object') return false;
  if (item.transform !== undefined && !(Array.isArray(item.transform) && item.transform.length === 6 && item.transform.every(isNumber))) return false;
  switch (item.type) {
    case 'path':
      return isPath(item.commands) && isPaint(item.fill) && (!item.stroke || (isNumber(item.stroke.width) && isPaint(item.stroke.paint)));
    case 'text':
      return isNumber(item.x) && isNumber(item.y) && isNumber(item.fontSize) && typeof item.text === 'string' && isPaint(item.fill);
    case 'image':
      return [item.x, item.y, item.width, item.height].every(isNumber) && typeof item.href === 'string';
    case 'group':
      return Array.isArray(item.items) && item.items.every(isItem) && (!item.clip || isPath(item.clip.commands));
    default:
      return false;
  }
}

const read = new Map<string, { data: string; drawing: VectorDrawing | null }>();

/** The picture in an asset; null when its bytes are missing or cannot be read. Treat it as read-only. */
export function storedDrawing(asset: Pick<WorkspaceAsset, 'id' | 'data'> | undefined): VectorDrawing | null {
  if (!asset?.data) return null;
  const known = read.get(asset.id);
  if (known?.data === asset.data) return known.drawing;
  let drawing: VectorDrawing | null = null;
  try {
    const found = JSON.parse(new TextDecoder().decode(base64ToBytes(asset.data))) as VectorDrawing;
    const box = found?.viewBox;
    if (box && [box.x, box.y, box.width, box.height].every(isNumber) && box.width > 0 && box.height > 0 && Array.isArray(found.items) && found.items.every(isItem)) drawing = found;
  } catch {
    // damaged: reported by whoever asked
  }
  if (read.size > 64) read.clear();
  read.set(asset.id, { data: asset.data, drawing });
  return drawing;
}

const turned = new WeakMap<VectorDrawing, Map<string, VectorDrawing>>();
/** The drawing mirrored left to right and then turned clockwise about its middle, in a box that holds all of it. */
export function turnedDrawing(drawing: VectorDrawing, degrees = 0, flipped = false): VectorDrawing {
  const angle = ((degrees % 360) + 360) % 360;
  if (!angle && !flipped) return drawing;
  const key = `${angle} ${flipped}`;
  let made = turned.get(drawing);
  if (!made) turned.set(drawing, (made = new Map()));
  let out = made.get(key);
  if (!out) {
    const { x, y, width, height } = drawing.viewBox;
    const [c, s] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    const w = Math.abs(width * c) + Math.abs(height * s);
    const h = Math.abs(width * s) + Math.abs(height * c);
    const toMiddle: Matrix2D = [flipped ? -1 : 1, 0, 0, 1, (flipped ? 1 : -1) * (x + width / 2), -(y + height / 2)];
    const transform = multiplyMatrix2D([c, s, -s, c, w / 2, h / 2], toMiddle);
    out = { ...drawing, viewBox: { x: 0, y: 0, width: w, height: h }, intrinsicWidthMm: w, intrinsicHeightMm: h, items: [{ type: 'group', transform, items: drawing.items }] };
    // while a part is turned by hand every angle is new
    if (made.size > 8) made.clear();
    made.set(key, out);
  }
  return out;
}

export interface ShownPart {
  part: IllustrationPart;
  /** Its place, picture and visibility in the state that is shown. Only a molecule has a stored picture. */
  place: IllustrationPart['place'];
  drawing?: PartDrawing;
  hidden: boolean;
}
/**
 * The parts of a drawing from back to front, as a state shows them. A state that is not there counts as none.
 * A modification of a hidden part is hidden with it: it belongs to its part, and alone it would look like a
 * mark of its own.
 */
export function shownParts(illustration: Illustration, stateId?: string): ShownPart[] {
  const overrides = illustration.states?.find((s) => s.id === stateId)?.overrides ?? [];
  const shown = illustration.parts.map((part): ShownPart => {
    const o: PartOverride | undefined = overrides.find((x) => x.partId === part.id);
    const drawing = part.type === 'molecule' ? (o?.drawing ?? part.drawing) : undefined;
    return { part, place: o?.place ?? part.place, ...(drawing ? { drawing } : {}), hidden: o?.hidden ?? part.hidden ?? false };
  });
  const gone = new Set(shown.filter((s) => s.hidden).map((s) => s.part.id));
  if (!gone.size) return shown;
  return shown.map((s) => (!s.hidden && s.part.type === 'ptm' && s.part.attach && gone.has(s.part.attach.to) ? { ...s, hidden: true } : s));
}
