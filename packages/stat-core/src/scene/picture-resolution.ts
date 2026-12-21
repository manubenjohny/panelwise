/**
 * Resolution of pictures as placed in a figure: image pixels per inch at the printed size.
 *
 * Journals ask for photographs, micrographs, gels and blots at 300 ppi or more at their final
 * size (line art far higher, which vector export covers). A picture placed larger than its
 * pixels allow is only blown up when exported: no detail is gained.
 */
import type { SigCurveWorkspace, LayoutPanel, LayoutSpec } from '../schema/types.js';
import type { SceneDocument, SceneImageNode, SceneNode } from './types.js';
import { buildImagePanelScene, figurePanelContentRect, figureTypography } from './figure-scene.js';

/** Most journals' minimum for photographs, micrographs and blots at their printed size. */
export const PRINT_MIN_PPI = 300;

export interface PictureResolution {
  /** Pixels per inch at the placed size (the lower of across and down). */
  ppi: number;
  /** Part of the picture shown, in image pixels. */
  pixelWidth: number;
  pixelHeight: number;
  /** Its placed size, in mm. */
  widthMm: number;
  heightMm: number;
  assetId?: string;
}

/** Pixels per inch of one picture node at the size it is drawn. */
export function imageNodeResolution(node: SceneImageNode): PictureResolution {
  const src = node.sourceRect ?? { width: node.pixelWidth, height: node.pixelHeight };
  const across = node.width > 0 ? src.width / (node.width / 25.4) : Infinity;
  const down = node.height > 0 ? src.height / (node.height / 25.4) : Infinity;
  return {
    ppi: Math.min(across, down),
    pixelWidth: Math.round(src.width),
    pixelHeight: Math.round(src.height),
    widthMm: node.width,
    heightMm: node.height,
    ...(node.assetId ? { assetId: node.assetId } : {}),
  };
}

function collectImages(nodes: readonly SceneNode[], out: SceneImageNode[]): void {
  for (const n of nodes) {
    if (n.kind === 'image') out.push(n);
    else if (n.kind === 'group') collectImages(n.children, out);
  }
}

/** Every picture node in a scene. */
export function sceneImageNodes(doc: SceneDocument): SceneImageNode[] {
  const out: SceneImageNode[] = [];
  for (const layer of doc.layers) collectImages(layer.nodes, out);
  return out;
}

/** The lowest-resolution picture of a list (null for none). */
function lowest(nodes: readonly SceneImageNode[]): PictureResolution | null {
  let best: PictureResolution | null = null;
  for (const n of nodes) {
    // A zoom inset shows the picture's own pixels enlarged on purpose; the picture itself sets the resolution.
    // A frame strip's colour bar is a 256-step ramp, not a picture.
    if (n.dataAttr?.role === 'image-zoom' || n.dataAttr?.role === 'frame-strip-colourbar') continue;
    const r = imageNodeResolution(n);
    if (Number.isFinite(r.ppi) && (!best || r.ppi < best.ppi)) best = r;
  }
  return best;
}

/**
 * Lowest picture resolution of each panel in a figure scene. Picture nodes carry ids that start
 * with their panel's id (`<panel>-image`, `<panel>-tile-…`); in a whole figure each panel's ids
 * are prefixed (`p3_<panel>-<panel>-image`).
 */
export function pictureResolutionsByPanel(doc: SceneDocument, panelIds: readonly string[]): Map<string, PictureResolution> {
  const byPanel = new Map<string, SceneImageNode[]>();
  const ids = [...panelIds].sort((a, b) => b.length - a.length);
  for (const node of sceneImageNodes(doc)) {
    if (!node.id) continue;
    const panelId = ids.find((id) => node.id!.startsWith(`${id}-`) || node.id!.includes(`-${id}-`));
    if (!panelId) continue;
    const list = byPanel.get(panelId) ?? [];
    list.push(node);
    byPanel.set(panelId, list);
  }
  const out = new Map<string, PictureResolution>();
  for (const [id, nodes] of byPanel) {
    const r = lowest(nodes);
    if (r) out.set(id, r);
  }
  return out;
}

/** Lowest resolution of a picture panel's pictures at the size the panel has in its figure. */
export function panelPictureResolution(
  layout: LayoutSpec,
  panel: LayoutPanel,
  ws: Pick<SigCurveWorkspace, 'assets'>,
): PictureResolution | null {
  if (panel.content?.kind !== 'image') return null;
  const rect = figurePanelContentRect(layout, panel);
  const doc = buildImagePanelScene(ws, panel.id, panel.content, rect.w, rect.h, figureTypography(layout));
  return lowest(sceneImageNodes(doc));
}

/** Widest a picture can be placed (mm) and still have `ppi` pixels per inch. */
export function maxWidthMmAt(r: Pick<PictureResolution, 'pixelWidth'>, ppi = PRINT_MIN_PPI): number {
  return (r.pixelWidth / ppi) * 25.4;
}

/** E.g. "125 ppi: 400 × 300 px over 81 × 61 mm". */
export function describePictureResolution(r: PictureResolution): string {
  return `${Math.round(r.ppi)} ppi: ${r.pixelWidth} × ${r.pixelHeight} px over ${Math.round(r.widthMm)} × ${Math.round(r.heightMm)} mm`;
}
