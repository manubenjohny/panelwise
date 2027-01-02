/**
 * Reproducible R / Python / CLI Code Bundle Exporter (`.zip`) & CLI / Snakemake Batch Generator.
 *
 * Pure TypeScript (zero DOM, zero Node builtins; `fflate` ZIP `PK\x03\x04`).
 * Generates a self-contained reproducibility archive containing:
 * - `data.csv` — RFC 4180 tidy long-format dataset (preserving active exclusion flags)
 * - `analysis.R` — standalone reproducible R script (`ggplot2` + `sessionInfo()`)
 * - `analysis.py` — standalone reproducible Python script (`numpy` + `pandas` + `scipy` + `matplotlib`)
 * - `figure.svg` — publication vector figure rendered from the live SceneGraph
 * - `methods.txt` — manuscript-ready Statistical Methods paragraph
 * - `run_batch.sh` — executable `panelwise batch` + `panelwise audit` shell script
 * - `README_REPRODUCE.md` — concise bioinformatician reproduction & Snakemake guide
 * - `workspace.panelwise.json` — canonical lossless `.panelwise.json` template (optional, default true)
 */

import { strToU8, zipSync, type Zippable } from 'fflate';
import {
  auditStudyIntegrity,
  buildLayoutScene,
  buildPlotScene,
  createEmptySceneDocument,
  evaluateWorkspace,
  generateWorkspaceMethodsSection,
  getOrCreateLayer,
  type AnalysisResult,
  type SceneDocument,
  PANELWISE_VERSION,
  plainTextDeep,
  plotAnalysisIds,
} from '@sigcurve/stat-core';
import {
  countActiveExclusions,
  type DataTable,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core/schema';
import { serializeTableToTidyCsv } from '../codecs/csv.js';
import { serializeWorkspace } from '../codecs/workspace.js';
import { exportGraphScript, joinScriptNotes } from './script-export.js';
import { exportSceneToSvg } from './svg.js';
import { resolveExportTarget } from './export-target.js';

export interface CliBatchSnippetOptions {
  /** Workspace template filename used in commands (defaults to `<slug>.panelwise.json`). */
  templateFilename?: string;
  /** Glob pattern for plate/cohort batch inputs (default: `plates/*.csv`). */
  inputGlob?: string;
  /** Output figure format for `panelwise batch` (default: `svg`). */
  figureFormat?: 'svg' | 'pdf' | 'eps' | 'png' | 'tiff';
  /** Output directory for batch artifacts (default: `./batch_out`). */
  outDir?: string;
  /** Include commented Snakemake rule template. Default: `true`. */
  includeSnakemake?: boolean;
}

export interface ReproducibleBundleOptions {
  tableId?: string;
  analysisId?: string;
  plotId?: string;
  layoutId?: string;
  title?: string;
  author?: string;
  createdAt?: string;
  /** Optional pre-rendered SVG markup (auto-rendered from workspace SceneGraph if omitted). */
  figureSvg?: string;
  /** Optional pre-generated Methods text (auto-generated if omitted). */
  methodsText?: string;
  /** Include canonical `workspace.panelwise.json` template so `run_batch.sh` runs directly. Default: `true`. */
  includeWorkspaceJson?: boolean;
}

export interface ReproducibleBundleResult {
  filename: string;
  mimeType: 'application/zip';
  bytes: Uint8Array;
  files: string[];
  summary: {
    title: string;
    tableName: string;
    tableKind: string;
    reviewerScore: number;
    reviewerGrade: string;
    byteLength: number;
    fileCount: number;
  };
}

function slugifyBundleName(raw: string, fallback = 'sigcurve-study'): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return clean || fallback;
}

function buildFallbackBundleScene(title: string): SceneDocument {
  const doc = createEmptySceneDocument(89, 65, {
    backgroundColor: '#FFFFFF',
    metadata: { title },
  });
  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: 89,
    height: 65,
    fill: '#FFFFFF',
  });
  getOrCreateLayer(doc, 'annotations').nodes.push({
    kind: 'text',
    x: 44.5,
    y: 32.5,
    text: title.slice(0, 64),
    fontFamily: 'Arial, Helvetica, sans-serif',
    fontSizePt: 8,
    fontWeight: 'bold',
    fill: '#111114',
    textAnchor: 'middle',
  });
  return doc;
}

function renderWorkspaceFigureSvg(
  ws: SigCurveWorkspace,
  resolvedTables: Record<string, DataTable>,
  options: ReproducibleBundleOptions,
): string {
  if (options.figureSvg) return options.figureSvg;
  const results = ws.computedSnapshot?.results ?? {};

  if (options.layoutId) {
    const layout = ws.layouts.find((l) => l.id === options.layoutId);
    if (layout) {
      return exportSceneToSvg(buildLayoutScene(layout, ws));
    }
  }

  const plot =
    (options.plotId ? ws.plots.find((p) => p.id === options.plotId) : undefined) ?? ws.plots[0];
  if (plot) {
    const tbl = resolvedTables[plot.sourceId] ?? ws.tables.find((t) => t.id === plot.sourceId);
    if (tbl) {
      const linkedResults: AnalysisResult[] = plotAnalysisIds(plot, ws.analyses)
        .map((id) => results[id])
        .filter((r): r is AnalysisResult => Boolean(r));
      const scene = buildPlotScene(plot, tbl, linkedResults);
      return exportSceneToSvg(scene);
    }
  }

  return exportSceneToSvg(buildFallbackBundleScene(options.title ?? ws.name));
}

const ALLOWED_FIG_FORMATS = new Set(['svg', 'pdf', 'png', 'eps', 'tiff']);

function sanitizeShellComment(s: string): string {
  return s.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
}

function shellSingleQuote(s: string): string {
  const singleLine = s.replace(/[\r\n\u2028\u2029]+/g, ' ');
  return `'${singleLine.replace(/'/g, "'\\''")}'`;
}

/**
 * Generate a ready-to-run `panelwise` CLI batch shell script and Snakemake workflow snippet
 * for repeating this workspace's analysis & figure style across multiple plates/cohorts.
 */
export function generateCliBatchSnippet(
  workspace: SigCurveWorkspace,
  options: CliBatchSnippetOptions = {},
): string {
  const slug = slugifyBundleName(workspace.name);
  const templateFile = (options.templateFilename ?? `${slug}.panelwise.json`).replace(/[\r\n\u2028\u2029]+/g, ' ');
  const inputGlob = (options.inputGlob ?? 'plates/*.csv').replace(/[\r\n\u2028\u2029]+/g, ' ');
  const rawFormat = String(options.figureFormat ?? 'svg').trim().toLowerCase();
  const figFormat = ALLOWED_FIG_FORMATS.has(rawFormat) ? rawFormat : 'svg';
  const outDir = (options.outDir ?? './batch_out').replace(/[\r\n\u2028\u2029]+/g, ' ');
  const includeSnakemake = options.includeSnakemake ?? true;
  const primaryTable = workspace.tables[0];

  const lines: string[] = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    `# =============================================================================`,
    `# Panelwise Reproducible CLI & Batch Pipeline — ${sanitizeShellComment(workspace.name)}`,
    ...(primaryTable
      ? [`# Template Table: ${sanitizeShellComment(primaryTable.name)} (${primaryTable.kind})`]
      : []),
    `# Install CLI: npm install -g @sigcurve/cli   (or run via npx @sigcurve/cli)`,
    `# =============================================================================`,
    '',
    `TEMPLATE=${shellSingleQuote(templateFile)}`,
    `OUT_DIR=${shellSingleQuote(outDir)}`,
    `FIG_FORMAT=${shellSingleQuote(figFormat)}`,
    'mkdir -p "$OUT_DIR"',
    '',
    '# 1. Inspect workspace structure & verify deterministic scientific self-test',
    'panelwise inspect "$TEMPLATE"',
    'panelwise audit "$TEMPLATE" --min-score 80',
    '',
    '# 2. Render publication vector figure from canonical workspace',
    `panelwise render "$TEMPLATE" --format "$FIG_FORMAT" --out "$OUT_DIR/${slug}.${figFormat}"`,
    '',
    '# 3. Batch-apply this workspace template across multiple plate CSVs / Prism files',
    `#    Usage: ./run_batch.sh ${sanitizeShellComment(inputGlob)}`,
    'if [ "$#" -gt 0 ]; then',
    `  panelwise batch "$TEMPLATE" "$@" --format "$FIG_FORMAT" --out "$OUT_DIR"`,
    'else',
    `  printf '%s\\n' ${shellSingleQuote(`Tip: pass plate files to batch-process, e.g.: panelwise batch "${templateFile}" ${inputGlob} --format ${figFormat} --out "${outDir}"`)}`,
    'fi',
    '',
    '# 4. Export full reproducible R/Python/SVG/Methods .zip archive',
    `# panelwise bundle "$TEMPLATE" --out "$OUT_DIR/${slug}-repro.zip"`,
  ];

  if (includeSnakemake) {
    lines.push(
      '',
      '# -----------------------------------------------------------------------------',
      '# Snakemake Rule (copy into your Snakefile for reproducible multi-plate DAGs)',
      '# -----------------------------------------------------------------------------',
      '# rule panelwise_batch_plate:',
      '#     input:',
      `#         template = ${JSON.stringify(templateFile)},`,
      '#         plate    = "plates/{sample}.csv"',
      '#     output:',
      `#         ws  = ${JSON.stringify(`${outDir}/{sample}.panelwise.json`)},`,
      `#         fig = ${JSON.stringify(`${outDir}/{sample}.${figFormat}`)}`,
      '#     shell:',
      `#         "panelwise batch {input.template} {input.plate} --format ${figFormat} --out {params.out_dir}"`,
    );
  }

  return lines.join('\n') + '\n';
}

/**
 * Export a self-contained reproducible `.zip` code bundle (`PK\x03\x04`) using pure-TS `fflate`.
 *
 * Includes `data.csv`, `analysis.R`, `analysis.py`, `figure.svg`, `methods.txt`,
 * `run_batch.sh`, `README_REPRODUCE.md` (and `workspace.panelwise.json` by default).
 */
export function exportReproducibleCodeBundle(
  workspace: SigCurveWorkspace,
  options: ReproducibleBundleOptions = {},
): ReproducibleBundleResult {
  const evalRes = evaluateWorkspace(workspace);
  const evaluatedWs: SigCurveWorkspace = {
    ...workspace,
    computedSnapshot: evalRes.snapshot,
  };

  // A figure is about the graphs on it: its first panel's graph decides the data, unless a
  // graph or table is named. A missing source is refused, never filled from another table.
  const layout = options.layoutId ? evaluatedWs.layouts.find((l) => l.id === options.layoutId) : undefined;
  const figurePlotId = !options.plotId && !options.tableId
    ? layout?.panels.map((p) => p.plotId).find((id) => id && evaluatedWs.plots.some((pl) => pl.id === id))
    : undefined;
  const { plot, table, sourceId } = plainTextDeep(resolveExportTarget(
    evaluatedWs,
    { plotId: options.plotId ?? figurePlotId, tableId: options.tableId, analysisId: options.analysisId },
    evalRes.resolvedTables,
  ));

  if (!table) {
    throw new Error('Cannot export reproducible code bundle: workspace contains no data tables');
  }

  const title = options.title?.trim() || evaluatedWs.name;
  const slug = slugifyBundleName(title);
  const createdAt = options.createdAt ?? evaluatedWs.updatedAt ?? new Date().toISOString();
  const audit = auditStudyIntegrity(evaluatedWs);
  const activeExclusions = countActiveExclusions(table);

  const dataCsv = serializeTableToTidyCsv(table, { neutralizeFormulas: true });
  const target = { tableId: sourceId, analysisId: options.analysisId, plotId: plot?.id };
  const scriptR = exportGraphScript(evaluatedWs, { ...target, defaultOutputFile: 'figure_r.pdf' }, 'r');
  const scriptPy = exportGraphScript(evaluatedWs, { ...target, defaultOutputFile: 'figure_py.svg' }, 'python');
  const analysisR = scriptR.code;
  const analysisPy = scriptPy.code;
  const scriptNotes = [
    ...joinScriptNotes(scriptR.notIncluded, scriptPy.notIncluded),
    ...joinScriptNotes(scriptR.notDrawn, scriptPy.notDrawn).map((n) => `On the graph in the project and not drawn by the scripts: ${n}.`),
  ];
  const figureSvg = renderWorkspaceFigureSvg(evaluatedWs, evalRes.resolvedTables, options);
  const methodsSection = generateWorkspaceMethodsSection(
    evaluatedWs,
    evalRes.snapshot.results,
    evalRes.resolvedTables,
    { softwareVersion: PANELWISE_VERSION },
  );
  const methodsText =
    (options.methodsText?.trim() || methodsSection.fullText || 'Statistical analysis performed in Panelwise.') +
    '\n';

  const includeWorkspaceJson = options.includeWorkspaceJson ?? true;
  const templateName = includeWorkspaceJson
    ? 'workspace.panelwise.json'
    : `${slug}.panelwise.json`;

  const runBatchSh = generateCliBatchSnippet(evaluatedWs, {
    templateFilename: templateName,
    figureFormat: 'svg',
    includeSnakemake: true,
  });

  const readmeLines: string[] = [
    `# Reproducible Analysis Bundle — ${title}`,
    '',
    `- **Generated by:** Panelwise ${PANELWISE_VERSION}`,
    `- **Timestamp:** ${createdAt}`,
    ...(options.author ? [`- **Author:** ${options.author}`] : []),
    `- **Primary Table:** ${table.name} (\`${table.kind}\`, ${activeExclusions} active exclusion${activeExclusions === 1 ? '' : 's'})`,
    `- **Reviewer #2 Integrity Score:** ${audit.score}/100 (Grade ${audit.grade}; ${audit.criticalCount} critical, ${audit.warningCount} warning)`,
    '',
    '## Included Files',
    '',
    '| File | Description |',
    '| --- | --- |',
    '| `data.csv` | Tidy long-format RFC 4180 dataset (ready for `readr::read_csv()` / `pd.read_csv()`) |',
    '| `analysis.R` | Standalone R script: draws the graph with `ggplot2` and runs the analyses it shows, if any |',
    '| `analysis.py` | Standalone Python script: the same with `numpy`, `pandas`, `scipy` and `matplotlib` |',
    '| `figure.svg` | Publication vector figure rendered directly from Panelwise SceneGraph |',
    '| `methods.txt` | Manuscript-ready Statistical Methods paragraph |',
    '| `run_batch.sh` | Reproducible `panelwise batch` CLI + Snakemake template |',
    ...(includeWorkspaceJson
      ? ['| `workspace.panelwise.json` | Canonical lossless Panelwise workspace for round-trip edits & `panelwise batch` |']
      : []),
    '',
    ...(scriptNotes.length ? ['## What the scripts leave out', '', ...scriptNotes.map((n) => `- ${n}`), ''] : []),
    '## Quick Reproduction',
    '',
    '### R',
    '```bash',
    'Rscript analysis.R figure_r.pdf',
    '```',
    '',
    '### Python',
    '```bash',
    'python3 analysis.py figure_py.svg',
    '```',
    '',
    '### Panelwise CLI Batch (Multi-Plate)',
    '```bash',
    'chmod +x run_batch.sh',
    './run_batch.sh plates/*.csv',
    '```',
    '',
  ];
  const readmeMd = readmeLines.join('\n');

  const entries: Zippable = {
    'data.csv': strToU8(dataCsv),
    'analysis.R': strToU8(analysisR),
    'analysis.py': strToU8(analysisPy),
    'figure.svg': strToU8(figureSvg),
    'methods.txt': strToU8(methodsText),
    'run_batch.sh': strToU8(runBatchSh),
    'README_REPRODUCE.md': strToU8(readmeMd),
  };

  if (includeWorkspaceJson) {
    entries['workspace.panelwise.json'] = strToU8(
      serializeWorkspace(evaluatedWs, { stripComputedSnapshot: true, pretty: true }),
    );
  }

  const bytes = zipSync(entries, { level: 6 });
  const files = Object.keys(entries);

  return {
    filename: `${slug}-repro-bundle.zip`,
    mimeType: 'application/zip',
    bytes,
    files,
    summary: {
      title,
      tableName: table.name,
      tableKind: table.kind,
      reviewerScore: audit.score,
      reviewerGrade: audit.grade,
      byteLength: bytes.byteLength,
      fileCount: files.length,
    },
  };
}
