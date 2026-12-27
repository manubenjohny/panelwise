import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { readProjectBytes } from '@sigcurve/stat-data';
import { forgetProjectHandle, saveProject, setDesktopProjectPath, suggestedProjectFileName } from '../src/store/projectFile';

const plain = (): SigCurveWorkspace => ({ ...createEmptyWorkspace(), name: 'Calcium imaging' });
const withPicture = (): SigCurveWorkspace => ({
  ...plain(),
  assets: [{ id: 'a1', name: 'Plot.png', mimeType: 'image/png', data: 'iVBORw0KGgo=', byteLength: 8 }],
});

/** The desktop app: records each call, and saves wherever `choose` says. */
function desktop(choose: (offered: string) => string | null) {
  const calls: { command: string; name?: string; bytes: Uint8Array }[] = [];
  const invoke = async (command: string, args: { suggestedFilename?: string; base64Content: string; path?: string }) => {
    calls.push({ command, name: args.suggestedFilename ?? args.path, bytes: Uint8Array.from(atob(args.base64Content), (c) => c.charCodeAt(0)) });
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
  });

  it('asks again with a name that opens when the project was saved as .zip before', async () => {
    const calls = desktop((name) => `C:\\Figures\\${name}`);
    setDesktopProjectPath('C:\\Figures\\panelwise-export.zip');
    await saveProject(withPicture(), { currentFileName: 'panelwise-export.zip' });
    expect(calls[0]).toMatchObject({ command: 'save_file_with_dialog', name: 'panelwise-export.panelwise' });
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
