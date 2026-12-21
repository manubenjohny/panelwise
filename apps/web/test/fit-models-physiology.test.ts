import { describe, expect, it } from 'vitest';
import { AnalysisSpecSchema, EQUATION_CROSS_LISTINGS } from '@sigcurve/stat-core';
import { FIT_MODEL_GROUPS, FIT_MODELS, findFitModel } from '../src/store/fitModels';

describe('model picker: groups by what X is', () => {
  const group = (label: string) => FIT_MODEL_GROUPS.find((g) => g.label.startsWith(label));

  it('has Voltage dependence, Time course and Concentration groups next to the existing ones', () => {
    const labels = FIT_MODEL_GROUPS.map((g) => g.label);
    expect(labels).toContain('Dose–response');
    expect(labels).toContain('Enzyme kinetics');
    expect(group('Voltage dependence')?.models.map((m) => m.id)).toEqual(
      expect.arrayContaining(['boltzmann_activation', 'boltzmann_iv', 'ghk_current', 'linear_iv_reversal', 'woodhull_block_iv']),
    );
    expect(group('Time course')?.models.map((m) => m.id)).toEqual(
      expect.arrayContaining(['hodgkin_huxley_current', 'synaptic_double_exponential', 'calcium_transient', 'frap_recovery']),
    );
    expect(group('Concentration')?.models.map((m) => m.id)).toEqual(
      expect.arrayContaining(['hill_calcium', 'calcium_ratio_calibration', 'ghk_permeability_ratio']),
    );
  });

  it('lists existing exponential and Hill models a second time without adding new models', () => {
    const time = group('Time course')!;
    const decays = time.models.filter((m) => m.listKey);
    expect(decays.map((m) => m.id)).toEqual(expect.arrayContaining(['one_phase_decay', 'two_phase_decay', 'three_phase_decay']));
    for (const g of FIT_MODEL_GROUPS) {
      const keys = g.models.map((m) => m.listKey ?? m.id);
      expect(new Set(keys).size).toBe(keys.length);
      for (const m of g.models) {
        expect(AnalysisSpecSchema.safeParse({ kind: 'nonlinear_regression', equationId: m.id }).success, m.id).toBe(true);
        expect(findFitModel(m.id), m.id).toBeDefined();
      }
    }
    const crossListed = FIT_MODEL_GROUPS.flatMap((g) => g.models).filter((m) => m.listKey);
    expect(crossListed.length).toBe(EQUATION_CROSS_LISTINGS.length);
    expect(FIT_MODELS.some((m) => m.listKey)).toBe(false);
  });

  it('carries search keywords and marks experimental constants', () => {
    const b = findFitModel('boltzmann_activation')!;
    expect(b.keywords).toEqual(expect.arrayContaining(['patch clamp']));
    expect(b.parameters.find((p) => p.name === 'TempC')?.constant).toBe(22);
    const frap = findFitModel('frap_recovery')!;
    expect(frap.keywords).toEqual(expect.arrayContaining(['FRAP']));
    expect(frap.parameters.find((p) => p.name === 'Fpre')?.constant).toBe(1);
    const ratio = findFitModel('calcium_ratio_calibration')!;
    expect(ratio.parameters.find((p) => p.name === 'Kd')?.constant).toBe(224);
  });
});
