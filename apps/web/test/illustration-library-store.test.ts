/** The library folder: item files saved under their names, listed with what they hold, read back whole. */
import { describe, expect, it } from 'vitest';
import { addDrawnPart, addIllustration, createEmptyWorkspace, defaultPart, libraryItemFromParts } from '@sigcurve/stat-core';
import { listLibrary, memoryLibraryFolder, previewAddress, readFromLibrary, saveToLibrary } from '../src/store/illustrationLibrary';

function item(name: string) {
  const ws = addDrawnPart(addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper' }), { id: 'ill', name: 'Scheme', widthMm: 60, heightMm: 40 }), 'ill', defaultPart('rect', [20, 20])).workspace;
  return libraryItemFromParts(ws, 'ill', undefined, { name, now: '2026-12-31T08:00:00.000Z' });
}

describe('the library folder', () => {
  it('saves items under their names, numbers a second one of the same name, and lists them by name', async () => {
    const folder = memoryLibraryFolder('My items');
    expect(await saveToLibrary(folder, item('Receptor: open'))).toBe('Receptor open.pwitem');
    expect(await saveToLibrary(folder, item('Receptor: open'))).toBe('Receptor open 2.pwitem');
    expect(await saveToLibrary(folder, item('bilayer'))).toBe('bilayer.pwitem');
    // files of other kinds and files that cannot be read do not stop the list
    folder.files.set('notes.txt', new TextEncoder().encode('hello'));
    folder.files.set('broken.pwitem', new TextEncoder().encode('hello'));
    const list = await listLibrary(folder);
    expect(list.map((l) => [l.fileName, l.entry?.name ?? l.problem])).toEqual([
      ['bilayer.pwitem', 'bilayer'],
      ['broken.pwitem', 'This file is not a Panelwise library item'],
      ['Receptor open.pwitem', 'Receptor: open'],
      ['Receptor open 2.pwitem', 'Receptor: open'],
    ]);
    expect(list[0]!.entry!.holds).toBe('1 shape');
    expect(list[0]!.preview!.startsWith('<svg')).toBe(true);
    expect(previewAddress('<svg a="#1"/>')).toBe('data:image/svg+xml;charset=utf-8,%3Csvg%20a%3D%22%231%22%2F%3E');
    const back = await readFromLibrary(folder, 'bilayer.pwitem');
    expect(back.item.parts.map((p) => p.type)).toEqual(['shape']);
    await expect(readFromLibrary(folder, 'gone.pwitem')).rejects.toThrow('gone.pwitem is no longer in the folder');
    await expect(readFromLibrary(folder, 'broken.pwitem')).rejects.toThrow('This file is not a Panelwise library item');
  });
});
