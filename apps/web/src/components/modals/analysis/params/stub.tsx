import type { AnalysisSpec } from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef } from '../types';
import { Note } from '../widgets';

/** Placeholder form used until an analysis has its own Prism-style parameters dialog. */
export function stubForm<S extends AnalysisSpec>(
  title: string,
  defaults: (ctx: ParamsContext) => S,
  name: (ctx: ParamsContext) => string,
  describe: (s: S) => string,
): ParamsFormDef<S> {
  return {
    title,
    tabs: [{ id: 'main', label: 'Parameters' }],
    defaults,
    fromSpec: (spec, ctx) => (spec.kind === defaults(ctx).kind ? (spec as S) : defaults(ctx)),
    Body: () => <Note>This analysis runs with its standard settings.</Note>,
    summary: (s) => [describe(s)],
    name: (_s, ctx) => name(ctx),
  };
}
