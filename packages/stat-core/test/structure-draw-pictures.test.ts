/**
 * Stored pictures of the structure drawing, in `fixtures/structure-draw`. What is drawn has to stay what it is:
 * the number of paths, their commands, colors and line widths exactly, the coordinates within 0.005 mm, so that
 * another processor or Node version cannot fail the test over a last digit.
 *
 * After a change that is meant to alter the drawing: raise STRUCTURE_DRAWING_VERSION in `structure/draw.ts`,
 * then write the pictures again from the root of the repository and look at them (each file is an SVG):
 *
 *     UPDATE_STRUCTURE_PICTURES=1 npx vitest run packages/stat-core/test/structure-draw-pictures          (bash)
 *     $env:UPDATE_STRUCTURE_PICTURES=1; npx vitest run packages/stat-core/test/structure-draw-pictures    (PowerShell; Remove-Item Env:UPDATE_STRUCTURE_PICTURES afterwards)
 *
 * Without a new version, pictures that differ are not written over.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { PathCommand } from '../src/scene/types.js';
import type { VectorPathItem } from '../src/scene/vector.js';
import { drawStructure, orientView, STRUCTURE_DRAWING_VERSION, type FoldLayer, type StructureDrawing } from '../src/structure/index.js';
import { colorOf, lookOf, numbersOf, pathsOf } from './support/drawing-tools.js';
import { modelOf, smallScene } from './support/made-up-structures.js';

const FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'structure-draw');
const UPDATE = process.env.UPDATE_STRUCTURE_PICTURES === '1';
const NEAR = 0.005;

const model = modelOf(smallScene());
const view = orientView(model, { spin: 25, tilt: 20 });
const draw = (detail: number, foldLayer: FoldLayer): StructureDrawing =>
  drawStructure(model, view, {
    size: { widthMm: 40 },
    groups: [
      { id: 'helices', parts: [{ chainId: 'A' }], color: '#5f83b8', detail, foldLayer },
      { id: 'hairpin', parts: [{ chainId: 'B' }], color: '#d3a45c', detail, foldLayer },
    ],
  });

const pathText = (commands: readonly PathCommand[]): string =>
  commands.map((c) => (c.op === 'Z' ? 'Z' : `${c.op}${numbersOf({ type: 'path', commands: [c] }).join(' ')}`)).join('');
function toSvg({ drawing, facts }: StructureDrawing): string {
  const line = (p: VectorPathItem): string => {
    const s = p.stroke;
    const stroke = s ? ` stroke="${colorOf(s.paint)}" stroke-width="${s.width}"${s.lineCap ? ` stroke-linecap="${s.lineCap}"` : ''}${s.lineJoin ? ` stroke-linejoin="${s.lineJoin}"` : ''}` : '';
    return `<path fill="${colorOf(p.fill)}"${p.fillRule ? ` fill-rule="${p.fillRule}"` : ''}${stroke} d="${pathText(p.commands)}"/>`;
  };
  const { width, height } = drawing.viewBox;
  return [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}mm" height="${height}mm" data-version="${facts.version}">`, ...pathsOf(drawing.items).map(line), '</svg>', ''].join('\n');
}
interface Stored {
  version: number;
  size: number[];
  paths: VectorPathItem[];
}
function fromSvg(text: string): Stored {
  const head = /viewBox="0 0 (\S+) (\S+)".*data-version="(\d+)"/.exec(text)!;
  const paths = [...text.matchAll(/<path ([^>]*)\/>/g)].map(([, attributes]): VectorPathItem => {
    const at = Object.fromEntries([...attributes.matchAll(/([a-z-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v])) as { [name: string]: string | undefined };
    const commands = [...at.d!.matchAll(/([A-Z])([^A-Z]*)/g)].map(([, op, rest]): PathCommand => {
      const v = rest.trim().split(' ').map(Number);
      if (op === 'C') return { op, x1: v[0], y1: v[1], x2: v[2], y2: v[3], x: v[4], y: v[5] };
      return op === 'M' || op === 'L' ? { op, x: v[0], y: v[1] } : { op: 'Z' };
    });
    return {
      type: 'path',
      commands,
      fill: at.fill === 'none' ? null : { type: 'solid', color: at.fill! },
      ...(at['fill-rule'] && { fillRule: at['fill-rule'] as 'evenodd' }),
      ...(at.stroke && {
        stroke: { paint: { type: 'solid' as const, color: at.stroke }, width: Number(at['stroke-width']), lineCap: at['stroke-linecap'] as 'round' | undefined, lineJoin: at['stroke-linejoin'] as 'round' | undefined },
      }),
    };
  });
  return { version: Number(head[3]), size: [Number(head[1]), Number(head[2])], paths };
}

const PICTURES: [detail: number, fold: FoldLayer][] = [[1, 'none'], [3.5, 'none'], [6, 'none'], [16, 'none'], [40, 'none'], [3.5, 'ribbons'], [6, 'cylinders'], [3.5, 'auto'], [6, 'auto'], [16, 'auto']];

describe('stored pictures', () => {
  it.each(PICTURES)('Detail %s Å, fold layer %s', (detail, fold) => {
    const file = path.join(FOLDER, `detail-${String(detail).replace('.', '_')}-${fold}.svg`);
    const now = draw(detail, fold);
    const text = toSvg(now);
    if (UPDATE) {
      const before = existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
      if (before !== null && before !== text && fromSvg(before).version === STRUCTURE_DRAWING_VERSION) throw new Error('The drawing has changed: raise STRUCTURE_DRAWING_VERSION first');
      mkdirSync(FOLDER, { recursive: true });
      writeFileSync(file, text);
    }
    const stored = fromSvg(readFileSync(file, 'utf8'));
    const paths = pathsOf(now.drawing.items);
    expect(stored.version).toBe(STRUCTURE_DRAWING_VERSION);
    expect(paths.map(lookOf)).toEqual(stored.paths.map(lookOf));
    stored.size.forEach((s, i) => expect(Math.abs(s - [now.facts.widthMm, now.facts.heightMm][i])).toBeLessThanOrEqual(NEAR));
    let far = 0;
    paths.forEach((p, i) => {
      const old = numbersOf(stored.paths[i]);
      numbersOf(p).forEach((n, k) => (far = Math.max(far, Math.abs(n - old[k]))));
    });
    expect(far).toBeLessThanOrEqual(NEAR);
  });
});
