/**
 * The kinds of the two tools that have many: ready protein shapes, and modifications of a protein. Each kind
 * is a button with a small picture, drawn by the same code that draws it on the page. One click adds it.
 */
import {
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

/** The ready protein shapes. A click adds one to the page; the one added last is what a click on the page adds. */
export function ProteinPicker({ armed, onAdd, onClose }: { armed: ProteinKind; onAdd: (kind: ProteinKind) => void; onClose: () => void }) {
  return (
    <div className="ilp-picker" role="group" aria-label="Protein shapes" data-testid="drawing-protein-picker">
      <div className="ilp-picker-head">
        <span>Protein shapes</span>
        <button type="button" className="ilp-picker-close" aria-label="Close" title="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="ilp-picker-grid">
        {PROTEIN_KINDS.map((k) => (
          <button key={k.id} type="button" className={`ilp-pick${armed === k.id ? ' on' : ''}`} title={`Add: ${k.name}`} data-testid={`drawing-pick-protein-${k.id}`} onClick={() => onAdd(k.id)}>
            <ProteinPicture kind={k.id} />
            <span>{k.name}</span>
          </button>
        ))}
      </div>
      <div className="ilp-picker-note">Click one to add it. Drop a receptor, channel, transporter or pump on a membrane and it stands in it.</div>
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
