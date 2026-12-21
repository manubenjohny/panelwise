import { describe, expect, it } from 'vitest';
import { AnalysisSpecSchema, listEquations } from '@sigcurve/stat-core';
import { explainFit, FIT_MODEL_GROUPS, FIT_MODELS, toSchemaEquationId } from '../src/store/fitModels';

describe('curve-fit model catalog', () => {
  it('offers every engine model, each with an id a saved project accepts', () => {
    expect(FIT_MODELS.length).toBe(listEquations().length + 2); // + Deming, Passing–Bablok
    for (const m of FIT_MODELS) {
      const ok = AnalysisSpecSchema.safeParse({ kind: 'nonlinear_regression', equationId: m.id }).success;
      expect(ok, m.id).toBe(true);
    }
    expect(FIT_MODEL_GROUPS.map((g) => g.label)).toContain('Dose–response');
  });

  it('maps internal catalog ids back to saved-spec ids', () => {
    expect(toSchemaEquationId('dose_response_4pl_log_inhibitor')).toBe('log_inhibitor_4pl');
    expect(toSchemaEquationId('log_inhibitor_4pl')).toBe('log_inhibitor_4pl');
    expect(toSchemaEquationId('custom')).toBe('custom');
    expect(toSchemaEquationId('deming')).toBe('deming');
  });
});

describe('"How this fit works" text', () => {
  it('says no model is assumed until one is chosen', () => {
    const lines = explainFit({}, undefined);
    expect(lines[0]!.text).toMatch(/does not pick a model/);
  });

  it('names the algorithm, constraints, penalty and interval method', () => {
    const text = explainFit(
      {
        equationId: 'log_inhibitor_4pl',
        weighting: '1/Y2',
        constraints: { Top: { mode: 'fixed', value: 100 }, Bottom: { mode: 'bounded', min: 0, max: 20 } },
        regularization: { kind: 'ridge', lambda: 2, terms: { HillSlope: { target: -1, scale: 0.5 } } },
      },
      undefined,
    )
      .map((l) => `${l.heading}: ${l.text}`)
      .join('\n');
    expect(text).toMatch(/Levenberg–Marquardt/);
    expect(text).toMatch(/Top = 100/);
    expect(text).toMatch(/0 ≤ Bottom ≤ 20/);
    expect(text).toMatch(/Ridge \(L2\) penalty pulls HillSlope → -1/);
    expect(text).toMatch(/λ = 2/);
    expect(text).toMatch(/Wald/);
  });

  it('describes profile-likelihood intervals for an ordinary fit', () => {
    const text = explainFit({ equationId: 'michaelis_menten', ciMethod: 'profile_likelihood' }, undefined)
      .map((l) => l.text)
      .join(' ');
    expect(text).toMatch(/profile-likelihood/);
    expect(text).toMatch(/multi|grid of other starting points/);
  });
});
