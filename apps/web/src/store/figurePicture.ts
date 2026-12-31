/**
 * "Add an image" from outside the figure page (Insert menu, navigator, New panel dialog).
 * The file picker lives in the figure page, so the caller opens that figure and this asks
 * the page to show its picker once it is on screen.
 */
import { respaceAfterPictureChange, type LayoutPanelContent, type LayoutSpec, type SigCurveWorkspace } from '@sigcurve/stat-core';

export const FIGURE_PICTURE_EVENT = 'panelwise:add-figure-picture';

/**
 * `channels`: fluorescence channels (one multi-channel file, or one file per channel).
 * `structure`: a chemical structure (SMILES or MOL file), added through its own dialog.
 * `schematic`: the Schematic window, which offers the ways to begin one (the five kinds after it).
 * `illustration`: a molecule drawn from a structure file (PDB, mmCIF), made in the Molecule dialog.
 */
export type FigurePictureKind = 'picture' | 'channels' | 'structure' | 'schematic' | 'illustration' | 'drawing' | 'topology' | 'domains' | 'scene';

let pendingLayoutId: string | null = null;
let pendingKind: FigurePictureKind = 'picture';

export function requestFigurePicture(layoutId: string, kind: FigurePictureKind = 'picture'): void {
  pendingLayoutId = layoutId;
  pendingKind = kind;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(FIGURE_PICTURE_EVENT));
}

/** What was requested for this figure (once), or null. */
export function takeFigurePictureRequest(layoutId: string): FigurePictureKind | null {
  if (pendingLayoutId !== layoutId) return null;
  pendingLayoutId = null;
  return pendingKind;
}

/**
 * The layout with a picture panel's content replaced. When the picture's shape changed
 * (crop, fit, labels around it) the panel is sized to the picture and the figure re-spaced
 * so it stays boxy.
 */
export function withPictureContent(
  layout: LayoutSpec,
  panelId: string,
  content: LayoutPanelContent,
  ws: Pick<SigCurveWorkspace, 'assets'>,
): LayoutSpec {
  const after = { ...layout, panels: layout.panels.map((p) => (p.id === panelId ? { ...p, content } : p)) };
  return respaceAfterPictureChange(layout, after, panelId, ws);
}
