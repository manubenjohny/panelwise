/** Ordered, non-destructive processing chain of a recording: each step can be edited, disabled, moved or removed. */
import { useState } from 'react';
import {
  TRACE_TIME_UNIT_LABEL,
  describeTraceStep,
  effectiveMeasureSettings,
  newTraceId,
  traceSampleRateHz,
  traceSetDuration,
  type TraceProcessingStep,
  type TraceSet,
} from '@sigcurve/stat-core';
import { Choice, Field, NumField } from './traceControls';

type StepKind = TraceProcessingStep['kind'];

const ADDABLE: ReadonlyArray<{ value: StepKind; label: string }> = [
  { value: 'crop', label: 'Crop' },
  { value: 'baseline', label: 'Baseline subtraction' },
  { value: 'lowpass', label: 'Low-pass filter' },
  { value: 'highpass', label: 'High-pass filter' },
  { value: 'notch', label: 'Notch filter (mains)' },
  { value: 'neuropil', label: 'Neuropil subtraction' },
  { value: 'dff', label: 'ΔF/F₀' },
  { value: 'average', label: 'Average sweeps' },
  { value: 'decimate', label: 'Decimate (display only)' },
];

const STEP_TITLE: Record<StepKind, string> = {
  crop: 'Crop',
  select_sweeps: 'Sweeps',
  baseline: 'Baseline subtraction',
  neuropil: 'Neuropil subtraction',
  lowpass: 'Low-pass filter',
  highpass: 'High-pass filter',
  notch: 'Notch filter',
  dff: 'ΔF/F₀',
  average: 'Average',
  decimate: 'Decimate (display only)',
};

function niceCutoff(hz: number): number {
  if (!(hz > 0)) return 1;
  const e = Math.floor(Math.log10(hz));
  const m = hz / 10 ** e;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * 10 ** e;
}

export function defaultTraceStep(kind: StepKind, set: TraceSet, view?: { start: number; end: number } | null): TraceProcessingStep {
  const id = newTraceId('step');
  const fs = traceSampleRateHz(set);
  const dur = traceSetDuration(set);
  const m = effectiveMeasureSettings(set);
  switch (kind) {
    case 'crop':
      return { id, kind, start: view?.start ?? set.t0, end: view?.end ?? null };
    case 'select_sweeps':
      return { id, kind, sweepIds: set.sweeps.map((s) => s.id) };
    case 'baseline':
      return { id, kind, method: 'mean', start: m.baselineStart, end: m.baselineEnd };
    case 'neuropil':
      return { id, kind, factor: 0.7 };
    case 'lowpass':
      return set.modality === 'imaging'
        ? { id, kind, design: 'gaussian', cutoffHz: niceCutoff(fs / 8), zeroPhase: true }
        : { id, kind, design: 'bessel', cutoffHz: Math.min(2000, niceCutoff(fs / 10)), poles: 4, zeroPhase: true };
    case 'highpass':
      return { id, kind, design: 'butterworth', cutoffHz: set.modality === 'imaging' ? 0.01 : 1, poles: 2, zeroPhase: true };
    case 'notch':
      return { id, kind, frequencyHz: 50, harmonics: 2, q: 30, zeroPhase: true };
    case 'dff':
      return { id, kind, f0: 'baseline_mean', start: set.t0, end: set.t0 + dur * 0.1 };
    case 'average':
      return { id, kind, error: 'sem' };
    case 'decimate':
      return { id, kind, factor: 10, method: 'minmax' };
  }
}

function StepParams({
  step,
  set,
  onChange,
}: {
  step: TraceProcessingStep;
  set: TraceSet;
  onChange: (s: TraceProcessingStep) => void;
}) {
  const tu = TRACE_TIME_UNIT_LABEL[set.timeUnit];
  const fs = traceSampleRateHz(set);
  const zeroPhase = (v: boolean | undefined, apply: (z: boolean) => void) => (
    <label className="tr-check">
      <input type="checkbox" checked={v !== false} onChange={(e) => apply(e.target.checked)} />
      Zero-phase (forward and backward)
    </label>
  );
  switch (step.kind) {
    case 'crop':
      return (
        <div className="tr-params">
          <Field label="From" unit={tu}>
            <NumField ariaLabel="Crop start" value={step.start} allowEmpty placeholder="start" onCommit={(v) => onChange({ ...step, start: v })} />
          </Field>
          <Field label="To" unit={tu}>
            <NumField ariaLabel="Crop end" value={step.end} allowEmpty placeholder="end" onCommit={(v) => onChange({ ...step, end: v })} />
          </Field>
        </div>
      );
    case 'select_sweeps':
      return <div className="tr-params tr-muted">Choose sweeps in the list on the left.</div>;
    case 'baseline':
      return (
        <div className="tr-params">
          <Field label="Method">
            <Choice
              ariaLabel="Baseline method"
              value={step.method}
              options={[
                { value: 'mean', label: 'Subtract window mean' },
                { value: 'linear', label: 'Subtract fitted line' },
              ]}
              onChange={(method) => onChange({ ...step, method })}
            />
          </Field>
          <Field label="Window" unit={tu}>
            <NumField ariaLabel="Baseline window start" value={step.start} onCommit={(v) => onChange({ ...step, start: v ?? step.start })} width={60} />
            <span className="tr-dash">–</span>
            <NumField ariaLabel="Baseline window end" value={step.end} onCommit={(v) => onChange({ ...step, end: v ?? step.end })} width={60} />
          </Field>
        </div>
      );
    case 'neuropil':
      return (
        <div className="tr-params">
          <Field label="F − factor × Fneu">
            <NumField ariaLabel="Neuropil factor" value={step.factor} min={0} max={2} onCommit={(v) => onChange({ ...step, factor: v ?? step.factor })} />
          </Field>
          {!set.channels.some((c) => c.role === 'neuropil') && <div className="tr-warn">This recording has no neuropil channel; the step does nothing.</div>}
        </div>
      );
    case 'lowpass': {
      const usesCutoff = step.design !== 'savitzky_golay' && !(step.design === 'boxcar' && step.windowPoints);
      return (
        <div className="tr-params">
          <Field label="Type">
            <Choice
              ariaLabel="Low-pass filter type"
              value={step.design}
              options={[
                { value: 'bessel', label: 'Bessel' },
                { value: 'butterworth', label: 'Butterworth' },
                { value: 'gaussian', label: 'Gaussian' },
                { value: 'boxcar', label: 'Boxcar (moving average)' },
                { value: 'savitzky_golay', label: 'Savitzky–Golay' },
              ]}
              onChange={(design) =>
                onChange({
                  ...step,
                  design,
                  poles: design === 'bessel' ? (step.poles === 8 ? 8 : 4) : design === 'butterworth' ? step.poles ?? 4 : undefined,
                  windowPoints: design === 'savitzky_golay' ? step.windowPoints ?? 11 : design === 'boxcar' ? step.windowPoints : undefined,
                  polyOrder: design === 'savitzky_golay' ? step.polyOrder ?? 2 : undefined,
                })
              }
            />
          </Field>
          {usesCutoff && (
            <Field label="Cutoff (−3 dB)" unit="Hz">
              <NumField ariaLabel="Cutoff frequency" value={step.cutoffHz} min={1e-6} max={fs / 2} onCommit={(v) => onChange({ ...step, cutoffHz: v ?? step.cutoffHz })} />
            </Field>
          )}
          {step.design === 'bessel' && (
            <Field label="Poles">
              <Choice
                ariaLabel="Bessel poles"
                value={String(step.poles ?? 4) as '4' | '8'}
                options={[
                  { value: '4', label: '4-pole' },
                  { value: '8', label: '8-pole' },
                ]}
                onChange={(p) => onChange({ ...step, poles: Number(p) })}
              />
            </Field>
          )}
          {step.design === 'butterworth' && (
            <Field label="Poles">
              <NumField ariaLabel="Butterworth poles" value={step.poles ?? 4} min={1} max={8} onCommit={(v) => onChange({ ...step, poles: Math.round(v ?? 4) })} />
            </Field>
          )}
          {(step.design === 'boxcar' || step.design === 'savitzky_golay') && (
            <Field label="Window" unit="points">
              <NumField
                ariaLabel="Window length in points"
                value={step.windowPoints ?? null}
                allowEmpty={step.design === 'boxcar'}
                placeholder="from cutoff"
                min={step.design === 'savitzky_golay' ? 3 : 1}
                onCommit={(v) => onChange({ ...step, windowPoints: v === null ? undefined : Math.round(v) })}
              />
            </Field>
          )}
          {step.design === 'savitzky_golay' && (
            <Field label="Polynomial order">
              <NumField ariaLabel="Polynomial order" value={step.polyOrder ?? 2} min={0} max={6} onCommit={(v) => onChange({ ...step, polyOrder: Math.round(v ?? 2) })} />
            </Field>
          )}
          {(step.design === 'bessel' || step.design === 'butterworth') && zeroPhase(step.zeroPhase, (z) => onChange({ ...step, zeroPhase: z }))}
        </div>
      );
    }
    case 'highpass':
      return (
        <div className="tr-params">
          <Field label="Cutoff (−3 dB)" unit="Hz">
            <NumField ariaLabel="High-pass cutoff" value={step.cutoffHz} min={1e-6} max={fs / 2} onCommit={(v) => onChange({ ...step, cutoffHz: v ?? step.cutoffHz })} />
          </Field>
          <Field label="Poles">
            <NumField ariaLabel="High-pass poles" value={step.poles ?? 2} min={1} max={8} onCommit={(v) => onChange({ ...step, poles: Math.round(v ?? 2) })} />
          </Field>
          {zeroPhase(step.zeroPhase, (z) => onChange({ ...step, zeroPhase: z }))}
        </div>
      );
    case 'notch':
      return (
        <div className="tr-params">
          <Field label="Frequency">
            <Choice
              ariaLabel="Mains frequency"
              value={String(step.frequencyHz) === '60' ? '60' : String(step.frequencyHz) === '50' ? '50' : 'other'}
              options={[
                { value: '50', label: '50 Hz' },
                { value: '60', label: '60 Hz' },
                { value: 'other', label: 'Other' },
              ]}
              onChange={(v) => onChange({ ...step, frequencyHz: v === 'other' ? step.frequencyHz : Number(v) })}
            />
            <NumField ariaLabel="Notch frequency" value={step.frequencyHz} min={0.1} max={fs / 2} width={60} onCommit={(v) => onChange({ ...step, frequencyHz: v ?? step.frequencyHz })} />
          </Field>
          <Field label="Harmonics">
            <NumField ariaLabel="Harmonics removed" value={step.harmonics ?? 0} min={0} max={20} onCommit={(v) => onChange({ ...step, harmonics: Math.round(v ?? 0) })} />
          </Field>
          <Field label="Q">
            <NumField ariaLabel="Quality factor" value={step.q ?? 30} min={1} max={500} onCommit={(v) => onChange({ ...step, q: v ?? 30 })} />
          </Field>
          {zeroPhase(step.zeroPhase, (z) => onChange({ ...step, zeroPhase: z }))}
        </div>
      );
    case 'dff':
      return (
        <div className="tr-params">
          <Field label="F₀">
            <Choice
              ariaLabel="F0 method"
              value={step.f0}
              options={[
                { value: 'baseline_mean', label: 'Mean of a baseline window' },
                { value: 'percentile', label: 'Running low percentile' },
              ]}
              onChange={(f0) => onChange({ ...step, f0 })}
            />
          </Field>
          {step.f0 === 'baseline_mean' ? (
            <Field label="Window" unit={tu}>
              <NumField ariaLabel="F0 window start" value={step.start ?? set.t0} width={60} onCommit={(v) => onChange({ ...step, start: v ?? undefined })} />
              <span className="tr-dash">–</span>
              <NumField ariaLabel="F0 window end" value={step.end ?? null} width={60} onCommit={(v) => onChange({ ...step, end: v ?? undefined })} />
            </Field>
          ) : (
            <>
              <Field label="Percentile">
                <NumField ariaLabel="Percentile" value={step.percentile ?? 8} min={0} max={100} onCommit={(v) => onChange({ ...step, percentile: v ?? 8 })} />
              </Field>
              <Field label="Running window" unit={tu}>
                <NumField ariaLabel="Running window" value={step.window ?? null} min={0} onCommit={(v) => onChange({ ...step, window: v ?? undefined })} />
              </Field>
            </>
          )}
          <label className="tr-check">
            <input type="checkbox" checked={Boolean(step.asPercent)} onChange={(e) => onChange({ ...step, asPercent: e.target.checked })} />
            Express as percent
          </label>
        </div>
      );
    case 'average':
      return (
        <div className="tr-params">
          <Field label="Dispersion">
            <Choice
              ariaLabel="Dispersion of the average"
              value={step.error}
              options={[
                { value: 'sem', label: 'Mean ± SEM' },
                { value: 'sd', label: 'Mean ± SD' },
                { value: 'ci95', label: 'Mean with 95% CI' },
                { value: 'none', label: 'Mean only' },
              ]}
              onChange={(error) => onChange({ ...step, error })}
            />
          </Field>
          <div className="tr-muted">Averaging always runs after the per-sweep steps.</div>
        </div>
      );
    case 'decimate':
      return (
        <div className="tr-params">
          <Field label="Keep 1 in">
            <NumField ariaLabel="Decimation factor" value={step.factor} min={2} max={10000} onCommit={(v) => onChange({ ...step, factor: Math.round(v ?? step.factor) })} />
          </Field>
          <Field label="Method">
            <Choice
              ariaLabel="Decimation method"
              value={step.method}
              options={[
                { value: 'minmax', label: 'Min and max per bin (keeps peaks)' },
                { value: 'mean', label: 'Mean per bin' },
                { value: 'subsample', label: 'Every nth sample' },
              ]}
              onChange={(method) => onChange({ ...step, method })}
            />
          </Field>
          <div className="tr-muted">Measurements always use the full-resolution data.</div>
        </div>
      );
  }
}

export function TraceProcessingEditor({
  set,
  onChange,
  view,
}: {
  set: TraceSet;
  onChange: (steps: TraceProcessingStep[], summary: string) => void;
  view?: { start: number; end: number } | null;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const steps = set.processing;
  const n = set.sweeps.length;
  const replace = (i: number, step: TraceProcessingStep, summary: string) => {
    const next = steps.slice();
    next[i] = step;
    onChange(next, summary);
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    const next = steps.slice();
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next, `Moved ${STEP_TITLE[steps[i]!.kind].toLowerCase()}`);
  };
  return (
    <div className="tr-chain" data-testid="trace-processing">
      {steps.length === 0 && <div className="tr-muted tr-chain-empty">No processing: the raw recording is shown and measured.</div>}
      <ol className="tr-chain-list">
        {steps.map((step, i) => {
          const isOpen = open === step.id;
          const text = describeTraceStep(step, set, n);
          return (
            <li key={step.id} className={`tr-step ${step.enabled === false ? 'off' : ''}`} data-testid={`trace-step-${step.kind}`}>
              <div className="tr-step-head">
                <input
                  type="checkbox"
                  aria-label={`Use ${STEP_TITLE[step.kind].toLowerCase()}`}
                  checked={step.enabled !== false}
                  onChange={(e) => replace(i, { ...step, enabled: e.target.checked }, `${e.target.checked ? 'Enabled' : 'Disabled'} ${STEP_TITLE[step.kind].toLowerCase()}`)}
                />
                <button type="button" className="tr-step-title" onClick={() => setOpen(isOpen ? null : step.id)} aria-expanded={isOpen}>
                  <span className="tr-step-index">{i + 1}.</span> {STEP_TITLE[step.kind]}
                  {text && <span className="tr-step-desc">{text.replace(/^Traces were |^Recordings were /, '')}</span>}
                </button>
                <button type="button" className="sc-btn sc-btn-sm tr-icon-btn" aria-label="Move up" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button type="button" className="sc-btn sc-btn-sm tr-icon-btn" aria-label="Move down" title="Move down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
                <button
                  type="button"
                  className="sc-btn sc-btn-sm tr-icon-btn"
                  aria-label="Remove step"
                  title="Remove step"
                  onClick={() => onChange(steps.filter((_, k) => k !== i), `Removed ${STEP_TITLE[step.kind].toLowerCase()}`)}
                >
                  ×
                </button>
              </div>
              {isOpen && <StepParams step={step} set={set} onChange={(next) => replace(i, next, `Changed ${STEP_TITLE[step.kind].toLowerCase()}`)} />}
            </li>
          );
        })}
      </ol>
      <div className="tr-chain-add">
        <select
          className="sc-select tr-select"
          aria-label="Add a processing step"
          data-testid="trace-add-step"
          value=""
          onChange={(e) => {
            const kind = e.target.value as StepKind;
            if (!kind) return;
            const step = defaultTraceStep(kind, set, view);
            // Averaging and display decimation belong at the end; everything else before them.
            const tailIndex = steps.findIndex((s) => s.kind === 'average' || s.kind === 'decimate');
            const next = steps.slice();
            if (kind === 'average' || kind === 'decimate' || tailIndex < 0) next.push(step);
            else next.splice(tailIndex, 0, step);
            onChange(next, `Added ${STEP_TITLE[kind].toLowerCase()}`);
            setOpen(step.id);
          }}
        >
          <option value="">Add step…</option>
          {ADDABLE.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
