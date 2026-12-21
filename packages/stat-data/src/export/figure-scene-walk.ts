/**
 * Walk a built figure scene node by node, knowing for each node which panel it belongs to,
 * where it is on the figure (the translation of the groups around it) and the roles of the
 * groups it sits in. Shared by the figure legend (scale-bar values, significance labels) and
 * the pre-submission check (text sizes, line widths, marks outside the figure).
 *
 * In a figure scene (`buildFigureScene` → `composeMultiPanelFigure`) every panel's nodes sit in
 * groups carrying `dataAttr.panelId`; panel letters are top-level text nodes with
 * `dataAttr.panelId` too.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { SceneDocument, SceneNode } from '@sigcurve/stat-core';

export interface WalkedSceneNode {
  node: SceneNode;
  /** Layer the node was drawn in (`background`, `axes`, `brackets`, …). */
  layerId: string;
  /** Panel the node belongs to (absent for figure-wide nodes such as the background). */
  panelId?: string;
  /** Offset (mm) added by the groups around the node. */
  tx: number;
  ty: number;
  /** `dataAttr.role` of the node and of every group around it, outermost first. */
  roles: readonly string[];
  /** A group around the node clips it (its marks cannot run past the clip). */
  clipped: boolean;
}

/** Visit every non-group node of a scene (groups are entered, not reported). */
export function walkFigureScene(doc: SceneDocument, visit: (w: WalkedSceneNode) => void): void {
  const walk = (
    node: SceneNode,
    layerId: string,
    panelId: string | undefined,
    tx: number,
    ty: number,
    roles: readonly string[],
    clipped: boolean,
  ): void => {
    const role = node.dataAttr?.role;
    const ownPanel = node.dataAttr?.panelId ?? panelId;
    const nextRoles = role ? [...roles, role] : roles;
    const isClipped = clipped || Boolean('clipId' in node && node.clipId);
    if (node.kind === 'group') {
      const gx = tx + (node.translateX ?? 0);
      const gy = ty + (node.translateY ?? 0);
      for (const child of node.children) walk(child, layerId, ownPanel, gx, gy, nextRoles, isClipped);
      return;
    }
    visit({ node, layerId, panelId: ownPanel, tx, ty, roles: nextRoles, clipped: isClipped });
  };
  for (const layer of doc.layers) {
    for (const node of layer.nodes) walk(node, String(layer.id), undefined, 0, 0, [], false);
  }
}

/** Text of the significance labels (stars, "ns", P values) drawn in each panel. */
export function significanceLabelsByPanel(doc: SceneDocument): Map<string, string[]> {
  const out = new Map<string, string[]>();
  walkFigureScene(doc, (w) => {
    if (!w.panelId || w.node.kind !== 'text') return;
    if (!w.roles.includes('significance-bracket')) return;
    const list = out.get(w.panelId) ?? [];
    list.push(w.node.text.trim());
    out.set(w.panelId, list);
  });
  return out;
}

/** A P value written on a graph outside the brackets (e.g. a log-rank P on survival curves). */
const P_TEXT = /(^|[\s(,;])p\s*(=|<|≤|>)\s*[\d.]/i;

/** Panels that show a statistic: significance brackets or a P value written on the graph. */
export function panelsShowingStatistics(doc: SceneDocument): Set<string> {
  const out = new Set<string>();
  walkFigureScene(doc, (w) => {
    if (!w.panelId) return;
    if (w.roles.includes('significance-bracket')) {
      out.add(w.panelId);
      return;
    }
    if (w.node.kind === 'text' && P_TEXT.test(w.node.text)) out.add(w.panelId);
  });
  return out;
}

/** Scale-bar labels drawn in each panel (traces, pictures drawn as graphs), by axis. */
export function scaleBarLabelsByPanel(doc: SceneDocument): Map<string, { x: string[]; y: string[] }> {
  const out = new Map<string, { x: string[]; y: string[] }>();
  walkFigureScene(doc, (w) => {
    if (!w.panelId || w.node.kind !== 'text') return;
    if (w.node.dataAttr?.role !== 'scale-bar-label') return;
    const entry = out.get(w.panelId) ?? { x: [], y: [] };
    const text = w.node.text.trim();
    if (!text) return;
    const list = w.node.dataAttr?.axis === 'x' ? entry.x : entry.y;
    if (!list.includes(text)) list.push(text);
    out.set(w.panelId, entry);
  });
  return out;
}
