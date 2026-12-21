/**
 * Which picture is open on its own page (like a graph's page), and the editing state the
 * page and the inspector share: the label or mark being edited, the drawing tool, cropping.
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { LayoutPanel, LayoutSpec } from '@sigcurve/stat-core';
import { useStudio } from './workspaceStore';

export type PictureTool = 'select' | 'text' | 'asterisk' | 'arrow' | 'line' | 'box' | 'zoom';

export interface PictureEditorState {
  layoutId: string;
  panelId: string;
  /** Label or mark shown open in the inspector and highlighted on the picture. */
  activeId: string | null;
  tool: PictureTool;
  cropping: boolean;
}

let state: PictureEditorState | null = null;
const listeners = new Set<() => void>();

function set(next: PictureEditorState | null): void {
  state = next;
  listeners.forEach((l) => l());
}

export function openPictureEditor(layoutId: string, panelId: string, options: { crop?: boolean; activeId?: string | null } = {}): void {
  set({ layoutId, panelId, activeId: options.activeId ?? null, tool: 'select', cropping: options.crop === true });
}

export function closePictureEditor(): void {
  if (state) set(null);
}

export function updatePictureEditor(patch: Partial<Omit<PictureEditorState, 'layoutId' | 'panelId'>>): void {
  if (state) set({ ...state, ...patch });
}

export function getPictureEditor(): PictureEditorState | null {
  return state;
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function usePictureEditor(): PictureEditorState | null {
  return useSyncExternalStore(subscribe, getPictureEditor, getPictureEditor);
}

/** The picture open on its own page, when the figure it belongs to is the current sheet. */
export function useOpenPicture(): { layout: LayoutSpec; panel: LayoutPanel } | null {
  const s = useStudio();
  const pe = usePictureEditor();
  if (!pe || s.section !== 'layouts' || !s.activeLayout || s.activeLayout.id !== pe.layoutId) return null;
  const panel = s.activeLayout.panels.find((p) => p.id === pe.panelId && p.content?.kind === 'image' && !p.unplaced);
  return panel ? { layout: s.activeLayout, panel } : null;
}

/**
 * Close the picture page when another sheet is opened, or when its panel is gone (undo,
 * delete), so coming back to the figure shows the figure.
 */
export function usePicturePageLifecycle(): void {
  const s = useStudio();
  const open = useOpenPicture();
  const pe = usePictureEditor();
  const selKey = `${s.section}:${s.activeId}`;
  useEffect(() => {
    const p = getPictureEditor();
    if (p && selKey !== `layouts:${p.layoutId}`) closePictureEditor();
  }, [selKey]);
  const stale = Boolean(pe && !open && s.section === 'layouts' && s.activeId === pe.layoutId);
  useEffect(() => {
    if (stale) closePictureEditor();
  }, [stale]);
}
