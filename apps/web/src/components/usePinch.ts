import { useEffect, useRef, type RefObject } from 'react';

export interface PinchOptions {
  zoom: () => number;
  /** Given the wanted zoom; it keeps to its own limits. */
  setZoom: (zoom: number) => void;
  /** Two fingers are down: what one finger had begun (a drag, a box) is given up. */
  onStart?: () => void;
  /** One finger is moving a thing: the page under it stays where it is. */
  holds?: () => boolean;
  /** The small handles of what is selected, as a selector: a finger that comes down close to one takes it. */
  handles?: () => string | undefined;
  /** Whether the place exists yet, for a place that is shown later than its page. */
  ready?: unknown;
}

/** How far beside a handle a finger may come down, in pixels: outside the selected thing, and inside it, where it is moved. */
const BESIDE = 18;
const INSIDE = 12;

/** The handle a finger means at this place, if it is close enough to one. */
function handleNear(el: HTMLElement, selector: string, x: number, y: number): Element | null {
  const all = [...el.querySelectorAll(selector)].map((handle) => ({ handle, box: handle.getBoundingClientRect() })).filter((h) => h.box.width > 0 || h.box.height > 0);
  if (!all.length) return null;
  const left = Math.min(...all.map((h) => h.box.left));
  const right = Math.max(...all.map((h) => h.box.right));
  const top = Math.min(...all.map((h) => h.box.top));
  const bottom = Math.max(...all.map((h) => h.box.bottom));
  const inside = x > left && x < right && y > top && y < bottom;
  // a small thing keeps its middle for moving it
  const reach = inside ? Math.min(INSIDE, Math.min(right - left, bottom - top) / 5) : BESIDE;
  let best: { handle: Element; far: number } | null = null;
  for (const { handle, box } of all) {
    const away = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
    if (away > reach) continue;
    // where a corner meets a side, the corner is meant
    const far = away + (Math.max(box.width, box.height) > 24 ? reach : 0);
    if (!best || far < best.far) best = { handle, far };
  }
  return best?.handle ?? null;
}

/**
 * Two fingers on a page that scrolls: apart and together for the zoom, side by side to move it.
 * One finger scrolls, except on what is marked `data-finger` before it is pressed: that is moved.
 */
export function usePinch(place: RefObject<HTMLElement | null>, options: PinchOptions): void {
  const now = useRef(options);
  now.current = options;
  const { ready } = options;
  useEffect(() => {
    const el = place.current;
    if (!el) return;
    let start: { apart: number; zoom: number; x: number; y: number } | null = null;
    let frame = 0;
    let held = false;
    let pressed: Element | null = null;
    const keepStill = (e: TouchEvent) => {
      if (e.touches.length === 1 && e.cancelable && (held || now.current.holds?.())) e.preventDefault();
    };
    const letGo = () => {
      pressed?.removeEventListener('touchmove', keepStill as EventListener);
      pressed = null;
    };
    const read = (e: TouchEvent) => {
      const [a, b] = [e.touches[0]!, e.touches[1]!];
      const box = el.getBoundingClientRect();
      return { apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2 - box.left, y: (a.clientY + b.clientY) / 2 - box.top };
    };
    const press = (e: PointerEvent) => {
      if (!e.isPrimary || !(e.target instanceof Element)) return;
      held = e.target.closest('[data-finger]') !== null;
      if (e.pointerType === 'touch' && e.isTrusted) {
        // asked at the thing itself: a handle that is drawn anew while it is dragged no longer stands in the page
        letGo();
        pressed = e.target;
        pressed.addEventListener('touchmove', keepStill as EventListener, { passive: false });
      }
      const handles = e.pointerType === 'touch' ? now.current.handles?.() : undefined;
      if (!handles || e.target.closest(handles)) return;
      const near = handleNear(el, handles, e.clientX, e.clientY);
      if (!near) return;
      // the press goes on to the handle as if it had been hit
      e.stopPropagation();
      near.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: true, button: 0, buttons: 1, clientX: e.clientX, clientY: e.clientY }));
    };
    const down = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      now.current.onStart?.();
      const at = read(e);
      // the place under the fingers, as a share of everything that can be scrolled to
      start = { apart: Math.max(1, at.apart), zoom: now.current.zoom(), x: (el.scrollLeft + at.x) / Math.max(1, el.scrollWidth), y: (el.scrollTop + at.y) / Math.max(1, el.scrollHeight) };
    };
    const move = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      const at = read(e);
      const from = start;
      now.current.setZoom((from.zoom * at.apart) / from.apart);
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        el.scrollLeft = from.x * el.scrollWidth - at.x;
        el.scrollTop = from.y * el.scrollHeight - at.y;
      });
    };
    const up = (e: TouchEvent) => {
      if (e.touches.length < 2) start = null;
    };
    el.addEventListener('pointerdown', press, true);
    el.addEventListener('touchstart', down, { passive: false });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
    return () => {
      window.cancelAnimationFrame(frame);
      letGo();
      el.removeEventListener('pointerdown', press, true);
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', up);
    };
  }, [place, ready]);
}
