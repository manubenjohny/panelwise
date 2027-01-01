/**
 * The kinds of the tools that have many: ready shapes, ready protein shapes, and modifications of a protein.
 * Each kind is a button with a small picture, drawn by the same code that draws it on the page.
 */
import { Fragment } from 'react';
import {
  PROTEIN_GROUPS,
  READY_SHAPES,
  READY_SHAPE_GROUPS,
  readyShapePart,
  layoutProtein,
  layoutPtm,
  PROTEIN_DEFAULTS,
  PROTEIN_KINDS,
  PTM_DEFAULTS,
  ptmBox,
  type BioPiece,
  type PathCommand,
  type ProteinKind,
  type PtmKind,
} from '@sigcurve/stat-core';

/** One modification as it is offered: a kind, and for some a chain or a form to start with. */
export interface PtmChoice {
  id: string;
  kind: PtmKind;
  /** Short, for a button. */
  label: string;
  /** Whole, for a name beside a picture and for a tooltip. */
  title: string;
  count?: number;
  form?: 'high-mannose' | 'complex';
}

/** What is offered, in the order of the list: the lettered marks, the lipid anchors, the glycans. */
export const PTM_CHOICES: readonly PtmChoice[] = [
  { id: 'phosphate', kind: 'phosphate', label: 'P', title: 'Phosphate' },
  { id: 'ubiquitin', kind: 'ubiquitin', label: 'Ub', title: 'Ubiquitin' },
  { id: 'poly-ubiquitin', kind: 'ubiquitin', label: 'Poly-Ub', title: 'Poly-ubiquitin', count: 4 },
  { id: 'sumo', kind: 'sumo', label: 'SUMO', title: 'SUMO' },
  { id: 'acetyl', kind: 'acetyl', label: 'Ac', title: 'Acetyl' },
  { id: 'methyl', kind: 'methyl', label: 'Me', title: 'Methyl' },
  { id: 'palmitoyl', kind: 'palmitoyl', label: 'Palmitoyl', title: 'Palmitoyl' },
  { id: 'myristoyl', kind: 'myristoyl', label: 'Myristoyl', title: 'Myristoyl' },
  { id: 'prenyl', kind: 'prenyl', label: 'Prenyl', title: 'Prenyl' },
  { id: 'gpi', kind: 'gpi', label: 'GPI', title: 'GPI anchor' },
  { id: 'n-glycan', kind: 'n-glycan', label: 'N-glycan', title: 'N-glycan' },
  { id: 'n-glycan-complex', kind: 'n-glycan', label: 'Complex', title: 'N-glycan, complex', form: 'complex' },
  { id: 'o-glycan', kind: 'o-glycan', label: 'O-glycan', title: 'O-glycan' },
  { id: 'other', kind: 'other', label: 'Other', title: 'Other, with your letters' },
];

const PAINT = { look: 'flat', ink: '#111114', paper: '#ffffff' } as const;
/** One point in millimeters. */
const PT = 0.3528;
const n = (v: number): number => Math.round(v * 1000) / 1000;
const pathText = (commands: readonly PathCommand[]): string =>
  commands.map((c) => (c.op === 'Z' ? 'Z' : c.op === 'C' ? `C${n(c.x1)} ${n(c.y1)} ${n(c.x2)} ${n(c.y2)} ${n(c.x)} ${n(c.y)}` : c.op === 'Q' ? `Q${n(c.x1)} ${n(c.y1)} ${n(c.x)} ${n(c.y)}` : `${c.op}${n(c.x)} ${n(c.y)}`)).join('');

function Piece({ piece }: { piece: BioPiece }) {
  const d = pathText(piece.commands);
  if (piece.widthMm !== undefined && piece.stroke) {
    const cap = piece.butt ? 'butt' : 'round';
    return (
      <>
        {piece.rim && <path d={d} fill="none" stroke={piece.rim} strokeWidth={piece.widthMm + 2 * (piece.rimPt ?? 0.35) * PT} strokeLinecap={cap} strokeLinejoin="round" />}
        <path d={d} fill="none" stroke={piece.stroke} strokeWidth={piece.widthMm} strokeLinecap={cap} strokeLinejoin="round" />
      </>
    );
  }
  return <path d={d} fill={piece.fill ?? 'none'} stroke={piece.stroke ?? 'none'} strokeWidth={(piece.pt ?? 0.5) * PT} strokeLinecap="round" strokeLinejoin="round" />;
}

/** A protein shape, small. */
export function ProteinPicture({ kind }: { kind: ProteinKind }) {
  const usual = PROTEIN_DEFAULTS[kind];
  const half = Math.max(usual.widthMm, usual.heightMm) / 2 + 0.5;
  return (
    <svg viewBox={`${n(-half)} ${n(-half)} ${n(2 * half)} ${n(2 * half)}`} aria-hidden="true">
      {layoutProtein({ kind, widthMm: usual.widthMm, heightMm: usual.heightMm }, PAINT).map((piece, i) => (
        <Piece key={i} piece={piece} />
      ))}
    </svg>
  );
}

/** A modification, small, standing on a stretch of the edge of its protein. */
export function PtmPicture({ choice }: { choice: PtmChoice }) {
  const params = { kind: choice.kind, sizeMm: PTM_DEFAULTS[choice.kind].sizeMm, ...(choice.count ? { count: choice.count } : {}), ...(choice.form ? { form: choice.form } : {}) };
  const layout = layoutPtm(params, PAINT);
  const box = ptmBox(params);
  const half = Math.max(box.x1 - box.x0, box.y1 - box.y0 + 0.8, 3.4) / 2 + 0.4;
  const [cx, cy] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1 + 0.8) / 2];
  return (
    <svg viewBox={`${n(cx - half)} ${n(cy - half)} ${n(2 * half)} ${n(2 * half)}`} aria-hidden="true">
      <path d={`M${n(cx - half)} 0.45H${n(cx + half)}`} stroke="#c3cad6" strokeWidth={0.9} strokeLinecap="butt" fill="none" />
      {layout.pieces.map((piece, i) => (
        <g key={i}>
          <Piece piece={piece} />
          {layout.letters
            .filter((l) => l.on === i)
            .map((l, j) => (
              <text key={j} x={n(l.at[0])} y={n(l.at[1])} fontSize={n(l.sizePt * PT)} fontWeight={700} fontFamily="Arial, Helvetica, sans-serif" textAnchor="middle" dominantBaseline="central" fill={l.color}>
                {l.text}
              </text>
            ))}
        </g>
      ))}
    </svg>
  );
}

/** A ready shape, small, with the fill it comes with. */
export function ShapePicture({ id }: { id: string }) {
  const shape = READY_SHAPES.find((s) => s.id === id);
  const part = readyShapePart(id, [0, 0]);
  if (!shape || part.type !== 'shape') return null;
  const p = part.params;
  const half = Math.max(shape.widthMm, shape.heightMm) / 2 + 0.9;
  const style = shape.style;
  // the gradient it comes with, as near as a small picture needs it
  const fades = style?.fillEndOpacity !== undefined && style.fillEndOpacity < 1;
  const graded = style?.fill && (style.fillTo || fades);
  const gid = `ilp-ready-${id}`;
  const stops = (
    <>
      <stop offset="0" stopColor={style?.fill} />
      <stop offset="1" stopColor={style?.fillTo ?? style?.fill} stopOpacity={fades ? (style?.fillEndOpacity ?? 0) : 1} />
    </>
  );
  const fill = shape.open ? 'none' : graded ? `url(#${gid})` : (style?.fill ?? '#dfe6ee');
  const look = { fill, stroke: style?.stroke === 'none' ? 'none' : '#111114', strokeWidth: 0.32, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  return (
    <svg viewBox={`${n(-half)} ${n(-half)} ${n(2 * half)} ${n(2 * half)}`} aria-hidden="true">
      {graded && (
        <defs>
          {style?.fillKind === 'radial' ? (
            <radialGradient id={gid} cx={style.fillFrom?.[0] ?? 0.5} cy={style.fillFrom?.[1] ?? 0.5} r={style.fillFrom ? 1 : 0.5}>
              {stops}
            </radialGradient>
          ) : (
            <linearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
              {stops}
            </linearGradient>
          )}
        </defs>
      )}
      {p.shape === 'rect' ? (
        <rect x={n(-p.widthMm / 2)} y={n(-p.heightMm / 2)} width={p.widthMm} height={p.heightMm} rx={p.cornerMm ?? 0} {...look} />
      ) : p.shape === 'ellipse' ? (
        <ellipse cx={0} cy={0} rx={p.widthMm / 2} ry={p.heightMm / 2} {...look} />
      ) : p.shape === 'path' ? (
        <path d={pathText(p.commands)} fillRule={p.evenOdd ? 'evenodd' : 'nonzero'} {...look} />
      ) : p.closed ? (
        <polygon points={p.points.map((q) => `${n(q[0])},${n(q[1])}`).join(' ')} {...look} />
      ) : (
        <polyline points={p.points.map((q) => `${n(q[0])},${n(q[1])}`).join(' ')} {...look} />
      )}
    </svg>
  );
}

/** The ready shapes, in their groups. A click chooses one; a click or a drag on the page then draws it. */
export function ShapePicker({ armed, onPick, onClose }: { armed: string; onPick: (id: string) => void; onClose: () => void }) {
  const name = READY_SHAPES.find((s) => s.id === armed)?.name ?? '';
  return (
    <div className="ilp-picker ilp-picker-wide" role="group" aria-label="Shapes" data-testid="drawing-shape-picker">
      <div className="ilp-picker-head">
        <span>Shapes</span>
        <button type="button" className="ilp-picker-close" aria-label="Close" title="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="ilp-picker-note ilp-picker-note-top" data-testid="drawing-shape-picker-note">
        Choose a shape, then click on the page, or drag to draw it at a size (Shift keeps its proportions). Chosen: <b>{name}</b>
      </div>
      {READY_SHAPE_GROUPS.map((g) => (
        <Fragment key={g.id}>
          <div className="ilp-picker-group">{g.name}</div>
          <div className="ilp-picker-grid ilp-picker-grid-small">
            {READY_SHAPES.filter((s) => s.group === g.id).map((s) => (
              <button key={s.id} type="button" className={`ilp-pick ilp-pick-small${armed === s.id ? ' on' : ''}`} aria-label={s.name} aria-pressed={armed === s.id} title={s.name} data-testid={`drawing-pick-shape-${s.id}`} onClick={() => onPick(s.id)}>
                <ShapePicture id={s.id} />
              </button>
            ))}
          </div>
        </Fragment>
      ))}
      <div className="ilp-picker-note">Every shape takes a fill, a gradient, a line, a shadow and a glow, is resized by its handles, and can be combined with another by the shape math in the bar above the page.</div>
    </div>
  );
}

/** The ready protein shapes, in their groups. A click adds one to the page; the one added last is what a click on the page adds. */
export function ProteinPicker({ armed, onAdd, onClose }: { armed: ProteinKind; onAdd: (kind: ProteinKind) => void; onClose: () => void }) {
  return (
    <div className="ilp-picker ilp-picker-wide" role="group" aria-label="Protein shapes" data-testid="drawing-protein-picker">
      <div className="ilp-picker-head">
        <span>Protein shapes</span>
        <button type="button" className="ilp-picker-close" aria-label="Close" title="Close" onClick={onClose}>
          ×
        </button>
      </div>
      {PROTEIN_GROUPS.map((g) => (
        <Fragment key={g.id}>
          <div className="ilp-picker-group">{g.name}</div>
          <div className="ilp-picker-grid ilp-picker-grid-4">
            {PROTEIN_KINDS.filter((k) => k.group === g.id).map((k) => (
              <button key={k.id} type="button" className={`ilp-pick${armed === k.id ? ' on' : ''}`} title={`Add: ${k.name}`} data-testid={`drawing-pick-protein-${k.id}`} onClick={() => onAdd(k.id)}>
                <ProteinPicture kind={k.id} />
                <span>{k.name}</span>
              </button>
            ))}
          </div>
        </Fragment>
      ))}
      <div className="ilp-picker-note">Click one to add it. Drop a receptor, channel, transporter or pump on a membrane and it stands in it. The color of a pore, cavity or pocket is set in the panel on the right.</div>
    </div>
  );
}

/** The modifications. With a part selected a click adds one to it; without, the chosen one goes on the part that is clicked next. */
export function PtmPicker({ armed, host, onPick, onClose }: { armed: string; host: string | null; onPick: (choice: PtmChoice) => void; onClose: () => void }) {
  return (
    <div className="ilp-picker" role="group" aria-label="Modifications" data-testid="drawing-ptm-picker">
      <div className="ilp-picker-head">
        <span>Modifications</span>
        <button type="button" className="ilp-picker-close" aria-label="Close" title="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="ilp-picker-grid">
        {PTM_CHOICES.map((c) => (
          <button key={c.id} type="button" className={`ilp-pick${armed === c.id ? ' on' : ''}`} title={host ? `Add to ${host}: ${c.title}` : c.title} data-testid={`drawing-pick-ptm-${c.id}`} onClick={() => onPick(c)}>
            <PtmPicture choice={c} />
            <span>{c.title}</span>
          </button>
        ))}
      </div>
      <div className="ilp-picker-note" data-testid="drawing-ptm-picker-note">
        {host ? `Click one to add it to ${host}. Or click a place on the edge of any part.` : 'Choose one, then click the protein, shape or molecule that carries it, at the place where it goes.'}
      </div>
    </div>
  );
}
