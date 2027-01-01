/**
 * The texts of a topology diagram and of a domain map. Each is put in its place by the layout. The user can
 * move any of them (`textAt`) and write all of them, or a single one, in another size, font or color
 * (`textLook`, `textLooks`). A text is known by its key: what it is, and what it belongs to (`helix:h1`,
 * `marker:m2`, `side:outside`).
 */
import type { DiagramTextLook } from '../schema/illustration-types.js';
import { PT_TO_MM } from '../scene/types.js';

type P = [number, number];
export interface WithDiagramText {
  textAt?: Record<string, [number, number]>;
  textLook?: DiagramTextLook;
  textLooks?: Record<string, DiagramTextLook>;
}
/** The size of the texts of a diagram when nothing else is asked for, points. */
export const DIAGRAM_TEXT_PT = 8;
/** What the layout of a diagram says of one of its texts. */
export interface DiagramText {
  key: string;
  text: string;
  /** The point at its start, middle or end. */
  at: P;
  anchor: 'start' | 'middle' | 'end';
  /** Degrees clockwise about `at`. */
  turn?: number;
  /** Only when something is set for it. */
  look?: DiagramTextLook;
  /** It was moved by hand. */
  moved?: boolean;
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;
const tidy = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const someOf = <T extends object>(o: T | undefined): T | undefined => (o && Object.keys(o).length ? o : undefined);

/** How a text is written: what is set for all of them, and over that what is set for it. */
export const textLookOf = (params: WithDiagramText, key: string): DiagramTextLook => ({ ...params.textLook, ...params.textLooks?.[key] });
/** How much wider and higher a text is than in the usual size. */
export const textGrowth = (look: DiagramTextLook): { wide: number; high: number } => {
  const k = (look.sizePt ?? DIAGRAM_TEXT_PT) / DIAGRAM_TEXT_PT;
  return { wide: look.bold ? k * 1.07 : k, high: k };
};
/** The box of a text that is turned about its point, mm. */
export function turnedTextBox(at: Readonly<P>, anchor: 'start' | 'middle' | 'end', widthMm: number, heightMm: number, turnDeg = 0): { x0: number; y0: number; x1: number; y1: number } {
  const from = anchor === 'start' ? 0 : anchor === 'end' ? -widthMm : -widthMm / 2;
  const [c, s] = [Math.cos((turnDeg * Math.PI) / 180), Math.sin((turnDeg * Math.PI) / 180)];
  const corners = [from, from + widthMm].flatMap((x) => [-heightMm / 2, heightMm / 2].map((y): P => [at[0] + x * c - y * s, at[1] + x * s + y * c]));
  return { x0: Math.min(...corners.map((p) => p[0])), y0: Math.min(...corners.map((p) => p[1])), x1: Math.max(...corners.map((p) => p[0])), y1: Math.max(...corners.map((p) => p[1])) };
}
/** Height of a line of text in the usual size, mm. */
export const DIAGRAM_ROW_MM = DIAGRAM_TEXT_PT * PT_TO_MM;

/** Changes how all texts are written (`key` null), or one of them. A field set to `undefined` goes back to the usual. */
export function changeTextLook<T extends WithDiagramText>(params: T, key: string | null, change: Partial<DiagramTextLook>): T {
  const { textLook, textLooks, ...rest } = params;
  const clean = (look: DiagramTextLook, whole?: DiagramTextLook): DiagramTextLook | undefined => {
    const made = tidy(look);
    // plain is how a text is written anyway, unless all of them are bold
    for (const k of ['bold', 'italic', 'underline'] as const) if (made[k] === false && !whole?.[k]) delete made[k];
    return someOf(made);
  };
  const whole = key === null ? clean({ ...textLook, ...change }) : textLook;
  const own = key === null ? textLooks : someOf(tidy({ ...textLooks, [key]: clean({ ...textLooks?.[key], ...change }, textLook) }));
  return { ...rest, ...(whole ? { textLook: whole } : {}), ...(own ? { textLooks: own } : {}) } as unknown as T;
}
/** Puts a text this far from what it belongs to, mm; null: back to its usual place. Without a key: all of them back. */
export function placeDiagramText<T extends WithDiagramText>(params: T, key: string | null, offset: Readonly<P> | null): T {
  const { textAt, ...rest } = params;
  const next = key === null ? undefined : someOf(tidy({ ...textAt, [key]: offset ? ([round3(offset[0]), round3(offset[1])] as P) : undefined }));
  return { ...rest, ...(next ? { textAt: next } : {}) } as unknown as T;
}
/** Forgets what was set for the texts of things that are no longer there: a new thing may get the same name. */
export function withoutTextsOf<T extends WithDiagramText>(params: T, gone: (key: string) => boolean): T {
  const left = <V,>(all: Record<string, V> | undefined): Record<string, V> | undefined => (all ? someOf(Object.fromEntries(Object.entries(all).filter(([k]) => !gone(k)))) : undefined);
  const { textAt, textLooks, ...rest } = params;
  const [at, looks] = [left(textAt), left(textLooks)];
  return { ...rest, ...(at ? { textAt: at } : {}), ...(looks ? { textLooks: looks } : {}) } as unknown as T;
}
