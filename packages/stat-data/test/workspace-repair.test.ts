import { describe, expect, it } from 'vitest';
import { createDefaultLayoutSpec, createEmptyWorkspace, createDefaultPlotSpec, type SigCurveWorkspace } from '@sigcurve/stat-core';
import {
  createDoseResponseWorkspace,
  describeWorkspacePath,
  describeWorkspaceRepairs,
  safeDeserializeWorkspace,
  safeDeserializeWorkspaceWithRepair,
  safeParseWorkspaceWithRepair,
  safeReadProjectBytes,
} from '../src/index.js';

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';

/** A project with data, a graph and a picture panel whose scale bar is given. */
function project(scaleBar: Record<string, unknown>): Record<string, unknown> {
  const base = createDoseResponseWorkspace();
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 183, heightMm: 120 });
  layout.panels = [
    { id: 'g', plotId: base.plots[0]!.id, xMm: 4, yMm: 4, widthMm: 80, heightMm: 60 },
    { id: 'img', plotId: '', xMm: 90, yMm: 4, widthMm: 40, heightMm: 30, content: { kind: 'image', assetId: 'a-img', fit: 'cover', scaleBar } as never },
  ];
  const ws: SigCurveWorkspace = {
    ...base,
    layouts: [layout],
    assets: [{ id: 'a-img', name: 'blot.png', mimeType: 'image/png', widthPx: 2, heightPx: 1, data: PNG_B64 }],
  };
  return JSON.parse(JSON.stringify(ws)) as Record<string, unknown>;
}

describe('a picture scale bar that is not set up yet', () => {
  it('opens: switching a bar on, or off again, before typing its sizes stores 0 for "not set"', () => {
    for (const visible of [false, true]) {
      const parsed = safeDeserializeWorkspace(JSON.stringify(project({ visible, umPerPixel: 0, lengthUm: 0 })));
      expect(parsed.success).toBe(true);
    }
  });
});

/** The dose-response project with a second table beside the first. */
function twoTables(): SigCurveWorkspace {
  const ws = createDoseResponseWorkspace();
  return { ...ws, tables: [...ws.tables, { ...ws.tables[0]!, id: 'tbl-second', name: 'Second run' }] };
}

describe('opening a project whose parts do not hold together', () => {
  it('opens a sound project as it is, with nothing to report', () => {
    const ws = JSON.parse(JSON.stringify(twoTables()));
    const out = safeParseWorkspaceWithRepair(ws);
    expect(out.success && out.repairs).toEqual([]);
    expect(out.success && out.data.plots[0]!.analysisIds).toEqual(ws.plots[0].analysisIds);
  });

  it('takes a fit that reads another table off the graph it is linked to, and says so', () => {
    const ws = twoTables();
    const fit = ws.analyses[0]!;
    const plot = ws.plots[0]!;
    expect(plot.analysisIds).toContain(fit.id);
    const raw = JSON.parse(JSON.stringify({ ...ws, analyses: [{ ...fit, sourceId: 'tbl-second' }] }));

    const out = safeParseWorkspaceWithRepair(raw);
    expect(out.success).toBe(true);
    if (!out.success) return;
    expect(out.data.plots[0]!.analysisIds).toEqual([]);
    expect(out.data.plots[0]!.ownAnalyses).toBe(true);
    expect(out.data.analyses[0]!.sourceId).toBe('tbl-second');
    expect(describeWorkspaceRepairs(out.repairs)).toBe(
      `Graph "${plot.name}" no longer draws "${fit.name}", because that analysis reads other data than the graph shows.`,
    );
  });

  it('gives a transform that shares a table\'s id one of its own, and keeps the calculations reading the transform', () => {
    const ws = twoTables();
    const shared = ws.tables[0]!.id;
    const raw = JSON.parse(
      JSON.stringify({ ...ws, transforms: [{ id: shared, name: 'Log of second run', sourceId: 'tbl-second', steps: [], enabled: true }] }),
    );

    const out = safeParseWorkspaceWithRepair(raw);
    expect(out.success).toBe(true);
    if (!out.success) return;
    const own = `${shared}-transform`;
    expect(out.data.tables.map((t) => t.id)).toEqual([shared, 'tbl-second']);
    expect(out.data.transforms.map((t) => [t.id, t.sourceId])).toEqual([[own, 'tbl-second']]);
    expect(out.data.analyses[0]!.sourceId).toBe(own);
    expect(out.data.plots[0]!.sourceId).toBe(own);
    // Graph and fit still read the same thing, so the link between them stays.
    expect(out.data.plots[0]!.analysisIds).toEqual(ws.plots[0]!.analysisIds);
    const said = describeWorkspaceRepairs(out.repairs);
    expect(said).toContain(`Table "${ws.tables[0]!.name}" and transform "Log of second run" had the same internal id.`);
    expect(said).toContain('Please check them.');
    // Opening what was repaired changes nothing more.
    const again = safeParseWorkspaceWithRepair(JSON.parse(JSON.stringify(out.data)));
    expect(again.success && again.repairs).toEqual([]);
  });

  it('says both kinds of repair, the reset settings first', () => {
    const said = describeWorkspaceRepairs([
      { where: 'Figure 1 › panel 2 › scale bar', problem: 'x', path: ['layouts', 0] },
      { where: 'graph "G"', problem: 'y', path: ['plots', 0, 'analysisIds'], note: 'Graph "G" no longer draws "Fit".' },
    ]);
    expect(said).toBe('One setting this version could not read was reset so the rest opens: Figure 1 › panel 2 › scale bar. Graph "G" no longer draws "Fit".');
  });
});

describe('opening a project that fails a check', () => {
  it('resets only the setting that cannot be read, keeps the rest, and says where it was', () => {
    // A negative calibration still fails the check: the scale bar goes, the figure stays.
    const raw = project({ visible: true, umPerPixel: -1, lengthUm: 50 });
    expect(safeDeserializeWorkspace(JSON.stringify(raw)).success).toBe(false);
    const r = safeDeserializeWorkspaceWithRepair(JSON.stringify(raw));
    expect(r.success).toBe(true);
    if (!r.success) return;
    const panels = r.data.layouts[0]!.panels;
    expect(panels.map((p) => p.id)).toEqual(['g', 'img']);
    const img = panels[1]!.content as { kind: string; scaleBar?: unknown; assetId: string };
    expect(img.kind).toBe('image');
    expect(img.assetId).toBe('a-img');
    expect(img.scaleBar).toBeUndefined();
    expect(r.data.tables).toHaveLength(1);
    expect(r.data.plots).toHaveLength(1);
    expect(r.data.assets?.[0]?.data).toBe(PNG_B64);
    // The calibration went first, then the bar it belonged to: said once, as the bar.
    expect(r.repairs.map((x) => x.where)).toEqual(['Figure 1 › panel 2 › scale bar']);
    expect(describeWorkspaceRepairs(r.repairs)).toBe('One setting this version could not read was reset so the rest opens: Figure 1 › panel 2 › scale bar.');
  });

  it('takes out a whole item only when nothing smaller will do, naming it', () => {
    const raw = project({ visible: false, umPerPixel: 0, lengthUm: 0 });
    const extra = { ...createDefaultPlotSpec({ id: 'p2', name: 'Broken graph', sourceId: 'tbl-x', kind: 'column' }), kind: 'not-a-kind' };
    (raw.plots as unknown[]).push(extra);
    const r = safeParseWorkspaceWithRepair(raw);
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.plots.map((p) => p.name)).not.toContain('Broken graph');
    expect(r.data.plots).toHaveLength(1);
    expect(r.repairs.at(-1)?.where).toBe('Broken graph');
    // The input itself is never changed.
    expect((raw.plots as { name: string }[]).map((p) => p.name)).toContain('Broken graph');
  });

  it('opens a project with a long change log as a short one: a run of look-only edits is one line', () => {
    const raw = project({ visible: false, umPerPixel: 0, lengthUm: 0 });
    const plotId = (raw.plots as { id: string }[])[0]!.id;
    const t0 = Date.parse('2030-01-05T10:00:00.000Z');
    const before = (raw.provenance as unknown[]).length;
    for (let i = 0; i < 500; i++) {
      (raw.provenance as unknown[]).push({ id: `prov-drag-${i}`, timestamp: new Date(t0 + i * 25).toISOString(), actor: 'user', action: 'edit_plot', targetId: plotId, summary: `Set Group A color to #0000${String(i % 100).padStart(2, '0')}` });
    }
    (raw.provenance as unknown[]).push({ id: 'prov-data', timestamp: new Date(t0 + 60_000).toISOString(), actor: 'user', action: 'edit_table', targetId: 'tbl', summary: 'Changed a value' });
    const r = safeParseWorkspaceWithRepair(raw);
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.repairs).toEqual([]);
    expect(r.data.provenance).toHaveLength(before + 2);
    const run = r.data.provenance[before]!;
    expect(run.id).toBe('prov-drag-0');
    expect(run.summary).toBe('Set Group A color to #000099');
    expect(run.details).toMatchObject({ changes: 500, since: new Date(t0).toISOString() });
    expect(r.data.provenance.at(-1)?.action).toBe('edit_table');
    // Written and read again it stays as it is, and a version without this reads it too.
    const again = safeDeserializeWorkspaceWithRepair(JSON.stringify(r.data));
    expect(again.success && again.data.provenance).toEqual(r.data.provenance);
    expect(safeDeserializeWorkspace(JSON.stringify(r.data)).success).toBe(true);
    // The input itself is never changed.
    expect((raw.provenance as unknown[]).length).toBe(before + 501);
  });

  it('gives up, rather than guess, when the project itself is not a project', () => {
    expect(safeDeserializeWorkspaceWithRepair('{"tables": 3}').success).toBe(false);
    expect(safeDeserializeWorkspaceWithRepair('not json').success).toBe(false);
    expect(safeParseWorkspaceWithRepair([]).success).toBe(false);
  });

  it('repairs project files opened with File ▸ Open and lists what was reset', () => {
    const raw = project({ visible: true, umPerPixel: -2, lengthUm: 10 });
    const r = safeReadProjectBytes(new TextEncoder().encode(JSON.stringify(raw)));
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.repairs.length).toBeGreaterThan(0);
    expect(r.data.layouts[0]!.panels).toHaveLength(2);
    const ok = safeReadProjectBytes(new TextEncoder().encode(JSON.stringify(createEmptyWorkspace({ id: 'w', name: 'Fine' }))));
    expect(ok.success && ok.repairs).toEqual([]);
  });

  it('describes places in words', () => {
    const raw = project({ visible: false, umPerPixel: 0, lengthUm: 0 });
    expect(describeWorkspacePath(raw, ['layouts', 0, 'panels', 1, 'content', 'scaleBar'])).toBe('Figure 1 › panel 2 › scale bar');
    expect(describeWorkspacePath(raw, ['tables', 0])).toBe((raw.tables as { name: string }[])[0]!.name);
  });
});
