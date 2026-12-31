/**
 * Text for PNG and TIFF files, drawn with the same fonts as the screen (Arial by default), so an
 * exported picture shows the letters, Greek letters and small characters seen in the app.
 */
import { setRasterTextPainter, type RasterTextMask, type RasterTextRequest } from '@sigcurve/stat-data';

/** Larger labels than this (pixels) are left to the built-in lettering. */
const MAX_LABEL_PIXELS = 40_000_000;

let context: CanvasRenderingContext2D | null | undefined;

function getContext(): CanvasRenderingContext2D | null {
  if (context === undefined) {
    try {
      context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    } catch {
      context = null;
    }
  }
  return context;
}

export function paintTextWithCanvas(q: RasterTextRequest): RasterTextMask | null {
  const ctx = getContext();
  if (!ctx || typeof ctx.measureText !== 'function') return null;
  const setFont = (r: RasterTextRequest['runs'][number]): void => {
    ctx.font = `${r.italic ? 'italic ' : ''}${r.bold ? Math.max(700, q.fontWeight) : q.fontWeight} ${r.sizePx}px ${q.fontFamily}`;
  };
  const widths = q.runs.map((r) => {
    setFont(r);
    return ctx.measureText(r.text).width;
  });
  const total = widths.reduce((a, b) => a + b, 0);
  const em = Math.max(...q.runs.map((r) => r.sizePx), 0);
  if (!(em > 0) || !Number.isFinite(total)) return null;

  const left = q.anchor === 'middle' ? -total / 2 : q.anchor === 'end' ? -total : 0;
  const cos = Math.cos(q.angle);
  const sin = Math.sin(q.angle);
  // Room for tall letters, tails, small characters and slanted ends.
  const corners = [left - em, left + total + em].flatMap((x) =>
    [q.baselinePx - em * 1.5, q.baselinePx + em].map((y) => [q.xPx + x * cos - y * sin, q.yPx + x * sin + y * cos]),
  );
  const x0 = Math.floor(Math.min(...corners.map((c) => c[0])));
  const y0 = Math.floor(Math.min(...corners.map((c) => c[1])));
  const width = Math.ceil(Math.max(...corners.map((c) => c[0]))) - x0;
  const height = Math.ceil(Math.max(...corners.map((c) => c[1]))) - y0;
  if (!(width > 0 && height > 0) || width * height > MAX_LABEL_PIXELS) return null;

  const canvas = ctx.canvas;
  // Setting the size also clears the canvas. It is no larger than this label, so a long line across
  // and one up the side never add up to a huge picture.
  canvas.width = width;
  canvas.height = height;
  ctx.setTransform(cos, sin, -sin, cos, q.xPx - x0, q.yPx - y0);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  let x = left;
  q.runs.forEach((r, i) => {
    setFont(r);
    ctx.fillText(r.text, x, q.baselinePx - r.risePx);
    // A line under single characters follows them up or down; a line under the whole label stays level.
    if (r.underline && !q.underline) ctx.fillRect(x, q.baselinePx - r.risePx + 0.0825 * r.sizePx, widths[i], Math.max(1, 0.055 * r.sizePx));
    x += widths[i];
  });
  if (q.underline) ctx.fillRect(left, q.baselinePx + 0.0825 * em, total, Math.max(1, 0.055 * em));

  const { data } = ctx.getImageData(0, 0, width, height);
  const coverage = new Uint8Array(width * height);
  for (let i = 0; i < coverage.length; i++) coverage[i] = data[i * 4 + 3];
  return { x: x0, y: y0, width, height, coverage };
}

export function drawPictureTextWithScreenFonts(): void {
  setRasterTextPainter(paintTextWithCanvas);
}
