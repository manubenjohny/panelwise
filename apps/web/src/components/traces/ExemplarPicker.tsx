/**
 * Exemplar picker for a trace graph: the sweeps shown, ranked by how close each is to their mean
 * over the time shown, closest first, with one click to show only that sweep.
 */
import { useMemo, useState } from 'react';
import { EXEMPLAR_NOTE, traceExemplarRanking, type PlotSpec, type TracePlotOptions, type TraceSet } from '@sigcurve/stat-core';
import { formatValue } from './traceControls';

const SHOWN = 8;

export function ExemplarPicker({
  plot,
  set,
  opts,
  setTrace,
}: {
  plot: PlotSpec;
  set: TraceSet;
  opts: TracePlotOptions;
  setTrace: (patch: Partial<TracePlotOptions>, summary?: string) => void;
}) {
  const [all, setAll] = useState(false);
  const start = plot.xAxis?.min ?? null;
  const end = plot.xAxis?.max ?? null;
  const ranking = useMemo(() => {
    try {
      return traceExemplarRanking(set, { channelId: opts.channelId, start, end });
    } catch {
      return null;
    }
  }, [set, opts.channelId, start, end]);
  const noun = set.modality === 'imaging' ? 'ROI' : 'sweep';
  if (!ranking || ranking.sweepCount < 2) {
    return <div className="tr-muted tr-pad">Needs at least two {noun}s.</div>;
  }
  const only = opts.sweepIds?.length ? new Set(opts.sweepIds) : null;
  const shownOne = only && ranking.ranked.some((r) => only.has(r.id)) ? ranking.ranked.find((r) => only.has(r.id)) : undefined;
  const rows = all ? ranking.ranked : ranking.ranked.slice(0, SHOWN);
  const best = ranking.ranked[0];
  const showOnly = (id: string, label: string) =>
    setTrace(
      {
        sweepIds: [id],
        // The graph draws a chosen sweep on its own in the mean modes; a heat map needs lines.
        ...(opts.display === 'heatmap' ? { display: 'overlay' as const } : {}),
      },
      `Showed only ${label}`,
    );
  return (
    <div data-testid="trace-exemplar" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {shownOne && (
        <div className="tr-muted tr-pad" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span>
            Showing only {shownOne.label}
            {shownOne.id === best?.id ? ' (closest to the mean)' : ''}
          </span>
          <button type="button" className="tr-link" data-testid="trace-exemplar-all" onClick={() => setTrace({ sweepIds: undefined }, `Showed all ${noun}s`)}>
            Show all
          </button>
        </div>
      )}
      <table className="tr-exemplar-table" style={{ width: '100%', fontSize: 11.5, borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ color: 'var(--mute)', textAlign: 'left' }}>
            <th style={{ fontWeight: 500, padding: '2px 4px' }}>{noun === 'ROI' ? 'ROI' : 'Sweep'}</th>
            <th style={{ fontWeight: 500, padding: '2px 4px', textAlign: 'right' }}>RMS from mean{ranking.unit ? ` (${ranking.unit})` : ''}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const shown = only?.has(r.id) ?? false;
            return (
              <tr key={r.id} data-testid={`trace-exemplar-row-${i + 1}`} data-sweep={r.id} style={{ background: shown ? 'var(--accent-soft, rgba(0,0,0,0.05))' : undefined }}>
                <td style={{ padding: '2px 4px' }}>
                  {r.label}
                  {i === 0 && Number.isFinite(r.rms) && (
                    <span data-testid="trace-exemplar-closest" style={{ marginLeft: 6, fontSize: 10, color: 'var(--accent, #2a6fdb)' }}>
                      closest
                    </span>
                  )}
                </td>
                <td className="sc-mono" style={{ padding: '2px 4px', textAlign: 'right' }}>
                  {Number.isFinite(r.rms) ? formatValue(r.rms, 3) : '–'}
                </td>
                <td style={{ padding: '2px 4px', textAlign: 'right' }}>
                  <button
                    type="button"
                    className="tr-link"
                    data-testid={i === 0 ? 'trace-exemplar-show' : `trace-exemplar-show-${i + 1}`}
                    disabled={shown || !Number.isFinite(r.rms)}
                    title={`Show only ${r.label} on this graph (the recording is not changed)`}
                    onClick={() => showOnly(r.id, r.label)}
                  >
                    {shown ? 'Shown' : 'Show only'}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {ranking.ranked.length > SHOWN && (
        <button type="button" className="tr-link" style={{ alignSelf: 'flex-start' }} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `All ${ranking.ranked.length} ${noun}s`}
        </button>
      )}
      <div className="tr-muted tr-pad" data-testid="trace-exemplar-note">
        {EXEMPLAR_NOTE}
      </div>
    </div>
  );
}
