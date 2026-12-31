/**
 * Labels of marks that stand close together on a topology diagram or a domain map: several variants at one
 * residue are written as one label, and labels that would run into each other are set side by side.
 */

/**
 * One label for the marks at one place. Variants of one residue are written together: V57E and V57G as V57E/G,
 * p.Val57Glu and p.Val57Gly as p.Val57Glu/Gly. Labels that share nothing are set apart by commas.
 */
export function combinedLabel(labels: readonly (string | undefined)[]): string {
  const texts = [...new Set(labels.map((l) => l?.trim() ?? '').filter(Boolean))];
  if (texts.length <= 1) return texts[0] ?? '';
  const read = texts.map((t) => /^((?:p\.)?(\(?)[A-Za-z]{0,3}\d+)([^)]+)(\)?)$/.exec(t));
  const first = read[0];
  if (first && read.every((m) => m !== null && m[1] === first[1] && m[4] === first[4])) return first[1] + read.map((m) => m![3]).join('/') + first[4];
  return texts.join(', ');
}

/**
 * Places in one row for things of the given widths that want to be at `cx`, from left to right: each stays
 * where it wants to be unless it would run into its neighbors; those are then set side by side around their
 * common middle. The things are given from left to right.
 */
export function spreadRow(items: readonly { cx: number; w: number }[]): number[] {
  const groups = items.map((h, i) => ({ from: i, to: i, width: h.w, center: h.cx }));
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i + 1 < groups.length; i++) {
      const [p, q] = [groups[i]!, groups[i + 1]!];
      if (p.center + p.width / 2 <= q.center - q.width / 2 + 1e-9) continue;
      const mine = items.slice(p.from, q.to + 1);
      groups.splice(i, 2, { from: p.from, to: q.to, width: p.width + q.width, center: mine.reduce((sum, h) => sum + h.cx, 0) / mine.length });
      merged = true;
      break;
    }
  }
  const at: number[] = [];
  for (const g of groups) {
    let left = g.center - g.width / 2;
    for (const h of items.slice(g.from, g.to + 1)) {
      at.push(left + h.w / 2);
      left += h.w;
    }
  }
  return at;
}

export interface MarkBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** The box of a line of text written at a point. */
export function textBoxAt(at: readonly [number, number], anchor: 'start' | 'middle' | 'end', widthMm: number, heightMm: number): MarkBox {
  const x0 = anchor === 'start' ? at[0] : anchor === 'end' ? at[0] - widthMm : at[0] - widthMm / 2;
  return { x0, y0: at[1] - heightMm / 2, x1: x0 + widthMm, y1: at[1] + heightMm / 2 };
}
/** Whether two boxes lie on each other, or nearer than `gap`. */
export const boxesTouch = (a: MarkBox, b: MarkBox, gap = 0): boolean => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;
