/**
 * New panel ▸ Illustration: the Molecule dialog, the illustration panel's properties, and the panel in the
 * project's store (duplicate, delete, undo and redo).
 *
 * The dialog is mounted with `react-dom/client` on a stand-in page (`stand-in-page.ts`) and used as a person
 * would: a file is opened, the molecule turned, its groups and size changed, and "Add panel" or "Update"
 * pressed. Reading and drawing run through the real client, in this thread (Node has no Worker). Every
 * structure here is made up.
 */
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gzipSync, strToU8 } from 'fflate';
import {
  buildLayoutScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  findIllustration,
  keepPictureOnly,
  moleculeInputsHash,
  readMoleculeFile,
  type MoleculePart,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { FigureComposer } from '../src/components/FigureComposer';
import { NewPanelDialog } from '../src/components/NewPanelDialog';
import { IllustrationFields } from '../src/components/figure/IllustrationFields';
import { DomainMapWelcomeCard, DrawingWelcomeCard, IllustrationWelcomeCard, TopologyWelcomeCard } from '../src/components/figure/IllustrationWelcomeCard';
import { MoleculeFileDialog, type MoleculeFileDialogProps } from '../src/components/figure/MoleculeFileDialog';
import { PanelPropertiesCard } from '../src/components/figure/PanelPropertiesCard';
import { requestFigurePicture } from '../src/store/figurePicture';
import { illustrationPanelSize, withMoleculeEdit, withNewMolecule, type MoleculeEdit, type NewMolecule } from '../src/store/moleculePanel';
import { ProjectUiProvider } from '../src/store/projectUi';
import { StudioProvider, useStudio, type StudioContextValue } from '../src/store/workspaceStore';
import { BARREL_PDB, BOUND_PDB, PAIR_PDB, PORE_PDB, SMALL_PDB, TWO_MODELS_PDB } from './made-up-molecules';
import { installStandInPage, type StandInPage } from './stand-in-page';

/** The drawing method, counted. */
const method = vi.hoisted(() => ({ draws: 0 }));
vi.mock('../../../packages/stat-core/src/structure/draw.js', async (original) => {
  const real = await original<{ drawStructure: (...given: unknown[]) => unknown }>();
  const counted = (...given: unknown[]): unknown => {
    method.draws++;
    return real.drawStructure(...given);
  };
  return { ...real, drawStructure: counted };
});
beforeEach(() => {
  method.draws = 0;
});
/** The figure's own drawing needs a browser's HTML parser. Here it is an empty box: what is drawn is tested with the scene. */
vi.mock('../src/components/Drawing', async () => {
  const react = await import('react');
  return {
    Drawing: (props: Record<string, unknown>) => {
      const rest = { ...props };
      delete rest.markup;
      return react.createElement('div', rest);
    },
  };
});

const TEXT = SMALL_PDB;
const fileOf = (name: string, text: string): File => new File([text], name);

/** A project with one figure and one molecule panel in it, as "Add panel" of the dialog leaves it. */
function project(): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 120 });
  layout.panels = [];
  const file = readMoleculeFile({ name: 'made-up.pdb', text: TEXT });
  const ws = withNewMolecule({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, 'ill', { file, params: defaultMoleculeParams(file), name: '' });
  const size = illustrationPanelSize(layout, findIllustration(ws, 'ill')!);
  return { ...ws, layouts: [{ ...layout, panels: [{ id: 'mol', plotId: '', xMm: 10, yMm: 10, ...size, content: { kind: 'illustration', illustrationId: 'ill' } }] }] };
}
const AT = { illustrationId: 'ill', partId: 'part-1' };
const kinds = (ws: SigCurveWorkspace): string[] => (ws.assets ?? []).map((a) => a.id.split('-')[0]).sort();

// ---- the dialog, mounted -----------------------------------------------------------------------------

let root: Root | null = null;
afterEach(async () => {
  if (root) {
    flushSync(() => root!.unmount());
    // what React still has to tidy up needs the page
    await new Promise((done) => setTimeout(done, 20));
  }
  root = null;
  vi.unstubAllGlobals();
});

interface Opened extends StandInPage {
  made: NewMolecule[];
  applied: MoleculeEdit[];
  cancels: () => number;
  /** Chooses a file in the dialog's file field. */
  choose: (file: File) => void;
  /** Waits until the picture of the current settings is shown. */
  drawn: () => Promise<unknown>;
  state: () => string | null;
  button: (testId: string) => { disabled: boolean; pressed: string | null };
}
function open(props: Partial<MoleculeFileDialogProps> = {}): Opened {
  const page = installStandInPage();
  const made: NewMolecule[] = [];
  const applied: MoleculeEdit[] = [];
  let cancels = 0;
  root = createRoot(page.container as never);
  root.render(createElement(MoleculeFileDialog, { onCancel: () => void cancels++, onCreate: (m) => void made.push(m), onApply: (e) => void applied.push(e), ...props }));
  const state = (): string | null => page.find('molecule-preview')?.getAttribute('data-state') ?? null;
  return {
    ...page,
    made,
    applied,
    cancels: () => cancels,
    choose: (file) => page.fire('molecule-file-input', 'onChange', { target: { files: [file], value: file.name } }),
    drawn: () => page.until(() => state() === 'drawn', 'the picture of the current settings'),
    state,
    button: (testId) => ({ disabled: page.find(testId)?.hasAttribute('disabled') ?? true, pressed: page.find(testId)?.getAttribute('aria-pressed') ?? page.find(testId)?.getAttribute('aria-checked') ?? null }),
  };
}
const set = (page: Opened, testId: string, value: string | boolean): void =>
  page.fire(testId, 'onChange', { target: typeof value === 'boolean' ? { checked: value } : { value } });
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

describe('Molecule dialog: a new molecule', () => {
  it('asks for a structure file, in plain words, and has nothing to add yet', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-dialog'));
    expect(page.find('molecule-file-dialog')!.getAttribute('aria-label')).toBe('Molecule from a structure file');
    const text = page.text();
    expect(text).toContain('Open a structure file of a protein or a complex');
    expect(text).toContain('PDB or mmCIF (.pdb, .ent, .cif, .mmcif), also gzipped (.gz). The file is read on this computer; nothing is sent anywhere.');
    expect(text).toContain('Open a file…');
    expect(page.find('molecule-file-input')!.getAttribute('accept')).toBe('.pdb,.ent,.cif,.mmcif,.gz');
    expect(page.text('molecule-done')).toBe('Add panel');
    expect(page.button('molecule-done').disabled).toBe(true);
    expect(page.button('molecule-stand').disabled).toBe(true);
    expect(page.state()).toBe('empty');
    page.fire('molecule-cancel', 'onClick');
    expect(page.cancels()).toBe(1);
  });

  it('says what is wrong with a file it cannot read, and stays usable', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('notes.pdb', 'These are my notes.\n'));
    const error = await page.until(() => page.text('molecule-error'), 'the message');
    expect(error.startsWith('notes.pdb could not be read. ')).toBe(true);
    expect(error.endsWith('.')).toBe(true);
    expect(page.button('molecule-done').disabled).toBe(true);
    page.choose(fileOf('made-up.pdb', TEXT));
    await page.drawn();
    expect(page.find('molecule-error')).toBeUndefined();
  });

  it('shows what was read, draws the molecule at page size, and adds it with the picture it drew', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('made-up.pdb', TEXT));
    await page.drawn();

    expect(page.text('molecule-file')).toContain('made-up.pdb');
    expect(page.text('molecule-file')).toContain('The file gives no ID');
    expect(page.text('molecule-read')).toBe('2 chains · 68 residues · 537 atoms');
    expect(page.find('molecule-name')!.value).toBe('made-up');
    // one group for each chain
    expect(page.findAll('molecule-group-chain-').map((n) => n.getAttribute('data-testid'))).toEqual(['molecule-group-chain-A', 'molecule-group-chain-B']);
    expect(page.find('molecule-group-name-chain-A')!.getAttribute('placeholder')).toBe('Chain A');
    expect(page.text('molecule-detail-chain-A-value')).toBe('6 Å');
    expect(page.find('molecule-fold-chain-B')!.options.map((o) => o.textContent)).toEqual(['None', 'Automatic', 'Ribbons', 'Cylinders']);
    expect(page.text('molecule-all-groups')).toContain('AtomsResiduesSurfaceSimple shape');
    expect(page.find('molecule-detail-all')!.getAttribute('title')).toBe('The size of the smallest feature that is kept');
    // the size, to three decimals; the scale is kept when the molecule is turned
    expect(page.find('molecule-width')!.value).toBe('40.000');
    expect(page.find('molecule-scale')!.value).toMatch(/^0\.\d{4}$/);
    expect(page.button('molecule-keep-scale').pressed).toBe('true');
    expect(page.text('molecule-size')).toMatch(/^The picture is 40\.000 × \d+\.\d{3} mm\. Molecules drawn at one scale show their true sizes beside each other\.$/);
    expect(page.text('molecule-footer')).toMatch(/^40\.000 × \d+\.\d{3} mm at 0\.\d{4} mm per Å$/);
    expect(page.text('molecule-ions')).toBe('');
    expect(page.text()).toContain('Draw the ions (1)');
    // quiet lines: line weights, source and license, and that the coordinates go into the project
    expect(page.text('molecule-lines')).toBe('Lines are 0.5, 0.35 and 0.25 pt (outline, between groups, inside). They are set in points and keep their weight at every size.');
    expect(page.text('molecule-source')).toBe('Drawn from structure file made-up.pdb (chains A and B). The file gives no ID, so the license is not known. Check it before publishing.');
    expect(page.text('molecule-private-note')).toBe('This project will hold the atomic coordinates of made-up.pdb. Anyone who gets the project can read them.');
    // the picture is the drawing itself, at its place in the preview
    const picture = page.container.all().find((n) => n.attributes.get('class') === 'mfd-picture')!;
    expect(picture.innerHTML.startsWith('<svg')).toBe(true);
    expect(picture.innerHTML).toContain('width="100%" height="100%" viewBox="0 0 40 ');
    expect(page.text('molecule-status')).toMatch(/^Drag the picture to turn it\. Drawn in \d/);
    expect(page.text('molecule-shown-at')).toMatch(/^Shown at \d+% of its size on the page$/);

    const drawnOnce = method.draws;
    page.fire('molecule-done', 'onClick');
    expect(page.made).toHaveLength(1);
    const made = page.made[0];
    expect(made.file.source.fileName).toBe('made-up.pdb');
    expect(made.name).toBe('made-up');
    expect(made.pictureOnly).toBe(false);
    expect('mmPerAngstrom' in made.params.size).toBe(true);
    expect(made.drawn?.inputsHash).toBe(moleculeInputsHash(made.params));
    // the project takes that picture: nothing is drawn a second time
    const ws = withNewMolecule({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper' }), layouts: [] }, 'ill', made);
    expect(method.draws).toBe(drawnOnce);
    expect(ws.illustrations![0].widthMm).toBe(40);
  });

  it('draws again when Detail or the fold layer changes, for one group or for all', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('made-up.pdb', TEXT));
    await page.drawn();
    const before = method.draws;
    set(page, 'molecule-detail-all', '750');
    await page.until(() => page.text('molecule-detail-all-value') === '16 Å');
    await page.drawn();
    expect(method.draws).toBeGreaterThan(before);
    expect([page.text('molecule-detail-chain-A-value'), page.text('molecule-detail-chain-B-value')]).toEqual(['16 Å', '16 Å']);
    set(page, 'molecule-fold-chain-B', 'ribbons');
    await page.until(() => page.find('molecule-fold-all')!.options[0].textContent === 'Different in each group');
    set(page, 'molecule-detail-chain-A', '0');
    await page.until(() => page.text('molecule-detail-all-value') === 'Mixed');
    await page.drawn();
    page.fire('molecule-done', 'onClick');
    expect(page.made[0].params.groups.map((g) => [g.detail, g.foldLayer])).toEqual([[1, 'auto'], [16, 'ribbons']]);
    expect(page.made[0].drawn?.inputsHash).toBe(moleculeInputsHash(page.made[0].params));
  });

  it('waits for the picture when "Add panel" is pressed while the last change is still being drawn', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('made-up.pdb', TEXT));
    await page.drawn();
    set(page, 'molecule-fold-all', 'cylinders');
    await page.until(() => page.state() !== 'drawn');
    page.fire('molecule-done', 'onClick');
    expect(page.made).toHaveLength(0);
    await page.until(() => page.made.length === 1, 'the molecule');
    expect(page.made[0].params.groups.every((g) => g.foldLayer === 'cylinders')).toBe(true);
    expect(page.made[0].drawn?.inputsHash).toBe(moleculeInputsHash(page.made[0].params));
  });

  it('is turned by dragging, by the arrow keys and to standard sides, and goes back with Reset', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('made-up.pdb', TEXT));
    await page.drawn();
    const footer = page.text('molecule-footer');
    expect(page.button('molecule-view-front').pressed).toBe('true');

    page.fire('molecule-preview', 'onPointerDown', { button: 0, clientX: 300, clientY: 200, pointerId: 1, currentTarget: { setPointerCapture: () => {} } });
    page.fire('molecule-preview', 'onPointerMove', { clientX: 420, clientY: 230 });
    await page.until(() => page.button('molecule-view-front').pressed === 'false', 'the turn');
    // a molecule that is slow to draw is shown as lines until the pointer is let go
    if (page.text('molecule-status').includes('Let go to draw it at this angle.')) expect(page.state()).toBe('lines');
    page.fire('molecule-preview', 'onPointerUp');
    await page.drawn();
    expect(page.text('molecule-footer')).not.toBe(footer);
    // the scale is kept: the width follows the new side
    expect(page.find('molecule-width')!.value).not.toBe('40.000');

    page.fire('molecule-view-top', 'onClick');
    await page.until(() => page.button('molecule-view-top').pressed === 'true');
    page.fire('molecule-preview', 'onKeyDown', { key: 'ArrowRight' });
    await page.until(() => page.button('molecule-view-top').pressed === 'false');
    page.fire('molecule-turn-ccw', 'onClick');
    page.fire('molecule-reset', 'onClick');
    await page.until(() => page.button('molecule-view-front').pressed === 'true');
    await page.drawn();
    expect(page.text('molecule-footer')).toBe(footer);
    page.fire('molecule-zoom-actual', 'onClick');
    await page.until(() => page.text('molecule-shown-at') === 'Shown at 100% of its size on the page');
  });

  it('stands a membrane protein in the band it finds, says that this is a guess, and keeps it upright', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('barrel.pdb', BARREL_PDB));
    await page.drawn();
    expect(page.text('molecule-stand')).toBe('Stand in the membrane');
    page.fire('molecule-stand', 'onClick');
    const note = await page.until(() => page.text('molecule-membrane-note'), 'the note about the membrane');
    expect(note).toMatch(/^Stood in the band with the most oily residues \(\d+ residues\)\. This is a guess from where the residues lie and can be wrong, and it cannot tell the outside from the inside\./);
    expect(note).toContain('Turn upside down');
    expect(note).toContain('Keep it upright while turning');
    await page.drawn();
    expect(page.find('molecule-upright')!.checked).toBe(true);
    expect(page.button('molecule-turn-ccw').disabled).toBe(true);
    expect(page.text('molecule-membrane-band')).toBe('Membrane, as found');
    expect(page.text('molecule-status')).toContain('Drag left or right to turn it in the membrane.');
    const height = page.text('molecule-footer');
    page.fire('molecule-upside-down', 'onClick');
    await pause(30);
    await page.drawn();
    // upside down is the same box
    expect(page.text('molecule-footer')).toBe(height);
    page.fire('molecule-reset', 'onClick');
    await page.until(() => !page.find('molecule-membrane-note'));
    expect(page.button('molecule-turn-ccw').disabled).toBe(false);
  });

  it('merges, splits, hides and shows chains, and names a group', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('made-up.pdb', TEXT));
    await page.drawn();
    expect(page.button('molecule-merge').disabled).toBe(true);
    set(page, 'molecule-pick-chain-A', true);
    set(page, 'molecule-pick-chain-B', true);
    await page.until(() => !page.button('molecule-merge').disabled);
    page.fire('molecule-merge', 'onClick');
    await page.until(() => !page.find('molecule-group-chain-B'));
    expect(page.find('molecule-group-name-chain-A')!.getAttribute('placeholder')).toBe('Chains A and B');
    // one group: nothing to tick or to hide, and no "All groups" row
    expect([page.find('molecule-pick-chain-A'), page.find('molecule-hide-chain-A'), page.find('molecule-detail-all')]).toEqual([undefined, undefined, undefined]);
    page.fire('molecule-split-chain-A', 'onClick');
    await page.until(() => page.find('molecule-group-chain-B'));
    page.fire('molecule-hide-chain-B', 'onClick');
    const hidden = await page.until(() => page.text('molecule-hidden'));
    expect(hidden).toMatch(/^Not drawn:Chain B \(\d+ residues\)Show$/);
    set(page, 'molecule-group-name-chain-A', 'Pore');
    await page.until(() => page.find('molecule-group-name-chain-A')!.value === 'Pore');
    await page.drawn();
    page.fire('molecule-done', 'onClick');
    expect(page.made[0].params.groups).toMatchObject([{ id: 'chain-A', name: 'Pore', parts: [{ chainId: 'A' }] }]);
    page.fire('molecule-show-B', 'onClick');
    await page.until(() => page.find('molecule-group-chain-B'));
  });

  it('takes a width or a scale, keeps either when turned, and can leave the ions out', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('made-up.pdb', TEXT));
    await page.drawn();
    const scale = page.find('molecule-scale')!.value;
    set(page, 'molecule-width', '60');
    await page.until(() => page.find('molecule-width')!.value === '60');
    page.fire('molecule-width', 'onBlur');
    await page.until(() => page.find('molecule-width')!.value === '60.000');
    expect(page.find('molecule-scale')!.value).not.toBe(scale);
    page.fire('molecule-keep-width', 'onClick');
    await page.until(() => page.button('molecule-keep-width').pressed === 'true');
    expect(page.text('molecule-size')).toContain('The molecule gets larger or smaller as it is turned, to fill this width.');
    page.fire('molecule-view-left', 'onClick');
    await page.until(() => page.button('molecule-view-left').pressed === 'true');
    expect(page.find('molecule-width')!.value).toBe('60.000');
    set(page, 'molecule-ions', false);
    await page.until(() => page.find('molecule-ions')!.checked === false);
    await page.drawn();
    page.fire('molecule-done', 'onClick');
    expect(page.made[0].params).toMatchObject({ size: { widthMm: 60 }, ions: false });
  });

  it('draws ligands as sticks or shapes, some or all, in a color; and DNA with backbone and bases, which can be switched off', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('bound.pdb', BOUND_PDB));
    await page.drawn();
    // a file with DNA begins with the ladder; its ligands are not drawn until asked for
    expect(page.find('molecule-nucleic')!.checked).toBe(true);
    expect(page.text('molecule-ligands')).toContain('Ligands (2 kinds)');
    expect(page.find('molecule-ligands-show')!.options.map((o) => o.textContent)).toEqual(['Not drawn', 'As sticks', 'As shapes']);
    expect(page.find('molecule-ligands-color')).toBeUndefined();
    expect(page.find('molecule-ligand-LIG')).toBeUndefined();
    const picture = (): string => page.container.all().find((n) => n.attributes.get('class') === 'mfd-picture')!.innerHTML;
    expect(picture()).not.toContain('#d9a514');
    page.fire('molecule-ligands-show', 'onChange', { target: { value: 'sticks' } });
    await page.until(() => page.find('molecule-ligand-LIG'), 'the names of the ligands');
    await page.drawn();
    await page.until(() => picture().includes('#d9a514'), 'the ligands in the picture');
    expect([page.find('molecule-ligand-HEX')!.checked, page.find('molecule-ligand-LIG')!.checked]).toEqual([true, true]);
    // one of the two only
    set(page, 'molecule-ligand-HEX', false);
    await page.until(() => page.find('molecule-ligand-HEX')!.checked === false);
    page.fire('molecule-ligands-show', 'onChange', { target: { value: 'shape' } });
    await page.until(() => page.find('molecule-ligands-show')!.options.find((o) => o.selected)?.textContent === 'As shapes');
    set(page, 'molecule-nucleic', false);
    await page.until(() => page.find('molecule-nucleic')!.checked === false);
    await page.drawn();
    page.fire('molecule-done', 'onClick');
    expect(page.made[0].params.ligands).toEqual({ show: 'shape', names: ['LIG'] });
    expect('nucleic' in page.made[0].params).toBe(false);
  });

  it('shows no ligand or DNA settings for a file that has neither', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('made-up.pdb', TEXT));
    await page.drawn();
    expect(page.find('molecule-ligands')).toBeUndefined();
    expect(page.find('molecule-nucleic')).toBeUndefined();
    page.fire('molecule-done', 'onClick');
    expect('ligands' in page.made[0].params || 'nucleic' in page.made[0].params).toBe(false);
  });

  it('opens a window in one chain to show the inside, of a shape, to a depth or through, and closes it again', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('made-up.pdb', TEXT));
    await page.drawn();
    expect(page.find('molecule-cut')!.checked).toBe(false);
    expect(page.find('molecule-cut-depth')).toBeFalsy();
    method.draws = 0;
    set(page, 'molecule-cut', true);
    await page.until(() => page.find('molecule-cut-depth'));
    await page.until(() => method.draws > 0, 'the drawing');
    await page.drawn();
    // two chains: the window begins in the larger one, and the other can be chosen
    const chain = (): unknown => page.find('molecule-cut-chain')!.options.find((o) => o.selected)?.value;
    expect(chain()).toBe('chain:A');
    page.fire('molecule-cut-shape-hourglass', 'onClick');
    await page.until(() => page.button('molecule-cut-shape-hourglass').pressed === 'true');
    expect(page.find('molecule-cut-waist')!.value).toBe('30');
    set(page, 'molecule-cut-waist', '20');
    await page.until(() => page.text('molecule-cut-waist-value') === '20 %');
    page.fire('molecule-cut-half-top', 'onClick');
    await page.until(() => page.button('molecule-cut-half-top').pressed === 'true');
    page.fire('molecule-cut-shape-candlestick', 'onClick');
    await page.until(() => page.button('molecule-cut-shape-candlestick').pressed === 'true');
    // the waist and the half stay when the shape changes
    expect(page.find('molecule-cut-waist')!.value).toBe('20');
    expect(page.button('molecule-cut-half-top').pressed).toBe('true');
    set(page, 'molecule-cut-depth', '40');
    await page.until(() => page.text('molecule-cut-depth-value') === '40 %');
    expect(page.text('molecule-cut-note')).toMatch(/what is nearer to you than the cut is taken out \(\d+ of \d+ Å\), and the wall behind it is drawn in a darker tone/);
    set(page, 'molecule-cut-left', '25');
    await page.until(() => page.text('molecule-cut-left-value') === '25 %');
    // a side stops before the one across from it
    set(page, 'molecule-cut-right', '10');
    await page.until(() => page.text('molecule-cut-right-value') === '27 %');
    set(page, 'molecule-cut-right', '70');
    await page.until(() => page.text('molecule-cut-right-value') === '70 %');
    set(page, 'molecule-cut-chain', 'all');
    await page.until(() => chain() === 'all');
    set(page, 'molecule-cut-chain', 'chain:B');
    await page.until(() => chain() === 'chain:B');
    await page.drawn();
    page.fire('molecule-done', 'onClick');
    expect(page.made[0].params.cut).toMatchObject({ depth: 0.4, left: 0.25, right: 0.7, shape: 'candlestick', waist: 0.2, half: 'top', chains: ['B'] });
    expect(page.made[0].drawn?.inputsHash).toBe(moleculeInputsHash(page.made[0].params));
    page.fire('molecule-cut-through', 'onClick');
    await page.until(() => page.text('molecule-cut-depth-value') === 'Through');
    expect(page.text('molecule-cut-note')).toContain('Inside the window the chain is taken out altogether.');
    // and closed again: the settings have no cut at all
    set(page, 'molecule-cut', false);
    await page.until(() => !page.find('molecule-cut-depth'));
    await page.drawn();
    page.fire('molecule-done', 'onClick');
    expect('cut' in page.made[1].params).toBe(false);
  });

  it('opens a pore at its ions when the box is ticked', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('pore.pdb', PORE_PDB));
    await page.drawn();
    set(page, 'molecule-cut', true);
    await page.until(() => page.find('molecule-cut-depth'));
    // one chain: no choice of chain, an hourglass, as deep as the ions
    expect(page.find('molecule-cut-chain')).toBeFalsy();
    expect(page.button('molecule-cut-shape-hourglass').pressed).toBe('true');
    const depth = Number(page.find('molecule-cut-depth')!.value);
    expect(depth).toBeGreaterThan(40);
    expect(depth).toBeLessThan(60);
    set(page, 'molecule-cut-depth', '20');
    await page.until(() => page.text('molecule-cut-depth-value') === '20 %');
    page.fire('molecule-cut-ions', 'onClick');
    await page.until(() => page.text('molecule-cut-depth-value') === `${depth} %`);
    await page.drawn();
    page.fire('molecule-done', 'onClick');
    expect(page.made[0].params.cut).toMatchObject({ depth: depth / 100, shape: 'hourglass' });
  });

  it('offers the models and the biological assembly of a file that has them', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('pair.pdb', PAIR_PDB));
    await page.drawn();
    expect(page.find('molecule-model')).toBeUndefined();
    expect(page.find('molecule-assembly')!.options.map((o) => o.textContent)).toEqual(['The chains as they are in the file', 'Biological assembly 1']);
    set(page, 'molecule-assembly', '1');
    await page.until(() => page.findAll('molecule-group-chain-').length === 4, 'the copies');
    await page.drawn();
    page.fire('molecule-done', 'onClick');
    expect(page.made[0].params.assembly).toBe('1');
    expect(page.made[0].params.groups.map((g) => g.parts[0].chainId)).toEqual(['A', 'B', 'A-2', 'B-2']);

    page.fire('molecule-open-another', 'onClick');
    expect(page.find('molecule-file-input')!.clicked).toBe(1);
    page.choose(fileOf('two.pdb', TWO_MODELS_PDB));
    await page.until(() => page.find('molecule-model'), 'the model choice');
    expect(page.find('molecule-assembly')).toBeUndefined();
    expect(page.find('molecule-model')!.options.map((o) => o.textContent)).toEqual(['1', '2']);
    set(page, 'molecule-model', '2');
    await page.until(() => page.find('molecule-model')!.options.find((o) => o.selected === true)?.textContent === '2', 'model 2');
    await page.drawn();
    page.fire('molecule-done', 'onClick');
    expect(page.made[1].params.model).toBe(2);
    expect(page.made[1].file.model.modelNumber).toBe(2);
  });

  it('can keep the picture only: the note about the coordinates goes, and the choice goes with the molecule', async () => {
    const page = open();
    await page.until(() => page.find('molecule-file-input'));
    page.choose(fileOf('made-up.pdb', TEXT));
    await page.drawn();
    expect(page.text()).toContain('Keep the picture only');
    expect(page.text()).toContain('The structure and its file stay out of the project, so nobody who gets the project can read the coordinates. To change the molecule later, you open made-up.pdb again.');
    set(page, 'molecule-picture-only', true);
    await page.until(() => !page.find('molecule-private-note'));
    page.fire('molecule-done', 'onClick');
    expect(page.made[0].pictureOnly).toBe(true);
  });

  it('starts from a file that was dropped on the figure', async () => {
    const page = open({ seed: fileOf('made-up.pdb', TEXT) });
    await page.drawn();
    expect(page.text('molecule-read')).toBe('2 chains · 68 residues · 537 atoms');
  });
});

describe('Molecule dialog: a molecule of the figure', () => {
  it('opens with its settings and its stored picture, draws nothing, and has nothing to update', async () => {
    const ws = project();
    method.draws = 0;
    const page = open({ editing: { workspace: ws, ...AT } });
    await page.until(() => page.find('molecule-file-dialog'));
    await pause(150);
    expect(method.draws).toBe(0);
    expect(page.find('molecule-file-dialog')!.getAttribute('aria-label')).toBe('Edit molecule: made-up');
    expect(page.state()).toBe('drawn');
    expect(page.text('molecule-status')).toBe('Drag the picture to turn it. The picture as it is in the figure.');
    expect(page.find('molecule-name')!.value).toBe('made-up');
    expect(page.find('molecule-width')!.value).toBe('40.000');
    expect(page.button('molecule-keep-width').pressed).toBe('true');
    expect(page.find('molecule-open-another')).toBeUndefined();
    expect(page.text('molecule-private-note')).toBe('This project holds the atomic coordinates of made-up.pdb. Anyone who gets the project can read them.');
    expect(page.text('molecule-done')).toBe('Update');
    expect(page.button('molecule-done').disabled).toBe(true);
  });

  it('draws again only after a change, and hands the change over with the picture it drew', async () => {
    const ws = project();
    const page = open({ editing: { workspace: ws, ...AT } });
    await page.until(() => page.find('molecule-file-dialog'));
    method.draws = 0;
    set(page, 'molecule-fold-chain-B', 'none');
    await page.until(() => method.draws > 0, 'the drawing');
    await page.drawn();
    expect(page.button('molecule-done').disabled).toBe(false);
    set(page, 'molecule-name', 'Channel');
    await page.until(() => page.find('molecule-name')!.value === 'Channel');
    page.fire('molecule-done', 'onClick');
    const edit = page.applied[0];
    expect(edit).toMatchObject({ name: 'Channel', pictureOnly: false });
    expect([edit.read, edit.link]).toEqual([undefined, undefined]);
    expect(edit.params.groups[1].foldLayer).toBe('none');
    expect(edit.drawn?.inputsHash).toBe(moleculeInputsHash(edit.params));
    // the figure page takes it in one step, without drawing again
    method.draws = 0;
    const out = withMoleculeEdit(ws, AT, edit);
    expect(out).toMatchObject({ changed: true, redrawn: true });
    expect(method.draws).toBe(0);
    expect(out.workspace.illustrations![0].parts[0]).toMatchObject({ name: 'Channel' });
  });

  it('kept as a picture only, asks for the same file, refuses another, and changes nothing by itself', async () => {
    const whole = project();
    const ws = keepPictureOnly(whole, 'ill', 'part-1');
    const page = open({ editing: { workspace: ws, ...AT } });
    const ask = await page.until(() => page.text('molecule-needs-file'), 'the request for the file');
    expect(ask).toMatch(/^This molecule is kept as a picture only: its structure is not in the project\. To change it, open the file it was made from, made-up\.pdb \(\d+ KB\)\. The file is checked before anything is changed\.Open made-up\.pdb…$/);
    expect(page.state()).toBe('empty');
    // its picture is shown all the same
    expect(page.container.all().some((n) => n.attributes.get('class') === 'mfd-picture' && n.innerHTML.startsWith('<svg'))).toBe(true);
    expect(page.button('molecule-done').disabled).toBe(true);
    expect(page.find('molecule-groups')).toBeUndefined();

    page.choose(fileOf('other.pdb', TEXT.replace('20.00', '21.00')));
    const refused = await page.until(() => page.text('molecule-error'), 'the refusal');
    expect(refused).toMatch(/^other\.pdb is not the file this molecule was made from \(made-up\.pdb, \d+ KB\), or it was changed since\. Nothing was changed\.$/);
    expect(page.find('molecule-needs-file')).toBeDefined();

    method.draws = 0;
    page.choose(fileOf('renamed.pdb', TEXT));
    await page.until(() => page.find('molecule-groups'), 'the settings');
    expect(page.find('molecule-error')).toBeUndefined();
    expect(page.state()).toBe('drawn');
    await pause(120);
    expect(method.draws).toBe(0);
    expect(page.find('molecule-picture-only')!.checked).toBe(true);
    expect(page.find('molecule-private-note')).toBeUndefined();
    // closed with "Update" and no change: the project stays as it was
    page.fire('molecule-done', 'onClick');
    const edit = page.applied[0];
    expect(edit.pictureOnly).toBe(true);
    expect(edit.link?.name).toBe('made-up.pdb');
    expect(withMoleculeEdit(ws, AT, edit)).toMatchObject({ workspace: ws, changed: false });
    // with a change, the picture is new and the structure is out of the project again
    set(page, 'molecule-ions', false);
    await page.until(() => page.find('molecule-ions')!.checked === false);
    await page.drawn();
    page.fire('molecule-done', 'onClick');
    const changed = withMoleculeEdit(ws, AT, page.applied[1]);
    expect(changed).toMatchObject({ changed: true, redrawn: true });
    expect(kinds(changed.workspace)).toEqual(['drawing']);
  });
});

// ---- the New panel card and the panel's properties ------------------------------------------------------

describe('New panel ▸ Schematic', () => {
  it('is one clear choice that says what it makes, and does not call itself a chemical structure', () => {
    const html = renderToStaticMarkup(<IllustrationWelcomeCard onOpen={() => {}} />);
    expect(html).toContain('data-testid="welcome-kind-illustration"');
    expect(html).toContain('Molecule cartoon <span class="pw-kind-table">Structure file</span>');
    expect(html).toContain('A protein or a complex drawn as a cartoon from its structure file (PDB, mmCIF), turned and sized by you. A rendered structure from a structure viewer comes in as a picture instead');
    // in the Schematic window the same card goes by that window's name for it
    expect(renderToStaticMarkup(<IllustrationWelcomeCard testId="schematic-kind-illustration" onOpen={() => {}} />)).toContain('data-testid="schematic-kind-illustration"');
    expect(html).not.toMatch(/chemical structure/i);
  });
  it('has a card for a topology diagram and one for an empty drawing, which need no structure file', () => {
    const topology = renderToStaticMarkup(<TopologyWelcomeCard onOpen={() => {}} />);
    expect(topology).toContain('data-testid="welcome-kind-topology"');
    expect(topology).toContain('Topology <span class="pw-kind-table">Membrane protein</span>');
    expect(topology).toContain('No structure file is needed');
    const domains = renderToStaticMarkup(<DomainMapWelcomeCard onOpen={() => {}} />);
    expect(domains).toContain('data-testid="welcome-kind-domains"');
    expect(domains).toContain('Domain map <span class="pw-kind-table">Protein</span>');
    expect(domains).toContain('No structure file is needed');
    const drawing = renderToStaticMarkup(<DrawingWelcomeCard onOpen={() => {}} />);
    expect(drawing).toContain('data-testid="welcome-kind-drawing"');
    expect(drawing).toContain('Empty drawing <span class="pw-kind-table">Shapes</span>');
  });
  it('stands in the New panel dialog beside the other kinds of panel', () => {
    const html = renderToStaticMarkup(
      <StudioProvider initialWorkspace={project()}>
        <ProjectUiProvider disableStartupWelcome>
          <NewPanelDialog layoutId="L" />
        </ProjectUiProvider>
      </StudioProvider>,
    );
    // one card for every kind of schematic, after the picture card
    expect(html.match(/data-testid="welcome-kind-schematic"/g)).toHaveLength(1);
    expect(html).toContain('Schematic <span class="pw-kind-table">Drawing</span>');
    expect(html.indexOf('data-testid="welcome-kind-schematic"')).toBeGreaterThan(html.indexOf('data-testid="welcome-kind-image"'));
    // the ways to begin one are in the Schematic window, not here
    for (const kind of ['illustration', 'topology', 'domains', 'scene', 'drawing']) expect(html).not.toContain('data-testid="welcome-kind-' + kind + '"');
  });
});

describe('properties of an illustration panel', () => {
  const card = (ws: SigCurveWorkspace): string =>
    renderToStaticMarkup(
      <PanelPropertiesCard
        layout={ws.layouts[0]}
        panel={ws.layouts[0].panels[0]}
        letter="a"
        assets={ws.assets ?? []}
        illustrations={ws.illustrations}
        onContent={() => {}}
        onPanel={() => {}}
        onLayout={() => {}}
        onEditMolecule={() => {}}
        onWorkspace={() => {}}
        onClose={() => {}}
      />,
    );
  it('show what other panels show, and "Edit molecule" with the size of the picture', () => {
    const html = card(project());
    expect(html).toContain('Schematic a');
    expect(html).toContain('Edit molecule…');
    expect(html).toMatch(/Picture 40\.000 × \d+\.\d{3} mm, 0\.\d{4} mm per Å\. It keeps this size when the panel is made larger\./);
    expect(html).toContain('This project holds the atomic coordinates of made-up.pdb. Anyone who gets the project can read them.');
    expect(html).toContain('Keep the picture only…');
    // the panel just holds the picture: nothing to fit
    expect(html).not.toContain('Fit panel to the picture');
    expect(html).not.toContain('Update drawing');
    const ws = project();
    const larger = { ...ws, layouts: [{ ...ws.layouts[0], panels: [{ ...ws.layouts[0].panels[0], widthMm: 80 }] }] };
    expect(card(larger)).toContain('Fit panel to the picture');
  });
  it('say that a molecule is kept as a picture only, and offer to update a picture by an older method', () => {
    const ws = project();
    const only = card(keepPictureOnly(ws, 'ill', 'part-1'));
    expect(only).toContain('Kept as a picture only: the structure is not in this project. Edit molecule asks for made-up.pdb again.');
    expect(only).not.toContain('Keep the picture only…');
    expect(only).not.toContain('holds the atomic coordinates');
    const old = structuredClone(ws);
    (old.illustrations![0].parts[0] as MoleculePart).drawing.version = 0;
    expect(card(old)).toContain('This picture was drawn by an earlier version of the drawing method. It stays as it is until you update it.');
    expect(card(old)).toContain('Update drawing');
    expect(card({ ...ws, illustrations: [] })).toContain('The drawing of this panel is not in the project.');
  });
  it('"Keep the picture only" asks first, then takes the structure and the file out in one step', async () => {
    const ws = project();
    const page = installStandInPage();
    const steps: { summary: string; next: SigCurveWorkspace }[] = [];
    root = createRoot(page.container as never);
    root.render(
      <IllustrationFields layout={ws.layouts[0]} panel={ws.layouts[0].panels[0]} illustrations={ws.illustrations!} assets={ws.assets!} onWorkspace={(fn, summary) => void steps.push({ summary, next: fn(ws) })} />,
    );
    await page.until(() => page.find('molecule-keep-picture-only'));
    page.fire('molecule-keep-picture-only', 'onClick');
    const ask = await page.until(() => page.text('molecule-keep-picture-only-ask'));
    expect(ask).toContain('The structure and the file made-up.pdb are taken out of this project. The picture and its Source record stay. To change the molecule afterward, you open made-up.pdb again. Earlier saved copies of the project still hold the structure.');
    expect(steps).toHaveLength(0);
    page.fire('molecule-keep-picture-only-yes', 'onClick');
    expect(steps.map((s) => s.summary)).toEqual(['Kept only the picture of made-up']);
    expect(kinds(steps[0].next)).toEqual(['drawing']);
    page.fire('molecule-name-field', 'onChange', { target: { value: 'Channel' } });
    await page.until(() => page.find('molecule-name-field')!.value === 'Channel');
    page.fire('molecule-name-field', 'onBlur');
    expect(steps[1].summary).toBe('Renamed molecule');
    expect(steps[1].next.illustrations![0]).toMatchObject({ name: 'Channel', parts: [{ name: 'Channel' }] });
  });
});

// ---- the figure page ---------------------------------------------------------------------------------------

describe('the figure page', () => {
  it('opens the dialog for New panel ▸ Schematic ▸ Molecule cartoon, adds the molecule in one step, and opens it again on a double-click', async () => {
    const page = installStandInPage();
    const start = project();
    const empty: SigCurveWorkspace = { ...start, illustrations: undefined, assets: [], layouts: [{ ...start.layouts[0], panels: [] }] };
    let studio: StudioContextValue | null = null;
    const s = (): StudioContextValue => studio!;
    function Page(): ReactNode {
      studio = useStudio();
      const layout = studio.workspace.layouts[0];
      return layout ? <FigureComposer layout={layout} /> : null;
    }
    // what the New panel dialog and the Insert menu do
    // New panel ▸ Schematic asks the figure page for its Schematic window, where the molecule cartoon is one of five ways to begin
    requestFigurePicture('L', 'schematic');
    root = createRoot(page.container as never);
    root.render(
      <StudioProvider initialWorkspace={empty}>
        <ProjectUiProvider disableStartupWelcome>
          <Page />
        </ProjectUiProvider>
      </StudioProvider>,
    );
    const drawn = (): Promise<unknown> => page.until(() => page.find('molecule-preview')?.getAttribute('data-state') === 'drawn', 'the picture');
    await page.until(() => page.find('schematic-dialog'), 'the Schematic window');
    expect(page.findAll('schematic-kind-')).toHaveLength(5);
    page.fire('schematic-kind-illustration', 'onClick');
    await page.until(() => page.find('molecule-file-dialog'), 'the Molecule dialog');
    page.fire('molecule-file-input', 'onChange', { target: { files: [fileOf('made-up.pdb', TEXT)], value: '' } });
    await drawn();
    page.fire('molecule-done', 'onClick');
    await page.until(() => s().workspace.layouts[0].panels.length === 1, 'the panel');
    await page.until(() => !page.find('molecule-file-dialog'));

    const added = s().workspace;
    const panel = added.layouts[0].panels[0];
    const made = added.illustrations![0];
    expect(panel.content).toEqual({ kind: 'illustration', illustrationId: made.id });
    expect(made).toMatchObject({ name: 'made-up', parts: [{ name: 'made-up' }] });
    expect({ widthMm: panel.widthMm, heightMm: panel.heightMm }).toEqual(illustrationPanelSize(added.layouts[0], made));
    expect(kinds(added)).toEqual(['drawing', 'file', 'structure']);
    expect(added.provenance[added.provenance.length - 1].summary).toBe('Added molecule made-up');
    // the panel is on the page, inside the figure, and selected like any new panel
    expect(panel.xMm).toBeGreaterThanOrEqual(0);
    expect(panel.xMm + panel.widthMm).toBeLessThanOrEqual(added.layouts[0].widthMm + 1e-6);
    expect(page.find(`composer-panel-${panel.id}`)).toBeDefined();

    // a double-click opens the molecule with its settings; a change comes back as one step
    page.fire(`composer-panel-${panel.id}`, 'onDoubleClick');
    await page.until(() => page.find('molecule-file-dialog')?.getAttribute('aria-label') === 'Edit molecule: made-up', 'the dialog on the molecule');
    expect(page.find('molecule-done')!.hasAttribute('disabled')).toBe(true);
    page.fire('molecule-fold-all', 'onChange', { target: { value: 'cylinders' } });
    await page.until(() => !page.find('molecule-done')!.hasAttribute('disabled'));
    await drawn();
    page.fire('molecule-done', 'onClick');
    await page.until(() => (s().workspace.illustrations?.[0].parts[0] as MoleculePart | undefined)?.params.groups[0].foldLayer === 'cylinders', 'the change');
    const changed = s().workspace;
    expect(changed.provenance[changed.provenance.length - 1].summary).toBe('Changed molecule made-up');
    expect((changed.illustrations![0].parts[0] as MoleculePart).drawing.assetId).not.toBe((made.parts[0] as MoleculePart).drawing.assetId);
    expect(kinds(changed)).toEqual(['drawing', 'file', 'structure']);

    // undo takes the change back, then the molecule with all it stored; redo brings it back
    s().undo();
    await page.until(() => (s().workspace.illustrations?.[0].parts[0] as MoleculePart | undefined)?.params.groups[0].foldLayer === 'auto', 'the undo');
    expect(s().workspace.assets).toEqual(added.assets);
    s().undo();
    await page.until(() => s().workspace.layouts[0].panels.length === 0, 'the second undo');
    expect([s().workspace.illustrations ?? [], s().workspace.assets ?? []]).toEqual([[], []]);
    s().redo();
    await page.until(() => s().workspace.layouts[0].panels.length === 1, 'the redo');
    expect(s().workspace.illustrations).toEqual(added.illustrations);
    expect(s().workspace.assets).toEqual(added.assets);

    // the panel's properties have "Edit molecule…", which opens the same dialog
    if (!page.find('molecule-edit')) page.fire('composer-panel-properties', 'onClick');
    await page.until(() => page.find('molecule-edit'), 'the properties of the panel');
    expect(page.text('panel-properties')).toContain('Schematic a');
    page.fire('molecule-edit', 'onClick');
    await page.until(() => page.find('molecule-file-dialog')?.getAttribute('aria-label') === 'Edit molecule: made-up');
    page.fire('molecule-cancel', 'onClick');
    await page.until(() => !page.find('molecule-file-dialog'));
    expect(s().workspace.provenance[s().workspace.provenance.length - 1].summary).toBe('Added molecule made-up');

    // a structure file dropped on the figure opens the dialog with it, and the panel goes where it was dropped
    page.fire('composer-artboard', 'onDrop', {
      dataTransfer: { files: [new File([gzipSync(strToU8(BARREL_PDB))], 'barrel.pdb.gz')] },
      clientX: 400,
      clientY: 300,
      currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    });
    await page.until(() => page.find('molecule-file-dialog')?.getAttribute('aria-label') === 'Molecule from a structure file');
    await drawn();
    expect(page.text('molecule-file')).toContain('barrel.pdb.gz');
    expect(page.text('molecule-read')).toBe('1 chain · 204 residues · 1,020 atoms');
    page.fire('molecule-done', 'onClick');
    await page.until(() => s().workspace.layouts[0].panels.length === 2, 'the second panel');
    const both = s().workspace;
    expect(both.illustrations!.map((d) => d.name)).toEqual(['made-up', 'barrel']);
    expect(both.provenance[both.provenance.length - 1].summary).toBe('Added molecule barrel');
    expect(kinds(both)).toEqual(['drawing', 'drawing', 'file', 'file', 'structure', 'structure']);
    const second = both.layouts[0].panels[1];
    expect({ widthMm: second.widthMm, heightMm: second.heightMm }).toEqual(illustrationPanelSize(both.layouts[0], both.illustrations![1]));
    expect(second.xMm + second.widthMm).toBeLessThanOrEqual(both.layouts[0].widthMm + 1e-6);
  });
});

// ---- the panel in the project's store --------------------------------------------------------------------

describe('a molecule panel in the project', () => {
  let studio: StudioContextValue | null = null;
  let mounted: Root | null = null;
  const s = (): StudioContextValue => studio!;
  const user = (fn: () => void): Promise<void> =>
    act(async () => {
      fn();
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  async function mount(ws: SigCurveWorkspace): Promise<void> {
    const page = installStandInPage({ act: true });
    function Probe(): ReactNode {
      studio = useStudio();
      return null;
    }
    mounted = createRoot(page.container as never);
    await act(async () => mounted!.render(createElement(StudioProvider, { initialWorkspace: ws, children: createElement(Probe) })));
  }
  afterEach(async () => {
    if (mounted) await act(async () => mounted!.unmount());
    mounted = null;
    studio = null;
  });
  const scene = (ws: SigCurveWorkspace): string => JSON.stringify(buildLayoutScene(ws.layouts[0], ws));
  const shown = (ws: SigCurveWorkspace): string[] => ws.layouts[0].panels.map((p) => (p.content?.kind === 'illustration' ? p.content.illustrationId : ''));

  it('is duplicated with a drawing of its own, which shares what is stored', async () => {
    const ws = project();
    await mount(ws);
    await user(() => s().duplicatePanel('L', 'mol'));
    const after = s().workspace;
    expect(after.layouts[0].panels).toHaveLength(2);
    expect(after.illustrations!.map((d) => d.id)).toEqual(shown(after));
    expect(shown(after)[1]).not.toBe('ill');
    expect(after.illustrations![1].parts).toEqual(ws.illustrations![0].parts);
    expect(kinds(after)).toEqual(['drawing', 'file', 'structure']);
    // the copy is changed alone
    const copy = { illustrationId: shown(after)[1], partId: 'part-1' };
    await user(() => s().commitWorkspace((prev) => withMoleculeEdit(prev, copy, { params: { ...(prev.illustrations![1].parts[0] as MoleculePart).params, ions: false }, name: 'Copy', pictureOnly: false }).workspace, { action: 'edit_layout', summary: 'Changed molecule Copy' }));
    expect(s().workspace.illustrations![0]).toEqual(ws.illustrations![0]);
    expect(kinds(s().workspace)).toEqual(['drawing', 'drawing', 'file', 'structure']);
    // deleting the copy takes its drawing and its own picture, and leaves the first whole
    await user(() => s().removePanel('L', after.layouts[0].panels[1].id));
    expect(s().workspace.illustrations!.map((d) => d.id)).toEqual(['ill']);
    expect(kinds(s().workspace)).toEqual(['drawing', 'file', 'structure']);
    expect(scene(s().workspace)).toBe(scene(ws));
  });

  it('is deleted with its structure, file and picture, and undo and redo bring all of it back and take it away again', async () => {
    const ws = project();
    await mount(ws);
    await user(() => s().removePanel('L', 'mol'));
    expect(s().workspace.illustrations ?? []).toEqual([]);
    expect(s().workspace.assets ?? []).toEqual([]);
    await user(() => s().undo());
    expect(s().workspace.illustrations).toEqual(ws.illustrations);
    expect(s().workspace.assets).toEqual(ws.assets);
    expect(scene(s().workspace)).toBe(scene(ws));
    await user(() => s().redo());
    expect(s().workspace.assets ?? []).toEqual([]);
    await user(() => s().undo());
    expect(kinds(s().workspace)).toEqual(['drawing', 'file', 'structure']);
  });

  it('is made and changed in single steps that undo and redo keep whole', async () => {
    const empty = { ...project(), illustrations: undefined, assets: [] };
    empty.layouts = [{ ...empty.layouts[0], panels: [] }];
    const made = project();
    await mount(empty);
    // "Add panel": the drawing, its files and its panel together
    await user(() => s().commitWorkspace(() => ({ ...s().workspace, illustrations: made.illustrations, assets: made.assets, layouts: made.layouts }), { action: 'edit_layout', summary: 'Added molecule made-up' }));
    expect(scene(s().workspace)).toBe(scene(made));
    const turned = { ...(made.illustrations![0].parts[0] as MoleculePart).params, ions: false };
    await user(() => s().commitWorkspace((prev) => withMoleculeEdit(prev, AT, { params: turned, name: 'made-up', pictureOnly: false }).workspace, { action: 'edit_layout', summary: 'Changed molecule made-up' }));
    const changed = s().workspace;
    expect(scene(changed)).not.toBe(scene(made));
    await user(() => s().undo());
    expect(scene(s().workspace)).toBe(scene(made));
    expect(s().workspace.assets).toEqual(made.assets);
    await user(() => s().redo());
    expect(scene(s().workspace)).toBe(scene(changed));
    await user(() => s().undo());
    await user(() => s().undo());
    expect(s().workspace.illustrations ?? []).toEqual([]);
    expect(s().workspace.layouts[0].panels).toEqual([]);
    await user(() => s().redo());
    expect(scene(s().workspace)).toBe(scene(made));
  });
});
