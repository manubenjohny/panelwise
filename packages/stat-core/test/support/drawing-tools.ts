/** Reading a finished drawing, for tests. */
import type { VectorDrawing, VectorItem, VectorPathItem } from '../../src/scene/vector.js';

export const pathsOf = (items: readonly VectorItem[]): VectorPathItem[] => items.flatMap((i) => (i.type === 'group' ? pathsOf(i.items) : i.type === 'path' ? [i] : []));
/** The paths of the group of a drawing with this name. */
export const groupPaths = (drawing: VectorDrawing, id: string): VectorPathItem[] => pathsOf(drawing.items.filter((i) => i.sourceId === id));
export const colorOf = (paint: VectorPathItem['fill']): string => (paint ? (paint.type === 'solid' ? paint.color : paint.type) : 'none');

/** Everything about a path but its coordinates, in one line: "MCCZ fill #aabbcc evenodd line #112233 0.177 round round". */
export function lookOf(p: VectorPathItem): string {
  const s = p.stroke;
  const line = s ? `line ${colorOf(s.paint)} ${s.width} ${s.lineCap ?? '-'} ${s.lineJoin ?? '-'}` : 'no line';
  return `${p.commands.map((c) => c.op).join('')} fill ${colorOf(p.fill)} ${p.fillRule ?? '-'} ${line}`;
}
/** All coordinates of a path in a row. */
export function numbersOf(p: VectorPathItem): number[] {
  return p.commands.flatMap((c) => (c.op === 'Z' ? [] : c.op === 'C' ? [c.x1, c.y1, c.x2, c.y2, c.x, c.y] : c.op === 'Q' ? [c.x1, c.y1, c.x, c.y] : [c.x, c.y]));
}
