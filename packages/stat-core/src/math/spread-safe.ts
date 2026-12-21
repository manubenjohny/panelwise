/**
 * Drop-in replacements for `Math.max(...values)`, `Math.min(...values)` and `list.push(...values)`
 * that never pass the values as separate arguments. With a few hundred thousand values (a long
 * recording, a large imported table, a big volcano or heat map) a spread call overflows the call
 * stack ("Maximum call stack size exceeded"). Results match the built-ins exactly, including NaN,
 * +0 / −0 and empty input (−Infinity for max, +Infinity for min).
 *
 * Each argument is a number or a list of numbers (array, typed array or any iterable), so
 * `Math.max(0, ...a, b)` becomes `maxOfAll(0, a, b)`.
 */

export type NumberOrList = number | Iterable<number> | ArrayLike<number>;

function forEachNumber(parts: readonly NumberOrList[], visit: (v: number) => boolean): void {
  for (const part of parts) {
    if (typeof part === 'number') {
      if (!visit(part)) return;
    } else if (Array.isArray(part) || ArrayBuffer.isView(part)) {
      const list = part as ArrayLike<number>;
      for (let i = 0; i < list.length; i++) if (!visit(+list[i]!)) return;
    } else if (typeof (part as Iterable<number>)[Symbol.iterator] === 'function') {
      for (const v of part as Iterable<number>) if (!visit(+v)) return;
    } else {
      const list = part as ArrayLike<number>;
      for (let i = 0; i < list.length; i++) if (!visit(+list[i]!)) return;
    }
  }
}

/** `Math.max` over numbers and lists of numbers, without spreading the lists. */
export function maxOfAll(...parts: NumberOrList[]): number {
  let m = -Infinity;
  forEachNumber(parts, (v) => {
    if (Number.isNaN(v)) {
      m = NaN;
      return false;
    }
    // Math.max(-0, 0) is +0.
    if (v > m || (v === 0 && m === 0 && Object.is(m, -0))) m = v;
    return true;
  });
  return m;
}

/** `Math.min` over numbers and lists of numbers, without spreading the lists. */
export function minOfAll(...parts: NumberOrList[]): number {
  let m = Infinity;
  forEachNumber(parts, (v) => {
    if (Number.isNaN(v)) {
      m = NaN;
      return false;
    }
    // Math.min(0, -0) is −0.
    if (v < m || (v === 0 && m === 0 && Object.is(v, -0))) m = v;
    return true;
  });
  return m;
}

/**
 * `target.push(...a, ...b)` without spreading: appends every item of each list in order and
 * returns the new length, as `push` does.
 */
export function pushAll<T>(target: T[], ...lists: Iterable<NoInfer<T>>[]): number {
  for (const list of lists) {
    if (Array.isArray(list)) {
      for (let i = 0; i < list.length; i++) target.push(list[i] as T);
    } else {
      for (const item of list) target.push(item);
    }
  }
  return target.length;
}
