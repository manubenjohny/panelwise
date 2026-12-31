/** Art from an SVG file as a part of a drawing: stored, drawn, resized, credited, and its license read. */
import { describe, expect, it } from 'vitest';
import {
  ARTWORK_LICENSES,
  ARTWORK_SHAPES_LIMIT,
  addArtwork,
  addDrawnPart,
  artworkToShapes,
  defaultPart,
  addIllustration,
  artCredit,
  artOriginText,
  artOrigins,
  artworkCounts,
  artworkPicture,
  artworkSize,
  buildLayoutScene,
  changeArtworkTerms,
  changeDrawnPart,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  duplicatePart,
  libraryItemFromParts,
  licenseWarning,
  missingItemAssets,
  parseSvgDiagram,
  parseWorkspace,
  partAt,
  partPageBox,
  placeLibraryItem,
  removePart,
  resizePart,
  type ArtworkPart,
  type Illustration,
  type LabelPart,
  type ShapePart,
  type VectorPathItem,
  type SceneNode,
  type SigCurveWorkspace,
} from '../src/index.js';

/** A made-up piece of art, 40 mm wide and 20 mm high: a body, an outline and a word. */
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 200 100">
  <rect x="10" y="10" width="120" height="80" rx="12" fill="#7fb3d5"/>
  <circle cx="150" cy="50" r="30" fill="none" stroke="#1b4f72" stroke-width="4"/>
  <path d="M20 50 C 60 10, 100 90, 140 50" fill="none" stroke="#f39c12" stroke-width="3"/>
  <text x="100" y="95" font-size="12" text-anchor="middle">Kinase</text>
</svg>`;
const FILE = { fileName: 'kinase.svg', drawing: parseSvgDiagram(SVG).drawing, bytes: new TextEncoder().encode(SVG) };
const ID = 'ill';

function project(): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 80 });
  layout.panels = [{ id: 'one', plotId: '', xMm: 5, yMm: 5, widthMm: 80, heightMm: 70, content: { kind: 'illustration', illustrationId: ID } }];
  return addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper' }), layouts: [layout] }, { id: ID, name: 'Scheme', widthMm: 80, heightMm: 70 });
}
const drawing = (ws: SigCurveWorkspace): Illustration => ws.illustrations![0]!;
const art = (ws: SigCurveWorkspace, i = 0): ArtworkPart => drawing(ws).parts[i] as ArtworkPart;
/** Every node of the figure with a given kind. */
function nodes(ws: SigCurveWorkspace, kind: SceneNode['kind']): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (list: readonly SceneNode[]): void => {
    for (const n of list) {
      if (n.kind === kind) out.push(n);
      if (n.kind === 'group') walk(n.children);
    }
  };
  for (const layer of buildLayoutScene(ws.layouts[0]!, ws).layers) walk(layer.nodes);
  return out;
}

describe('art from a file', () => {
  it('is stored in the project and put on the page at the size its file states', () => {
    const made = addArtwork(project(), ID, FILE, { source: '  A made-up   art collection ', author: 'A. Maker', license: 'CC BY 4.0', credit: '' });
    const part = art(made.workspace);
    expect(made.partId).toBe('part-1');
    expect(part).toMatchObject({ type: 'artwork', name: 'kinase', place: { xMm: 40, yMm: 35 }, params: { widthMm: 40, source: 'A made-up art collection', author: 'A. Maker', license: 'CC BY 4.0' } });
    expect('credit' in part.params).toBe(false);
    expect(part.art).toMatchObject({ fileName: 'kinase.svg', ratio: 0.5 });
    expect(part.art.fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(artworkSize(part)).toEqual({ widthMm: 40, heightMm: 20 });
    expect(artworkCounts(artworkPicture(made.workspace, part)!)).toEqual({ paths: 3, texts: 1, pictures: 0 });
    const box = partPageBox(part);
    expect([box.x0, box.y0, box.x1, box.y1]).toEqual([20, 25, 60, 45]);
    // the same art a second time: one asset, two parts
    const twice = addArtwork(made.workspace, ID, FILE, { at: [20, 60], widthMm: 10, name: 'Small kinase' });
    expect(twice.workspace.assets!.length).toBe(1);
    expect(art(twice.workspace, 1)).toMatchObject({ name: 'Small kinase', place: { xMm: 20, yMm: 60 }, params: { widthMm: 10 } });
    // it is saved and read back as it is
    expect(parseWorkspace(JSON.parse(JSON.stringify(twice.workspace))).illustrations).toEqual(twice.workspace.illustrations);
    // a file that states no size is 25 mm wide; on a small page, no more than 60% of it either way
    const noSize = { ...FILE, drawing: { ...FILE.drawing, intrinsicWidthMm: undefined, intrinsicHeightMm: undefined } };
    expect(art(addArtwork(project(), ID, noSize).workspace).params.widthMm).toBe(25);
    const small = addIllustration(createEmptyWorkspace({ id: 'w', name: 'P' }), { id: ID, name: 'S', widthMm: 30, heightMm: 10 });
    expect(art(addArtwork(small, ID, FILE).workspace).params.widthMm).toBe(12);
    // nothing to see
    expect(() => addArtwork(project(), ID, { fileName: 'empty.svg', drawing: parseSvgDiagram('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>').drawing })).toThrow('There is nothing to see in empty.svg');
  });

  it('is drawn in the figure at its width, also turned, mirrored and faint', () => {
    const made = addArtwork(project(), ID, FILE);
    const [node] = nodes(made.workspace, 'vector') as Extract<SceneNode, { kind: 'vector' }>[];
    // on the page of the drawing, which the figure puts into its panel
    expect(node).toMatchObject({ width: 40, height: 20, x: 20, y: 25 });
    expect(node!.drawing.items.length).toBeGreaterThan(0);
    // a quarter turn: its box is upright, 20 mm wide and 40 mm high, about the same middle
    const turned = changeDrawnPart(made.workspace, ID, 'part-1', { place: { xMm: 40, yMm: 35, turnDeg: 90, flipped: true }, style: { opacity: 0.4 } });
    const [upright] = nodes(turned, 'vector') as Extract<SceneNode, { kind: 'vector' }>[];
    expect(upright!.width).toBeCloseTo(20, 3);
    expect(upright!.height).toBeCloseTo(40, 3);
    expect(upright!.x).toBeCloseTo(30, 3);
    expect(upright!.y).toBeCloseTo(15, 3);
    expect(upright!.opacity).toBe(0.4);
    const box = partPageBox(art(turned));
    expect([box.x0, box.y0, box.x1, box.y1].map((v) => Math.round(v * 1000) / 1000)).toEqual([30, 15, 50, 55]);
    // a click inside its box takes it; one beside it does not
    expect(partAt(made.workspace, drawing(made.workspace), [22, 27])).toBe('part-1');
    expect(partAt(made.workspace, drawing(made.workspace), [10, 10])).toBeNull();
    // without its picture an empty box says so, and nothing breaks
    const lost = { ...made.workspace, assets: [] };
    expect(nodes(lost, 'vector')).toEqual([]);
    expect(JSON.stringify(nodes(lost, 'text'))).toContain('Picture missing');
    expect(artworkPicture(lost, art(lost))).toBeNull();
  });

  it('keeps its shape when it is resized, and takes its picture with it when it is deleted', () => {
    const made = addArtwork(project(), ID, FILE);
    // a side handle sets the size by that side, a corner by both
    expect(artworkSize(art(resizePart(made.workspace, ID, 'part-1', 1.5, 1)))).toEqual({ widthMm: 60, heightMm: 30 });
    expect(artworkSize(art(resizePart(made.workspace, ID, 'part-1', 1, 0.5)))).toEqual({ widthMm: 20, heightMm: 10 });
    expect(artworkSize(art(resizePart(made.workspace, ID, 'part-1', 2, 2)))).toEqual({ widthMm: 80, heightMm: 40 });
    expect(art(resizePart(made.workspace, ID, 'part-1', 4, 1)).params.widthMm).toBe(160);
    // a copy shares the picture; the picture goes when the last part that shows it goes
    const copy = duplicatePart(made.workspace, ID, 'part-1');
    expect(copy.workspace.assets!.length).toBe(1);
    const one = removePart(copy.workspace, ID, 'part-1');
    expect(one.assets!.length).toBe(1);
    expect(removePart(one, ID, copy.partId).assets ?? []).toEqual([]);
  });

  it('is credited in the legend with what the user states, and warns about what its license does not allow', () => {
    const made = addArtwork(project(), ID, FILE, { source: 'A made-up art collection', author: 'A. Maker', license: 'CC BY-NC 4.0' });
    const d = drawing(made.workspace);
    expect(artOrigins(d, undefined, made.workspace)).toEqual([
      { name: 'kinase', from: 'artwork', fileName: 'kinase.svg', source: 'A made-up art collection', author: 'A. Maker', license: 'CC BY-NC 4.0', warning: licenseWarning('CC BY-NC 4.0') },
    ]);
    expect(artOriginText(artOrigins(d)[0]!)).toBe('kinase, art from the file kinase.svg. Source: A made-up art collection. Made by: A. Maker. License: CC BY-NC 4.0.');
    expect(artCredit(d)).toBe('kinase by A. Maker (CC BY-NC 4.0).');
    // a credit line of its own is used as it is
    const credited = changeArtworkTerms(made.workspace, ID, 'part-1', { credit: 'Kinase icon by A. Maker, A made-up art collection', license: 'CC BY 4.0' });
    expect(art(credited).params).toMatchObject({ source: 'A made-up art collection', author: 'A. Maker', license: 'CC BY 4.0', credit: 'Kinase icon by A. Maker, A made-up art collection' });
    expect(artCredit(drawing(credited))).toBe('Kinase icon by A. Maker, A made-up art collection (CC BY 4.0).');
    expect(artOrigins(drawing(credited))[0]!.warning).toBe('');
    // own work needs no credit; nothing stated says so in the Source part
    const own = changeArtworkTerms(made.workspace, ID, 'part-1', { source: '', author: '', license: 'Own work' });
    expect(art(own).params).toEqual({ widthMm: 40, license: 'Own work' });
    expect(artCredit(drawing(own))).toBe('');
    const bare = changeArtworkTerms(own, ID, 'part-1', { license: '' });
    expect(artOriginText(artOrigins(drawing(bare))[0]!)).toBe('kinase, art from the file kinase.svg. License: not stated.');
    expect(artCredit(drawing(bare))).toBe('');
    // two parts of the same art with the same terms are one line; hidden art is not listed; missing art is marked
    const two = duplicatePart(made.workspace, ID, 'part-1').workspace;
    expect(artOrigins(drawing(two)).length).toBe(1);
    expect(artOrigins(drawing(changeDrawnPart(made.workspace, ID, 'part-1', { hidden: true })))).toEqual([]);
    expect(artOrigins(d, undefined, { assets: [] })[0]!.pictureMissing).toBe(true);
    expect(() => changeArtworkTerms(made.workspace, ID, 'nothing', {})).toThrow();
    expect(ARTWORK_LICENSES.map((l) => l.license)).toContain('CC BY 4.0');
    expect(ARTWORK_LICENSES.filter((l) => licenseWarning(l.license)).map((l) => l.license)).toEqual(['CC BY-NC 4.0', 'CC BY-ND 4.0', 'CC BY-NC-SA 4.0', 'CC BY-NC-ND 4.0']);
  });

  it('is taken apart into shapes and labels that lie where the art was, and keeps its source on record', () => {
    let ws = addDrawnPart(project(), ID, defaultPart('ion', [5, 5])).workspace;
    ws = addArtwork(ws, ID, FILE, { source: 'A made-up art collection', author: 'A. Maker', license: 'CC BY 4.0' }).workspace;
    ws = addDrawnPart(ws, ID, defaultPart('marker', [70, 60])).workspace;
    const before = artCredit(drawing(ws));
    const done = artworkToShapes(ws, ID, 'part-2');
    const d = drawing(done.workspace);
    // in the place of the art, in its order; the art and its picture are gone
    expect(d.parts.map((p) => [p.id, p.type])).toEqual([['part-1', 'ion'], ['part-4', 'shape'], ['part-5', 'shape'], ['part-6', 'shape'], ['part-7', 'label'], ['part-3', 'marker']]);
    expect(done.partIds).toEqual(['part-4', 'part-5', 'part-6', 'part-7']);
    expect(d.nextPart).toBe(8);
    expect(done.workspace.assets ?? []).toEqual([]);
    expect(done.notes).toEqual(['Text became labels in the font of the figure.']);
    const [body, ring, wave] = d.parts.slice(1, 4) as ShapePart[];
    // the body: 120 by 80 units at 0.2 mm a unit, from 2 mm right of and below the corner of the art at (20, 25)
    expect(body!.style).toEqual({ fill: '#7fb3d5', stroke: 'none' });
    const b = partPageBox(body!);
    expect([b.x0, b.y0, b.x1, b.y1].map((v) => Math.round(v * 100) / 100)).toEqual([22, 27, 46, 43]);
    expect(body!.place).toEqual({ xMm: 34, yMm: 35 });
    expect(body!.params.shape).toBe('path');
    // the ring: no fill, its line 4 units = 0.8 mm = 2.27 pt
    expect(ring!.style).toEqual({ fill: 'none', stroke: '#1b4f72', strokeWidthPt: 2.27 });
    expect(ring!.place).toEqual({ xMm: 50, yMm: 35 });
    expect(wave!.style).toMatchObject({ fill: 'none', stroke: '#f39c12', strokeWidthPt: 1.7 });
    const word = d.parts[4] as LabelPart;
    expect(word.params).toMatchObject({ text: 'Kinase', sizePt: 6.8, align: 'center', color: '#000000' });
    expect(word.place.xMm).toBe(40);
    expect(word.place.yMm).toBeCloseTo(25 + 19 - 2.4 * 0.35, 2);
    // a click takes a piece by its paint: the ring by its line and not by its hole
    expect(partAt(done.workspace, d, [24, 29])).toBe('part-4');
    expect(partAt(done.workspace, d, [50 + 6, 35])).toBe('part-5');
    expect(partAt(done.workspace, d, [50 + 2, 35 + 2])).toBeNull();
    // a piece is recolored and resized like any shape
    const blue = changeDrawnPart(done.workspace, ID, 'part-4', { style: { fill: '#2e86c1' } });
    expect((drawing(blue).parts[1] as ShapePart).style!.fill).toBe('#2e86c1');
    const wide = partPageBox(drawing(resizePart(done.workspace, ID, 'part-4', 2, 1)).parts[1]!);
    expect([wide.x1 - wide.x0, wide.y1 - wide.y0].map((v) => Math.round(v * 100) / 100)).toEqual([48, 16]);
    // the figure draws three outlines and the word
    expect(nodes(done.workspace, 'vector').length).toBe(3);
    expect(JSON.stringify(nodes(done.workspace, 'text'))).toContain('Kinase');
    const drawn = (nodes(done.workspace, 'vector')[0] as Extract<SceneNode, { kind: 'vector' }>).drawing.items[0] as VectorPathItem;
    expect(drawn.fill).toEqual({ type: 'solid', color: '#7fb3d5' });
    // what was stated about the art stays with every piece: one line in the Source part, the same credit
    expect(d.parts.slice(1, 5).every((p) => p.libraryRef?.fileName === 'kinase.svg' && p.libraryRef.license === 'CC BY 4.0')).toBe(true);
    expect(artOrigins(d)).toEqual([{ name: 'kinase', from: 'artwork', fileName: 'kinase.svg', author: 'A. Maker', source: 'A made-up art collection', license: 'CC BY 4.0', warning: '' }]);
    expect(artCredit(d)).toBe(before);
    expect(parseWorkspace(JSON.parse(JSON.stringify(done.workspace))).illustrations).toEqual(done.workspace.illustrations);
    // and goes with the pieces into a library item
    const item = libraryItemFromParts(done.workspace, ID, ['part-4', 'part-5'], { name: 'Kinase pieces', now: '2026-12-31T08:00:00.000Z' });
    expect(item.assets).toEqual([]);
    expect(artOrigins(drawing(placeLibraryItem(project(), ID, item.item, []).workspace))[0]).toMatchObject({ from: 'artwork', fileName: 'kinase.svg', license: 'CC BY 4.0' });
  });

  it('is taken apart where it lies when it was turned, mirrored and resized', () => {
    const made = addArtwork(project(), ID, FILE, { widthMm: 20 });
    const turned = changeDrawnPart(made.workspace, ID, 'part-1', { place: { xMm: 30, yMm: 40, turnDeg: 90 } });
    const d = drawing(artworkToShapes(turned, ID, 'part-1').workspace);
    // 0.1 mm a unit; a quarter turn clockwise about (30, 40): the body, 12 by 8 mm, now stands 8 wide and 12 high
    const b = partPageBox(d.parts[0]!);
    expect([b.x1 - b.x0, b.y1 - b.y0].map((v) => Math.round(v * 100) / 100)).toEqual([8, 12]);
    // its middle was 3 mm left of the middle of the art: now 3 mm above it
    expect(d.parts[0]!.place).toEqual({ xMm: 30, yMm: 37 });
    expect((d.parts[1] as ShapePart).style!.strokeWidthPt).toBe(1.13);
    expect(d.parts[3]!.place.turnDeg).toBe(90);
    // mirrored: what was left of the middle is right of it
    const mirrored = changeDrawnPart(made.workspace, ID, 'part-1', { place: { xMm: 30, yMm: 40, flipped: true } });
    expect(drawing(artworkToShapes(mirrored, ID, 'part-1').workspace).parts[0]!.place).toEqual({ xMm: 33, yMm: 40 });
  });

  it('says what did not come across, and refuses art with too many pieces', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="20mm" viewBox="0 0 100 100">
      <defs><linearGradient id="g"><stop offset="0" stop-color="#ff0000"/><stop offset="0.5" stop-color="#00ff00"/><stop offset="1" stop-color="#0000ff"/></linearGradient>
      <clipPath id="c"><rect x="0" y="0" width="50" height="100"/></clipPath></defs>
      <g clip-path="url(#c)" opacity="0.5"><rect x="10" y="10" width="80" height="80" fill="url(#g)" fill-opacity="0.5"/></g>
      <path fill-rule="evenodd" fill="#333333" d="M20 20 H80 V80 H20 Z M40 40 H60 V60 H40 Z"/>
      <rect x="0" y="0" width="5" height="5" fill="none"/>
    </svg>`;
    const made = addArtwork(project(), ID, { fileName: 'blend.svg', drawing: parseSvgDiagram(svg).drawing });
    const done = artworkToShapes(made.workspace, ID, 'part-1');
    expect(done.notes).toEqual(['Color blends became plain colors.', 'Clipping was dropped: some pieces may show more than they did.']);
    const [blend, frame] = drawing(done.workspace).parts as ShapePart[];
    expect(drawing(done.workspace).parts.length).toBe(2);
    expect(blend!.style).toEqual({ fill: '#00ff00', stroke: 'none', opacity: 0.25 });
    expect(frame!.params).toMatchObject({ shape: 'path', evenOdd: true });
    // the hole of the frame is not part of it
    expect(partAt(done.workspace, drawing(done.workspace), [40 - 10 + 10, 35 - 10 + 10])).toBe('part-2');
    expect(partAt(done.workspace, { ...drawing(done.workspace), parts: [frame!] }, [40, 35])).toBeNull();
    expect(partAt(done.workspace, { ...drawing(done.workspace), parts: [frame!] }, [40 - 10 + 5, 35])).toBe('part-3');
    const many = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${Array.from({ length: ARTWORK_SHAPES_LIMIT + 1 }, (_, i) => `<rect x="${i % 20}" y="${Math.floor(i / 20)}" width="1" height="1"/>`).join('')}</svg>`;
    const busy = addArtwork(project(), ID, { fileName: 'busy.svg', drawing: parseSvgDiagram(many).drawing });
    expect(() => artworkToShapes(busy.workspace, ID, 'part-1')).toThrow(/This art has 401 pieces/);
    expect(() => artworkToShapes(busy.workspace, ID, 'nothing')).toThrow();
    expect(() => artworkToShapes({ ...made.workspace, assets: [] }, ID, 'part-1')).toThrow(/picture of this art is missing/);
  });

  it('goes into a library item with its picture and its terms', () => {
    const made = addArtwork(project(), ID, FILE, { license: 'CC BY 4.0', author: 'A. Maker' });
    const { item, assets } = libraryItemFromParts(made.workspace, ID, undefined, { name: 'Kinase icon', now: '2026-12-31T08:00:00.000Z' });
    expect(assets.map((a) => a.id)).toEqual([art(made.workspace).art.assetId]);
    expect(missingItemAssets(item, [])).toEqual([art(made.workspace).art.assetId]);
    const placed = placeLibraryItem(project(), ID, item, assets);
    const part = art(placed.workspace);
    expect(part.params).toMatchObject({ license: 'CC BY 4.0', author: 'A. Maker' });
    expect(artOrigins(drawing(placed.workspace)).map((o) => o.from)).toEqual(['artwork', 'library']);
    expect(nodes(placed.workspace, 'vector').length).toBe(1);
  });
});
describe('art that sits on a large empty page', () => {
  const page = (inside: string, size = ''): string => `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 500 500">${inside}</svg>`;
  const file = (svg: string) => ({ fileName: 'made-up.svg', drawing: parseSvgDiagram(svg).drawing, bytes: new TextEncoder().encode(svg) });
  const BODY = '<rect x="100" y="200" width="200" height="100" fill="#7fb3d5"/>';
  const seen = (ws: SigCurveWorkspace) => artworkPicture(ws, art(ws))!.viewBox;

  it('is trimmed to what is seen of it when its file states no size', () => {
    const made = addArtwork(project(), ID, file(page(BODY)));
    expect(seen(made.workspace)).toMatchObject({ x: 96, y: 196, width: 208, height: 108 });
    expect(art(made.workspace).art.ratio).toBeCloseTo(108 / 208, 3);
    // the part is as wide as asked, so the art itself is larger than it would be with its empty page
    expect(artworkSize(art(made.workspace)).heightMm).toBeCloseTo(artworkSize(art(made.workspace)).widthMm * (108 / 208), 2);
    expect(artworkToShapes(made.workspace, ID, made.partId).partIds).toHaveLength(1);
  });

  it('keeps its page when the file states a size, or holds text', () => {
    const sized = addArtwork(project(), ID, file(page(BODY, 'width="50mm" height="50mm"')));
    expect(seen(sized.workspace)).toMatchObject({ x: 0, y: 0, width: 500, height: 500 });
    const worded = addArtwork(project(), ID, file(page(BODY + '<text x="250" y="450" font-size="20">Word</text>')));
    expect(seen(worded.workspace)).toMatchObject({ x: 0, y: 0, width: 500, height: 500 });
  });

  it('offers Public domain as a license, with no warning', () => {
    expect(ARTWORK_LICENSES.map((l) => l.license)).toContain('Public domain');
    expect(licenseWarning('Public domain')).toBe('');
  });
});
