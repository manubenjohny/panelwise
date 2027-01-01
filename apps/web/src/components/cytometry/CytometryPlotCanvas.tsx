/**
 * Center view of a flow cytometry graph: the graph at its physical size, scaled to fit, with
 * tools to draw gates on it (rectangle, polygon, quadrants, interval). Gates are stored in
 * data units; the inspector edits them numerically.
 */
import { usePlotAsShown } from '../../store/plotAsShown';
import '../../styles/traces.css';
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import {
  buildCytometryPlotScene,
  cytometryPlotGeometry,
  type CytometryGate,
  type CytometryGateKind,
  type CytometryPlotGeometry,
  type PlotSpec,
} from '@sigcurve/stat-core';
import { useStudio } from '../../store/workspaceStore';
import { SceneSvg } from '../traces/traceControls';

const PX_PER_MM = 96 / 25.4;

type Tool = 'none' | CytometryGateKind;

const TOOL_LABEL: Record<CytometryGateKind, string> = {
  rectangle: 'Rectangle',
  polygon: 'Polygon',
  quadrant: 'Quadrants',
  interval: 'Interval',
};

const TOOL_HINT: Record<Tool, string> = {
  none: 'Draw a gate on the graph, or add one with exact values in the inspector.',
  rectangle: 'Drag across the events to gate.',
  polygon: 'Click each corner; double-click, or click the first corner, to close. Esc cancels.',
  quadrant: 'Click where the quadrant lines cross.',
  interval: 'Drag along the x axis.',
};

/** mm on the graph → data units of its channels. */
function toData(g: CytometryPlotGeometry, mm: [number, number]): [number, number] {
  const { box, x, y } = g;
  const fx = (mm[0] - box.x) / box.width;
  const tx = x.range.lo + fx * (x.range.hi - x.range.lo);
  const fy = (box.y + box.height - mm[1]) / box.height;
  const ty = y ? y.range.lo + fy * (y.range.hi - y.range.lo) : 0;
  return [x.tr.inv(tx), y ? y.tr.inv(ty) : 0];
}

function round(v: number): number {
  return Number(v.toPrecision(4));
}

export function CytometryPlotCanvas({ plot }: { plot: PlotSpec }) {
  const s = useStudio();
  const set = s.workspace.cytometrySets?.find((c) => c.id === plot.sourceId);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ width: 800, height: 600 });
  const [tool, setTool] = useState<Tool>('none');
  const [points, setPoints] = useState<Array<[number, number]>>([]);
  const [drag, setDrag] = useState<{ start: [number, number]; cur: [number, number] } | null>(null);
  const [hover, setHover] = useState<[number, number] | null>(null);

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPoints([]);
        setDrag(null);
        setTool('none');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const mode = plot.cytometry?.mode ?? 'density';
  useEffect(() => {
    if (mode === 'histogram' && tool !== 'none' && tool !== 'interval') setTool('interval');
  }, [mode, tool]);

  const scale = Math.max(
    0.25,
    Math.min(6, (box.width - 64) / (plot.widthMm * PX_PER_MM), (box.height - 110) / (plot.heightMm * PX_PER_MM)),
  );
  // in the font and the text size of the figure that shows it
  const shown = usePlotAsShown(plot);
  const doc = useMemo(() => (set ? buildCytometryPlotScene({ set, spec: shown }) : null), [set, shown]);
  const geom = useMemo(() => (set ? cytometryPlotGeometry({ set, spec: shown }) : null), [set, shown]);

  const addGate = (kind: CytometryGateKind, pts: Array<[number, number]>) => {
    const gates = plot.cytometry?.gates ?? [];
    const n = gates.filter((g) => g.kind !== 'quadrant').length + 1;
    const gate: CytometryGate = {
      id: `gate-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`,
      name: kind === 'quadrant' ? 'Quadrants' : `Gate ${n}`,
      kind,
      points: pts.map(([a, b]) => [round(a), round(b)] as [number, number]),
    };
    s.updatePlot(plot.id, (p) => ({ ...p, cytometry: { ...(p.cytometry ?? {}), gates: [...(p.cytometry?.gates ?? []), gate] } }), `Added gate "${gate.name}"`);
    setTool('none');
    setPoints([]);
    setDrag(null);
  };

  const mmAt = (e: ReactMouseEvent<SVGSVGElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * plot.widthMm, ((e.clientY - r.top) / r.height) * plot.heightMm];
  };
  const inBox = (mm: [number, number]) =>
    Boolean(geom) && mm[0] >= geom!.box.x && mm[0] <= geom!.box.x + geom!.box.width && mm[1] >= geom!.box.y && mm[1] <= geom!.box.y + geom!.box.height;
  const clampToBox = (mm: [number, number]): [number, number] =>
    geom
      ? [Math.min(geom.box.x + geom.box.width, Math.max(geom.box.x, mm[0])), Math.min(geom.box.y + geom.box.height, Math.max(geom.box.y, mm[1]))]
      : mm;

  const onDown = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (!geom || tool === 'none') return;
    const mm = mmAt(e);
    if (!inBox(mm)) return;
    if (tool === 'rectangle' || tool === 'interval') setDrag({ start: mm, cur: mm });
  };
  const onMove = (e: ReactMouseEvent<SVGSVGElement>) => {
    const mm = clampToBox(mmAt(e));
    setHover(mm);
    if (drag) setDrag({ ...drag, cur: mm });
  };
  const onUp = () => {
    if (!geom || !drag) return;
    const { start, cur } = drag;
    setDrag(null);
    if (Math.abs(cur[0] - start[0]) < 0.8 && (tool === 'interval' || Math.abs(cur[1] - start[1]) < 0.8)) return;
    const a = toData(geom, start);
    const b = toData(geom, cur);
    if (tool === 'interval' || geom.mode === 'histogram') addGate('interval', [[Math.min(a[0], b[0]), Math.max(a[0], b[0])]]);
    else addGate('rectangle', [a, b]);
  };
  const onClick = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (!geom) return;
    const mm = mmAt(e);
    if (!inBox(mm)) return;
    if (tool === 'quadrant') {
      addGate('quadrant', [toData(geom, mm)]);
      return;
    }
    if (tool === 'polygon') {
      const first = points[0];
      if (first && points.length >= 3 && Math.hypot(mm[0] - first[0], mm[1] - first[1]) < 1.5) {
        addGate('polygon', points.map((p) => toData(geom, p)));
        return;
      }
      setPoints([...points, mm]);
    }
  };
  const onDouble = () => {
    if (!geom || tool !== 'polygon') return;
    // The double-click's own clicks added a corner twice: drop the repeat.
    const pts = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1]) > 0.3);
    if (pts.length >= 3) addGate('polygon', pts.map((p) => toData(geom, p)));
  };

  const tools: CytometryGateKind[] = mode === 'histogram' ? ['interval'] : ['rectangle', 'polygon', 'quadrant', 'interval'];
  const lw = 0.35;

  return (
    <div className="tr-canvas" ref={wrapRef} data-testid="cytometry-plot-canvas">
      {!set ? (
        <div className="tr-muted tr-canvas-msg">The flow cytometry events of this graph were removed. Choose other events in the inspector.</div>
      ) : (
        doc && (
          <>
            <div className="sc-row" style={{ gap: 6, marginBottom: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
              <span style={{ fontSize: 12, color: 'var(--mute)' }}>Draw a gate:</span>
              {tools.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`sc-btn sc-btn-sm ${tool === t ? 'sc-btn-primary' : ''}`}
                  aria-pressed={tool === t}
                  data-testid={`cytometry-draw-${t}`}
                  onClick={() => {
                    setPoints([]);
                    setDrag(null);
                    setTool(tool === t ? 'none' : t);
                  }}
                >
                  {TOOL_LABEL[t]}
                </button>
              ))}
            </div>
            <div
              className="tr-paper"
              style={{ position: 'relative', width: plot.widthMm * PX_PER_MM * scale, height: plot.heightMm * PX_PER_MM * scale }}
            >
              <SceneSvg doc={doc} className="tr-paper-scene" testId="cytometry-plot-scene" />
              <svg
                data-testid="cytometry-draw-layer"
                viewBox={`0 0 ${plot.widthMm} ${plot.heightMm}`}
                preserveAspectRatio="none"
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: tool === 'none' ? 'default' : 'crosshair', pointerEvents: tool === 'none' ? 'none' : 'auto' }}
                onMouseDown={onDown}
                onMouseMove={onMove}
                onMouseUp={onUp}
                onMouseLeave={() => setHover(null)}
                onClick={onClick}
                onDoubleClick={onDouble}
              >
                {drag && geom && (tool === 'interval' || geom.mode === 'histogram' ? (
                  <line x1={drag.start[0]} x2={drag.cur[0]} y1={drag.start[1]} y2={drag.start[1]} stroke="#2563eb" strokeWidth={lw} strokeDasharray="1 0.6" />
                ) : (
                  <rect
                    x={Math.min(drag.start[0], drag.cur[0])}
                    y={Math.min(drag.start[1], drag.cur[1])}
                    width={Math.abs(drag.cur[0] - drag.start[0])}
                    height={Math.abs(drag.cur[1] - drag.start[1])}
                    fill="rgba(37,99,235,0.08)"
                    stroke="#2563eb"
                    strokeWidth={lw}
                    strokeDasharray="1 0.6"
                  />
                ))}
                {tool === 'polygon' && points.length > 0 && (
                  <polyline
                    points={[...points, ...(hover ? [hover] : [])].map((p) => p.join(',')).join(' ')}
                    fill="rgba(37,99,235,0.08)"
                    stroke="#2563eb"
                    strokeWidth={lw}
                    strokeDasharray="1 0.6"
                  />
                )}
                {tool === 'quadrant' && hover && geom && (
                  <g stroke="#2563eb" strokeWidth={lw} strokeDasharray="1 0.6">
                    <line x1={hover[0]} x2={hover[0]} y1={geom.box.y} y2={geom.box.y + geom.box.height} />
                    <line x1={geom.box.x} x2={geom.box.x + geom.box.width} y1={hover[1]} y2={hover[1]} />
                  </g>
                )}
              </svg>
            </div>
            <div className="tr-canvas-foot" data-testid="cytometry-canvas-hint">
              {TOOL_HINT[tool]} · {plot.widthMm} × {plot.heightMm} mm · shown at {Math.round(scale * 100)}%
            </div>
          </>
        )
      )}
    </div>
  );
}
