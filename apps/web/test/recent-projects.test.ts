/**
 * Recent projects (the list in the welcome window) and the width of a new project's first figure.
 *
 * 1. The plain functions: reading the stored list, adding to it, a folder shortened in the middle,
 *    "today" / "yesterday" / a date.
 * 2. The list itself, on stand-ins for the browser's storage and file handles: what is listed,
 *    what is not, and what an entry says when its file cannot be opened.
 * 3. The first figure at 1, 1.5 and 2 columns.
 */
import { describe, expect, it } from 'vitest';
import { BUILTIN_JOURNAL_ARTBOARDS } from '@sigcurve/stat-core';
import { FIGURE_COLUMN_WIDTHS_MM, safeDeserializeWorkspace, serializeWorkspace } from '@sigcurve/stat-data';
import { buildEmptyProject, DEFAULT_FIRST_FIGURE_WIDTH, FIRST_FIGURE_WIDTHS } from '../src/store/projectStart';
import {
  addRecentProject,
  createRecentProjects,
  describeLastUsed,
  MAX_RECENT_PROJECTS,
  parseRecentProjects,
  shortenFolder,
  type RecentFileHandle,
  type RecentProject,
  type RecentProjectsEnv,
} from '../src/store/recentProjects';

// ---------------------------------------------------------------------------------------------
// 1. Plain functions
// ---------------------------------------------------------------------------------------------

const entry = (id: string, usedAt: number, name = `${id}.panelwise`): RecentProject => ({ id, name, usedAt });

describe('the stored list', () => {
  it('reads back newest first', () => {
    const text = JSON.stringify([entry('a', 100), entry('b', 300), entry('c', 200)]);
    expect(parseRecentProjects(text).map((e) => e.id)).toEqual(['b', 'c', 'a']);
  });

  it('is empty for nothing, for text that is not a list, and for a list of other things', () => {
    for (const text of [null, undefined, '', 'not json', '{"id":"a"}', '[1, "two", null, []]']) {
      expect(parseRecentProjects(text), String(text)).toEqual([]);
    }
  });

  it('leaves out entries without an id, a name or a time, and the second of two with one id', () => {
    const text = JSON.stringify([
      { id: 'a', name: 'plate-3.panelwise.json', usedAt: 5, folder: 'C:\\Lab\\Assays' },
      { id: '', name: 'no id', usedAt: 4 },
      { id: 'b', name: '   ', usedAt: 4 },
      { id: 'c', name: 'no time' },
      { id: 'd', name: 'bad time', usedAt: 'yesterday' },
      { id: 'a', name: 'same id again', usedAt: 9 },
      { id: 'e', name: 'bench-check.panelwise', usedAt: 3, folder: 7, extra: 'ignored' },
    ]);
    expect(parseRecentProjects(text)).toEqual([
      { id: 'a', name: 'plate-3.panelwise.json', usedAt: 5, folder: 'C:\\Lab\\Assays' },
      { id: 'e', name: 'bench-check.panelwise', usedAt: 3 },
    ]);
  });

  it('never holds more than six', () => {
    const many = Array.from({ length: 9 }, (_, i) => entry(`f${i}`, i));
    expect(MAX_RECENT_PROJECTS).toBe(6);
    expect(parseRecentProjects(JSON.stringify(many)).map((e) => e.id)).toEqual(['f8', 'f7', 'f6', 'f5', 'f4', 'f3']);
  });

  it('a file used again moves to the top and is listed once', () => {
    const list = [entry('b', 300), entry('c', 200), entry('a', 100)];
    const next = addRecentProject(list, entry('a', 400, 'renamed.panelwise'));
    expect(next).toEqual([entry('a', 400, 'renamed.panelwise'), entry('b', 300), entry('c', 200)]);
    // The list given is left as it was.
    expect(list.map((e) => e.id)).toEqual(['b', 'c', 'a']);
  });

  it('a seventh file pushes the oldest off the list', () => {
    const six = Array.from({ length: 6 }, (_, i) => entry(`f${i}`, 10 + i));
    expect(addRecentProject(six, entry('new', 99)).map((e) => e.id)).toEqual(['new', 'f5', 'f4', 'f3', 'f2', 'f1']);
  });
});

describe('a folder on one line', () => {
  it('is shown whole when it is short', () => {
    expect(shortenFolder('C:\\Lab\\Assays')).toBe('C:\\Lab\\Assays');
    expect(shortenFolder('/home/bench/assays')).toBe('/home/bench/assays');
    expect(shortenFolder('')).toBe('');
  });

  it('keeps its start and its last folders, with the middle left out', () => {
    const long = 'C:\\Lab\\Assays\\2026\\Calcium imaging\\Plate 3\\Second run';
    const short = shortenFolder(long);
    expect(short).toBe('C:\\…\\Plate 3\\Second run');
    expect(short.length).toBeLessThanOrEqual(36);
    expect(shortenFolder(long, 40)).toBe('C:\\…\\Calcium imaging\\Plate 3\\Second run');
    expect(shortenFolder('/home/bench/assays/2026/calcium-imaging/plate-3/second-run')).toBe('/home/…/plate-3/second-run');
    // A shared folder on a server keeps the server.
    expect(shortenFolder('\\\\bench-server\\shared\\assays\\2026\\calcium\\plate-3', 30)).toBe('\\\\bench-server\\…\\plate-3');
  });

  it('cuts one long name in the middle', () => {
    const short = shortenFolder('C:\\A-folder-with-a-very-long-name-that-goes-on-and-on-and-on', 24);
    expect(short).toHaveLength(24);
    expect(short).toContain('…');
    expect(short.startsWith('C:\\A-folder')).toBe(true);
    expect(short.endsWith('and-on')).toBe(true);
  });
});

describe('when a file was last used', () => {
  const at = (month: number, day: number, hour: number, year = 2026) => new Date(year, month - 1, day, hour, 30).getTime();
  const now = at(12, 28, 10);

  it('says today, yesterday, or the date', () => {
    expect(describeLastUsed(at(12, 28, 9), now)).toBe('today');
    expect(describeLastUsed(at(12, 28, 0), now)).toBe('today');
    // Late last night is yesterday, however few hours ago.
    expect(describeLastUsed(at(12, 27, 23), now)).toBe('yesterday');
    expect(describeLastUsed(at(12, 27, 0), now)).toBe('yesterday');
    expect(describeLastUsed(at(12, 26, 23), now)).toBe('Dec 26');
    expect(describeLastUsed(at(3, 9, 12), now)).toBe('Mar 9');
  });

  it('adds the year to a date in another year', () => {
    expect(describeLastUsed(at(12, 30, 12, 2025), now)).toBe('Dec 30, 2025');
    expect(describeLastUsed(at(12, 31, 23, 2025), at(1, 1, 8))).toBe('yesterday');
  });

  it('a time ahead of the clock is today', () => {
    expect(describeLastUsed(at(12, 29, 9), now)).toBe('today');
  });
});

// ---------------------------------------------------------------------------------------------
// 2. The list, on stand-ins for the browser
// ---------------------------------------------------------------------------------------------

type Answer = 'granted' | 'denied' | 'prompt';

interface FakeFile extends RecentFileHandle {
  /** Which file on the disk this is: two handles with one `place` are the same file. */
  place: string;
  asked: string[];
}

/** A file handle as the browser gives one. `place` tells files of the same name apart. */
function fileHandle(
  name: string,
  options: { place?: string; permission?: Answer; afterAsking?: Answer; fails?: string; text?: string } = {},
): FakeFile {
  const place = options.place ?? name;
  let permission = options.permission ?? 'granted';
  const asked: string[] = [];
  return {
    name,
    place,
    asked,
    createWritable: async () => ({ write: async () => {}, close: async () => {} }),
    getFile: async () => {
      if (options.fails) throw Object.assign(new Error(`${options.fails} for ${name}`), { name: options.fails });
      return new File([options.text ?? '{}'], name);
    },
    queryPermission: async (o) => {
      asked.push(`query ${o?.mode}`);
      return permission;
    },
    requestPermission: async (o) => {
      asked.push(`request ${o?.mode}`);
      permission = options.afterAsking ?? permission;
      return permission;
    },
    isSameEntry: async (other) => (other as FakeFile).place === place,
  };
}

/** The browser's storage and handle store, in memory. The clock moves a minute with every reading. */
function browser(stored: string | null = null) {
  const state = {
    text: stored,
    supported: true,
    keepsHandles: true,
    storageFails: false,
    handles: new Map<string, RecentFileHandle>(),
    writes: [] as Array<string | null>,
    clock: new Date(2026, 11, 28, 10, 0).getTime(),
  };
  let ids = 0;
  const env: RecentProjectsEnv = {
    supported: () => state.supported,
    read: () => state.text,
    write: (text) => {
      if (state.storageFails) throw new Error('storage is full');
      state.text = text;
      state.writes.push(text);
    },
    handles: {
      get: async (id) => state.handles.get(id) ?? null,
      put: async (id, handle) => {
        if (!state.keepsHandles) return false;
        state.handles.set(id, handle);
        return true;
      },
      remove: async (ids) => ids.forEach((id) => state.handles.delete(id)),
      clear: async () => state.handles.clear(),
    },
    now: () => (state.clock += 60_000),
    newId: () => `r${++ids}`,
  };
  return { state, recent: createRecentProjects(env) };
}

const names = (list: RecentProject[]) => list.map((e) => e.name);

describe('recent projects', () => {
  it('lists a project file once it was opened or saved, newest first', async () => {
    const { recent, state } = browser();
    expect(recent.list()).toEqual([]);
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    await recent.remember({ handle: fileHandle('bench-check.panelwise') });
    expect(names(recent.list())).toEqual(['bench-check.panelwise', 'plate-3.panelwise.json']);
    // The handle of each is kept, under the id of its entry.
    expect([...state.handles.keys()].sort()).toEqual(recent.list().map((e) => e.id).sort());
  });

  it('stores the name, the time and an id, and nothing else', async () => {
    const { recent, state } = browser();
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    expect(JSON.parse(state.text!)).toEqual([{ id: 'r1', name: 'plate-3.panelwise.json', usedAt: state.clock }]);
  });

  it('comes back from storage the next time', async () => {
    const first = browser();
    await first.recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    const next = browser(first.state.text);
    expect(names(next.recent.list())).toEqual(['plate-3.panelwise.json']);
  });

  it('a file used again is listed once, at the top, with the new time', async () => {
    const { recent, state } = browser();
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    await recent.remember({ handle: fileHandle('bench-check.panelwise') });
    const before = recent.list().find((e) => e.name === 'plate-3.panelwise.json')!;
    // Another handle to the same file: the browser gives a new one with every Open.
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    expect(names(recent.list())).toEqual(['plate-3.panelwise.json', 'bench-check.panelwise']);
    expect(recent.list()[0]!.id).toBe(before.id);
    expect(recent.list()[0]!.usedAt).toBeGreaterThan(before.usedAt);
    expect(state.handles.size).toBe(2);
  });

  it('two files of one name in two folders are two entries', async () => {
    const { recent } = browser();
    await recent.remember({ handle: fileHandle('plate-3.panelwise', { place: 'Assays/plate-3.panelwise' }) });
    await recent.remember({ handle: fileHandle('plate-3.panelwise', { place: 'Drafts/plate-3.panelwise' }) });
    expect(names(recent.list())).toEqual(['plate-3.panelwise', 'plate-3.panelwise']);
    expect(new Set(recent.list().map((e) => e.id)).size).toBe(2);
  });

  it('keeps six: the seventh drops the oldest, and its handle with it', async () => {
    const { recent, state } = browser();
    for (let i = 1; i <= 7; i++) await recent.remember({ handle: fileHandle(`run-${i}.panelwise`) });
    expect(names(recent.list())).toEqual([7, 6, 5, 4, 3, 2].map((i) => `run-${i}.panelwise`));
    expect(state.handles.size).toBe(6);
    expect(state.handles.has('r1')).toBe(false);
  });

  it('saves that come at once are taken one after another', async () => {
    const { recent } = browser();
    const file = fileHandle('plate-3.panelwise.json');
    await Promise.all([recent.remember({ handle: file }), recent.remember({ handle: file }), recent.remember({ handle: file })]);
    expect(names(recent.list())).toEqual(['plate-3.panelwise.json']);
  });

  it('lists nothing that has no handle: no file, or a file known by its path only', async () => {
    const { recent, state } = browser();
    await recent.remember(null);
    await recent.remember(undefined);
    await recent.remember({});
    await recent.remember({ handle: null, desktopPath: 'C:\\Lab\\Assays\\plate-3.panelwise' });
    expect(recent.list()).toEqual([]);
    expect(state.writes).toEqual([]);
  });

  it('has no list where a file cannot be opened again later', async () => {
    const { recent, state } = browser(JSON.stringify([entry('a', 5)]));
    state.supported = false;
    expect(recent.list()).toEqual([]);
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    expect(recent.list()).toEqual([]);
    expect(state.handles.size).toBe(0);
    expect(state.writes).toEqual([]);
  });

  it('lists nothing whose handle could not be kept', async () => {
    const { recent, state } = browser();
    state.keepsHandles = false;
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    expect(recent.list()).toEqual([]);
    expect(state.text).toBeNull();
  });

  it('works for the session when storage cannot be written', async () => {
    const { recent, state } = browser();
    state.storageFails = true;
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    expect(names(recent.list())).toEqual(['plate-3.panelwise.json']);
    expect(state.text).toBeNull();
  });

  it('gives the same list until it changes, and tells who is listening when it does', async () => {
    const { recent } = browser();
    let told = 0;
    const stop = recent.subscribe(() => told++);
    expect(recent.list()).toBe(recent.list());
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    expect(told).toBe(1);
    const list = recent.list();
    expect(recent.list()).toBe(list);
    await recent.remember({ handle: fileHandle('bench-check.panelwise') });
    expect(told).toBe(2);
    expect(recent.list()).not.toBe(list);
    stop();
    await recent.clear();
    expect(told).toBe(2);
  });

  it('reads storage again when another window changed it', async () => {
    const { recent, state } = browser();
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    let told = 0;
    recent.subscribe(() => told++);
    state.text = null;
    expect(names(recent.list())).toEqual(['plate-3.panelwise.json']);
    recent.refresh();
    expect(told).toBe(1);
    expect(recent.list()).toEqual([]);
  });

  it('one entry can be taken off, and the list can be cleared', async () => {
    const { recent, state } = browser();
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    await recent.remember({ handle: fileHandle('bench-check.panelwise') });
    const [newest, oldest] = recent.list();
    await recent.forget(oldest!.id);
    expect(names(recent.list())).toEqual(['bench-check.panelwise']);
    expect([...state.handles.keys()]).toEqual([newest!.id]);
    // Taking off what is not there changes nothing.
    await recent.forget('no-such-entry');
    expect(names(recent.list())).toEqual(['bench-check.panelwise']);

    await recent.clear();
    expect(recent.list()).toEqual([]);
    expect(state.handles.size).toBe(0);
    // Nothing is left in storage, not even an empty list.
    expect(state.text).toBeNull();
  });
});

describe('opening a recent project', () => {
  it('hands over the file and the place it lives in', async () => {
    const { recent } = browser();
    const file = fileHandle('plate-3.panelwise.json', { text: '{"name":"Plate 3"}' });
    await recent.remember({ handle: file });
    const found = await recent.find(recent.list()[0]!.id);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.name).toBe('plate-3.panelwise.json');
    // File ▸ Save writes back through the same handle.
    expect(found.origin).toEqual({ handle: file });
    const read = await found.read();
    expect(read.name).toBe('plate-3.panelwise.json');
    expect(await read.text()).toBe('{"name":"Plate 3"}');
    // Permission to read was there: the browser was not asked to ask.
    expect(file.asked).toEqual(['query read']);
  });

  it('asks for permission when the browser wants to be asked again', async () => {
    const { recent } = browser();
    const file = fileHandle('plate-3.panelwise.json', { permission: 'prompt', afterAsking: 'granted' });
    await recent.remember({ handle: file });
    const found = await recent.find(recent.list()[0]!.id);
    expect(found.ok).toBe(true);
    expect(file.asked).toEqual(['query read', 'request read']);
  });

  it('says so when permission is not given, and keeps the entry', async () => {
    const { recent } = browser();
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json', { permission: 'prompt', afterAsking: 'denied' }) });
    const id = recent.list()[0]!.id;
    const found = await recent.find(id);
    expect(found).toEqual({
      ok: false,
      problem: {
        id,
        name: 'plate-3.panelwise.json',
        reason: 'permission',
        message: 'Your browser did not let Panelwise read "plate-3.panelwise.json". Click it again and allow it.',
      },
    });
    expect(recent.list()).toHaveLength(1);
  });

  it('says so when the file was moved, renamed or deleted', async () => {
    const { recent } = browser();
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json', { fails: 'NotFoundError' }) });
    const found = await recent.find(recent.list()[0]!.id);
    expect(found.ok).toBe(false);
    if (found.ok) return;
    expect(found.problem.reason).toBe('gone');
    expect(found.problem.message).toBe('"plate-3.panelwise.json" was not found. It may have been moved, renamed or deleted.');
  });

  it('says so when the browser refuses the read, or the read fails', async () => {
    const { recent } = browser();
    await recent.remember({ handle: fileHandle('locked.panelwise', { fails: 'NotAllowedError' }) });
    await recent.remember({ handle: fileHandle('broken.panelwise', { fails: 'NotReadableError' }) });
    const [broken, locked] = recent.list();
    const a = await recent.find(locked!.id);
    const b = await recent.find(broken!.id);
    expect(a.ok ? null : a.problem.reason).toBe('permission');
    expect(b.ok ? null : [b.problem.reason, b.problem.message]).toEqual(['unreadable', '"broken.panelwise" could not be opened.']);
  });

  it('says so for an entry whose handle is no longer kept, and for an entry that is not there', async () => {
    const { recent, state } = browser();
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    const id = recent.list()[0]!.id;
    state.handles.clear();
    const lost = await recent.find(id);
    expect(lost.ok ? null : [lost.problem.reason, lost.problem.message]).toEqual([
      'gone',
      'Panelwise can no longer reach "plate-3.panelwise.json" from this list. Use Open… to find it.',
    ]);
    const unknown = await recent.find('no-such-entry');
    expect(unknown.ok ? null : unknown.problem.reason).toBe('gone');
  });

  it('an entry that lost its handle works again once its file is opened', async () => {
    const { recent, state } = browser();
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    const id = recent.list()[0]!.id;
    state.handles.clear();
    await recent.remember({ handle: fileHandle('plate-3.panelwise.json') });
    expect(recent.list().map((e) => e.id)).toEqual([id]);
    expect((await recent.find(id)).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. The width of the first figure
// ---------------------------------------------------------------------------------------------

describe('the first figure of a new project', () => {
  it('is offered at the 1, 1.5 and 2 column widths the figure page has', () => {
    expect(FIRST_FIGURE_WIDTHS).toEqual([
      { id: 'single', label: '1 column', widthMm: BUILTIN_JOURNAL_ARTBOARDS.single.widthMm },
      { id: 'one-and-half', label: '1.5 column', widthMm: BUILTIN_JOURNAL_ARTBOARDS['one-and-half'].widthMm },
      { id: 'double', label: '2 column', widthMm: BUILTIN_JOURNAL_ARTBOARDS.double.widthMm },
    ]);
    // The same names and widths as the figure check reports.
    expect(FIRST_FIGURE_WIDTHS.map((w) => [w.label, w.widthMm])).toEqual(FIGURE_COLUMN_WIDTHS_MM.map((w) => [w.label, w.widthMm]));
    expect(FIRST_FIGURE_WIDTHS.map((w) => w.widthMm)).toEqual([85, 120, 174]);
  });

  it('is 2 columns wide and 72 mm tall unless another width is chosen', () => {
    expect(DEFAULT_FIRST_FIGURE_WIDTH).toBe('double');
    const figure = buildEmptyProject('Bench check', 'abc').layouts[0]!;
    expect([figure.journalPreset, figure.widthMm, figure.heightMm]).toEqual(['double', 174, 72]);
    // (The figures are compared, not the projects: a project carries the time it was made.)
    expect(buildEmptyProject('Bench check', 'abc', 'double').layouts).toEqual(buildEmptyProject('Bench check', 'abc').layouts);
  });

  it('takes the chosen width and keeps the height', () => {
    const narrow = buildEmptyProject('Bench check', 'abc', 'single').layouts[0]!;
    expect([narrow.journalPreset, narrow.widthMm, narrow.heightMm]).toEqual(['single', 85, 72]);
    const middle = buildEmptyProject('Bench check', 'abc', 'one-and-half').layouts[0]!;
    expect([middle.journalPreset, middle.widthMm, middle.heightMm]).toEqual(['one-and-half', 120, 72]);
    // Nothing else about the project depends on the width.
    const wide = buildEmptyProject('Bench check', 'abc');
    expect({ ...narrow, journalPreset: 'double', widthMm: 174 }).toEqual(wide.layouts[0]);
    expect(narrow.panels).toEqual([]);
  });

  it('is a valid project file at every width', () => {
    for (const { id, widthMm } of FIRST_FIGURE_WIDTHS) {
      const again = safeDeserializeWorkspace(serializeWorkspace(buildEmptyProject('Bench check', 'abc', id), { stripComputedSnapshot: true }));
      expect(again.success, id).toBe(true);
      if (again.success) expect(again.data.layouts[0]!.widthMm).toBe(widthMm);
    }
  });
});
