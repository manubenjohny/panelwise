/**
 * The mmCIF syntax: text → data blocks → categories. Knows nothing about molecules.
 *
 * A file that breaks the rules is refused with a line number. It is never half read, because one lost
 * value shifts every column after it.
 */

/** Thrown for a file that cannot be read. The message is written for the user. */
export class StructureReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StructureReadError';
  }
}

/** One category, such as `_atom_site`. A category given without `loop_` has one row. */
export interface CifCategory {
  /** Field name in small letters → column. */
  columns: Map<string, number>;
  width: number;
  rows: number;
  /** Row after row. An unquoted `.` or `?` (not applicable, not known) is null. */
  values: (string | null)[];
}
export interface CifBlock {
  name: string;
  /** Category name in small letters, with its underscore. */
  categories: Map<string, CifCategory>;
}

const isSpace = (code: number): boolean => code === 32 || code === 10 || code === 9;

export function parseCif(input: string): CifBlock[] {
  const s = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const n = s.length;
  let i = 0;
  let token = '';
  let quoted = false;
  let held = false;

  const fail = (message: string, at = i): never => {
    let line = 1;
    for (let k = s.indexOf('\n'); k >= 0 && k < at; k = s.indexOf('\n', k + 1)) line++;
    throw new StructureReadError(`mmCIF line ${line}: ${message}`);
  };

  /** Moves to the next token; false at the end of the text. */
  const next = (): boolean => {
    if (held) {
      held = false;
      return true;
    }
    for (;;) {
      while (i < n && isSpace(s.charCodeAt(i))) i++;
      if (i >= n) return false;
      if (s[i] !== '#') break;
      const end = s.indexOf('\n', i);
      i = end < 0 ? n : end;
    }
    const c = s[i];
    if (c === ';' && (i === 0 || s[i - 1] === '\n')) {
      const end = s.indexOf('\n;', i);
      if (end < 0) fail('a text that starts with ; is never closed. The file may be cut short');
      token = s.slice(i + 1, end);
      quoted = true;
      i = end + 2;
      return true;
    }
    if (c === "'" || c === '"') {
      // a quote closes only when white space or the end follows it, so 5'-end needs no escape
      let end = i + 1;
      while (end < n && s[end] !== '\n' && !(s[end] === c && (end + 1 >= n || isSpace(s.charCodeAt(end + 1))))) end++;
      if (end >= n || s[end] === '\n') fail('a quoted value is not closed on its line');
      token = s.slice(i + 1, end);
      quoted = true;
      i = end + 1;
      return true;
    }
    let end = i;
    while (end < n && !isSpace(s.charCodeAt(end))) end++;
    token = s.slice(i, end);
    quoted = false;
    i = end;
    return true;
  };
  /** The reserved word a token is, or ''. */
  const word = (): string => {
    if (quoted || !/^[dslg]/i.test(token)) return '';
    return /^(data_|save_|loop_$|stop_$|global_$)/i.exec(token)?.[1].toLowerCase() ?? '';
  };
  const isTag = (): boolean => !quoted && token[0] === '_';
  const value = (): string | null => (!quoted && (token === '.' || token === '?') ? null : token);
  const split = (tag: string): [string, string] => {
    const t = tag.toLowerCase();
    const d = t.indexOf('.');
    return d < 0 ? [t, ''] : [t.slice(0, d), t.slice(d + 1)];
  };

  const blocks: CifBlock[] = [];
  let block: CifBlock | null = null;
  let looped = new Set<string>();
  while (next()) {
    const w = word();
    if (w === 'data_') {
      block = { name: token.slice(5), categories: new Map() };
      looped = new Set();
      blocks.push(block);
      continue;
    }
    if (w === 'save_') continue;
    if (!block) {
      fail('there is no data_ line before the first value');
      break;
    }
    if (w === 'loop_') {
      const tags: [string, string][] = [];
      while (next()) {
        if (!isTag()) {
          held = true;
          break;
        }
        tags.push(split(token));
      }
      if (!tags.length) fail('loop_ without names');
      const category = tags[0][0];
      if (block.categories.has(category)) fail(`${category} is given twice`);
      const values: (string | null)[] = [];
      while (next()) {
        if (isTag() || word()) {
          held = true;
          break;
        }
        values.push(value());
      }
      const over = values.length % tags.length;
      if (over) fail(`the last row of ${category} has ${over} of ${tags.length} values. The file may be cut short`);
      block.categories.set(category, {
        columns: new Map(tags.map((t, k) => [t[1], k])),
        width: tags.length,
        rows: values.length / tags.length,
        values,
      });
      looped.add(category);
    } else if (isTag()) {
      const tag = token;
      const [category, field] = split(tag);
      if (!next() || isTag() || word()) fail(`${tag} has no value`);
      if (looped.has(category)) fail(`${category} is given twice`);
      let c = block.categories.get(category);
      if (!c) {
        c = { columns: new Map(), width: 0, rows: 1, values: [] };
        block.categories.set(category, c);
      }
      c.columns.set(field, c.width++);
      c.values.push(value());
    } else fail(`"${token.slice(0, 30)}" is not expected here`);
  }
  return blocks;
}

/** One value of a category: the first of `fields` that the file gives in this row, else null. */
export function cifValue(category: CifCategory, row: number, ...fields: string[]): string | null {
  for (const f of fields) {
    const c = category.columns.get(f);
    if (c === undefined) continue;
    const v = category.values[row * category.width + c];
    if (v !== null) return v;
  }
  return null;
}
