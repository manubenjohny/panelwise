/**
 * What was copied or cut on a drawing page. Kept while the program is open, so that it can be pasted into another
 * drawing, also one in a window of its own, and, after another project is opened, into that one. The clipboard of the computer is left alone: what
 * another program put there stays, and parts of a drawing go to other programs by Copy figure.
 */
import { useSyncExternalStore } from 'react';
import { copiedBox, copiedFrom, type CopiedParts, type SigCurveWorkspace } from '@sigcurve/stat-core';

export interface HeldParts {
  copied: CopiedParts;
  /** Taken out of their drawing: the first time they are pasted there, they come back to where they were. */
  cut: boolean;
}

let held: HeldParts | null = null;
/** How often it was pasted into each drawing, so that no copy lies exactly on the one before. */
let pasted = new Map<string, number>();
const heard = new Set<() => void>();
const passedOn = new Set<(held: HeldParts | null) => void>();

/** Holds what came from another window. */
export function takeHeldParts(from: HeldParts | null): void {
  held = from;
  pasted = new Map();
  for (const tell of heard) tell();
}
export function holdParts(copied: CopiedParts | null, cut = false): void {
  takeHeldParts(copied && copied.parts.length ? { copied, cut } : null);
  for (const pass of passedOn) pass(held);
}
/** Told of what is copied or cut in this window, to pass it on to the others. */
export function passOnHeldParts(pass: (held: HeldParts | null) => void): () => void {
  passedOn.add(pass);
  return () => passedOn.delete(pass);
}
export const heldParts = (): HeldParts | null => held;
/** For a button that is grayed while there is nothing to paste. */
export function useHeldParts(): HeldParts | null {
  return useSyncExternalStore(
    (tell) => {
      heard.add(tell);
      return () => heard.delete(tell);
    },
    heldParts,
    heldParts,
  );
}

const STEP_MM = 3;
const key = (ws: Pick<SigCurveWorkspace, 'id'>, illustrationId: string): string => `${ws.id}\n${illustrationId}`;

/** How far from where they were the parts are pasted next: a step further each time, toward the side with room. */
export function nextPasteStep(what: HeldParts, ws: Pick<SigCurveWorkspace, 'id'>, page: { id: string; widthMm: number; heightMm: number }): [number, number] {
  const home = copiedFrom(what.copied, ws, page.id);
  const n = (pasted.get(key(ws, page.id)) ?? 0) + (home && !what.cut ? 1 : 0);
  if (n === 0) return [0, 0];
  const far = STEP_MM * (((n - 1) % 10) + 1);
  const b = copiedBox(what.copied);
  const toward = (lo: number, hi: number, most: number): number => (hi + far <= most || lo - far < 0 ? far : -far);
  return [toward(b.x0, b.x1, page.widthMm), toward(b.y0, b.y1, page.heightMm)];
}
export function countPaste(ws: Pick<SigCurveWorkspace, 'id'>, illustrationId: string): void {
  const k = key(ws, illustrationId);
  pasted.set(k, (pasted.get(k) ?? 0) + 1);
}
