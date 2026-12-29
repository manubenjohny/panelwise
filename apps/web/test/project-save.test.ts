import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { readProjectBytes } from '@sigcurve/stat-data';
import {
  askBeforeReplacing,
  forgetProjectHandle,
  pickFileToOpen,
  saveProject,
  setDesktopProjectPath,
  setProjectOrigin,
  setReplaceGuard,
  suggestedProjectFileName,
} from '../src/store/projectFile';

const plain = (): SigCurveWorkspace => ({ ...createEmptyWorkspace(), name: 'Calcium imaging' });
const withPicture = (): SigCurveWorkspace => ({
  ...plain(),
  assets: [{ id: 'a1', name: 'Plot.png', mimeType: 'image/png', data: 'iVBORw0KGgo=', byteLength: 8 }],
});

/** The project files the desktop app was asked to keep on its list of recent ones, in order. */
let remembered: string[] = [];

/** The desktop app: records each call, and saves wherever `choose` says. `picks` is the file its Open dialog returns. */
function desktop(choose: (offered: string) => string | null, picks?: { path: string; name: string }) {
  const calls: { command: string; name?: string; bytes: Uint8Array }[] = [];
  remembered = [];
  const invoke = async (command: string, args: { suggestedFilename?: string; base64Content?: string; path?: string }) => {
    if (command === 'open_file_with_dialog') return picks ?? null;
    if (command === 'read_opened_file') return new TextEncoder().encode('{}').buffer;
    // The list of recent projects is the program's own; it is not a save.
    if (command === 'recent_projects_list') return [];
    if (command === 'recent_projects_remember') {
      remembered.push(args.path ?? '');
      return undefined;
    }
    calls.push({ command, name: args.suggestedFilename ?? args.path, bytes: Uint8Array.from(atob(args.base64Content ?? ''), (c) => c.charCodeAt(0)) });
    return command === 'save_file_with_dialog' ? choose(args.suggestedFilename!) : args.path;
  };
  vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
  return calls;
}

describe('saving a project', () => {
  beforeEach(() => forgetProjectHandle());
  afterEach(() => vi.unstubAllGlobals());

  it.each([null, undefined, '', '  '])('offers the project name when it has no file yet (remembered name %j)', async (currentFileName) => {
    const calls = desktop((name) => `C:\\Figures\\${name}`);
    const out = await saveProject(withPicture(), { currentFileName });
    expect(calls[0]).toMatchObject({ command: 'save_file_with_dialog', name: 'calcium-imaging.panelwise' });
    expect(out.fileName).toBe('calcium-imaging.panelwise');
    expect(readProjectBytes(calls[0].bytes).workspace.assets?.[0].data).toBe('iVBORw0KGgo=');
  });

  it('writes straight to the same file the next time', async () => {
    const calls = desktop((name) => `C:\\Figures\\${name}`);
    const first = await saveProject(withPicture(), { currentFileName: '' });
    const second = await saveProject(withPicture(), { currentFileName: first.fileName });
    expect(calls.map((c) => c.command)).toEqual(['save_file_with_dialog', 'save_project_to_path']);
    expect(calls[1].name).toBe('C:\\Figures\\calcium-imaging.panelwise');
    expect(second.fileName).toBe(first.fileName);
  });

  it('says nothing was saved when the dialog is cancelled', async () => {
    desktop(() => null);
    expect(await saveProject(plain(), { currentFileName: '' })).toEqual({ fileName: null, downloaded: false });
    expect(remembered).toEqual([]);
  });

  it('puts a project file on the list of recent ones when it is opened and when it is saved', async () => {
    desktop((name) => `D:\\Drafts\\${name}`);
    setProjectOrigin({ desktopPath: 'C:\\Figures\\Fig 1.panelwise' });
    await saveProject(withPicture(), { currentFileName: 'Fig 1.panelwise' });
    await saveProject(withPicture(), { currentFileName: 'Fig 1.panelwise', saveAs: true });
    await Promise.resolve();
    expect(remembered).toEqual(['C:\\Figures\\Fig 1.panelwise', 'C:\\Figures\\Fig 1.panelwise', 'D:\\Drafts\\Fig 1.panelwise']);
  });

  it('asks again with a name that opens when the project was saved as .zip before', async () => {
    const calls = desktop((name) => `C:\\Figures\\${name}`);
    setDesktopProjectPath('C:\\Figures\\panelwise-export.zip');
    await saveProject(withPicture(), { currentFileName: 'panelwise-export.zip' });
    expect(calls[0]).toMatchObject({ command: 'save_file_with_dialog', name: 'panelwise-export.panelwise' });
  });

  it('writes to the file the project was opened from', async () => {
    const calls = desktop(() => null);
    setProjectOrigin({ desktopPath: 'C:\\Figures\\Fig 1.panelwise' });
    await saveProject(withPicture(), { currentFileName: 'Fig 1.panelwise' });
    expect(calls.map((c) => [c.command, c.name])).toEqual([['save_project_to_path', 'C:\\Figures\\Fig 1.panelwise']]);
  });

  it('a save that ends after another project was opened writes its own file and leaves the other alone', async () => {
    const calls = desktop(() => null);
    // "Study.panelwise" from one folder is open and being saved (packing takes a moment)…
    setProjectOrigin({ desktopPath: 'C:\\One\\Study.panelwise' });
    const saving = saveProject({ ...withPicture(), name: 'First' }, { currentFileName: 'Study.panelwise' });
    // …when a project of the same file name from another folder is opened.
    setProjectOrigin({ desktopPath: 'D:\\Two\\Study.panelwise' });
    const out = await saving;
    expect(out).toMatchObject({ fileName: 'Study.panelwise', replaced: true });
    expect(calls.map((c) => [c.command, c.name])).toEqual([['save_project_to_path', 'C:\\One\\Study.panelwise']]);
    expect(readProjectBytes(calls[0].bytes).workspace.name).toBe('First');
    // The second project still saves to its own file.
    const next = await saveProject({ ...withPicture(), name: 'Second' }, { currentFileName: 'Study.panelwise' });
    expect(next.replaced).toBeUndefined();
    expect(calls[1]).toMatchObject({ command: 'save_project_to_path', name: 'D:\\Two\\Study.panelwise' });
    expect(readProjectBytes(calls[1].bytes).workspace.name).toBe('Second');
  });

  it('a Save As that ends after another project was opened does not hand its file to that project', async () => {
    const calls = desktop((name) => `C:\\Figures\\${name}`);
    const saving = saveProject({ ...withPicture(), name: 'First' }, { currentFileName: null });
    setProjectOrigin(null); // a new, unsaved project takes its place meanwhile
    const out = await saving;
    expect(out).toMatchObject({ fileName: 'first.panelwise', replaced: true });
    // Saving the new project under that very name asks where: it has no file of its own.
    await saveProject({ ...withPicture(), name: 'Second' }, { currentFileName: 'first.panelwise' });
    expect(calls.map((c) => c.command)).toEqual(['save_file_with_dialog', 'save_file_with_dialog']);
  });

  it('asks where to save a project of the same name that came without a file of its own', async () => {
    const calls = desktop((name) => `D:\\Drafts\\${name}`);
    setProjectOrigin({ desktopPath: 'C:\\Figures\\Fig 1.panelwise' });
    // Another "Fig 1.panelwise" takes its place, dropped on the window: it has no file to write to.
    setProjectOrigin(null);
    const out = await saveProject(withPicture(), { currentFileName: 'Fig 1.panelwise' });
    expect(calls.map((c) => [c.command, c.name])).toEqual([['save_file_with_dialog', 'Fig 1.panelwise']]);
    expect(out.fileName).toBe('Fig 1.panelwise');
    // From then on it has: the next Save goes straight to the place just chosen.
    await saveProject(withPicture(), { currentFileName: 'Fig 1.panelwise' });
    expect(calls[1]).toMatchObject({ command: 'save_project_to_path', name: 'D:\\Drafts\\Fig 1.panelwise' });
  });

  it('keeps Save with the open project while another file is only being picked', async () => {
    const calls = desktop(() => null, { path: 'D:\\Drafts\\Fig 1.panelwise', name: 'Fig 1.panelwise' });
    setProjectOrigin({ desktopPath: 'C:\\Figures\\Fig 1.panelwise' });
    const picked = await pickFileToOpen();
    expect(picked?.file.name).toBe('Fig 1.panelwise');
    expect(picked?.origin).toEqual({ desktopPath: 'D:\\Drafts\\Fig 1.panelwise' });
    await saveProject(withPicture(), { currentFileName: 'Fig 1.panelwise' });
    expect(calls[0]).toMatchObject({ command: 'save_project_to_path', name: 'C:\\Figures\\Fig 1.panelwise' });
  });

  it('lets the window ask about unsaved changes before a project is replaced', () => {
    const done: string[] = [];
    askBeforeReplacing(() => done.push('no window: straight away'));
    let held: (() => void) | null = null;
    setReplaceGuard((action) => {
      held = action;
    });
    askBeforeReplacing(() => done.push('after the answer'));
    expect(done).toEqual(['no window: straight away']);
    held!();
    expect(done).toEqual(['no window: straight away', 'after the answer']);
    setReplaceGuard(null);
  });

  it.each([
    ['Fig 1.panelwise', true, 'Fig 1.panelwise'],
    ['Fig 1.sigcurve', true, 'Fig 1.sigcurve'],
    ['Fig 1.panelwise.json', true, 'Fig 1.panelwise'],
    ['Fig 1.json', true, 'Fig 1.panelwise'],
    ['Fig 1.zip.panelwise', true, 'Fig 1.zip.panelwise'],
    ['Fig 1.panelwise.json', false, 'Fig 1.panelwise.json'],
    ['Fig 1.json', false, 'Fig 1.json'],
    ['Fig 1.zip', false, 'Fig 1.panelwise.json'],
    ['.zip', true, 'calcium-imaging.panelwise'],
  ])('after %s (with pictures: %s) offers %s', (current, pictures, offered) => {
    expect(suggestedProjectFileName(pictures ? withPicture() : plain(), current, pictures)).toBe(offered);
  });
});
