/** Center view of a trace graph: the figure at its physical size, scaled to fit the pane. */
import '../../styles/traces.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildTracePlotScene, type PlotSpec } from '@sigcurve/stat-core';
import { useStudio } from '../../store/workspaceStore';
import { usePlotAsShown } from '../../store/plotAsShown';
import { SceneSvg } from './traceControls';

const PX_PER_MM = 96 / 25.4;

export function TracePlotCanvas({ plot }: { plot: PlotSpec }) {
  const s = useStudio();
  const set = s.workspace.traceSets?.find((t) => t.id === plot.sourceId);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ width: 800, height: 600 });
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) setBox({ width: r.width, height: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = Math.max(
    0.25,
    Math.min(5, (box.width - 64) / (plot.widthMm * PX_PER_MM), (box.height - 64) / (plot.heightMm * PX_PER_MM)),
  );
  const binsPerMm = Math.min(20, Math.max(4, Math.round(2 * PX_PER_MM * scale)));
  // in the font and the text size of the figure that shows it
  const shown = usePlotAsShown(plot);
  const doc = useMemo(() => (set ? buildTracePlotScene({ set, spec: shown, binsPerMm }) : null), [set, shown, binsPerMm]);

  return (
    <div className="tr-canvas" ref={wrapRef} data-testid="trace-plot-canvas">
      {!set ? (
        <div className="tr-muted tr-canvas-msg">The recording for this graph was removed. Choose another one in the inspector.</div>
      ) : (
        doc && (
          <>
            <div
              className="tr-paper"
              style={{ width: plot.widthMm * PX_PER_MM * scale, height: plot.heightMm * PX_PER_MM * scale }}
            >
              <SceneSvg doc={doc} className="tr-paper-scene" />
            </div>
            <div className="tr-canvas-foot">
              {plot.widthMm} × {plot.heightMm} mm · shown at {Math.round(scale * 100)}%
            </div>
          </>
        )
      )}
    </div>
  );
}
