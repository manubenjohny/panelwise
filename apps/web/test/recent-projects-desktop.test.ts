/**
 * Recent projects in the desktop app: the program keeps the list (in its own data folder) and
 * reads a file again only once it is reopened from that list. Made-up paths throughout.
 */
import { describe, expect, it } from 'vitest';
import { MAX_RECENT_PROJECTS, createDesktopRecentProjects, type DesktopRecentBridge } from '../src/store/recentProjects';

interface Listed {
  path: string;
  name: string;
  folder?: string;
  usedAt: number;
}

/** A stand-in for the desktop program: a list, files that exist, and what was asked of it. */
function program(start: Listed[] = []) {
  const state = {
    list: [...start],
    /** Paths the user picked in a dialog this run: only these may be remembered. */
    pickedNow: new Set<string>(),
    exists: new Set<string>(start.map((e) => e.path)),
    calls: [] as string[],
    clock: 1000,
    listFails: false,
  };
  const bridge: DesktopRecentBridge = {
    list: async () => {
      state.calls.push('list');
      if (state.listFails) throw 'unknown command';
      return state.list.map((e) => ({ ...e }));
    },
    remember: async (path) => {
      state.calls.push(`remember ${path}`);
      if (!state.pickedNow.has(path)) throw 'access denied';
      const name = path.split('\\').pop()!;
      state.list = [{ path, name, folder: path.slice(0, path.lastIndexOf('\\')), usedAt: ++state.clock }, ...state.list.filter((e) => e.path !== path)];
      state.exists.add(path);
    },
    reopen: async (path) => {
      state.calls.push(`reopen ${path}`);
      const entry = state.list.find((e) => e.path === path);
      if (!entry) throw 'access denied: this file is not on the list of recent projects';
      if (!state.exists.has(path)) throw `not found: ${path}`;
      return { path, name: entry.name };
    },
    forget: async (path) => {
      state.calls.push(`forget ${path}`);
      state.list = state.list.filter((e) => e.path !== path);
    },
    clear: async () => {
      state.calls.push('clear');
      state.list = [];
    },
    read: async (file) => new File([`contents of ${file.path}`], file.name),
  };
  return { state, recent: createDesktopRecentProjects(bridge) };
}

const A = { path: 'D:\\Bench\\Run 12\\plate-3.panelwise', name: 'plate-3.panelwise', folder: 'D:\\Bench\\Run 12', usedAt: 500 };
const B = { path: 'D:\\Bench\\Run 9\\gel.panelwise.json', name: 'gel.panelwise.json', folder: 'D:\\Bench\\Run 9', usedAt: 400 };

/** Until the program has answered, and the page was told. */
async function settled(recent: ReturnType<typeof program>['recent']) {
  recent.list();
  await new Promise((done) => setTimeout(done, 0));
  await new Promise((done) => setTimeout(done, 0));
}

describe('recent projects of the desktop app', () => {
  it('is empty until the program answers, then lists its files with their folders, and tells', async () => {
    const { recent } = program([A, B]);
    let told = 0;
    recent.subscribe(() => told++);
    expect(recent.list()).toEqual([]);
    await settled(recent);
    expect(told).toBe(1);
    expect(recent.list()).toEqual([
      { id: A.path, name: A.name, folder: A.folder, usedAt: 500 },
      { id: B.path, name: B.name, folder: B.folder, usedAt: 400 },
    ]);
  });

  it('gives the same array until the list changes', async () => {
    const { recent, state } = program([A]);
    await settled(recent);
    const first = recent.list();
    recent.refresh();
    await settled(recent);
    expect(recent.list()).toBe(first);
    state.list = [B, A];
    recent.refresh();
    await settled(recent);
    expect(recent.list()).not.toBe(first);
    expect(recent.list().map((e) => e.name)).toEqual([B.name, A.name]);
  });

  it('asks the program for the list once, however often the page looks', async () => {
    const { recent, state } = program([A]);
    recent.list();
    recent.list();
    await settled(recent);
    recent.list();
    expect(state.calls.filter((c) => c === 'list')).toHaveLength(1);
  });

  it('remembers a file opened or saved by its path, and puts it first', async () => {
    const { recent, state } = program([A]);
    await settled(recent);
    state.pickedNow.add(B.path);
    await recent.remember({ desktopPath: B.path });
    expect(recent.list().map((e) => e.name)).toEqual([B.name, A.name]);
    // Used again: once on the list, at the top.
    state.pickedNow.add(A.path);
    await recent.remember({ desktopPath: A.path });
    expect(recent.list().map((e) => e.name)).toEqual([A.name, B.name]);
  });

  it('does not list what the program refuses, or a project with no file', async () => {
    const { recent, state } = program([A]);
    await settled(recent);
    await recent.remember({ desktopPath: 'D:\\Elsewhere\\typed-by-the-page.panelwise' });
    await recent.remember(null);
    await recent.remember({});
    expect(recent.list().map((e) => e.name)).toEqual([A.name]);
    expect(state.calls.filter((c) => c.startsWith('remember'))).toHaveLength(1);
  });

  it('opens a listed file through the program, and Save goes back to its path', async () => {
    const { recent, state } = program([A]);
    await settled(recent);
    const found = await recent.find(A.path);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.name).toBe(A.name);
    expect(found.origin).toEqual({ desktopPath: A.path });
    expect(await (await found.read()).text()).toBe(`contents of ${A.path}`);
    expect(state.calls).toContain(`reopen ${A.path}`);
  });

  it('says in plain words that a file is gone, and why another cannot be opened', async () => {
    const { recent, state } = program([A, B]);
    await settled(recent);
    state.exists.delete(A.path);
    const gone = await recent.find(A.path);
    expect(gone.ok).toBe(false);
    if (!gone.ok) {
      expect(gone.problem.reason).toBe('gone');
      expect(gone.problem.message).toBe('"plate-3.panelwise" was not found. It may have been moved, renamed or deleted.');
    }
    const unlisted = await recent.find('D:\\Elsewhere\\secret.panelwise');
    expect(unlisted.ok).toBe(false);
    if (!unlisted.ok) {
      expect(unlisted.problem.reason).toBe('unreadable');
      expect(unlisted.problem.message).toBe('"This file" could not be opened.');
    }
  });

  it('forgets one file and clears the list', async () => {
    const { recent } = program([A, B]);
    await settled(recent);
    await recent.forget(A.path);
    expect(recent.list().map((e) => e.name)).toEqual([B.name]);
    await recent.clear();
    expect(recent.list()).toEqual([]);
  });

  it('shows no more than the welcome window has room for', async () => {
    const many = Array.from({ length: MAX_RECENT_PROJECTS + 4 }, (_, i) => ({ ...A, path: `D:\\Bench\\run-${i}.panelwise`, name: `run-${i}.panelwise`, usedAt: 900 - i }));
    const { recent } = program(many);
    await settled(recent);
    expect(recent.list()).toHaveLength(MAX_RECENT_PROJECTS);
    expect(recent.list()[0]!.name).toBe('run-0.panelwise');
  });

  it('has no list with a desktop program from before the list existed, and nothing breaks', async () => {
    const { recent, state } = program([A]);
    state.listFails = true;
    await settled(recent);
    expect(recent.list()).toEqual([]);
    await recent.clear();
    await recent.forget(A.path);
    expect(recent.list()).toEqual([]);
  });

  it('reads a list that is not a list as no list', async () => {
    const { recent } = program();
    const odd = createDesktopRecentProjects({
      list: async () => null as unknown as Listed[],
      remember: async () => {},
      reopen: async () => ({ path: '', name: '' }),
      forget: async () => {},
      clear: async () => {},
      read: async () => new File([], 'x'),
    });
    odd.list();
    await settled(odd);
    expect(odd.list()).toEqual([]);
    expect(recent.list()).toEqual([]);
  });
});
