/** Time to draw a structure of 2,700 residues. The aim is under 1 s on a desktop PC; the bound here is loose, so that a slow machine does not fail it. */
import { describe, expect, it } from 'vitest';
import { drawStructure, orientView, secondaryStructure, type FoldLayer } from '../src/structure/index.js';
import { largeComplex, modelOf } from './support/made-up-structures.js';

describe('a large complex', () => {
  const model = modelOf(largeComplex());
  const view = orientView(model, { spin: 20, tilt: 15 });
  const { fold } = secondaryStructure(model);
  const colors = ['#5f83b8', '#d3a45c', '#bd7480', '#7fa895', '#8a78b4', '#5f83b8'];

  it('has 2,700 residues of about real size, in helices', () => {
    expect(model.residues).toHaveLength(2700);
    expect(model.atoms.count).toBe(2700 * 8);
    expect(fold.filter((f) => f === 'H').length).toBeGreaterThan(1500);
  });

  it('draws in seconds at most', () => {
    const times: string[] = [];
    for (const [detail, foldLayer] of [[1, 'none'], [3.5, 'ribbons'], [6, 'cylinders'], [16, 'auto'], [40, 'none']] as [number, FoldLayer][]) {
      const run = (): number => {
        const start = performance.now();
        const { facts } = drawStructure(model, view, { size: { widthMm: 85 }, fold, groups: model.chains.map((c, i) => ({ id: c.id, parts: [{ chainId: c.id }], color: colors[i], detail, foldLayer })) });
        expect(facts.paths).toBeGreaterThan(5);
        return performance.now() - start;
      };
      const first = run();
      const next = [run(), run(), run()].sort((a, b) => a - b)[1];
      times.push(`${detail} Å ${foldLayer}: first ${first.toFixed(0)} ms, then ${next.toFixed(0)} ms`);
      expect(next).toBeLessThan(5000);
    }
    if (process.env.SHOW_TIMES) console.log(times.join('\n'));
  });
});
