/** Pictures placed larger than their pixels allow, for warnings on the figure and when it is saved. */
import {
  PRINT_MIN_PPI,
  layoutPanelLetters,
  pictureResolutionsByPanel,
  type LayoutSpec,
  type PictureResolution,
  type SceneDocument,
} from '@sigcurve/stat-core';

/** Below the usual journal minimum (300 ppi), allowing for rounding. */
export function isLowResolution(r: Pick<PictureResolution, 'ppi'> | null | undefined): boolean {
  return !!r && r.ppi < PRINT_MIN_PPI - 0.5;
}

/** Pictures below 300 ppi at their size in a figure scene, by panel id. */
export function lowResolutionPanels(layout: LayoutSpec, scene: SceneDocument): Map<string, PictureResolution> {
  const all = pictureResolutionsByPanel(
    scene,
    layout.panels.filter((p) => p.content?.kind === 'image').map((p) => p.id),
  );
  return new Map([...all].filter(([, r]) => isLowResolution(r)));
}

/** One line for the "saved" message, or null when every picture is at 300 ppi or more. */
export function lowResolutionWarning(layout: LayoutSpec, scene: SceneDocument): string | null {
  const low = lowResolutionPanels(layout, scene);
  if (low.size === 0) return null;
  const letters = layoutPanelLetters(layout);
  const list = [...low].map(([id, r]) => `${letters.get(id) ?? '?'} (${Math.round(r.ppi)} ppi)`).join(', ');
  return `Picture${low.size > 1 ? 's' : ''} below ${PRINT_MIN_PPI} ppi at their size: panel ${list}. Journals usually ask for ${PRINT_MIN_PPI} ppi; make ${low.size > 1 ? 'them' : 'it'} smaller or use a higher-resolution original.`;
}
