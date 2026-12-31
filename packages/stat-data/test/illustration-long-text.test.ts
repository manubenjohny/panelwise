/**
 * A drawing with a text that is longer than a project holds, opened again: the text is cut to what can be kept
 * and the part stays, in both kinds of project file. An older build could save such a text; the editor no
 * longer takes one.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addPtm,
  addState,
  changeDrawnPart,
  createEmptyWorkspace,
  defaultPart,
  editInState,
  findIllustration,
  illustrationInState,
  scaleIllustration,
  sitInMembrane,
  withProteinKind,
  type Illustration,
  type IllustrationPart,
  type PartTool,
  type ProteinPart,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { describeWorkspaceRepairs, packWorkspaceAsync, safeDeserializeWorkspaceWithRepair, safeReadProjectBytes, serializeWorkspace, type WorkspaceRepair } from '../src/index.js';

const ID = 'scheme';
const empty = (): SigCurveWorkspace => addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: ID, name: 'Scheme', widthMm: 100, heightMm: 70 });
const add = (ws: SigCurveWorkspace, tool: PartTool, at: [number, number], to?: [number, number]) => addDrawnPart(ws, ID, defaultPart(tool, at, to));
const x = (n: number): string => 'x'.repeat(n);
const drawing = (ws: SigCurveWorkspace): Illustration => findIllustration(ws, ID)!;
/** A project in which a part was given settings without asking the editor, as a file of an older build may hold them. */
const withParams = (ws: SigCurveWorkspace, partId: string, params: Record<string, unknown>): SigCurveWorkspace => ({
  ...ws,
  illustrations: ws.illustrations!.map((d) => ({ ...d, parts: d.parts.map((p) => (p.id === partId ? ({ ...p, params: { ...p.params, ...params } } as IllustrationPart) : p)) })),
});

/** The project as each kind of file gives it back: the text file and the package. */
async function reopened(ws: SigCurveWorkspace): Promise<{ how: string; data: SigCurveWorkspace; repairs: WorkspaceRepair[] }[]> {
  const text = safeDeserializeWorkspaceWithRepair(serializeWorkspace(ws));
  const packed = safeReadProjectBytes(await packWorkspaceAsync(ws));
  if (!text.success) throw text.error;
  if (!packed.success) throw packed.error;
  expect(packed.format).toBe('package');
  return [
    { how: 'text', data: text.data, repairs: text.repairs },
    { how: 'package', data: packed.data, repairs: packed.repairs },
  ];
}

describe('a drawing with a text that is too long, opened again', () => {
  it('keeps a label of 2,001 characters, with its first 2,000', async () => {
    const made = add(empty(), 'label', [40, 20]);
    const saved = withParams(made.workspace, made.partId, { text: 'a' + x(2000) });
    for (const { how, data, repairs } of await reopened(saved)) {
      const parts = drawing(data).parts;
      expect(parts, how).toHaveLength(1);
      expect((parts[0]!.params as { text: string }).text, how).toBe('a' + x(1999));
      expect(repairs, how).toHaveLength(1);
      expect(repairs[0]!.note, how).toBe(
        'The text of Scheme › Label had 2,001 characters, and at most 2,000 can be kept. Its first 2,000 characters are kept. The file itself still holds all of it until this project is saved over it.',
      );
      expect(describeWorkspaceRepairs(repairs), how).toContain('Its first 2,000 characters are kept.');
      // what is saved from here opens without a repair
      for (const again of await reopened(data)) expect(again.repairs, how).toEqual([]);
    }
  });

  it('opens a label of 1,999 and of 2,000 characters as it is', async () => {
    const made = add(empty(), 'label', [40, 20]);
    for (const n of [1999, 2000]) {
      const saved = changeDrawnPart(made.workspace, ID, made.partId, { params: { text: x(n) } });
      for (const { how, data, repairs } of await reopened(saved)) {
        expect(repairs, `${how} ${n}`).toEqual([]);
        expect((drawing(data).parts[0]!.params as { text: string }).text, `${how} ${n}`).toHaveLength(n);
      }
    }
  });

  it('keeps the name beside an ion: 199 and 200 characters as they are, 201 with the first 200', async () => {
    const made = add(empty(), 'ion', [40, 20]);
    for (const n of [199, 200, 201]) {
      const saved = withParams(made.workspace, made.partId, { label: x(n) });
      for (const { how, data, repairs } of await reopened(saved)) {
        expect((drawing(data).parts[0]!.params as { label?: string }).label, `${how} ${n}`).toHaveLength(Math.min(n, 200));
        expect(repairs.map((r) => r.note), `${how} ${n}`).toEqual(
          n > 200 ? ['The name beside the ion of Scheme › Ion had 201 characters, and at most 200 can be kept. Its first 200 characters are kept. The file itself still holds all of it until this project is saved over it.'] : [],
        );
      }
    }
  });

  it('keeps the text one state holds for a label, and the site and letters of a modification', async () => {
    const label = add(empty(), 'label', [40, 20]);
    const state = addState(label.workspace, ID);
    const own = editInState(state.workspace, ID, state.stateId, (w) => changeDrawnPart(w, ID, label.partId, { params: { text: 'Open' } }), { own: true });
    const first = defaultPart('protein', [60, 40]) as ProteinPart;
    const host = addDrawnPart(own, ID, withProteinKind({ ...first, name: first.name ?? '' }, 'receptor'));
    const mark = addPtm(host.workspace, ID, host.partId, 'phosphate');
    const long: SigCurveWorkspace = {
      ...withParams(mark.workspace, mark.partId, { site: 'S' + x(40), text: x(13) }),
    };
    const saved: SigCurveWorkspace = {
      ...long,
      illustrations: long.illustrations!.map((d) => ({ ...d, states: d.states!.map((s) => ({ ...s, overrides: s.overrides.map((o) => (o.partId === label.partId ? { ...o, params: { text: 'b' + x(2000) } } : o)) })) })),
    };
    for (const { how, data, repairs } of await reopened(saved)) {
      const d = drawing(data);
      expect(d.parts, how).toHaveLength(3);
      // the label of the drawing itself is as it was; in the state it has the first 2,000 characters of its text there
      expect((d.parts.find((p) => p.id === label.partId)!.params as { text: string }).text, how).toBe('Label');
      const shown = illustrationInState(data, d, state.stateId).parts.find((p) => p.id === label.partId)!;
      expect((shown.params as { text: string }).text, how).toBe('b' + x(1999));
      expect(d.parts.find((p) => p.id === mark.partId)!.params, how).toMatchObject({ site: 'S' + x(39), text: x(12) });
      expect(repairs.map((r) => r.note).sort(), how).toEqual(
        [
          'The letters of the mark of Scheme › Phosphate had 13 characters, and at most 12 can be kept. Its first 12 characters are kept. The file itself still holds all of it until this project is saved over it.',
          'The name of the site of Scheme › Phosphate had 41 characters, and at most 40 can be kept. Its first 40 characters are kept. The file itself still holds all of it until this project is saved over it.',
          'The text of Scheme › Label in State 2 had 2,001 characters, and at most 2,000 can be kept. Its first 2,000 characters are kept. The file itself still holds all of it until this project is saved over it.',
        ].sort(),
      );
    }
  });

  it('opens without a repair what the editor keeps: a seated protein made taller and a drawing at its smallest scale', async () => {
    const membrane = add(empty(), 'membrane', [10, 35], [90, 35]);
    const first = defaultPart('protein', [40, 20]) as ProteinPart;
    const host = addDrawnPart(membrane.workspace, ID, withProteinKind({ ...first, name: first.name ?? '' }, 'pump'));
    const seated = sitInMembrane(host.workspace, ID, host.partId, membrane.partId);
    const tall = changeDrawnPart(seated, ID, host.partId, { params: { heightMm: 30 } });
    const marker = add(tall, 'marker', [70, 55]);
    expect(() => scaleIllustration(marker.workspace, ID, 0.011)).toThrow('The smallest scale for this drawing is');
    const small = scaleIllustration(marker.workspace, ID, 0.05);
    for (const ws of [tall, small]) {
      for (const { how, data, repairs } of await reopened(ws)) {
        expect(repairs, how).toEqual([]);
        expect(drawing(data), how).toEqual(drawing(ws));
      }
    }
  });
});
