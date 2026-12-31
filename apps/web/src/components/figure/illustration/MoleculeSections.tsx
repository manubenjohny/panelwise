/**
 * What a molecule can be given on the drawing page beyond its settings: other conformations, pieces that are
 * moved or look different, what is drawn by hand at a residue, and a place on another molecule. Each is a
 * section of the side panel that folds to its heading while it holds nothing.
 *
 * A change here draws the picture of the molecule again, which takes a moment. So everything is stored by a
 * button, or when a field or a slider is let go: never at a key or at a step of a slider.
 */
import { useMemo, useRef, useState } from 'react';
import {
  addAddedPiece,
  addConformation,
  addModelConformation,
  addPiece,
  changeAddedPiece,
  changeMolecule,
  changePiece,
  comparesSomething,
  conformationName,
  MOLECULE_COLORS,
  moleculeStructure,
  movePiece,
  otherModels,
  piecePlace,
  piecesBackToStructure,
  pieceWith,
  placeOnMolecule,
  previewPlacing,
  removeAddedPiece,
  removeConformation,
  removePiece,
  renameConformation,
  resolveRange,
  stillPlaced,
  suggestPlacing,
  unplaceMolecule,
  type Illustration,
  type MoleculeAddedPiece,
  type MoleculeCompare,
  type MoleculePart,
  type MoleculePiece,
  type PieceChange,
  type PlaceSuggestion,
  type SigCurveWorkspace,
  type StructureModel,
} from '@sigcurve/stat-core';
import { chainRows, DETAIL_SLIDER, detailAt, detailPosition, detailText, detailWord, shownStructure } from '../../../store/moleculePanel';
import { addedPlaceText, conformationLine, fitText, pieceOf, pieceRefName, pieceRollDeg, placedText, placeSuggestionText, type PieceRef } from '../../../store/illustrationPage';
import { Check, ColorField, Fold, NumField, Row, SelectField, SliderField, TextField } from './fields';

type Change = (op: (ws: SigCurveWorkspace) => SigCurveWorkspace, summary: string) => boolean;

export interface MoleculeSectionsProps {
  /** The project as the page shows it: the structure of the molecule is read from it. */
  workspace: SigCurveWorkspace;
  /** The drawing as it is shown. */
  illustration: Illustration;
  part: MoleculePart;
  apply: Change;
  /** A state other than the first is shown: the conformation and the comparison chosen here belong to that state. */
  inState: boolean;
  /** The piece of this molecule that is chosen, on the sheet or in the list, and whether pieces are moved on the sheet. */
  piece: PieceRef | null;
  movingPieces: boolean;
  onPiece: (piece: PieceRef | null) => void;
  onMovePieces: (on: boolean) => void;
  /** Opens the window that adds a conformation from another structure file. */
  onAddConformation: () => void;
}

type SectionProps = MoleculeSectionsProps & { structure: StructureModel | null; chains: readonly string[] };

const told = (err: unknown): string => (err instanceof Error ? err.message : String(err));
/** A whole number as it was typed: `undefined` for an empty field, NaN for anything else that is not one. */
const whole = (text: string): number | undefined => {
  const t = text.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isInteger(n) ? n : NaN;
};
/** What is typed into the fields of a row that adds something: also kept beside the screen, so that a button pressed right after a key reads it. */
function useDraft<T extends object>(start: T): { draft: T; set: (patch: Partial<T>) => void; typed: () => T; clear: (keep?: Partial<T>) => void } {
  const [draft, setDraft] = useState(start);
  const typed = useRef(start);
  const set = (patch: Partial<T>): void => {
    typed.current = { ...typed.current, ...patch };
    setDraft(typed.current);
  };
  return { draft, set, typed: () => typed.current, clear: (keep = {}) => set({ ...start, ...keep }) };
}
const NO_STRUCTURE = 'The structure of this molecule is not in the project. Open its file again in Molecule settings first.';

export function MoleculeSections(props: MoleculeSectionsProps) {
  const { workspace, illustration, part } = props;
  const data = workspace.assets?.find((a) => a.id === part.params.structureAssetId)?.data;
  const structure = useMemo(() => {
    try {
      return shownStructure(moleculeStructure(workspace, part), part.params.assembly);
    } catch {
      return null;
    }
    // the structure is its asset: nothing else of the project is read
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, part.params.structureAssetId, part.params.assembly]);
  const chains = useMemo(() => (structure ? chainRows(structure).map((c) => c.id) : []), [structure]);
  const others = illustration.parts.filter((p) => p.type === 'molecule' && p.id !== part.id);
  const all = { ...props, structure, chains };
  return (
    <>
      <Conformations {...all} />
      <Pieces {...all} />
      <Added {...all} />
      {(others.length > 0 || part.params.placed) && <Placed {...all} />}
    </>
  );
}

// ---- conformations --------------------------------------------------------------------------------------

function Conformations({ workspace, illustration, part, apply, inState, onAddConformation, structure }: SectionProps) {
  const id = illustration.id;
  const list = part.params.conformations ?? [];
  const shown = list.some((c) => c.id === part.params.conformation) ? part.params.conformation : undefined;
  const compare = comparesSomething(part.params.compare) ? part.params.compare : undefined;
  const here = inState ? ' In this state only.' : '';
  let models: number[] = [];
  try {
    models = otherModels(workspace, id, part.id);
  } catch {
    // without its structure the molecule has no models to offer
  }
  const [model, setModel] = useState<number | null>(null);
  const nextModel = model !== null && models.includes(model) ? model : (models[0] ?? null);

  const show = (to: string | undefined): void => {
    if ((to ?? '') === (shown ?? '')) return;
    // a conformation is not compared with itself
    const clash = compare !== undefined && compare.with === (to ?? '');
    apply((w) => changeMolecule(w, id, part.id, { conformation: to, ...(clash ? { compare: undefined } : {}) }).workspace, `Showed ${part.name} as ${to ? conformationName(part, to) : 'its first structure'}`);
  };
  const setCompare = (next: MoleculeCompare | undefined): void => {
    const to = next && comparesSomething(next) ? next : undefined;
    apply((w) => changeMolecule(w, id, part.id, { compare: to }).workspace, to ? `Compared ${part.name} with ${to.with ? conformationName(part, to.with) : 'its first structure'}` : `Showed ${part.name} without a comparison`);
  };
  const shows = (c: MoleculeCompare | undefined): Omit<MoleculeCompare, 'with'> => (c ? { ...(c.outline ? { outline: true } : {}), ...(c.arrows ? { arrows: true } : {}), ...(c.color ? { color: true } : {}) } : { outline: true });
  const toggle = (key: 'outline' | 'arrows' | 'color', on: boolean): void => {
    if (!compare) return;
    const { [key]: _was, ...rest } = shows(compare);
    setCompare({ with: compare.with, ...rest, ...(on ? { [key]: true } : {}) });
  };
  const against = [...(shown ? [{ id: 'first', label: 'First structure' }] : []), ...list.filter((c) => c.id !== shown).map((c) => ({ id: c.id, label: c.name }))];
  const radio = `conformation-of-${part.id}`;

  return (
    <Fold title="Conformations" count={list.length} testId="drawing-conformations">
      <ul className="ilp-confs" role="radiogroup" aria-label="The conformation this molecule shows">
        <li className="ilp-conf">
          <label className="ilp-check" title={`Show the structure the molecule was made from.${here}`}>
            <input type="radio" name={radio} checked={!shown} data-testid="drawing-conformation-show-first" onChange={() => show(undefined)} />
            <span>First structure</span>
          </label>
          <div className="ilp-note">{part.source.fileName}</div>
        </li>
        {list.map((c) => (
          <li key={c.id} className="ilp-conf" data-testid={`drawing-conformation-${c.id}`}>
            <div className="ilp-conf-line">
              <input type="radio" name={radio} checked={shown === c.id} aria-label={`Show ${c.name}`} title={`Show this conformation.${here}`} data-testid={`drawing-conformation-show-${c.id}`} onChange={() => show(c.id)} />
              <TextField
                value={c.name}
                ariaLabel={`Name of the conformation ${c.name}`}
                title="The name of this conformation"
                testId={`drawing-conformation-name-${c.id}`}
                onCommit={(v) => v.trim() && apply((w) => renameConformation(w, id, part.id, c.id, v), `Renamed the conformation ${c.name} to ${v.trim()}`)}
              />
              <button
                type="button"
                className="sc-btn sc-btn-ghost sc-btn-sm"
                data-testid={`drawing-conformation-remove-${c.id}`}
                title="Takes this conformation away, with its file. Where it was shown, the first structure is shown again"
                onClick={() => apply((w) => removeConformation(w, id, part.id, c.id), `Removed the conformation ${c.name}`)}
              >
                Remove
              </button>
            </div>
            <div className="ilp-note" data-testid={`drawing-conformation-fit-${c.id}`}>
              {conformationLine(part, c)}
            </div>
          </li>
        ))}
      </ul>
      {!structure && <div className="ilp-note">{NO_STRUCTURE}</div>}
      <div className="ilp-buttons">
        <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-conformation-file" disabled={!structure} title="Another structure file of the same molecule, laid onto the first" onClick={onAddConformation}>
          Add from a file…
        </button>
        <button
          type="button"
          className="sc-btn sc-btn-sm"
          data-testid="drawing-conformation-pieces"
          disabled={!structure}
          title="A second arrangement of the same structure: move its pieces after choosing it"
          onClick={() => apply((w) => addConformation(w, id, part.id, 'pieces').workspace, `Added a conformation of ${part.name} from its pieces`)}
        >
          Add from the pieces as they are
        </button>
      </div>
      {models.length > 0 && nextModel !== null && (
        <Row label="Add model" title="Another model of the same file, laid onto the one shown by every residue both have">
          <span className="ilp-pair">
            <SelectField
              value={String(nextModel)}
              options={models.map((n) => ({ id: String(n), label: `Model ${n}` }))}
              ariaLabel="Model of the file to add as a conformation"
              title="Another model of the same file, laid onto the one shown by every residue both have"
              testId="drawing-conformation-model"
              onChange={(v) => setModel(Number(v))}
            />
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid="drawing-conformation-model-add"
              title="Another model of the same file, laid onto the one shown by every residue both have"
              onClick={() => apply((w) => addModelConformation(w, id, part.id, nextModel).workspace, `Added model ${nextModel} of ${part.name} as a conformation`)}
            >
              Add
            </button>
          </span>
        </Row>
      )}
      {list.length > 0 && (
        <>
          <Row label="Compare with" title={`Another conformation to look at beside the one that is shown.${here}`}>
            <SelectField
              value={compare ? (compare.with === '' ? 'first' : compare.with) : 'none'}
              options={[{ id: 'none', label: 'None' }, ...against]}
              ariaLabel="Compare with"
              title={`Another conformation to look at beside the one that is shown.${here}`}
              testId="drawing-compare-with"
              onChange={(v) => setCompare(v === 'none' ? undefined : { with: v === 'first' ? '' : v, ...shows(compare) })}
            />
          </Row>
          <Check checked={compare?.outline === true} disabled={!compare} label="Pale shape behind" title={`The other conformation as a pale shape behind the molecule.${here}`} testId="drawing-compare-outline" onChange={(v) => toggle('outline', v)} />
          <Check checked={compare?.arrows === true} disabled={!compare} label="Arrows for what moved" title={`An arrow for each piece or chain that moved, from where it was to where it is.${here}`} testId="drawing-compare-arrows" onChange={(v) => toggle('arrows', v)} />
          <Check checked={compare?.color === true} disabled={!compare} label="Color by distance moved" title={`Every residue in a color that tells how far it moved, in place of its own color.${here}`} testId="drawing-compare-color" onChange={(v) => toggle('color', v)} />
        </>
      )}
    </Fold>
  );
}

// ---- pieces ---------------------------------------------------------------------------------------------

function Pieces({ illustration, part, apply, piece, movingPieces, onPiece, onMovePieces, structure, chains }: SectionProps) {
  const id = illustration.id;
  const pieces = part.params.pieces ?? [];
  const chosen = pieceOf(part, piece);
  const unwritten = piece && !('pieceId' in piece) ? piece : null;
  const shown = part.params.conformations?.find((c) => c.id === part.params.conformation);
  const add = useDraft({ chainId: '', first: '', last: '' });
  const [problem, setProblem] = useState<string | null>(null);
  const chainOf = (given: string): string => (chains.includes(given) ? given : (chains[0] ?? ''));

  const addOne = (): void => {
    const given = add.typed();
    const [first, last] = [whole(given.first), whole(given.last)];
    if (!structure) return setProblem(NO_STRUCTURE);
    if (Number.isNaN(first) || Number.isNaN(last)) return setProblem('Give residue numbers as whole numbers, such as 81 and 147. Leave both empty for the whole chain.');
    const range = { chainId: chainOf(given.chainId), ...(first !== undefined ? { first: { number: first } } : {}), ...(last !== undefined ? { last: { number: last } } : {}) };
    const found = resolveRange(structure, range);
    if (found.status === 'none') return setProblem(found.message || 'The structure has no residues there.');
    setProblem(null);
    let made: string | undefined;
    const done = apply((w) => {
      const added = addPiece(w, id, part.id, { part: range });
      made = added.pieceId;
      return added.workspace;
    }, `Made a piece of ${part.name}`);
    if (!done) return;
    add.clear({ chainId: given.chainId });
    if (made) onPiece({ pieceId: made });
  };
  const makeIt = (): void => {
    if (!unwritten) return;
    let made: string | undefined;
    const done = apply((w) => {
      const held = pieceWith(w, id, part.id, unwritten.residue);
      made = held.pieceId;
      return held.workspace;
    }, `Made a piece of ${part.name}`);
    if (done && made) onPiece({ pieceId: made });
  };

  return (
    <Fold
      title="Pieces"
      count={pieces.length}
      testId="drawing-pieces"
      open={movingPieces || piece !== null}
      top={
        <button
          type="button"
          className={`sc-btn sc-btn-sm${movingPieces ? ' sc-btn-active' : ''}`}
          aria-pressed={movingPieces}
          data-testid="drawing-pieces-mode"
          title="Click a piece on the sheet to choose it, drag to move it, turn it by its knob. Every chain is a piece. Also by a double-click on the molecule. Esc when done"
          onClick={() => onMovePieces(!movingPieces)}
        >
          Move pieces
        </button>
      }
    >
      {shown && (
        <div className="ilp-note" data-testid="drawing-pieces-conformation">
          Moves belong to {shown.name}. Colors and names are the same in every conformation.
        </div>
      )}
      {pieces.length > 0 && (
        <ul className="ilp-parts" aria-label="Pieces of the molecule">
          {pieces.map((p) => {
            const on = chosen?.id === p.id;
            return (
              <li key={p.id} className={`ilp-part${on ? ' on' : ''}${p.hidden ? ' hidden' : ''}`}>
                <button type="button" className="ilp-part-name" aria-pressed={on} data-testid={`drawing-piece-${p.id}`} title="Choose this piece. Its settings are below" onClick={() => onPiece(on ? null : { pieceId: p.id })}>
                  {p.color && <span className="ilp-dot" style={{ background: p.color }} aria-hidden="true" />}
                  <span className="ilp-part-title">{p.name}</span>
                  {p.hidden && <span className="ilp-part-kind">hidden</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {unwritten && (
        <div className="ilp-attached">
          <span data-testid="drawing-piece-unwritten">{pieceRefName(part, unwritten)} is chosen. It becomes a piece when it is moved.</span>
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-piece-make" title="Writes this chain down as a piece, so that it can get its own color, detail and size" onClick={makeIt}>
            Make piece
          </button>
        </div>
      )}
      {chosen && <PieceFields key={chosen.id} illustration={illustration} part={part} piece={chosen} apply={apply} onPiece={onPiece} />}
      {pieces.length > 0 && (
        <button
          type="button"
          className="sc-btn sc-btn-sm"
          data-testid="drawing-pieces-back"
          title="Every piece goes back to its place in the structure, at its real size. Colors, names and hidden pieces stay"
          onClick={() => apply((w) => piecesBackToStructure(w, id, part.id).workspace, `Put the pieces of ${part.name} back to the structure`)}
        >
          All back to the structure
        </button>
      )}
      <div className="ilp-note">Add a piece: a chain, or a stretch of one.</div>
      <Row label="Chain">
        <SelectField value={chainOf(add.draft.chainId)} options={chains.map((c) => ({ id: c, label: `Chain ${c}` }))} ariaLabel="Chain of the new piece" title="The chain the new piece is made of" testId="drawing-piece-chain" disabled={!chains.length} onChange={(v) => add.set({ chainId: v })} />
      </Row>
      <Row label="Residues" title="The first and the last residue number. Leave both empty for the whole chain">
        <span className="ilp-pair">
          <input className="sc-input" type="text" inputMode="numeric" aria-label="First residue of the new piece" title="The first residue number. Empty: from the start of the chain" placeholder="first" data-testid="drawing-piece-first" value={add.draft.first} onChange={(e) => add.set({ first: e.target.value })} />
          <input
            className="sc-input"
            type="text"
            inputMode="numeric"
            aria-label="Last residue of the new piece"
            title="The last residue number. Empty: to the end of the chain"
            placeholder="last"
            data-testid="drawing-piece-last"
            value={add.draft.last}
            onChange={(e) => add.set({ last: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addOne();
            }}
          />
        </span>
      </Row>
      <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-piece-add" disabled={!chains.length} title="Makes these residues a piece: something that can be moved, turned, hidden or given its own look" onClick={addOne}>
        Add
      </button>
      {problem && (
        <div className="ilp-note ilp-problem" role="alert" data-testid="drawing-piece-error">
          {problem}
        </div>
      )}
    </Fold>
  );
}

function PieceFields({ illustration, part, piece, apply, onPiece }: { illustration: Illustration; part: MoleculePart; piece: MoleculePiece; apply: Change; onPiece: (piece: PieceRef | null) => void }) {
  const id = illustration.id;
  const change = (c: PieceChange, summary = `Changed ${piece.name} of ${part.name}`): boolean => apply((w) => changePiece(w, id, part.id, piece.id, c).workspace, summary);
  const place = piecePlace(part.params, piece.id);
  const roll = pieceRollDeg(part, piece.id);
  const group = part.params.groups.find((g) => g.parts.some((r) => r.chainId === piece.part.chainId)) ?? part.params.groups[0];
  const taken = new Set([...part.params.groups.map((g) => g.color.toLowerCase()), ...(part.params.pieces ?? []).flatMap((p) => (p.color ? [p.color.toLowerCase()] : []))]);
  const fresh = MOLECULE_COLORS.find((c) => !taken.has(c)) ?? MOLECULE_COLORS[0];
  const detail = piece.detail ?? group?.detail ?? 6;
  const detailWords = (position: number): string => `${detailText(detailAt(position))}, ${detailWord(detailAt(position))}`;
  return (
    <div className="ilp-sub" data-testid="drawing-piece-fields">
      <Row label="Name">
        <TextField value={piece.name} ariaLabel="Name of the piece" title="The name of this piece, in every conformation" testId="drawing-piece-name" onCommit={(v) => v.trim() && change({ name: v.trim() }, `Renamed the piece ${piece.name}`)} />
      </Row>
      <Check checked={piece.color !== undefined} label="Own color" title="A color of its own in place of the color of its group" testId="drawing-piece-own-color" onChange={(v) => change({ color: v ? fresh : undefined })} />
      {piece.color !== undefined && (
        <Row label="Color">
          <ColorField value={piece.color} hasDefault={false} ariaLabel="Color of the piece" testId="drawing-piece-color" onCommit={(v) => v && v !== 'none' && change({ color: v })} />
        </Row>
      )}
      <Check checked={piece.detail !== undefined} label="Own detail" title="Its own Detail in place of that of its group: finer or coarser than the rest" testId="drawing-piece-own-detail" onChange={(v) => change({ detail: v ? detail : undefined })} />
      {piece.detail !== undefined && (
        <Row label="Detail" title="The size of the smallest feature that is kept. Stored when the slider is let go">
          <SliderField value={detailPosition(piece.detail)} max={DETAIL_SLIDER.max} step={DETAIL_SLIDER.step} text={detailWords} ariaLabel="Detail of the piece" title="The size of the smallest feature that is kept. Stored when the slider is let go" testId="drawing-piece-detail" onCommit={(position) => change({ detail: detailAt(position) })} />
        </Row>
      )}
      <Check checked={piece.hidden === true} label="Hidden" title="The piece is not drawn, in every conformation" testId="drawing-piece-hidden" onChange={(v) => change({ hidden: v || undefined }, v ? `Hid ${piece.name} of ${part.name}` : `Showed ${piece.name} of ${part.name}`)} />
      <Row label="Turn" title="Turned in the plane of the page about its own middle, degrees clockwise">
        <NumField
          value={roll}
          tidy
          decimals={1}
          unit="°"
          ariaLabel="Turn of the piece, degrees clockwise"
          title="Turned in the plane of the page about its own middle, degrees clockwise"
          testId="drawing-piece-turn"
          onCommit={(v) =>
            apply((w) => {
              const now = (w.illustrations ?? []).find((d) => d.id === id)?.parts.find((p) => p.id === part.id);
              return now?.type === 'molecule' ? movePiece(w, id, part.id, piece.id, { rollDeg: v - pieceRollDeg(now, piece.id) }).workspace : w;
            }, `Turned ${piece.name}`)
          }
        />
      </Row>
      <Row label="Size" title="Its size against the rest of the molecule. 100 is its real size">
        <NumField value={Math.round((place.scale ?? 1) * 1000) / 10} tidy decimals={1} min={10} max={1000} unit="%" ariaLabel="Size of the piece, percent" title="Its size against the rest of the molecule. 100 is its real size" testId="drawing-piece-size" onCommit={(v) => change({ scale: Math.abs(v - 100) < 0.05 ? undefined : v / 100 }, `Resized ${piece.name}`)} />
      </Row>
      <div className="ilp-buttons">
        <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-piece-back" title="Puts this piece where the structure has it, at its real size. Its color and name stay" onClick={() => apply((w) => piecesBackToStructure(w, id, part.id, piece.id).workspace, `Put ${piece.name} back to the structure`)}>
          Back to the structure
        </button>
        <button
          type="button"
          className="sc-btn sc-btn-sm"
          data-testid="drawing-piece-remove"
          title="The residues go back to their place and look"
          onClick={() => {
            if (apply((w) => removePiece(w, id, part.id, piece.id).workspace, `Removed the piece ${piece.name}`)) onPiece(null);
          }}
        >
          Remove piece
        </button>
      </div>
    </div>
  );
}

// ---- added by hand --------------------------------------------------------------------------------------

type AddedType = MoleculeAddedPiece['type'];
const ADDED_KINDS: ReadonlyArray<{ id: AddedType; label: string; what: string }> = [
  { id: 'tail', label: 'Tail', what: 'a tail' },
  { id: 'loop', label: 'Loop', what: 'a loop' },
  { id: 'phosphate', label: 'Phosphate', what: 'a phosphate' },
  { id: 'lipid', label: 'Lipid anchor', what: 'a lipid anchor' },
  { id: 'motif', label: 'Motif', what: 'a motif' },
];
/** The colors these are drawn in when they have none of their own. */
const ADDED_COLORS: Record<AddedType, string> = { tail: '#2a3140', loop: '#2a3140', lipid: '#5b6068', phosphate: '#f2c14e', motif: '#d9dfeb' };
const hasLength = (type: AddedType): boolean => type === 'tail' || type === 'loop';
const DIRECTION_TITLE = 'Which way it leaves its residue, degrees clockwise from "to the right". Empty: away from the middle of the molecule';

function Added({ illustration, part, apply, structure, chains }: SectionProps) {
  const id = illustration.id;
  const added = part.params.added ?? [];
  const [chosenId, setChosenId] = useState<string | null>(null);
  const chosen = added.find((a) => a.id === chosenId);
  const add = useDraft({ type: 'tail' as AddedType, chainId: '', number: '', to: '', residues: '', direction: '', color: undefined as string | undefined });
  const [problem, setProblem] = useState<string | null>(null);
  const chainOf = (given: string): string => (chains.includes(given) ? given : (chains[0] ?? ''));
  const type = add.draft.type;

  const addOne = (): void => {
    const given = add.typed();
    const kind = ADDED_KINDS.find((k) => k.id === given.type)!;
    const chainId = chainOf(given.chainId);
    const [number, to, residues] = [whole(given.number), whole(given.to), whole(given.residues)];
    const direction = given.direction.trim() === '' ? undefined : Number(given.direction.trim().replace(',', '.'));
    if (!structure) return setProblem(NO_STRUCTURE);
    if (number === undefined || Number.isNaN(number)) return setProblem('Give the number of the residue it is drawn at.');
    if (given.type === 'loop' && (to === undefined || Number.isNaN(to))) return setProblem('A loop needs a residue at each end. Give the number of the second one.');
    if (hasLength(given.type) && residues !== undefined && !(residues > 0)) return setProblem('Give its length as a number of residues, such as 12.');
    if (direction !== undefined && !Number.isFinite(direction)) return setProblem('Give the direction in degrees, such as 90. Leave it empty to point away from the middle.');
    for (const n of given.type === 'loop' ? [number, to!] : [number]) {
      const found = resolveRange(structure, { chainId, first: { number: n }, last: { number: n } });
      if (found.status === 'none') return setProblem(found.message || `Chain ${chainId} has no residue ${n}.`);
    }
    setProblem(null);
    let made: string | undefined;
    const done = apply((w) => {
      const next = addAddedPiece(w, id, part.id, {
        type: given.type,
        from: { chainId, number },
        ...(given.type === 'loop' ? { to: { chainId, number: to! } } : {}),
        ...(hasLength(given.type) && residues !== undefined ? { residues } : {}),
        ...(given.color ? { color: given.color } : {}),
        ...(direction !== undefined ? { directionDeg: direction } : {}),
      });
      made = next.addedId;
      return next.workspace;
    }, `Added ${kind.what} to ${part.name}`);
    if (!done) return;
    add.clear({ type: given.type, chainId: given.chainId });
    if (made) setChosenId(made);
  };

  return (
    <Fold title="Added by hand" count={added.length} testId="drawing-added">
      <div className="ilp-note">Drawn dashed: not in the structure. The Source part says so.</div>
      {added.length > 0 && (
        <ul className="ilp-parts" aria-label="What was added by hand">
          {added.map((a) => {
            const on = chosen?.id === a.id;
            return (
              <li key={a.id} className={`ilp-part${on ? ' on' : ''}`} data-testid={`drawing-added-${a.id}`}>
                <button type="button" className="ilp-part-name" aria-pressed={on} data-testid={`drawing-added-pick-${a.id}`} title="Choose it. Its settings are below" onClick={() => setChosenId(on ? null : a.id)}>
                  <span className="ilp-part-title">{a.name}</span>
                  <span className="ilp-part-kind">{addedPlaceText(a)}</span>
                </button>
                <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" data-testid={`drawing-added-remove-${a.id}`} title="Takes it out of the picture" onClick={() => apply((w) => removeAddedPiece(w, id, part.id, a.id).workspace, `Removed ${a.name} from ${part.name}`)}>
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {chosen && <AddedFields key={chosen.id} illustration={illustration} part={part} added={chosen} apply={apply} chains={chains} />}
      <div className="ilp-note">Add something the structure does not have.</div>
      <Row label="Kind">
        <SelectField value={type} options={ADDED_KINDS} ariaLabel="Kind of what is added" title="What is drawn at the residue" testId="drawing-added-kind" onChange={(v) => add.set({ type: v })} />
      </Row>
      <Row label="At residue" title="The chain and the number of the residue it is drawn at">
        <span className="ilp-pair">
          <SelectField value={chainOf(add.draft.chainId)} options={chains.map((c) => ({ id: c, label: c }))} ariaLabel="Chain of the residue" title="The chain of the residue it is drawn at" testId="drawing-added-chain" disabled={!chains.length} onChange={(v) => add.set({ chainId: v })} />
          <input className="sc-input" type="text" inputMode="numeric" aria-label="Number of the residue" title="The number of the residue it is drawn at" placeholder="number" data-testid="drawing-added-number" value={add.draft.number} onChange={(e) => add.set({ number: e.target.value })} />
        </span>
      </Row>
      {type === 'loop' && (
        <Row label="to residue" title="The other end of the loop, in the same chain">
          <input className="sc-input" type="text" inputMode="numeric" aria-label="Number of the residue at the other end of the loop" title="The other end of the loop, in the same chain" placeholder="number" data-testid="drawing-added-to" value={add.draft.to} onChange={(e) => add.set({ to: e.target.value })} />
        </Row>
      )}
      {hasLength(type) && (
        <Row label="Length (residues)" title="How long a tail is, or how far a loop bulges. Empty: a usual length">
          <input className="sc-input" type="text" inputMode="numeric" aria-label="Length in residues" title="How long a tail is, or how far a loop bulges. Empty: a usual length" data-testid="drawing-added-length" value={add.draft.residues} onChange={(e) => add.set({ residues: e.target.value })} />
        </Row>
      )}
      <Row label="Direction" title={DIRECTION_TITLE}>
        <span className="ilp-num">
          <input className="sc-input" type="text" inputMode="decimal" aria-label="Direction, degrees clockwise" title={DIRECTION_TITLE} placeholder="away" data-testid="drawing-added-direction" value={add.draft.direction} onChange={(e) => add.set({ direction: e.target.value })} />
          <span className="ilp-unit">°</span>
        </span>
      </Row>
      <Row label="Color">
        <ColorField value={add.draft.color} fallback={ADDED_COLORS[type]} ariaLabel="Color of what is added" testId="drawing-added-color" onCommit={(v) => add.set({ color: v && v !== 'none' ? v : undefined })} />
      </Row>
      <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-added-add" disabled={!chains.length} title="Draws it at the residue. It is not part of the structure, and the Source part says so" onClick={addOne}>
        Add
      </button>
      {problem && (
        <div className="ilp-note ilp-problem" role="alert" data-testid="drawing-added-error">
          {problem}
        </div>
      )}
    </Fold>
  );
}

function AddedFields({ illustration, part, added: a, apply, chains }: { illustration: Illustration; part: MoleculePart; added: MoleculeAddedPiece; apply: Change; chains: readonly string[] }) {
  const id = illustration.id;
  const change = (c: Partial<Omit<MoleculeAddedPiece, 'id'>>, summary = `Changed ${a.name} of ${part.name}`): boolean => apply((w) => changeAddedPiece(w, id, part.id, a.id, c).workspace, summary);
  const atChains = chains.includes(a.from.chainId) ? chains : [a.from.chainId, ...chains];
  return (
    <div className="ilp-sub" data-testid="drawing-added-fields">
      <Row label="Name">
        <TextField value={a.name} ariaLabel="Name of what was added" title="Its name, for the list and the Source part" testId="drawing-added-name" onCommit={(v) => v.trim() && change({ name: v.trim() }, `Renamed ${a.name}`)} />
      </Row>
      <Row label="At residue" title="The chain and the number of the residue it is drawn at">
        <span className="ilp-pair">
          <SelectField
            value={a.from.chainId}
            options={atChains.map((c) => ({ id: c, label: c }))}
            ariaLabel="Chain of the residue"
            title="The chain of the residue it is drawn at"
            testId="drawing-added-at-chain"
            onChange={(v) => change({ from: { ...a.from, chainId: v }, ...(a.to ? { to: { ...a.to, chainId: v } } : {}) })}
          />
          <NumField value={a.from.number} tidy decimals={0} ariaLabel="Number of the residue" title="The number of the residue it is drawn at" testId="drawing-added-at-number" onCommit={(v) => change({ from: { chainId: a.from.chainId, number: Math.round(v) } })} />
        </span>
      </Row>
      {a.type === 'loop' && (
        <Row label="to residue" title="The other end of the loop, in the same chain">
          <NumField value={a.to?.number} tidy decimals={0} ariaLabel="Number of the residue at the other end of the loop" title="The other end of the loop, in the same chain" testId="drawing-added-at-to" onCommit={(v) => change({ to: { chainId: a.from.chainId, number: Math.round(v) } })} />
        </Row>
      )}
      {hasLength(a.type) && (
        <Row label="Length (residues)" title="How long a tail is, or how far a loop bulges. Empty: a usual length">
          <NumField value={a.residues} tidy decimals={0} min={1} max={2000} ariaLabel="Length in residues" title="How long a tail is, or how far a loop bulges. Empty: a usual length" testId="drawing-added-at-length" onCommit={(v) => change({ residues: Math.round(v) })} onClear={() => change({ residues: undefined })} />
        </Row>
      )}
      <Row label="Direction" title={DIRECTION_TITLE}>
        <NumField value={a.directionDeg} tidy decimals={1} unit="°" placeholder="away" ariaLabel="Direction, degrees clockwise" title={DIRECTION_TITLE} testId="drawing-added-at-direction" onCommit={(v) => change({ directionDeg: v })} onClear={() => change({ directionDeg: undefined })} />
      </Row>
      <Row label="Color">
        <ColorField value={a.color} fallback={ADDED_COLORS[a.type]} ariaLabel={`Color of ${a.name}`} testId="drawing-added-at-color" onCommit={(v) => change({ color: v && v !== 'none' ? v : undefined })} />
      </Row>
    </div>
  );
}

// ---- placed on another molecule -------------------------------------------------------------------------

function Placed({ workspace, illustration, part, apply }: SectionProps) {
  const id = illustration.id;
  const placed = part.params.placed;
  const others = illustration.parts.filter((p): p is MoleculePart => p.type === 'molecule' && p.id !== part.id);
  return (
    <Fold title="Place on another molecule" count={placed ? 1 : 0} mark={placed ? 'placed' : ''} testId="drawing-placed">
      {placed ? <PlacedNow illustration={illustration} part={part} apply={apply} /> : <PlaceChoice workspace={workspace} id={id} part={part} others={others} apply={apply} />}
    </Fold>
  );
}

function PlacedNow({ illustration, part, apply }: { illustration: Illustration; part: MoleculePart; apply: Change }) {
  const id = illustration.id;
  const placed = part.params.placed!;
  const host = illustration.parts.find((p) => p.id === placed.on);
  const still = stillPlaced(illustration, part);
  return (
    <>
      <div className="ilp-note" data-testid="drawing-placed-line">
        {placedText(placed, host?.name)}
      </div>
      {still === 'moved' && (
        <div className="ilp-note" data-testid="drawing-placed-since">
          Moved, turned or resized by hand since.
        </div>
      )}
      {still === 'lost' && (
        <div className="ilp-note" data-testid="drawing-placed-since">
          The molecule it was placed on is no longer in the drawing.
        </div>
      )}
      <div className="ilp-buttons">
        {still === 'moved' && host && (
          <button
            type="button"
            className="sc-btn sc-btn-sm"
            data-testid="drawing-placed-again"
            title="Lays it again where the matched stretch is in the other structure, at its scale and seen from the same side"
            onClick={() =>
              apply(
                (w) => placeOnMolecule(w, id, part.id, placed.on, { on: placed.matchedOn, ...(placed.chains ? { chains: placed.chains } : {}), ...(placed.numberShift ? { numberShift: placed.numberShift } : {}) }).workspace,
                `Placed ${part.name} on ${host.name} again`,
              )
            }
          >
            Place again
          </button>
        )}
        <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-placed-free" title="It stays where it is and no longer follows the other molecule" onClick={() => apply((w) => unplaceMolecule(w, id, part.id), `Set ${part.name} free`)}>
          Set free
        </button>
      </div>
    </>
  );
}

function PlaceChoice({ workspace, id, part, others, apply }: { workspace: SigCurveWorkspace; id: string; part: MoleculePart; others: readonly MoleculePart[]; apply: Change }) {
  const [hostId, setHostId] = useState<string>(others.length === 1 ? others[0].id : '');
  const [pick, setPick] = useState(0);
  const host = others.find((p) => p.id === hostId);
  // looked for once for two structures as they are shown; the rest of the project does not matter
  const suggestions = useMemo((): PlaceSuggestion[] => {
    if (!host) return [];
    try {
      return suggestPlacing(workspace, id, part.id, host.id);
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, part.id, host?.id, part.params.structureAssetId, host?.params.structureAssetId, part.params.assembly, host?.params.assembly, part.params.conformation, host?.params.conformation]);
  const chosen = suggestions[Math.min(pick, suggestions.length - 1)] as PlaceSuggestion | undefined;
  const fit = useMemo((): { text: string; ok: boolean } | null => {
    if (!host || !chosen) return null;
    try {
      // how well the stretch fits; how far the rest lies apart says nothing about two different molecules
      const { pairs, rmsd } = previewPlacing(workspace, id, part.id, host.id, chosen.choice);
      return { text: fitText({ pairs, rmsd }), ok: true };
    } catch (err) {
      return { text: told(err), ok: false };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestions, chosen]);
  const radio = `place-${part.id}`;
  return (
    <>
      <Row label="Place on" title="The molecule of this drawing that this one is laid onto">
        <SelectField
          value={host ? host.id : ''}
          options={[{ id: '', label: 'Choose a molecule…' }, ...others.map((p) => ({ id: p.id, label: p.name }))]}
          ariaLabel="Place on"
          title="The molecule of this drawing that this one is laid onto"
          testId="drawing-placed-host"
          onChange={(v) => {
            setHostId(v);
            setPick(0);
          }}
        />
      </Row>
      {host && suggestions.length === 0 && (
        <div className="ilp-note" data-testid="drawing-placed-none">
          These two structures have no stretch of residues in common.
        </div>
      )}
      {host && suggestions.length > 0 && (
        <div className="ilp-confs" role="radiogroup" aria-label="The stretch of residues to match on">
          {suggestions.map((s, i) => (
            <label key={`${s.chainId}|${s.hostChainId}`} className="ilp-check ilp-check-top" title="Match on this stretch of residues, which both structures have">
              <input type="radio" name={radio} checked={chosen === s} data-testid={`drawing-placed-choice-${i}`} onChange={() => setPick(i)} />
              <span>{placeSuggestionText(s, host.name)}</span>
            </label>
          ))}
        </div>
      )}
      {fit && (
        <div className={`ilp-note${fit.ok ? '' : ' ilp-problem'}`} role={fit.ok ? undefined : 'alert'} data-testid="drawing-placed-fit">
          {fit.text}
        </div>
      )}
      <button
        type="button"
        className="sc-btn sc-btn-sm"
        data-testid="drawing-placed-go"
        disabled={!host || !chosen || !fit?.ok}
        title="Lays this molecule where the matched stretch is in the other structure. It then follows that molecule across the page"
        onClick={() => {
          if (host && chosen) apply((w) => placeOnMolecule(w, id, part.id, host.id, chosen.choice).workspace, `Placed ${part.name} on ${host.name}`);
        }}
      >
        Place
      </button>
      <div className="ilp-note">The molecule is laid where this stretch is in the other structure, at its scale and seen from the same side. The Source part calls the result a composite model.</div>
    </>
  );
}
