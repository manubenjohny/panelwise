/**
 * Reactive Data Transform Pipeline & Analysis DAG Evaluator Barrel.
 */

export { applyTransformNode, applyTransformStep } from './transforms.js';
export { xyTableAsGrouped } from './tableViews.js';
export {
  applyRemoveOutliersStep,
  detectColumnOutliers,
  evaluateColumnAnalysis,
  extractColumnSamples,
  hasReplicateSubcolumns,
  type ColumnSample,
} from './columnAnalyses.js';

export {
  evaluateAnalysisNode,
  evaluateWorkspace,
  type EvaluateWorkspaceOptions,
  type WorkspaceEvaluationResult,
} from './evaluator.js';
