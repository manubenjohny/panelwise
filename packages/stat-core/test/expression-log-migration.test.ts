import { describe, expect, it } from 'vitest';
import { createEmptyWorkspace, parseWorkspace, safeParseWorkspace } from '../src/schema/index.js';
import { evaluateExpression } from '../src/nlreg/custom-ast.js';

function oldProject(expression: string) {
  // A project saved before `expressionLog` existed, when log() meant the natural log.
  const ws = createEmptyWorkspace({ id: 'w', name: 'Old', now: '2026-01-01T00:00:00.000Z' }) as Record<string, unknown>;
  delete ws.expressionLog;
  return {
    ...ws,
    analyses: [
      {
        id: 'nl',
        name: 'Fit',
        sourceId: 't',
        enabled: true,
        spec: { kind: 'nonlinear_regression', equationId: 'custom', customExpression: expression },
      },
    ],
    transforms: [
      {
        id: 'tr',
        name: 'Formula',
        sourceId: 't',
        enabled: true,
        steps: [{ id: 'f', kind: 'formula_col', outputColumnName: 'L', expression: 'log(Y) + LOG (Y)' }],
      },
    ],
  };
}

describe('log() in saved custom equations keeps its meaning', () => {
  it('rewrites log( as ln( in a project saved before log() meant base 10', () => {
    const ws = parseWorkspace(oldProject('Y = A*log(X) + log10(X) + Log (X) + ln(X) + xlog(X)'));
    const spec = ws.analyses[0]!.spec as { customExpression?: string };
    expect(spec.customExpression).toBe('Y = A*ln(X) + log10(X) + ln (X) + ln(X) + xlog(X)');
    const step = ws.transforms[0]!.steps[0] as { expression: string };
    expect(step.expression).toBe('ln(Y) + ln (Y)');
    expect(ws.expressionLog).toBe('log10');
  });

  it('gives the same number before and after: the old natural log is now written ln', () => {
    const before = Math.log(100); // what log(100) meant when the project was saved
    const ws = parseWorkspace(oldProject('Y = log(X)'));
    const expr = (ws.analyses[0]!.spec as { customExpression: string }).customExpression.replace(/^Y\s*=\s*/, '');
    expect(evaluateExpression(expr, { X: 100 })).toBeCloseTo(before, 12);
  });

  it('leaves a new project alone, and parsing twice changes nothing', () => {
    const fresh = { ...createEmptyWorkspace({ id: 'n', name: 'New' }), analyses: oldProject('Y = log(X)').analyses };
    expect(fresh.expressionLog).toBe('log10');
    const once = parseWorkspace(JSON.parse(JSON.stringify(fresh)));
    expect((once.analyses[0]!.spec as { customExpression: string }).customExpression).toBe('Y = log(X)');
    const old = parseWorkspace(oldProject('Y = log(X)'));
    const twice = parseWorkspace(JSON.parse(JSON.stringify(old)));
    expect((twice.analyses[0]!.spec as { customExpression: string }).customExpression).toBe('Y = ln(X)');
    expect(safeParseWorkspace(JSON.parse(JSON.stringify(old))).success).toBe(true);
  });
});
