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
