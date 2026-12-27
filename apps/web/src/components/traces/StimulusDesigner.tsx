/**
 * Stimulus designer: a recording's protocol written as epochs (step, ramp, pulse train) whose
 * level and duration can change from sweep to sweep: single steps, step families, multi-step
 * families (pre-pulse + test) and ramps. Saved with the recording, so every graph of it shares it.
 */
import { useState } from 'react';
import {
  STIMULUS_PRESETS,
  TRACE_TIME_UNIT_LABEL,
  describeStimulus,
  designedProtocol,
  newTraceId,
  stimulusPreset,
  stimulusSweepLevels,
  type StimulusDesign,
  type StimulusEpoch,
  type StimulusPresetKind,
  type TraceSet,
} from '@sigcurve/stat-core';
import { useTraceActions } from '../../store/traceActions';
import { Choice, Field, NumField } from './traceControls';

const EPOCH_TYPES: ReadonlyArray<{ value: StimulusEpoch['type']; label: string }> = [
  { value: 'step', label: 'Step' },
  { value: 'ramp', label: 'Ramp' },
  { value: 'train', label: 'Pulse train' },
];

function sweepValueNameFor(unit: string): string {
  if (/V$/.test(unit)) return 'Step voltage';
  if (/A$/.test(unit)) return 'Step current';
  return 'Step level';
}

export function StimulusDesigner({ set, onDesigned }: { set: TraceSet; onDesigned?: () => void }) {
  const a = useTraceActions();
  const [preset, setPreset] = useState<StimulusPresetKind>('family');
  const protocol = set.protocol;
  const design = protocol?.design;
  const tu = TRACE_TIME_UNIT_LABEL[set.timeUnit];
  const unit = protocol?.unit ?? '';
  const meta = { name: protocol?.name ?? 'Stimulus', unit };

  const commit = (next: StimulusDesign, summary: string, m = meta) =>
    a.updateTraceSet(set.id, (t) => ({ ...t, protocol: designedProtocol(t, next, m) }), summary);

  const applyPreset = (kind: StimulusPresetKind) => {
    const p = stimulusPreset(kind, set);
    a.updateTraceSet(
      set.id,
      (t) => ({ ...t, protocol: designedProtocol(t, p.design, { name: p.name, unit: p.unit }) }),
      `Designed a stimulus (${STIMULUS_PRESETS.find((x) => x.kind === kind)?.label ?? kind})`,
    );
    onDesigned?.();
  };

  if (!design) {
    return (
      <div className="tr-stim" data-testid="stimulus-designer">
        <div className="tr-muted tr-pad">
          {protocol
            ? `The recording carries its own protocol (${protocol.name}${protocol.unit ? `, ${protocol.unit}` : ''}). You can replace it with a designed one.`
            : 'Describe the stimulus that was applied and draw it with the traces.'}
        </div>
        <div className="tr-item">
          <Choice
            ariaLabel="Stimulus preset"
            testId="stimulus-preset"
            value={preset}
            options={STIMULUS_PRESETS.map((p) => ({ value: p.kind, label: p.label }))}
            onChange={setPreset}
          />
          <button type="button" className="sc-btn sc-btn-sm" data-testid="stimulus-create" onClick={() => applyPreset(preset)}>
            {protocol ? 'Replace' : 'Add stimulus'}
          </button>
        </div>
      </div>
    );
  }

  const setEpoch = (i: number, patch: Partial<StimulusEpoch>, summary: string) =>
    commit({ ...design, epochs: design.epochs.map((e, k) => (k === i ? { ...e, ...patch } : e)) }, summary);
  const moveEpoch = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= design.epochs.length) return;
    const epochs = [...design.epochs];
    [epochs[i], epochs[j]] = [epochs[j]!, epochs[i]!];
    commit({ ...design, epochs }, 'Reordered stimulus epochs');
  };
  const levels = stimulusSweepLevels(design, set.sweeps.length);
  const levelsApplied = Boolean(levels && set.sweeps.every((sw, i) => sw.value === levels[i]));
  const span = design.epochs.reduce((s, e) => s + e.duration, design.delay);

  return (
    <div className="tr-stim" data-testid="stimulus-designer">
      <Field label="Start from">
        <Choice
          ariaLabel="Stimulus preset"
          testId="stimulus-preset"
          value={preset}
          options={STIMULUS_PRESETS.map((p) => ({ value: p.kind, label: p.label }))}
          onChange={setPreset}
        />
        <button type="button" className="sc-btn sc-btn-sm" data-testid="stimulus-apply-preset" onClick={() => applyPreset(preset)}>
          Apply
        </button>
      </Field>
      <Field label="Name, unit">
        <input
          className="sc-input tr-text"
          data-formatted-text
          aria-label="Stimulus name"
          data-testid="stimulus-name"
          defaultValue={protocol!.name}
          key={`n-${protocol!.name}`}
          onBlur={(e) => e.target.value !== protocol!.name && commit(design, 'Renamed the stimulus', { ...meta, name: e.target.value || 'Stimulus' })}
        />
        <input
          className="sc-input"
          style={{ width: 48 }}
          data-formatted-text
          aria-label="Stimulus unit"
          data-testid="stimulus-unit"
          placeholder="unit"
          defaultValue={unit}
          key={`u-${unit}`}
          onBlur={(e) => e.target.value !== unit && commit(design, 'Changed the stimulus unit', { ...meta, unit: e.target.value })}
        />
      </Field>
      <Field label="Holding" unit={unit}>
        <NumField ariaLabel="Holding level" testId="stimulus-holding" width={60} value={design.holding} onCommit={(v) => commit({ ...design, holding: v ?? 0 }, 'Changed the holding level')} />
      </Field>
      <Field label="First epoch at" unit={tu}>
        <NumField ariaLabel="Delay before the first epoch" testId="stimulus-delay" width={60} min={0} value={design.delay} onCommit={(v) => commit({ ...design, delay: v ?? 0 }, 'Changed the stimulus delay')} />
      </Field>

      {design.epochs.map((ep, i) => {
        const letter = String.fromCharCode(65 + (i % 26));
        return (
          <div key={ep.id} className="tr-epoch" data-testid={`stimulus-epoch-${i + 1}`}>
            <div className="tr-epoch-head">
              <span className="tr-epoch-name">Epoch {letter}</span>
              <Choice
                ariaLabel={`Epoch ${letter} type`}
                testId={`stimulus-epoch-${i + 1}-type`}
                value={ep.type}
                options={EPOCH_TYPES}
                onChange={(type) =>
                  setEpoch(
                    i,
                    type === 'train'
                      ? { type, pulses: ep.pulses ?? 5, pulseWidth: ep.pulseWidth ?? Number((ep.duration / 25).toPrecision(2)) }
                      : { type },
                    'Changed a stimulus epoch',
                  )
                }
              />
              <span className="tr-epoch-tools">
                <button type="button" className="sc-btn sc-btn-sm tr-icon-btn" aria-label="Move epoch earlier" disabled={i === 0} onClick={() => moveEpoch(i, -1)}>
                  ‹
                </button>
                <button type="button" className="sc-btn sc-btn-sm tr-icon-btn" aria-label="Move epoch later" disabled={i === design.epochs.length - 1} onClick={() => moveEpoch(i, 1)}>
                  ›
                </button>
                <button
                  type="button"
                  className="sc-btn sc-btn-sm tr-icon-btn"
                  aria-label="Remove epoch"
                  data-testid={`stimulus-epoch-${i + 1}-remove`}
                  onClick={() => commit({ ...design, epochs: design.epochs.filter((_, k) => k !== i) }, 'Removed a stimulus epoch')}
                >
                  ×
                </button>
              </span>
            </div>
            <Field label={ep.type === 'ramp' ? 'Ramp to' : ep.type === 'train' ? 'Pulses to' : 'Level'}>
              <NumField ariaLabel={`Epoch ${letter} level`} testId={`stimulus-epoch-${i + 1}-level`} width={56} value={ep.level} onCommit={(v) => setEpoch(i, { level: v ?? 0 }, 'Changed a stimulus level')} />
              <span className="tr-field-unit">{unit}</span>
              <span className="tr-field-unit">+</span>
              <NumField
                ariaLabel={`Epoch ${letter} level change per sweep`}
                testId={`stimulus-epoch-${i + 1}-level-delta`}
                width={44}
                value={ep.levelDelta ?? 0}
                onCommit={(v) => setEpoch(i, { levelDelta: v || undefined }, 'Changed a stimulus step size')}
              />
              <span className="tr-field-unit">/sweep</span>
            </Field>
            <Field label="Duration">
              <NumField ariaLabel={`Epoch ${letter} duration`} testId={`stimulus-epoch-${i + 1}-duration`} width={56} min={0} value={ep.duration} onCommit={(v) => setEpoch(i, { duration: v ?? 0 }, 'Changed a stimulus duration')} />
              <span className="tr-field-unit">{tu}</span>
              <span className="tr-field-unit">+</span>
              <NumField
                ariaLabel={`Epoch ${letter} duration change per sweep`}
                width={44}
                value={ep.durationDelta ?? 0}
                onCommit={(v) => setEpoch(i, { durationDelta: v || undefined }, 'Changed a stimulus duration step')}
              />
              <span className="tr-field-unit">/sweep</span>
            </Field>
            {ep.type === 'train' && (
              <Field label="Pulses">
                <NumField ariaLabel={`Epoch ${letter} pulse count`} width={44} min={1} max={1000} value={ep.pulses ?? 5} onCommit={(v) => setEpoch(i, { pulses: Math.max(1, Math.round(v ?? 5)) }, 'Changed the pulse count')} />
                <span className="tr-field-unit">× width</span>
                <NumField ariaLabel={`Epoch ${letter} pulse width`} width={50} min={0} value={ep.pulseWidth ?? null} allowEmpty placeholder="auto" onCommit={(v) => setEpoch(i, { pulseWidth: v ?? undefined }, 'Changed the pulse width')} />
                <span className="tr-field-unit">{tu}</span>
              </Field>
            )}
          </div>
        );
      })}
      <div className="tr-item">
        <button
          type="button"
          className="sc-btn sc-btn-sm"
          data-testid="stimulus-add-epoch"
          onClick={() => {
            const last = design.epochs[design.epochs.length - 1];
            commit(
              {
                ...design,
                epochs: [...design.epochs, { id: newTraceId('epoch'), type: 'step', level: last ? last.level : design.holding, duration: last ? last.duration : Math.max(1, span / 4) }],
              },
              'Added a stimulus epoch',
            );
          }}
        >
          + Epoch
        </button>
        {levels && (
          <button
            type="button"
            className="sc-btn sc-btn-sm"
            data-testid="stimulus-sweep-values"
            disabled={levelsApplied}
            title="Use each sweep's step level as its sweep value (for I–V and similar tables)"
            onClick={() =>
              a.updateTraceSet(
                set.id,
                (t) => ({
                  ...t,
                  sweepValueName: t.sweepValueName || sweepValueNameFor(unit),
                  sweepValueUnit: unit || t.sweepValueUnit,
                  sweeps: t.sweeps.map((sw, k) => ({ ...sw, value: levels[k] ?? sw.value })),
                }),
                'Set sweep values from the stimulus steps',
              )
            }
          >
            {levelsApplied ? 'Sweep values match the steps' : 'Use steps as sweep values'}
          </button>
        )}
      </div>
      <div className="tr-muted tr-pad" data-testid="stimulus-summary">
        {describeStimulus(protocol!, set.timeUnit)} {set.sweeps.length} {set.sweeps.length === 1 ? 'sweep' : 'sweeps'}.
      </div>
      <button
        type="button"
        className="sc-btn sc-btn-sm tr-danger"
        data-testid="stimulus-remove"
        onClick={() =>
          a.updateTraceSet(
            set.id,
            (t) => {
              const { protocol: _old, ...rest } = t;
              return rest;
            },
            'Removed the stimulus',
          )
        }
      >
        Remove stimulus
      </button>
    </div>
  );
}
