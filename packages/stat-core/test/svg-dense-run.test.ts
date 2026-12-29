/**
 * A long run of like marks (the points of one data set of a dense graph) is written inside one
 * group that carries what the marks share. The picture is the same; the text is much shorter.
 */
import { describe, expect, it } from 'vitest';
import {
  SVG_DENSE_RUN,
  createEmptySceneDocument,
  createMarkerNode,
  getOrCreateLayer,
  renderSceneToSvg,
  type MarkerShape,
  type SceneNode,
} from '../src/index.js';

const STYLE = { fill: '#2A6F97', fillOpacity: 0.9, stroke: '#FFFFFF', strokeWidth: 0.18 };

function points(n: number, shape: MarkerShape = 'circle', extra: Record<string, unknown> = {}): SceneNode[] {
  return Array.from({ length: n }, (_, i) =>
    createMarkerNode(shape, 10 + (i % 97) * 0.5, 5 + (i % 53) * 0.75, 0.7, {
      ...STYLE,
      dataAttr: { role: 'data-point', seriesId: 'series-a' },
      ...extra,
    }),
  );
}

function svgOf(nodes: SceneNode[], pretty = false): string {
  const doc = createEmptySceneDocument(80, 60);
  getOrCreateLayer(doc, 'data-points').nodes.push(...nodes);
  return renderSceneToSvg(doc, { xmlDeclaration: false, pretty });
}

/** The attributes of the first `<tag …>` in the text, as name → value. */
function attrsOf(tagText: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tagText.matchAll(/([\w:-]+)="([^"]*)"/g)) out[m[1]!] = m[2]!;
  return out;
}

const count = (text: string, part: string) => text.split(part).length - 1;

describe('long runs of like marks in the SVG', () => {
  it('leaves an ordinary graph as it was: every point carries its own look', () => {
    const svg = svgOf(points(SVG_DENSE_RUN - 1));
    expect(count(svg, '<circle')).toBe(SVG_DENSE_RUN - 1);
    expect(count(svg, 'data-role="data-point"')).toBe(SVG_DENSE_RUN - 1);
    expect(count(svg, 'fill="#2A6F97"')).toBe(SVG_DENSE_RUN - 1);
  });

  it('writes a dense data set as one group; each point keeps only its place and size', () => {
    const nodes = points(SVG_DENSE_RUN + 500);
    const svg = svgOf(nodes);
    expect(count(svg, '<circle')).toBe(nodes.length);
    expect(count(svg, 'data-role="data-point"')).toBe(1);
    expect(count(svg, 'fill="#2A6F97"')).toBe(1);

    // The group says exactly what a single point said before, less the point's place and size.
    const one = attrsOf(svgOf(points(1)).match(/<circle[^>]*>/)![0]);
    const group = attrsOf(svg.match(/<g (?!id=)[^>]*>/)![0]);
    const { cx: _cx, cy: _cy, r: _r, ...shared } = one;
    expect(group).toEqual(shared);

    // Every point is there, in order, at its own place.
    const marks = [...svg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)"\/>/g)];
    expect(marks.length).toBe(nodes.length);
    const each = [...svgOf(nodes.slice(0, 3)).matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)"/g)];
    for (let i = 0; i < 3; i++) expect(marks[i]!.slice(1)).toEqual(each[i]!.slice(1));
    const last = nodes[nodes.length - 1] as Extract<SceneNode, { kind: 'circle' }>;
    expect(Number(marks[marks.length - 1]![1])).toBeCloseTo(last.cx, 3);
    expect(Number(marks[marks.length - 1]![2])).toBeCloseTo(last.cy, 3);
  });

  it('is much shorter than one full tag per point', () => {
    const n = SVG_DENSE_RUN * 2;
    const dense = svgOf(points(n)).length;
    const half = svgOf(points(SVG_DENSE_RUN - 1)).length;
    // Two un-grouped halves would be about 2 × half.
    expect(dense).toBeLessThan(half);
  });

  it('starts a new group where the look changes, and keeps a different point out of both', () => {
    const a = points(SVG_DENSE_RUN);
    const odd = points(1, 'circle', { fill: '#C1121F' });
    const b = points(SVG_DENSE_RUN, 'circle', { dataAttr: { role: 'data-point', seriesId: 'series-b' } });
    const svg = svgOf([...a, ...odd, ...b]);
    expect(count(svg, 'data-seriesId="series-a"')).toBe(2); // the first group and the odd point
    expect(count(svg, 'data-seriesId="series-b"')).toBe(1);
    expect(count(svg, 'fill="#C1121F"')).toBe(1);
    expect(count(svg, '<circle')).toBe(SVG_DENSE_RUN * 2 + 1);
    // The odd point stands between the two groups.
    const oddAt = svg.indexOf('fill="#C1121F"');
    expect(svg.indexOf('data-seriesId="series-b"')).toBeGreaterThan(oddAt);
    expect(svg.lastIndexOf('</g>', oddAt)).toBeGreaterThan(svg.indexOf('data-seriesId="series-a"'));
  });

  it('groups squares and triangles the same way', () => {
    for (const shape of ['square', 'triangle', 'diamond'] as const) {
      const svg = svgOf(points(SVG_DENSE_RUN, shape));
      expect(count(svg, 'data-role="data-point"'), shape).toBe(1);
      expect(count(svg, shape === 'square' ? '<rect x=' : '<polygon points='), shape).toBe(SVG_DENSE_RUN);
    }
  });

  it('does not group marks with a name or an opacity of their own', () => {
    // A group's opacity blends the group as one picture: overlapping marks would look different.
    const faded = svgOf(points(SVG_DENSE_RUN, 'circle', { opacity: 0.5 }));
    expect(count(faded, 'data-role="data-point"')).toBe(SVG_DENSE_RUN);
    expect(count(faded, 'opacity="0.5"')).toBe(SVG_DENSE_RUN);
    const named = svgOf(points(SVG_DENSE_RUN).map((n, i) => ({ ...n, id: `pt-${i}` })));
    expect(count(named, 'data-role="data-point"')).toBe(SVG_DENSE_RUN);
  });

  it('moves a shared clip to the group', () => {
    const doc = createEmptySceneDocument(80, 60);
    doc.clips = [{ id: 'plot-clip', x: 5, y: 5, width: 60, height: 40 }];
    getOrCreateLayer(doc, 'data-points').nodes.push(...points(SVG_DENSE_RUN, 'circle', { clipId: 'plot-clip' }));
    const svg = renderSceneToSvg(doc, { xmlDeclaration: false, pretty: false });
    expect(count(svg, 'clip-path="url(#plot-clip)"')).toBe(1);
  });

  it('reads the same with and without line breaks', () => {
    const nodes = points(SVG_DENSE_RUN);
    const pretty = svgOf(nodes, true);
    expect(count(pretty, '<circle')).toBe(SVG_DENSE_RUN);
    expect(pretty.replace(/\n\s*/g, '')).toBe(svgOf(nodes, false).replace(/\n\s*/g, ''));
  });
});
