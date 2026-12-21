import type { ReactNode } from 'react';
import type { AnalysisSpec, DataTable, TableKind } from '@sigcurve/stat-core';

/** One data set the user can tick in "Analyze which data sets?" (a column, Y data set, group, arm…). */
export interface DataSetRef {
  id: string;
  /** Prism-style letter label, e.g. "A". */
  letter: string;
  name: string;
}

/** What a parameters form knows about the data it will analyze. */
export interface ParamsContext {
  table: DataTable;
  /** Every data set in the table. */
  dataSets: DataSetRef[];
  /** The data sets ticked in Analyze Data (all of them when editing an existing analysis). */
  chosen: DataSetRef[];
  /** False when the analysis reads a transform's results rather than a data table (exclusions live on data tables). */
  sourceIsDataTable?: boolean;
}

export interface ParamsFormProps<S extends AnalysisSpec> {
  /** The active tab's id. */
  tab: string;
  spec: S;
  /** Apply a change to the draft spec. */
  set: (update: Partial<S> | ((s: S) => S)) => void;
  ctx: ParamsContext;
}

export interface ParamsTab {
  id: string;
  label: string;
}

/**
 * A Prism-style "Parameters: …" dialog for one analysis: tabs, the controls on each tab, and the
 * plain-language summary of the test that will run ("Based on your choices, Panelwise will perform").
 */
export interface ParamsFormDef<S extends AnalysisSpec = AnalysisSpec> {
  /** Dialog title after "Parameters: ", e.g. "Two-Way ANOVA (or Mixed Model)"; may follow the choices. */
  title: string | ((spec: S, ctx: ParamsContext) => string);
  tabs: ParamsTab[] | ((spec: S, ctx: ParamsContext) => ParamsTab[]);
  /** Spec for a new analysis, given the table and the chosen data sets. */
  defaults: (ctx: ParamsContext) => S;
  /** Renders the controls for `props.tab`. */
  Body: (props: ParamsFormProps<S>) => ReactNode;
  /** Lines for the summary box: what will actually be computed. */
  summary: (spec: S, ctx: ParamsContext) => string[];
  /** A reason OK is disabled, or null when the choices are valid. */
  validate?: (spec: S, ctx: ParamsContext) => string | null;
  /** Name for the results sheet, e.g. "Two-way ANOVA of Data 1". */
  name: (spec: S, ctx: ParamsContext) => string;
  /** Turns the draft into the stored spec (e.g. writes chosen data sets into columnIds). */
  finalize?: (spec: S, ctx: ParamsContext) => AnalysisSpec;
  /** Turns a stored spec back into this form's draft when the user edits an existing analysis. */
  fromSpec?: (spec: AnalysisSpec, ctx: ParamsContext) => S;
}

/** The pieces of an entry in the Analyze Data tree. */
export interface CatalogEntry {
  id: string;
  /** Name shown in the Analyze Data list. */
  label: string;
  /** Assumptions or design it covers, e.g. "parametric or rank-based · paired", shown beside the name. */
  tags?: string;
  /** Short help shown on the right of Analyze Data. */
  help: string;
  /** Table kinds this analysis runs on. Empty = not available yet in Panelwise. */
  tableKinds: TableKind[];
  /**
   * How OK proceeds: open a parameters dialog (by form id), open the curve-fit dialog, or add a
   * transform. 'unavailable' entries are listed (greyed) but cannot be chosen yet.
   */
  action:
    | { type: 'params'; formId: string; /** Merged over the form's defaults, e.g. { method: 'nested_t' }. */ preset?: Record<string, unknown> }
    | { type: 'curve-fit'; equationId?: string }
    | { type: 'transform'; transformKind: string }
    | { type: 'unavailable'; reason: string };
  /** Search keywords besides the label. */
  keywords?: string;
}

export interface CatalogCategory {
  id: string;
  label: string;
  /** The table type this structure is entered on, shown beside the heading. */
  note?: string;
  /** Table kinds this category is "for" (expanded and listed first for these). */
  tableKinds: TableKind[];
  entries: CatalogEntry[];
}
