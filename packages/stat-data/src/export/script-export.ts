/** A script of a graph together with what it leaves out, for the places that tell the reader. */

import type { SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import type { ScriptLanguage } from './eject-coverage.js';
import { pythonScriptOf } from './eject-python.js';
import { rScriptOf } from './eject-r.js';
import { prepareScript } from './eject-scripts.js';
import type { ExportTargetRequest } from './export-target.js';

export interface GraphScript {
  code: string;
  /** An analysis the script does not run, or a graph it does not draw, in sentences. */
  notIncluded: string[];
  /** Marks of the graph the script's drawing does not have (brackets, tables below the axis). */
  notDrawn: string[];
}

export function exportGraphScript(
  workspace: SigCurveWorkspace,
  options: ExportTargetRequest & { defaultOutputFile?: string },
  language: ScriptLanguage,
): GraphScript {
  const prepared = prepareScript(workspace, options, language);
  const { plan, missing } = prepared;
  return {
    code: (language === 'r' ? rScriptOf : pythonScriptOf)(workspace, prepared, options),
    notIncluded: [...missing, ...(plan.kind === 'none' ? [`The script does not draw the graph. ${plan.why ?? ''}`.trim()] : [])],
    notDrawn: [...plan.omitted],
  };
}

/** What the scripts of a graph leave out, each sentence once, with the language when only one leaves it out. */
export function joinScriptNotes(r: readonly string[] | undefined, python: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const note of new Set([...(r ?? []), ...(python ?? [])])) {
    const inR = !r || r.includes(note);
    const inPython = !python || python.includes(note);
    out.push(inR && inPython ? note : `${note} (${inR ? 'R' : 'Python'} only)`);
  }
  return out;
}
