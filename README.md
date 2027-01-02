<div align="center">
  <img src="assets/panelwise-icon.svg" alt="Panelwise" width="96" height="96" />
  <h1>Panelwise</h1>
  <p><strong>A studio for publication figures, built panel by panel.</strong><br/>
  Lay out a multi-panel figure, then fill each panel with a graph, a recording, a blot or a schematic you draw right there. The data, statistics and fits behind every panel stay in the same project file. Built from Sigcurve</p>
</div>

---

## Download

**[Download the latest release](https://github.com/manubenjohny/panelwise/releases/latest)** for Windows, macOS or Linux. The release page says which file to pick. Panelwise is not yet signed with a paid Microsoft or Apple certificate, so the first time you open it Windows or macOS asks you to confirm; the release page shows how.

**[Download an example project](https://github.com/manubenjohny/panelwise/raw/main/examples/panelwise-example-figure.panelwise)** and open it in Panelwise: a nine-panel figure with a drawing, current and voltage recordings, curve fits, an ANOVA, an image and calcium imaging traces. All its data are simulated.

## Screenshots

Click a picture to see it full size.

<p>
  <img src="assets/panelwise-figure.webp" alt="The figure page: a 174 by 240 mm figure with drawings, scatter plots with fitted curves and a bar graph" width="275" />
  <img src="assets/panelwise-graph.png" alt="A bar graph with individual points and error bars on a logarithmic axis, with its style settings on the right" width="275" />
  <img src="assets/panelwise-results.png" alt="One-way ANOVA results with the ANOVA table and multiple comparisons" width="275" />
</p>

The figure page, with every panel at its printed size; a graph and its style settings; and the statistics, kept with the graph they belong to.

**Drawing schematics** ([download these five drawings](https://github.com/manubenjohny/panelwise/raw/main/examples/panelwise-example-schematics.panelwise) as a project; needs Panelwise 2.0.0 or later)

<p>
  <img src="assets/panelwise-schematics.png" alt="Five example drawings: a signal from a receptor to a gene, ubiquitin and the proteasome, channel gating, variants on a topology diagram, and an experiment timeline" width="415" />
  <img src="assets/panelwise-drawing-page.png" alt="The drawing page with its tools on the left, the drawing in the middle and the settings of the selected part on the right" width="415" />
</p>

Everything in the left picture was drawn in Panelwise with its own shapes; the proteins and variants in it are made up. The drawing page, on the right, opens in a window of its own beside the figure.

**Fitting an I–V curve** (simulated data; [download this example](https://github.com/manubenjohny/panelwise/raw/main/examples/panelwise-example-iv-fit.panelwise) to try it)

<p>
  <img src="assets/panelwise-fit-1-model.png" alt="The curve-fit window with the Boltzmann current-voltage model chosen, its equation and what each parameter means" width="275" />
  <img src="assets/panelwise-fit-2-curve.png" alt="Simulated calcium current density against voltage for a control and a drug, with fitted curves" width="275" />
  <img src="assets/panelwise-fit-3-values.png" alt="Fitted conductance, reversal potential, half-activation voltage and slope for the simulated data, with 95% confidence intervals" width="275" />
</p>

**1.** Pick a model from the list, or write your own equation. **2.** Click Fit, and the curves are drawn through the points. **3.** Read the values, each with its 95% confidence interval. All the data in these three pictures are simulated.

## What it does

- **Figures first.** A figure is a page at a real column width (1 column 85 mm, 1.5 column 120 mm, 2 column 174 mm) with a choice of layouts. Panels snap to a grid, axes can be aligned across panels, and white space is set in millimetres. Panels resize from any edge or corner and can carry a title on a shaded bar. The defaults are 8 pt text, 0.5 pt axes with rounded ends, and symbol sizes that read well in print. The groups on a graph can be dragged into any order, hidden, renamed and styled one by one (bars, boxes, symbols, lines and error bars) or all at once, without touching the data table. Titles, names and labels take subscripts, superscripts, italics and Greek letters (IC₅₀, Ca²⁺, ΔF/F₀), and every export keeps them.
- **Any panel type.**
  - Graphs from data tables (XY, column, grouped, nested, contingency, survival, parts of whole, multiple variables).
  - Continuous recordings (electrophysiology sweeps, ΔF/F and other imaging traces) drawn with scale bars instead of axes.
  - Images such as blots, gels and micrographs (PNG, JPEG, TIFF), with crop and scale bar.
  - Vector diagrams from Illustrator, Inkscape or BioRender (SVG, PDF, EPS), which come in without the empty page around them and can keep their text, line and symbol sizes while the panel is resized.
  - Schematics drawn in Panelwise: ready shapes and protein shapes, membranes, organelles, DNA, arrows, freeform drawing with editable points, gradients, and several states of one drawing (see below).
  - Text, arrows, lines, boxes and brackets.
- **Schematics with their sources.** Topology diagrams and domain maps start from a protein's UniProt entry, and variants you type are marked at their residue. Molecules are drawn from PDB or mmCIF files as clean outlines. Timelines show treatments or voltage protocols. Art from NIH BioArt Source, Bioicons and SciDraw keeps its maker, license and credit line.
- **Analysis next to the figure.**
  - t tests, one- and two-way ANOVA with the usual multiple-comparison methods, mixed-effects models, nonparametric tests, survival, ROC and contingency analyses.
  - Nonlinear regression with dose-response, binding and kinetics models, plus electrophysiology models: Boltzmann activation and inactivation, GHK, exponential decays and time courses.
  - Regularised fits and custom equations.
- **Recordings in.** Imports ABF, CSV/TSV and MATLAB `.fig` files. Recordings stay linked to the measurements taken from them (peaks, τ, area).
- **Figures out.** Vector SVG, PDF and EPS, or 300/600 DPI PNG and TIFF. Each graph also exports as a standalone R (`ggplot2`) or Python (`matplotlib`/`scipy`) script with its data, its drawing and the analyses it shows.
- **One file per project.** A project saves as `.panelwise.json`, or as a single `.panelwise` package when it holds images or diagrams. Projects saved by SigCurve (`.sigcurve.json`, `.sigcurve`) open as they are. Data tables can also be read from and written to Prism `.pzfx`/`.prism`, Excel and CSV.
- **Local-first.** Everything runs on your computer, in the desktop app or in a browser, and works offline. Internet access is off until you turn it on; then Panelwise goes online only where you press a button for it, for example to get a protein's entry from UniProt.

## Running it

Requires Node.js 22+. The desktop app also needs Rust and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm run build:core        # stat-core and stat-data, needed by everything else
npm run dev:web           # browser version at http://localhost:5173
npm run build:desktop     # desktop installers (MSI / NSIS on Windows, DMG on macOS, deb/rpm/AppImage on Linux)
```

Checks:

```bash
npm run typecheck         # TypeScript across all workspaces
npm test                  # unit, codec and numerical tests
npm run test:rust         # desktop backend tests
npm run test:e2e          # Playwright end-to-end tests
```

## Command line and AI agents

The same engine runs headless. After `npm run build`, the CLI is `panelwise` and the MCP server is `panelwise-mcp`. The old `sigcurve` and `sigcurve-mcp` names still work.

```bash
panelwise inspect recording.csv --json
panelwise fit figure1.panelwise.json --model log_inhibitor_4pl --ci profile --json
panelwise plot figure1.panelwise.json --out fig1a.pdf
panelwise eject figure1.panelwise.json --lang python --out reproduce_fig1.py
panelwise install-agent all --dry-run
```

See [docs/AGENT_INTEGRATION.md](docs/AGENT_INTEGRATION.md) for the MCP tools and their security model.

## Repository layout

```text
packages/
  stat-core/     statistics, regression, figure layout and scene graph (no DOM)
  stat-data/     file formats: project files, Prism tables, Excel/CSV, recordings, figure export, R/Python export
  mcp-server/    MCP server for AI agents
  cli/           command-line interface
apps/
  web/           the studio (React 19 + Vite)
  desktop/       Tauri v2 desktop shell
docs/            format specification, algorithm notes, agent integration
```

## Credits

Panelwise began as a fork of [SigCurve](https://github.com/jameshyojaelee/SigCurve) by the SigCurve contributors, released under the MIT License. Its statistics engine, file formats, Prism table interoperability, CLI and MCP server come from SigCurve. Panelwise rebuilt the app around figures. It added layouts, recordings, images and diagrams, MATLAB `.fig` import, electrophysiology fit models and a new interface. Thank you to the SigCurve authors for making their work open.

## Trademarks

GraphPad Prism, Adobe Illustrator, Inkscape, BioRender, MATLAB, Microsoft Excel, Microsoft PowerPoint and other product names are trademarks of their owners. Panelwise is an independent open-source project and is not affiliated with or endorsed by any of them.

## License

MIT. See [LICENSE](LICENSE), which keeps SigCurve's original copyright notice, and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
