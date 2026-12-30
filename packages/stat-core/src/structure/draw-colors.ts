/** Flat colors for the structure drawing: every tone is worked out from the one color of its group. */

const WHITE = '#ffffff';
/** Dark tones and lines go toward this deep blue-gray, not toward black. */
const DEEP = '#1b2433';

/** The color as `#rrggbb` in small letters. Anything else is an error. */
export function hexColor(color: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error(`"${color}" is not a color written like #5f83b8`);
  return color.toLowerCase();
}

/** From `a` (t = 0) to `b` (t = 1), rounded to whole steps of red, green and blue. */
export function mixColors(a: string, b: string, t: number): string {
  let out = '#';
  for (const i of [1, 3, 5]) {
    const from = parseInt(a.slice(i, i + 2), 16);
    const to = parseInt(b.slice(i, i + 2), 16);
    const value = Math.max(0, Math.min(255, Math.round(from + (to - from) * t)));
    out += value.toString(16).padStart(2, '0');
  }
  return out;
}
export const lighter = (color: string, t: number): string => mixColors(color, WHITE, t);
export const darker = (color: string, t: number): string => mixColors(color, DEEP, t);
