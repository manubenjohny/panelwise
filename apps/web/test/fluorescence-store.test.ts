import { describe, expect, it } from 'vitest';
import { decodeTiffChannels, encodeRgbPng, readTiffMetadata } from '@sigcurve/stat-data';
import type { ImagePanelContent, WorkspaceAsset } from '@sigcurve/stat-core';
import {
  buildChannelPicture,
  channelNameFromFile,
  channelsToImageJTiff,
  pictureToChannels,
  readChannelFile,
  renderChannelPicture,
  pictureSize,
  unusedPictures,
} from '../src/store/fluorescence';

const W = 40;
const H = 30;
const ramp = (scale: number) => Uint16Array.from({ length: W * H }, (_, i) => ((i % W) * scale) % 4000);

function picture() {
  return buildChannelPicture(
    {
      width: W,
      height: H,
      channels: [
        { name: 'DAPI', data: ramp(50), bitDepth: 16 },
        { name: 'GFP', data: ramp(90), bitDepth: 16, range: [100, 3000] },
      ],
      umPerPixel: 0.5,
      notes: [],
    },
    'cells',
  );
}

describe('pictures no figure uses', () => {
  it('lists only the ones no panel needs, whatever role a panel gives them', () => {
    const asset = (id: string, n = 400): WorkspaceAsset => ({ id, name: id, mimeType: 'image/png', data: 'A'.repeat(n) });
    const panel = (id: string, content: unknown) => ({ id, plotId: '', xMm: 0, yMm: 0, widthMm: 10, heightMm: 10, content });
    const ws = {
      assets: ['merge', 'raw', 'render', 'piece', 'frame', 'art', 'drawing'].map((id) => asset(id)).concat(asset('left', 4_000_000), asset('over')),
      layouts: [
        {
          panels: [
            panel('p1', { kind: 'image', assetId: 'merge', pieces: [{ assetId: 'piece' }], channels: [{ assetId: 'raw', renderAssetId: 'render' }], frameStrip: { frames: [{ assetId: 'frame' }] } }),
            panel('p2', { kind: 'diagram', assetId: 'art', drawingAssetId: 'drawing' }),
          ],
        },
      ],
    } as unknown as Parameters<typeof unusedPictures>[0];
    const unused = unusedPictures(ws);
    expect([...unused.ids]).toEqual(['left', 'over']);
    expect(pictureSize(unused.bytes)).toBe('3.0 MB');
    expect(pictureSize(300)).toBe('1 KB');
    expect(unusedPictures({ layouts: ws.layouts, assets: undefined }).ids.size).toBe(0);
  });
});

describe('fluorescence pictures in the project', () => {
  it('names channels from file names', () => {
    expect(channelNameFromFile('cells_GFP.tif')).toBe('GFP');
    expect(channelNameFromFile('C2-stack.tif')).toBe('C2');
    expect(channelNameFromFile('slice 3 mCherry.png')).toBe('mCherry');
  });

  it('keeps raw channels, makes a merge, guesses colours and adds a scale bar from the pixel size', () => {
    const p = picture();
    const c = p.content as ImagePanelContent;
    expect(c.channels?.map((ch) => [ch.name, ch.color])).toEqual([
      ['DAPI', '#0000FF'],
      ['GFP', '#00FF00'],
    ]);
    expect(c.channels?.[1]).toMatchObject({ min: 100, max: 3000 });
    expect(c.scaleBar).toMatchObject({ visible: true, umPerPixel: 0.5 });
    const merge = p.assets.find((a) => a.id === c.assetId)!;
    expect(merge.widthPx).toBe(W);
    expect(p.assets.filter((a) => /raw values/.test(a.note ?? ''))).toHaveLength(2);
  });

  it('renders one tile per channel in the split view and reuses tiles that did not change', () => {
    const p = picture();
    const assets: WorkspaceAsset[] = [...p.assets];
    const split = { ...(p.content as ImagePanelContent), channelView: { mode: 'split' as const } };
    const r1 = renderChannelPicture(assets, split);
    const tiles = r1.content.channels!.map((ch) => ch.renderAssetId);
    expect(tiles.every(Boolean)).toBe(true);
    assets.push(...r1.add);
    // Change only GFP's range: DAPI's tile stays, GFP's is redrawn.
    const next = { ...r1.content, channels: r1.content.channels!.map((ch, i) => (i === 1 ? { ...ch, max: 2000 } : ch)) };
    const r2 = renderChannelPicture(assets, next);
    expect(r2.content.channels![0].renderAssetId).toBe(tiles[0]);
    expect(r2.content.channels![1].renderAssetId).not.toBe(tiles[1]);
    expect(r2.drop).toContain(tiles[1]);
  });

  it('saves an ImageJ composite TIFF that reads back with names, colours, ranges and pixel size', () => {
    const p = picture();
    const tif = channelsToImageJTiff(p.assets, p.content as ImagePanelContent);
    const meta = readTiffMetadata(tif);
    expect(meta.imagej?.channels).toBe(2);
    expect(meta.umPerPixel).toBeCloseTo(0.5, 6);
    const back = readChannelFile(tif, 'cells.tif');
    expect(back.channels.map((c) => c.name)).toEqual(['DAPI', 'GFP']);
    expect(back.channels.map((c) => c.color?.toUpperCase())).toEqual(['#0000FF', '#00FF00']);
    expect(back.channels[1].range).toEqual([100, 3000]);
    expect(Array.from(back.channels[1].data.slice(0, 5))).toEqual(Array.from(ramp(90).slice(0, 5)));
    expect(decodeTiffChannels(tif, { page: 1 }).channels[0][3]).toBe(270);
  });

  it('turns an ordinary RGB picture into red and green channels (blue dropped when empty)', () => {
    const rgba = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) rgba.set([i % 200, (i * 3) % 250, 0, 255], i * 4);
    const png = encodeRgbPng(W, H, rgba);
    const asset: WorkspaceAsset = {
      id: 'img-rgb',
      name: 'merge.png',
      mimeType: 'image/png',
      widthPx: W,
      heightPx: H,
      byteLength: png.length,
      data: Buffer.from(png).toString('base64'),
    } as WorkspaceAsset;
    const r = pictureToChannels([asset], { kind: 'image', assetId: 'img-rgb' });
    expect(r.content.channels?.map((c) => c.name)).toEqual(['Red', 'Green']);
    expect(r.drop).toContain('img-rgb');
  });
});
