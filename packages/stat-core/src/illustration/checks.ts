/**
 * What the editor asks before it keeps a change: would this drawing be read again if it were saved as it is?
 * The reader of a project checks every drawing and repairs what does not pass, which can cost a part. So nothing
 * that would not pass is kept in the first place.
 *
 *     const problem = unsavableDrawing(findIllustration(next, id)!);
 *     if (problem) return tell(problem);
 */

import type { ZodIssue } from 'zod';
import type { Illustration, IllustrationPart } from '../schema/illustration-types.js';
import { ILLUSTRATION_TEXT_LIMITS, IllustrationSchema } from '../schema/illustration-zod.js';

const count = (n: number): string => n.toLocaleString('en-US');

/** A text of a part that is longer than a saved project can hold, as a sentence for the user; null when none is. */
export function partTextProblem(part: IllustrationPart): string | null {
  const long = (text: string | undefined, most: number, what: string, how: string, verb = 'has'): string | null =>
    text !== undefined && text.length > most ? `${what} ${verb} ${count(text.length)} characters, and at most ${count(most)} can be kept. ${how}` : null;
  if (part.type === 'label') return long(part.params.text, ILLUSTRATION_TEXT_LIMITS.labelText, 'This text', 'Shorten it, or split it into two labels.');
  if (part.type === 'ion') return long(part.params.label, ILLUSTRATION_TEXT_LIMITS.ionLabel, 'The name beside the ion', 'Shorten it, or write it as a label.');
  if (part.type === 'ptm') {
    return long(part.params.site, ILLUSTRATION_TEXT_LIMITS.ptmSite, 'The name of the site', 'Shorten it, or write it as a label.') ?? long(part.params.text, ILLUSTRATION_TEXT_LIMITS.ptmLetters, 'The letters of the mark', 'Shorten them.', 'have');
  }
  return null;
}

/** A part with every text that is too long for a saved project cut to what can be kept; null when none is too long. */
export function withTextsThatFit<T extends IllustrationPart>(part: T): { part: T; cut: { what: string; had: number; most: number }[] } | null {
  const cut: { what: string; had: number; most: number }[] = [];
  const fit = (text: string | undefined, most: number, what: string): string | undefined => {
    if (text === undefined || text.length <= most) return text;
    cut.push({ what, had: text.length, most });
    return text.slice(0, most);
  };
  let params: unknown = part.params;
  if (part.type === 'label') params = { ...part.params, text: fit(part.params.text, ILLUSTRATION_TEXT_LIMITS.labelText, 'text') };
  else if (part.type === 'ion') params = { ...part.params, label: fit(part.params.label, ILLUSTRATION_TEXT_LIMITS.ionLabel, 'name beside the ion') };
  else if (part.type === 'ptm') params = { ...part.params, site: fit(part.params.site, ILLUSTRATION_TEXT_LIMITS.ptmSite, 'name of the site'), text: fit(part.params.text, ILLUSTRATION_TEXT_LIMITS.ptmLetters, 'letters of the mark') };
  return cut.length ? { part: { ...part, params } as T, cut } : null;
}

function valueAt(root: unknown, path: readonly (string | number)[]): unknown {
  let node = root;
  for (const key of path) {
    if (node == null || typeof node !== 'object') return undefined;
    node = (node as Record<string | number, unknown>)[key];
  }
  return node;
}

function sentence(d: Illustration, issue: ZodIssue | undefined): string {
  const path = issue?.path ?? [];
  // the part it is about: one of the drawing, or one a state shows in its own way
  let part: IllustrationPart | undefined;
  let rest = path;
  if (path[0] === 'parts' && typeof path[1] === 'number') {
    part = d.parts[path[1]];
    rest = path.slice(2);
  } else if (path[0] === 'states' && typeof path[1] === 'number' && path[2] === 'overrides' && typeof path[3] === 'number') {
    const id = d.states?.[path[1]]?.overrides[path[3]]?.partId;
    part = d.parts.find((p) => p.id === id);
    rest = path.slice(4);
  }
  const who = part ? part.name.trim() || 'A part' : 'The drawing';
  // in a state, the settings the state holds of its own are the ones in question
  const held = path[0] === 'states' && typeof path[1] === 'number' && typeof path[3] === 'number' ? d.states?.[path[1]]?.overrides[path[3]]?.params : undefined;
  const own = part ? partTextProblem(held && part.type !== 'molecule' ? ({ ...part, params: held } as IllustrationPart) : part) : null;
  if (own) return `${who}: ${own.charAt(0).toLowerCase()}${own.slice(1)}`;
  if (held && part && part.type !== 'molecule') {
    // what is wrong with the settings a state holds: asked of the part alone, with those settings
    const { attach: _attach, ...free } = part;
    const alone = { ...d, parts: [{ ...free, params: held } as IllustrationPart], states: undefined } as Illustration;
    const inner = IllustrationSchema.safeParse(alone);
    if (!inner.success) return sentence(alone, inner.error.issues[0]);
  }
  if (issue?.code === 'too_big' && issue.type === 'string') {
    const value = valueAt(d, path);
    const length = typeof value === 'string' ? `${count(value.length)} characters` : 'too many characters';
    return `${who}: a text has ${length}, and at most ${count(Number(issue.maximum))} can be kept. Shorten it.`;
  }
  if (issue?.code === 'too_small' && issue.type === 'number') return `${who} would be too small to keep: a size has to be above zero.`;
  const where = rest.filter((k) => k !== 'params').join(' › ');
  return `${who} could not be kept like this${where ? ` (${where}: ${issue?.message ?? 'not valid'})` : ''}, so the change was not made.`;
}

const checked = new WeakMap<Illustration, string | null>();

/**
 * Why a drawing would not be read again if it were saved as it is, as a sentence for the user; null when it would.
 * Asked once for each version of a drawing.
 */
export function unsavableDrawing(illustration: Illustration): string | null {
  const known = checked.get(illustration);
  if (known !== undefined) return known;
  const result = IllustrationSchema.safeParse(illustration);
  const told = result.success ? null : sentence(illustration, result.error.issues[0]);
  checked.set(illustration, told);
  return told;
}
