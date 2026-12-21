/** Imports requested FCS files: each becomes a set of events in the project and a density plot. */
import { useEffect, useRef } from 'react';
import { createCytometryPlotSpec, describeCytometryEvents, type CytometrySet, type PlotSpec } from '@sigcurve/stat-core';
import { readFcsCytometrySet } from '@sigcurve/stat-data';
import { useCytometryImportRequest } from '../../store/cytometryUi';
import { useStudio } from '../../store/workspaceStore';

type Studio = ReturnType<typeof useStudio>;

export async function importCytometryFiles(files: readonly File[], s: Studio): Promise<void> {
  const sets: CytometrySet[] = [];
  const plots: PlotSpec[] = [];
  const notes: string[] = [];
  const failures: string[] = [];
  for (const f of files) {
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const { set, warnings } = readFcsCytometrySet(bytes, f.name);
      if (set.keptEvents === 0) throw new Error('the file holds no events');
      sets.push(set);
      plots.push(createCytometryPlotSpec(set, { name: set.name }));
      notes.push(`"${f.name}": ${describeCytometryEvents(set)}.${warnings.length ? ` ${warnings.join(' ')}` : ''}`);
    } catch (err) {
      failures.push(`Could not open "${f.name}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (sets.length > 0) {
    s.commitWorkspace(
      (prev) => ({ ...prev, cytometrySets: [...(prev.cytometrySets ?? []), ...sets], plots: [...prev.plots, ...plots] }),
      {
        action: 'import_cytometry',
        targetId: plots[0]!.id,
        summary: sets.length === 1 ? `Imported flow cytometry file "${sets[0]!.fileName}"` : `Imported ${sets.length} flow cytometry files`,
      },
      [...sets.map((x) => x.id), ...plots.map((p) => p.id)],
    );
    s.setSelection('graphs', plots[0]!.id);
  }
  const message = [...(sets.length ? [`Opened ${notes.join(' ')}`] : []), ...failures].join(' ');
  if (message) s.notify(message);
}

export function CytometryImportHost() {
  const req = useCytometryImportRequest();
  const s = useStudio();
  const sRef = useRef(s);
  sRef.current = s;
  const handled = useRef(0);
  useEffect(() => {
    if (req.nonce === 0 || req.nonce === handled.current) return;
    handled.current = req.nonce;
    void importCytometryFiles(req.files, sRef.current);
  }, [req]);
  return null;
}
