import { describe, expect, it } from 'vitest';
import { evaluateWorkspace } from '@sigcurve/stat-core';
import type { NonlinearRegressionResult, SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import { checkFigure, checkProject, projectCheckIssues, type FigureIssue } from '../src/export/figure-check.js';
import { project } from './traced-project.js';

/** The made-up project with its results calculated, so a test can alter one of them. */
function calculated(): SigCurveWorkspace {
  const ws = project();
  return { ...ws, computedSnapshot: evaluateWorkspace(ws, { generateMethods: false, now: ws.updatedAt }).snapshot };
}

const fitOf = (ws: SigCurveWorkspace) => (ws.computedSnapshot!.results['an-w'] as NonlinearRegressionResult).fits[0]!;
const ofCode = (issues: readonly FigureIssue[], code: FigureIssue['code']) => issues.filter((i) => i.code === code);

describe('the figure check looks at the data behind each panel', () => {
  it('a panel whose graph is gone is an error on that panel', () => {
    const [issue] = ofCode(checkFigure(project(), 'fig-1'), 'source_missing');
    expect(issue).toMatchObject({ severity: 'error', panelId: 'p-gone', message: 'Panel f: the graph of this panel is not in the project' });
  });

  it('excluded values are a note that names them and leads to their table', () => {
    const [issue] = ofCode(checkFigure(project(), 'fig-1'), 'values_excluded');
    expect(issue).toMatchObject({ severity: 'note', panelId: 'p-col', message: 'Panel a: 1 value is excluded', ref: { section: 'tables', id: 'tbl-col' } });
    expect(issue!.detail).toContain('Drug, row 4 (Excluded manually: Bubble in the well)');
  });

  it('a sound fit raises nothing; an analysis that is switched off raises nothing', () => {
    const issues = checkFigure(project(), 'fig-1');
    expect(ofCode(issues, 'fit_not_converged')).toEqual([]);
    expect(ofCode(issues, 'fit_ambiguous')).toEqual([]);
    expect(ofCode(issues, 'analysis_without_result')).toEqual([]);
  });

  it('a fit that did not converge is an error that leads to the analysis', () => {
    const ws = calculated();
    fitOf(ws).converged = false;
    const [issue] = ofCode(checkFigure(ws, 'fig-1'), 'fit_not_converged');
    expect(issue).toMatchObject({
      severity: 'error',
      panelId: 'p-xy',
      message: 'Panel b: the fit “Weighted line” did not converge',
      ref: { section: 'analyses', id: 'an-w' },
    });
  });

  it('an ambiguous fit is a warning', () => {
    const ws = calculated();
    fitOf(ws).ambiguous = true;
    const [issue] = ofCode(checkFigure(ws, 'fig-1'), 'fit_ambiguous');
    expect(issue).toMatchObject({ severity: 'warning', panelId: 'p-xy', ref: { section: 'analyses', id: 'an-w' } });
    expect(ofCode(checkFigure(ws, 'fig-1'), 'fit_not_converged')).toEqual([]);
  });

  it('an analysis drawn on a graph with no result is a warning that gives the reason when it is known', () => {
    const ws = calculated();
    delete ws.computedSnapshot!.results['an-w'];
    const [plain] = ofCode(checkFigure(ws, 'fig-1'), 'analysis_without_result');
    expect(plain).toMatchObject({ severity: 'warning', panelId: 'p-xy', message: 'Panel b: the analysis “Weighted line” has no result' });
    expect(plain!.detail).toMatch(/^It has not been calculated\./);
    const [why] = ofCode(checkFigure(ws, 'fig-1', { errors: { 'an-w': 'Row 3 has a blank SD.' } }), 'analysis_without_result');
    expect(why!.detail).toMatch(/^Row 3 has a blank SD\. /);
  });

  it('a change to a drawing that no longer fits it is a warning', () => {
    const ws = project();
    const panel = ws.layouts[0]!.panels.find((p) => p.id === 'p-draw')!;
    if (panel.content?.kind === 'diagram') panel.content.edits!.push({ piece: '2', was: 't:Voltage (mV)', text: 'Membrane potential (mV)' });
    const [issue] = ofCode(checkFigure(ws, 'fig-1'), 'drawing_changes_left_out');
    expect(issue).toMatchObject({ severity: 'warning', panelId: 'p-draw', message: 'Panel d: 1 change to the drawing is not shown' });
  });
});

describe('checkProject', () => {
  it('checks every figure and keeps each figure\u2019s issues under its name', () => {
    const ws = project();
    ws.layouts.push({ ...ws.layouts[0]!, id: 'fig-2', name: 'Figure 2', panels: [ws.layouts[0]!.panels[0]!] });
    const check = checkProject(ws);
    expect(check.figures.map((f) => [f.layoutId, f.name])).toEqual([
      ['fig-1', 'Figure 1'],
      ['fig-2', 'Figure 2'],
    ]);
    expect(ofCode(check.figures[0]!.issues, 'source_missing')).toHaveLength(1);
    expect(ofCode(check.figures[1]!.issues, 'source_missing')).toHaveLength(0);
    expect(ofCode(check.figures[1]!.issues, 'values_excluded')).toHaveLength(1);
  });

  it('lists each caution of the calculations once, named after its table or analysis, with where to open it', () => {
    const ws = calculated();
    const caution = {
      code: 'low_sample_size' as const,
      severity: 'warning' as const,
      targetType: 'table' as const,
      targetId: 'tbl-col',
      title: 'Small sample',
      message: 'Three values in a group give a wide interval.',
    };
    ws.computedSnapshot!.diagnostics = [
      { id: 'd1', ...caution },
      { id: 'd2', ...caution },
      { id: 'd3', code: 'ambiguous_fit', severity: 'critical', targetType: 'analysis', targetId: 'an-w', title: 'Ambiguous fit', message: 'A parameter is not pinned down.' },
      { id: 'd4', code: 'exclusions_active', severity: 'info', targetType: 'workspace', targetId: 'ws-src', title: 'Exclusions are active', message: 'One value is excluded.' },
    ];
    const { data } = checkProject(ws);
    expect(data.map((d) => [d.severity, d.message])).toEqual([
      ['error', 'Weighted line: ambiguous fit'],
      ['warning', 'Viability: small sample'],
      ['note', 'Exclusions are active'],
    ]);
    expect(data[0]!.ref).toEqual({ section: 'analyses', id: 'an-w' });
    expect(data[1]!.ref).toEqual({ section: 'tables', id: 'tbl-col' });
    expect(data[1]!.detail).toBe('Three values in a group give a wide interval.');
    expect(data[2]!.ref).toBeUndefined();
  });

  it('gives all its issues as one list, figures first', () => {
    const check = checkProject(project());
    const all = projectCheckIssues(check);
    expect(all.length).toBe(check.figures[0]!.issues.length + check.data.length);
    expect(all[0]).toBe(check.figures[0]!.issues[0]);
  });

  it('a project with no figure has nothing to check and does not fail', () => {
    const ws = project();
    ws.layouts = [];
    expect(checkProject(ws).figures).toEqual([]);
  });
});
