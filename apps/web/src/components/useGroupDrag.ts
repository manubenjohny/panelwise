/**
 * Moving a group on the graph itself: press its bar, box, points or name and drag it to another
 * place. The drawing says where each group stands (`metadata.seriesSlots`), so every graph with
 * groups side by side works the same way.
 */
import { useRef, useState, type PointerEvent } from 'react';
import type { SceneDocument } from '@sigcurve/stat-core';
import { DRAG_THRESHOLD_PX } from '../store/geometry';

type Slot = NonNullable<NonNullable<SceneDocument['metadata']>['seriesSlots']>[number];

export interface GroupDrag {
  seriesId: string;
  /** Place among the groups the graph shows, counted without the one being moved. */
  to: number;
  /** Where the group would go, in mm; null while it stays in its place. */
  lineXMm: number | null;
  /** The room of the group, following the pointer (mm). */
  boxXMm: number;
  boxWidthMm: number;
}

/** Value of `data-<name>` of a drawn mark; browsers write such names of SVG marks in lower case. */
export function markData(el: Element | null | undefined, name: string): string | undefined {
  return el?.getAttribute(`data-${name}`) ?? el?.getAttribute(`data-${name.toLowerCase()}`) ?? undefined;
}

/** Layers whose marks belong to a group. */
const MARK_LAYERS = ['confidence-bands', 'fit-curves', 'error-bars', 'data-points'];

function layerOf(target: Element): string {
  return target.closest('[id^="layer-"]')?.id.replace('layer-', '') ?? '';
}

/** The group standing at `xMm`, if the graph has groups side by side. */
export function slotAt(scene: SceneDocument | null, xMm: number): Slot | undefined {
  return scene?.metadata?.seriesSlots?.find((sl) => xMm >= sl.xMm && xMm <= sl.xMm + sl.widthMm);
}

export function useGroupDrag({
  scene,
  sheet,
  pxPerMm,
  onDrop,
}: {
  scene: SceneDocument | null;
  sheet: { readonly current: HTMLElement | null };
  pxPerMm: number;
  onDrop: (seriesId: string, to: number) => void;
}) {
  const [drag, setDrag] = useState<GroupDrag | null>(null);
  const press = useRef<{ slot: Slot; startX: number; startY: number; moved: boolean } | null>(null);
  const slots = scene?.metadata?.seriesSlots ?? [];
  const canDrag = new Set(slots.map((sl) => sl.seriesId)).size > 1;

  const at = (e: { clientX: number; clientY: number }) => {
    const rect = sheet.current?.getBoundingClientRect();
    return rect ? { xMm: (e.clientX - rect.left) / pxPerMm, yMm: (e.clientY - rect.top) / pxPerMm } : null;
  };

  /** The group a press on the drawing takes hold of: its marks, or its name under the axis. */
  const grabbed = (e: PointerEvent<Element>): Slot | undefined => {
    const target = e.target as Element;
    const pos = at(e);
    if (!pos) return undefined;
    const layer = layerOf(target);
    const box = scene?.metadata?.plotBoxMm;
    const isName = layer === 'axes' && Boolean(target.closest('text')) && !target.closest('[data-role]') && slots.every((sl) => sl.cluster === 0) && Boolean(box && pos.yMm > box.y + box.height);
    if (!isName && !MARK_LAYERS.includes(layer)) return undefined;
    return slotAt(scene, pos.xMm);
  };

  const track = (e: PointerEvent<Element>, slot: Slot): GroupDrag | null => {
    const pos = at(e);
    if (!pos) return null;
    const row = slots.filter((sl) => sl.cluster === slot.cluster).sort((a, b) => a.xMm - b.xMm);
    const from = row.indexOf(slot);
    const to = row.filter((sl) => sl !== slot && sl.xMm + sl.widthMm / 2 < pos.xMm).length;
    const next = row[to]!;
    return {
      seriesId: slot.seriesId,
      to,
      lineXMm: to === from ? null : to < from ? next.xMm : next.xMm + next.widthMm,
      boxXMm: pos.xMm - slot.widthMm / 2,
      boxWidthMm: slot.widthMm,
    };
  };

  const cancel = () => {
    press.current = null;
    setDrag(null);
  };

  return {
    drag,
    canDrag,
    /** Stops a drag; true when there was one. */
    cancel: () => {
      const had = press.current !== null;
      cancel();
      return had;
    },
    handlers: {
      onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
        if (!canDrag || e.button !== 0 || e.pointerType === 'touch') return;
        const slot = grabbed(e);
        press.current = slot ? { slot, startX: e.clientX, startY: e.clientY, moved: false } : null;
      },
      onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
        const p = press.current;
        if (!p) return;
        if (!p.moved) {
          if (Math.hypot(e.clientX - p.startX, e.clientY - p.startY) < DRAG_THRESHOLD_PX) return;
          p.moved = true;
          // Held only once it is a drag, so clicks and double-clicks still reach the mark.
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }
        setDrag(track(e, p.slot));
      },
      onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
        const p = press.current;
        const end = p?.moved ? track(e, p.slot) : null;
        cancel();
        if (end && end.lineXMm !== null) onDrop(end.seriesId, end.to);
      },
      onPointerCancel: cancel,
    },
  };
}
