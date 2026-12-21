/**
 * Shared types and guards for the pure-TypeScript image decoders (PNG / JPEG / TIFF).
 *
 * Zero DOM, zero Node builtins: these run unchanged in the browser, in Tauri and in the Node CLI.
 */

/** A decoded raster: 8-bit RGBA, straight (un-premultiplied) alpha, row-major, top-left origin. */
export interface DecodedImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** Hard safety cap on decoded pixel count (200 megapixels ≈ 800 MB of RGBA). */
export const MAX_IMAGE_PIXELS = 200_000_000;

/** Validate decoded dimensions: positive integers and at most {@link MAX_IMAGE_PIXELS} pixels. */
export function assertImageDimensions(format: string, width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`${format}: invalid image dimensions ${width}×${height}`);
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new Error(
      `${format}: image is ${width}×${height} (${((width * height) / 1e6).toFixed(1)} MP), which exceeds the ` +
        `${MAX_IMAGE_PIXELS / 1e6} MP limit — downsample it before importing`,
    );
  }
}

export function readU16BE(b: Uint8Array, o: number): number {
  return (b[o] << 8) | b[o + 1];
}

export function readU32BE(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
