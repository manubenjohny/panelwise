/** The small pictures on the buttons of the drawing page. Drawn here, in the line style of the app's other icons. */
import type { ArrowKind, PartTool } from '@sigcurve/stat-core';

export type PageTool = 'select' | 'area' | PartTool | 'molecule' | 'artwork' | 'library';

export const TOOLS: ReadonlyArray<{ id: PageTool; title: string }> = [
  { id: 'select', title: 'Select and move' },
  { id: 'area', title: 'Select an area: drag a box around several parts. It can begin on top of a part, such as a cell' },
  { id: 'rect', title: 'Rectangle: click for the usual size, or drag it out to a size (with Shift: a square)' },
  { id: 'ellipse', title: 'Ellipse: click for the usual size, or drag it out to a size (with Shift: a circle)' },
  { id: 'shape', title: 'More shapes: triangles, polygons, parts of a circle, block arrows, stars, callouts, flow-chart shapes, signs, brackets, and shapes that come with a gradient' },
  { id: 'line', title: 'Line' },
  { id: 'curve', title: 'Curve: click point after point, and the curve runs smooth through them. Double-click or Enter ends it; a click on the first point closes it' },
  { id: 'freeform', title: 'Freeform shape: click corner after corner. A click on the first corner closes the shape; double-click or Enter ends it as a line' },
  { id: 'scribble', title: 'Freehand: hold the mouse down and draw. End where you began to close the shape' },
  { id: 'arrow', title: 'Arrow' },
  { id: 'reaction', title: 'Reaction arrow: an equilibrium of two half arrows. Its settings turn it into a reversible, a half or a double-headed arrow' },
  { id: 'inhibit', title: 'Blocking line' },
  { id: 'connector', title: 'Connector: an arrow from one part to another that finds its way around what lies between, and stays on both' },
  { id: 'label', title: 'Label' },
  { id: 'ion', title: 'Ion' },
  { id: 'ions', title: 'Ions, many at once' },
  { id: 'marker', title: 'Marker' },
  { id: 'membrane', title: 'Membrane' },
  { id: 'cell', title: 'Cell' },
  { id: 'vesicle', title: 'Vesicle' },
  { id: 'strand', title: 'DNA, RNA or a filament along a line: drag from its start to its end' },
  { id: 'organelle', title: 'Organelle: a nucleus, a mitochondrion, ER or a Golgi' },
  { id: 'topology', title: 'Topology of a membrane protein: helices, loops and tails, no structure needed' },
  { id: 'domains', title: 'Domain map: a protein as a bar with its domains, no structure needed' },
  { id: 'timeline', title: 'Timeline: the course of an experiment or a protocol, in rows over an axis of time' },
  { id: 'protein', title: 'Protein shape: receptors, ion channels, a transporter, a pump, kinases, a phosphatase, ubiquitin ligases, a proteasome, an antibody, a nanobody, a fluorescent protein and more' },
  { id: 'ptm', title: 'Modification: click the protein, shape or molecule that carries it. A phosphate, ubiquitin, a lipid anchor, a glycan' },
  { id: 'molecule', title: 'Molecule from a structure file…' },
  { id: 'artwork', title: 'Art from an SVG file…' },
  { id: 'library', title: 'Library: ready scenes and items of the starter set, your own saved items, and saving the selected parts' },
];

const frame = {
  width: 18,
  height: 18,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.3,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export function ToolIcon({ tool }: { tool: PageTool }) {
  switch (tool) {
    case 'select':
      return (
        <svg {...frame}>
          <path d="M3.5 2.2l8.8 5.4-3.9 1-1.9 3.7z" />
        </svg>
      );
    case 'area':
      return (
        <svg {...frame}>
          <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1" strokeDasharray="2.1 1.9" />
          <path d="M6.3 5.6l4.8 2.9-2.1.6-1 2z" fill="currentColor" />
        </svg>
      );
    case 'rect':
      return (
        <svg {...frame}>
          <rect x="2.5" y="4" width="11" height="8" rx="1" />
        </svg>
      );
    case 'ellipse':
      return (
        <svg {...frame}>
          <ellipse cx="8" cy="8" rx="5.8" ry="4.2" />
        </svg>
      );
    case 'line':
      return (
        <svg {...frame}>
          <path d="M3.2 12.8l9.6-9.6" />
          <rect x="1.9" y="11.5" width="2.6" height="2.6" fill="currentColor" stroke="none" />
          <rect x="11.5" y="1.9" width="2.6" height="2.6" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'curve':
      return (
        <svg {...frame}>
          <path d="M2 11.5c1.6-7.5 4-7.5 6-3.5s4.4 4 6-3.5" />
        </svg>
      );
    case 'arrow':
      return (
        <svg {...frame}>
          <path d="M3 13l9.5-9.5" />
          <path d="M7.8 3.2h5v5" />
        </svg>
      );
    case 'reaction':
      return (
        <svg {...frame}>
          <path d="M2 6.4h12l-4-3.2" />
          <path d="M14 9.6H2l4 3.2" />
        </svg>
      );
    case 'connector':
      return (
        <svg {...frame}>
          <path d="M2.5 12.5h5.5v-8h4.5" />
          <path d="M10.3 2.3l2.4 2.2-2.4 2.2" />
        </svg>
      );
    case 'inhibit':
      return (
        <svg {...frame}>
          <path d="M3 13l8.2-8.2" />
          <path d="M8.8 2.4l4.8 4.8" />
        </svg>
      );
    case 'label':
      return (
        <svg {...frame}>
          <path d="M3.5 4.5v-1h9v1" />
          <path d="M8 3.5v9" />
          <path d="M6.4 12.5h3.2" />
        </svg>
      );
    case 'ion':
      return (
        <svg {...frame}>
          <circle cx="6.8" cy="9.2" r="3.8" />
          <path d="M12.2 2.6v3.2" />
          <path d="M10.6 4.2h3.2" />
        </svg>
      );
    case 'ions':
      return (
        <svg {...frame}>
          <circle cx="4" cy="5" r="1.6" />
          <circle cx="10.6" cy="3.8" r="1.6" />
          <circle cx="7.4" cy="8.6" r="1.6" />
          <circle cx="12.4" cy="10.4" r="1.6" />
          <circle cx="4.2" cy="12" r="1.6" />
        </svg>
      );
    case 'artwork':
      return (
        <svg {...frame}>
          <rect x="2" y="2.5" width="12" height="11" rx="1.2" />
          <circle cx="5.6" cy="6" r="1.2" />
          <path d="M2.4 11.6l3.4-3 2.4 2 2.6-3.2 2.8 3.6" />
        </svg>
      );
    case 'library':
      return (
        <svg {...frame}>
          <path d="M2.5 2.5v11M5.5 2.5v11M8.2 3.2l3.4 10.2" />
          <path d="M11.4 2.6l2.6 10.6" />
        </svg>
      );
    case 'strand':
      return (
        <svg {...frame}>
          <path d="M1.5 5.2c2.2 0 2.2 5.6 4.4 5.6s2.2-5.6 4.3-5.6 2.2 5.6 4.3 5.6" />
          <path d="M1.5 10.8c2.2 0 2.2-5.6 4.4-5.6s2.2 5.6 4.3 5.6 2.2-5.6 4.3-5.6" />
        </svg>
      );
    case 'organelle':
      return (
        <svg {...frame}>
          <rect x="1.5" y="4" width="13" height="8" rx="4" />
          <path d="M4.2 6.2c1 0 1 3.6 2 3.6s1-3.6 2-3.6 1 3.6 2 3.6 1-3.6 1.8-3.6" />
        </svg>
      );
    case 'protein':
      return (
        <svg {...frame}>
          <path d="M7.2 14V8.6L3.4 3.4M8.8 14V8.6l3.8-5.2" />
          <path d="M1.9 5.4l2.6 3.5M14.1 5.4l-2.6 3.5" />
        </svg>
      );
    case 'ptm':
      return (
        <svg {...frame}>
          <circle cx="8" cy="5.6" r="3.4" />
          <path d="M7 7.4V3.9h1.2a1.05 1.05 0 010 2.1H7" />
          <path d="M8 9v2.6M3 13.2c1.4-2 8.6-2 10 0" />
        </svg>
      );
    case 'shape':
      return (
        <svg {...frame}>
          <path d="M8 1.6l3.3 5.6H4.7z" />
          <rect x="1.7" y="9.2" width="5" height="5" rx="0.6" />
          <circle cx="11.6" cy="11.7" r="2.6" />
        </svg>
      );
    case 'freeform':
      return (
        <svg {...frame}>
          <path d="M2.8 12.6L4.2 4.2l4.6 2.9 3.6-4.4 1 9.3z" />
          <circle cx="4.2" cy="4.2" r="0.9" fill="currentColor" />
          <circle cx="8.8" cy="7.1" r="0.9" fill="currentColor" />
          <circle cx="12.4" cy="2.7" r="0.9" fill="currentColor" />
        </svg>
      );
    case 'scribble':
      return (
        <svg {...frame}>
          <path d="M1.8 11.2c1-5.6 3.2-6.8 4-2.2.6 3.6 2 4.2 3 .2.9-3.6 2.6-4.4 5.4-1.4" />
          <path d="M11.2 13.8l3-3" />
        </svg>
      );
    case 'timeline':
      return (
        <svg {...frame}>
          <path d="M1.5 12.5h13M3 12.5v1.3M8 12.5v1.3M13 12.5v1.3" />
          <rect x="2.6" y="3" width="6.2" height="2.8" rx="0.6" />
          <path d="M2 10h3.2V7.4h4V10h4.8" />
        </svg>
      );
    case 'domains':
      return (
        <svg {...frame}>
          <path d="M1.5 8h1.7M7.2 8h1.9M12.8 8h1.7" />
          <rect x="3.2" y="5.6" width="4" height="4.8" rx="0.6" />
          <rect x="9.1" y="5.6" width="3.7" height="4.8" rx="0.6" />
          <path d="M5.2 5.6V3.4" />
          <circle cx="5.2" cy="2.7" r="0.7" />
        </svg>
      );
    case 'topology':
      return (
        <svg {...frame}>
          <path d="M1.5 8h1.4M13.1 8h1.4" />
          <rect x="3" y="4.6" width="2.3" height="6.8" rx="0.5" />
          <rect x="6.85" y="4.6" width="2.3" height="6.8" rx="0.5" />
          <rect x="10.7" y="4.6" width="2.3" height="6.8" rx="0.5" />
          <path d="M4.15 4.6c0-2.6 3.85-2.6 3.85 0M8 11.4c0 2.6 3.85 2.6 3.85 0" />
        </svg>
      );
    case 'marker':
      return (
        <svg {...frame}>
          <path d="M8 2.2l1.7 3.7 4 .4-3 2.7.9 4-3.6-2.1-3.6 2.1.9-4-3-2.7 4-.4z" />
        </svg>
      );
    case 'membrane':
      return (
        <svg {...frame}>
          <circle cx="3.5" cy="4.2" r="1.3" />
          <circle cx="8" cy="4.2" r="1.3" />
          <circle cx="12.5" cy="4.2" r="1.3" />
          <circle cx="3.5" cy="11.8" r="1.3" />
          <circle cx="8" cy="11.8" r="1.3" />
          <circle cx="12.5" cy="11.8" r="1.3" />
          <path d="M3.5 5.5v2M8 5.5v2M12.5 5.5v2M3.5 10.5v-2M8 10.5v-2M12.5 10.5v-2" />
        </svg>
      );
    case 'cell':
      return (
        <svg {...frame}>
          <ellipse cx="8" cy="8" rx="6.2" ry="4.8" />
          <ellipse cx="8" cy="8" rx="4.6" ry="3.2" />
        </svg>
      );
    case 'vesicle':
      return (
        <svg {...frame}>
          <circle cx="8" cy="8" r="4.6" />
          <circle cx="8" cy="8" r="2.8" />
        </svg>
      );
    case 'molecule':
      return (
        <svg {...frame}>
          <path d="M4.6 3.6c2-1.5 5-1 6.2 1 1.1 2 2.6 2.6 2 5-.6 2.4-3.3 3.5-5.6 2.9-2.3-.6-4.3-1-4.6-3.4-.3-2.3.4-4.2 2-5.5z" />
          <path d="M6.2 6.4c1.2-.8 2.6-.6 3.3.5" />
        </svg>
      );
  }
}

export function StepIcon({ up }: { up: boolean }) {
  return (
    <svg {...frame} width={14} height={14}>
      <path d={up ? 'M4 9.8l4-4 4 4' : 'M4 6.2l4 4 4-4'} />
    </svg>
  );
}

export function BackIcon() {
  return (
    <svg {...frame} width={14} height={14}>
      <path d="M9.6 3.4L5 8l4.6 4.6" />
    </svg>
  );
}

/** The kinds of arrow as they look, lying across. */
export function ArrowKindIcon({ kind }: { kind: ArrowKind }) {
  const line = {
    arrow: 'M2 8h12M10.5 5l3.5 3-3.5 3',
    both: 'M2 8h12M10.5 5l3.5 3-3.5 3M5.5 5L2 8l3.5 3',
    half: 'M2 8h12l-3.8-3.4',
    equilibrium: 'M2 6.4h12l-3.6-3M14 9.6H2l3.6 3',
    reversible: 'M2 5h12M11.2 2.6L14 5l-2.8 2.4M14 11H2M4.8 8.6L2 11l2.8 2.4',
    blocks: 'M2 8h11.5M13.5 4v8',
  }[kind];
  return (
    <svg {...frame}>
      <path d={line} />
    </svg>
  );
}
