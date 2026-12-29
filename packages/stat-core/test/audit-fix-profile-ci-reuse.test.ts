/**
 * Profile-likelihood limits (G3): a nuisance fit that starts from the same values as one already
 * solved at the same point is not solved a second time. The limits must not move at all; only the
 * amount of work goes down.
 *
 * How many evaluations a fit takes depends on the last digit of the machine's arithmetic: the
 * second fit below takes 39,060 on one machine and 42,600 on another, with the same limits to
 * ten digits. So the counts are held to a bound with room in it, which catches work that grows
 * by a good part, not the few percent saved here.
 *
 * All numbers are made up.
 */
import { describe, expect, it } from 'vitest';
import { computeProfileLikelihoodCIs, fitNonlinear, getEquation, type EquationDefinition } from '../src/index.js';

const jitter = (i: number, amp: number) => amp * Math.sin(i * 12.9898 + 78.233);
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

/** The same equation, counting how often the model is evaluated. */
const counting = (id: string): { eq: EquationDefinition; count: () => number } => {
  const base = getEquation(id)!;
  let n = 0;
  return {
    eq: { ...base, evaluate: (x, p) => (n++, base.evaluate(x, p)) },
    count: () => n,
  };
};

describe('G3: profile-likelihood limits with less repeated work', () => {
  const x = Array.from({ length: 60 }, (_, i) => (30 * i) / 59);

  it('one-phase decay: the same limits from fewer model evaluations', () => {
    const y = x.map((t, i) => 8 + 70 * Math.exp(-0.21 * t) + jitter(i, 2.5));
    const fit = fitNonlinear(x, y, 'one_phase_decay');
    const { eq, count } = counting('one_phase_decay');
    const ci = computeProfileLikelihoodCIs(x, y, eq, fit);

    // Limits of this fit before the change (they were compared bit for bit when it was made).
    const before: Record<string, [number, number]> = {
      Y0: [74.8130899378119, 79.16305464738136],
      Plateau: [7.47420725667338, 8.946335730753598],
      K: [0.19770317648178834, 0.22310577686166272],
    };
    for (const [name, [lower, upper]] of Object.entries(before)) {
      const p = ci.parameters[name]!;
      expect(p.status).toBe('bounded');
      expect(rel(p.lower!, lower)).toBeLessThan(1e-10);
      expect(rel(p.upper!, upper)).toBeLessThan(1e-10);
    }
    // 67,260 evaluations before, 63,240 now (on the machine where the change was made).
    expect(count()).toBeGreaterThan(0);
    expect(count()).toBeLessThan(75_000);
  });

  it('Michaelis-Menten: the same limits from fewer model evaluations', () => {
    const s = Array.from({ length: 60 }, (_, i) => 0.5 + (79.5 * i) / 59);
    const v = s.map((c, i) => (120 * c) / (9 + c) + jitter(i, 4));
    const fit = fitNonlinear(s, v, 'michaelis_menten');
    const { eq, count } = counting('michaelis_menten');
    const ci = computeProfileLikelihoodCIs(s, v, eq, fit);
    expect(rel(ci.parameters.Vmax!.lower!, 119.37587913090653)).toBeLessThan(1e-10);
    expect(rel(ci.parameters.Vmax!.upper!, 123.47546706334927)).toBeLessThan(1e-10);
    expect(rel(ci.parameters.Km!.lower!, 8.780605679541807)).toBeLessThan(1e-10);
    expect(rel(ci.parameters.Km!.upper!, 10.228899424359884)).toBeLessThan(1e-10);
    // 41,100 evaluations before, 39,060 now (on the machine where the change was made).
    expect(count()).toBeLessThan(47_000);
  });
});
