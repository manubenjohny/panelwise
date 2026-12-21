/** Fit / crop geometry shared by image and diagram panels. */
import type { PanelImageCrop, PanelImageFit } from '../schema/types.js';

export interface PictureRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FittedPicture {
  /** Destination rectangle (mm, panel-local). */
  dest: PictureRect;
  /** Source rectangle in source units (pixels or drawing units). */
  source: PictureRect;
}

/** Place a source of size `sw × sh` (after crop) into `box` with the given fit; top-left aligned. */
export function fitPicture(
  sourceW: number,
  sourceH: number,
  box: PictureRect,
  fit: PanelImageFit = 'contain',
  crop?: PanelImageCrop,
  sourceOrigin: { x: number; y: number } = { x: 0, y: 0 },
): FittedPicture | null {
  if (!(sourceW > 0 && sourceH > 0 && box.w > 0 && box.h > 0)) return null;
  const cl = Math.max(0, Math.min(0.95, crop?.left ?? 0));
  const ct = Math.max(0, Math.min(0.95, crop?.top ?? 0));
  const cr = Math.max(0, Math.min(0.95 - cl, crop?.right ?? 0));
  const cb = Math.max(0, Math.min(0.95 - ct, crop?.bottom ?? 0));
  const src: PictureRect = {
    x: sourceOrigin.x + sourceW * cl,
    y: sourceOrigin.y + sourceH * ct,
    w: sourceW * (1 - cl - cr),
    h: sourceH * (1 - ct - cb),
  };
  if (fit === 'stretch') return { dest: { ...box }, source: src };
  if (fit === 'cover') {
    const s = Math.max(box.w / src.w, box.h / src.h);
    const vw = box.w / s;
    const vh = box.h / s;
    return {
      dest: { ...box },
      source: { x: src.x + (src.w - vw) / 2, y: src.y + (src.h - vh) / 2, w: vw, h: vh },
    };
  }
  const s = Math.min(box.w / src.w, box.h / src.h);
  return { dest: { x: box.x, y: box.y, w: src.w * s, h: src.h * s }, source: src };
}

/** Which part of the crop frame is dragged: an edge, a corner, or the whole frame. */
export type PictureCropHandle = 'l' | 'r' | 't' | 'b' | 'tl' | 'tr' | 'bl' | 'br' | 'move';

/**
 * The crop after dragging `handle` by (du, dv), in fractions of the whole picture. The frame
 * stays on the picture and keeps at least `minVisible` of it each way.
 */
export function dragPictureCrop(
  orig: PanelImageCrop | undefined,
  handle: PictureCropHandle,
  du: number,
  dv: number,
  minVisible = 0.05,
): PanelImageCrop {
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  let { left, top, right, bottom } = orig ?? { left: 0, top: 0, right: 0, bottom: 0 };
  if (handle === 'move') {
    const su = clamp(du, -left, right);
    const sv = clamp(dv, -top, bottom);
    return { left: left + su, right: right - su, top: top + sv, bottom: bottom - sv };
  }
  if (handle.includes('l')) left = clamp(left + du, 0, 1 - right - minVisible);
  if (handle.includes('r')) right = clamp(right - du, 0, 1 - left - minVisible);
  if (handle.includes('t')) top = clamp(top + dv, 0, 1 - bottom - minVisible);
  if (handle.includes('b')) bottom = clamp(bottom - dv, 0, 1 - top - minVisible);
  return { left, top, right, bottom };
}

/** True when nothing is cropped away. */
export function isPictureCropEmpty(c: PanelImageCrop | undefined): boolean {
  const e = 1e-4;
  return !c || (c.left < e && c.top < e && c.right < e && c.bottom < e);
}
