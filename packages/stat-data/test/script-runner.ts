/**
 * Runs exported scripts in Python or R and reads back what they drew: the points, the error bars, the
 * lines and what they printed. Python and R come from SIGCURVE_PYTHON and SIGCURVE_RSCRIPT, or the PATH.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export interface DrawnByScript {
  stdout: string;
  /** Symbols: where each one is, with its shape. */
  points: { x: number; y: number; shape: string }[];
  /** Upright strokes (error bars without their caps): where they start and end. */
  bars: { x: number; from: number; to: number }[];
  /** Lines through two or more places. */
  lines: { x: number[]; y: number[] }[];
}

const works = (command: string, args: string[]): boolean => {
  const run = spawnSync(command, args, { encoding: 'utf8', timeout: 60_000, windowsHide: true });
  return run.status === 0;
};
const first = (candidates: (string | undefined)[], args: string[]): string | null => candidates.find((c) => c && works(c, args)) ?? null;

export const PYTHON = first([process.env.SIGCURVE_PYTHON, 'python3', 'python'], ['-c', 'import numpy, pandas, scipy, matplotlib']);
export const RSCRIPT = first([process.env.SIGCURVE_RSCRIPT, 'Rscript'], ['-e', 'library(ggplot2)']);

const PY_DRIVER = String.raw`
import contextlib, glob, io, json, os, runpy, sys
os.environ["MPLBACKEND"] = "Agg"
import numpy as np
from matplotlib.collections import LineCollection
folder = sys.argv[1]
result = {}
for f in sorted(glob.glob(os.path.join(folder, "case-*.py"))):
    out = io.StringIO()
    sys.argv = [f, f[:-3] + ".svg"]
    with contextlib.redirect_stdout(out):
        ns = runpy.run_path(f, run_name="__main__")
    points, bars, lines = [], [], []
    ax = ns.get("ax")
    for l in ax.lines if ax is not None else []:
        x, y = (np.asarray(v, dtype=float) for v in l.get_data())
        if l.get_linestyle() == "None":
            if l.get_marker() != "_":
                points += [{"x": a, "y": b, "shape": str(l.get_marker())} for a, b in zip(x.tolist(), y.tolist())]
        elif len(x) > 1:
            lines.append({"x": x.tolist(), "y": y.tolist()})
    for c in ax.collections if ax is not None else []:
        if isinstance(c, LineCollection):
            bars += [{"x": s[0][0], "from": s[0][1], "to": s[1][1]} for s in c.get_segments() if len(s) == 2 and s[0][0] == s[1][0]]
    result[os.path.basename(f)[5:-3]] = {"stdout": out.getvalue(), "points": points, "bars": bars, "lines": lines}
    import matplotlib.pyplot as plt
    plt.close("all"); plt.rcdefaults()
print("RESULT " + json.dumps(result))
`;

const R_DRIVER = String.raw`
folder <- commandArgs(trailingOnly = TRUE)[1]
numbers <- function(v) paste0("[", paste(format(as.numeric(v), digits = 15, scientific = TRUE, trim = TRUE), collapse = ","), "]")
text <- function(v) paste0('"', gsub("\n", "\\\\n", gsub("\t", " ", gsub('"', '\\\\"', gsub("\\\\", "\\\\\\\\", paste(v, collapse = "\n"))))), '"')
cases <- character(0)
for (f in sort(list.files(folder, pattern = "^case-.*[.]R$", full.names = TRUE))) {
  env <- new.env(parent = globalenv())
  env$commandArgs <- function(...) sub("[.]R$", ".pdf", f)
  out <- capture.output(suppressMessages(source(f, local = env, encoding = "UTF-8")))
  points <- bars <- lines <- character(0)
  if (!is.null(env$p)) {
    built <- ggplot2::ggplot_build(env$p)$data
    for (i in seq_along(built)) {
      d <- built[[i]]
      kind <- class(env$p$layers[[i]]$geom)[1]
      if (kind == "GeomPoint") {
        d <- d[is.finite(d$x) & is.finite(d$y), ]
        if (nrow(d) > 0) points <- c(points, sprintf('{"x":%.15g,"y":%.15g,"shape":"%s"}', as.numeric(d$x), as.numeric(d$y), as.character(d$shape)))
      } else if (kind == "GeomSegment") {
        d <- d[d$x == d$xend, ]
        if (nrow(d) > 0) bars <- c(bars, sprintf('{"x":%.15g,"from":%.15g,"to":%.15g}', as.numeric(d$x), d$y, d$yend))
      } else if (kind %in% c("GeomLine", "GeomPath")) {
        for (g in split(d, d$group)) if (nrow(g) > 1) lines <- c(lines, sprintf('{"x":%s,"y":%s}', numbers(g$x), numbers(g$y)))
      }
    }
  }
  one <- function(v) paste0("[", paste(v, collapse = ","), "]")
  cases <- c(cases, sprintf('"%s":{"stdout":%s,"points":%s,"bars":%s,"lines":%s}', sub("^case-(.*)[.]R$", "\\1", basename(f)), text(out), one(points), one(bars), one(lines)))
}
cat("RESULT {", paste(cases, collapse = ","), "}\n", sep = "")
`;

/** Runs the scripts, all in one process, and gives what each of them drew and printed. */
export function runScripts(language: 'python' | 'r', scripts: Record<string, string>): Record<string, DrawnByScript> {
  const command = language === 'python' ? PYTHON : RSCRIPT;
  if (!command) throw new Error(`${language} is not installed`);
  const folder = mkdtempSync(path.join(tmpdir(), 'panelwise-scripts-'));
  try {
    const ext = language === 'python' ? 'py' : 'R';
    for (const [name, code] of Object.entries(scripts)) writeFileSync(path.join(folder, `case-${name}.${ext}`), code, 'utf8');
    const driver = path.join(folder, `driver.${ext}`);
    writeFileSync(driver, language === 'python' ? PY_DRIVER : R_DRIVER, 'utf8');
    const out = execFileSync(command, [driver, folder.replaceAll('\\', '/')], { cwd: folder, encoding: 'utf8', timeout: 240_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    return JSON.parse(out.slice(out.lastIndexOf('RESULT ') + 7)) as Record<string, DrawnByScript>;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
