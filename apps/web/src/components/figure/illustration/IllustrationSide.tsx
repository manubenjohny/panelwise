/**
 * The side panel of the drawing page: the settings of the selected part, what several selected parts can do
 * together, and the list of all parts from front to back.
 *
 * Every change is one step that can be undone. Numbers and text are stored on Enter or when their field is
 * left, not at every key.
 */
import { FontField } from '../FigureTextMenu';
import { DomainMapSection } from './DomainMapSection';
import { TimelineSection } from './TimelineSection';
import { LipidFields, usualLipids } from './LipidFields';
import { TopologyFields, TopologySection, type TopologyChoice } from './TopologySection';
import { ArtworkFields, OriginNote } from './ArtworkSection';
import { useRef, useState, type ReactNode } from 'react';
import {
  recordingsWithProtocol,
  addMoleculeSite,
  canCombine,
  proteinHole,
  POCKET_BY_CHOICE,
  hasOwnColor,
  ORGANELLE_DEFAULTS,
  ORGANELLE_KINDS,
  STRAND_DEFAULTS,
  STRAND_KINDS,
  strandPitch,
  withOrganelleKind,
  withStrandKind,
  addPtm,
  BARREL_COLORS,
  canCarryPtm,
  MOST_IN_CHAIN,
  PROTEIN_DEFAULTS,
  PROTEIN_GROUPS,
  PROTEIN_KINDS,
  proteinBand,
  PTM_DEFAULTS,
  PTM_KINDS,
  ptmName,
  ptmsOn,
  removePart,
  withProteinKind,
  withPtmKind,
  ARROW_LINE_PT,
  attachPart,
  changeDrawnPart,
  addMoleculeView,
  domainMapPatch,
  timelinePatch,
  MOLECULE_SIDES,
  topologyPatch,
  type MoleculePart,
  type MoleculeSide,
  type DomainMapParams,
  type TimelineParams,
  type TopologyParams,
  findIllustration,
  ILLUSTRATION_TEXT_LIMITS,
  LABEL_SIZE_PT,
  MEMBRANE_COLOR,
  orderParts,
  groupsOf,
  lockParts,
  parseResidueList,
  removeMoleculeSite,
  SHAPE_FILL,
  DEFAULT_GLOW,
  DEFAULT_SHADOW,
  SHAPE_LINE_PT,
  sitInMembrane,
  suggestedMembraneBand,
  ARROW_KINDS,
  arrowKindOf,
  pairGapMm,
  MOST_OUTLINE_POINTS,
  outlineOf,
  outlinePointCount,
  outlineRound,
  setOutlineRound,
  type AlignHow,
  type ArrowEnd,
  type DrawnPartChange,
  type Illustration,
  type IllustrationPart,
  type PartPlace,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { Icon } from '../../UI';
import { PTM_CHOICES } from './ToolPicker';
import { mm3 } from '../../../store/moleculePanel';
import {
  attachmentText,
  canFlip,
  canTurn,
  CLOUD_AREA,
  ION_CHOICES,
  isCloud,
  kindName,
  leaderEnd,
  membraneOf,
  MOST_IONS,
  placeTurned,
  residueListText,
  round3,
  sitesOf,
  sitsTurnedOver,
  type PieceRef,
  overPage,
  bendOfPart,
  fittedOnPage,
  MOST_BEND_DEG,
  withBend,
  alignUnits,
  distributeUnits,
  freeParts,
  unitCount,
} from '../../../store/illustrationPage';
import { Check, Choice, ColorField, NumField, Row, Section, SelectField, TextField } from './fields';
import { RoundCorners } from './PointEditor';
import { withShape } from '../../../store/drawingOutline';
import { ArrowKindIcon } from './icons';
import { StepIcon } from './icons';
import { MoleculeSections } from './MoleculeSections';

type Change = (op: (ws: SigCurveWorkspace) => SigCurveWorkspace, summary: string) => boolean;
/**
 * A change to a part: the settings themselves, or worked out from the part as the project has it when the
 * change is made. What the panel shows can be a moment behind (a text that is still being typed is shown
 * and not stored), so a change that builds on what is there asks for the part.
 */
type Patch = DrawnPartChange | ((now: IllustrationPart) => DrawnPartChange | null);
const stored = (ws: SigCurveWorkspace, illustrationId: string, partId: string): IllustrationPart | undefined => findIllustration(ws, illustrationId)?.parts.find((p) => p.id === partId);

export interface IllustrationSideProps {
  /** The project as the page shows it: a molecule reads its structure from it. */
  workspace: SigCurveWorkspace;
  /** The drawing as it is shown. */
  illustration: Illustration;
  selection: readonly string[];
  /** The ink of the figure: the color of text and lines that have none of their own. */
  ink: string;
  onSelect: (ids: string[]) => void;
  apply: Change;
  /** Shows a change without storing it (text while it is typed); null ends that. */
  show: (op: ((ws: SigCurveWorkspace) => SigCurveWorkspace) | null) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onEditMolecule: (partId: string) => void;
  /** A state other than the first is shown: what is hidden here, and the conformation chosen here, belong to that state. */
  inState?: boolean;
  /** The piece of the selected molecule that is chosen, and whether pieces are moved on the sheet. */
  piece?: PieceRef | null;
  movingPieces?: boolean;
  onPiece?: (piece: PieceRef | null) => void;
  onMovePieces?: (on: boolean) => void;
  /** The piece of the selected topology diagram that is chosen, when the page keeps it (a click on the diagram chooses one). */
  topologyPiece?: TopologyChoice | null;
  onTopologyPiece?: (piece: TopologyChoice | null) => void;
  /** Tells the user something in the app's usual place for messages. */
  onTell?: (text: string) => void;
  /** Opens the window that adds a conformation to a molecule from another structure file. */
  onAddConformation?: (partId: string) => void;
  /** The label whose next click on the page says what it points at. */
  pointing: string | null;
  onPointAt: (labelId: string | null) => void;
  /** A label whose text field gets the cursor. */
  focusText: { partId: string; n: number } | null;
  /** Shows the points of the selected part for editing; absent when it has none, or they are shown. */
  onEditPoints?: () => void;
  /** The settings of its points, while they are edited. */
  points?: ReactNode;
}

const ORDER: ReadonlyArray<{ to: 'front' | 'forward' | 'backward' | 'back'; label: string; title: string }> = [
  { to: 'front', label: 'To front', title: 'On top of all other parts' },
  { to: 'forward', label: 'Forward', title: 'One step toward the front (Ctrl+])' },
  { to: 'backward', label: 'Backward', title: 'One step toward the back (Ctrl+[)' },
  { to: 'back', label: 'To back', title: 'Behind all other parts' },
];
const ALIGN: ReadonlyArray<{ how: AlignHow; label: string; title: string }> = [
  { how: 'left', label: 'Left', title: 'Left edges in line' },
  { how: 'center', label: 'Center', title: 'Middles in line, one above the other' },
  { how: 'right', label: 'Right', title: 'Right edges in line' },
  { how: 'top', label: 'Top', title: 'Top edges in line' },
  { how: 'middle', label: 'Middle', title: 'Middles in line, side by side' },
  { how: 'bottom', label: 'Bottom', title: 'Bottom edges in line' },
];
const WAYS: ReadonlyArray<{ id: 'drawn' | 'elbow' | 'around'; label: string }> = [
  { id: 'drawn', label: 'As drawn' },
  { id: 'elbow', label: 'Right angles, around parts' },
  { id: 'around', label: 'Shortest, around parts' },
];
const ENDS: ReadonlyArray<{ id: ArrowEnd; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'arrow', label: 'Arrow' },
  { id: 'bar', label: 'Bar' },
  { id: 'dot', label: 'Dot' },
  { id: 'half-left', label: 'Half arrow, left side' },
  { id: 'half-right', label: 'Half arrow, right side' },
];

/** The size of the ends of an arrow one step smaller or larger: by 25% of the usual size. */
const stepEnds = (scale: number | undefined, by: 1 | -1): number | undefined => {
  const next = Math.min(20, Math.max(0.25, (Math.round((scale ?? 1) * 4) + by) / 4));
  return next === 1 ? undefined : next;
};

export function IllustrationSide(props: IllustrationSideProps) {
  const { illustration, selection, onSelect, apply, onDuplicate, onDelete } = props;
  const chosen = illustration.parts.filter((p) => selection.includes(p.id));
  return (
    <aside className="ilp-side" data-testid="drawing-side" aria-label="Settings of the selected part">
      {chosen.length === 1 && <OnePart key={chosen[0].id} {...props} part={chosen[0]} />}
      {chosen.length > 1 && (
        <Section title={`${chosen.length} parts`} testId="drawing-several">
          <div className="ilp-note">Align</div>
          <div className="ilp-buttons ilp-buttons-3">
            {ALIGN.map((a) => (
              <button key={a.how} type="button" className="sc-btn sc-btn-sm" title={a.title} data-testid={`drawing-align-${a.how}`} onClick={() => apply((ws) => alignUnits(ws, illustration.id, freeParts(illustration, chosen.map((p) => p.id)), a.how), `Aligned ${chosen.length} parts`)}>
                {a.label}
              </button>
            ))}
          </div>
          {unitCount(illustration, freeParts(illustration, chosen.map((p) => p.id))) > 2 && (
            <>
              <div className="ilp-note">Spread evenly</div>
              <div className="ilp-buttons">
                <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-distribute-across" title="Equal gaps between the parts, across the page. The two at the ends stay" onClick={() => apply((ws) => distributeUnits(ws, illustration.id, freeParts(illustration, chosen.map((p) => p.id)), 'across'), `Spread ${chosen.length} parts evenly across`)}>
                  Across
                </button>
                <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-distribute-down" title="Equal gaps between the parts, down the page. The two at the ends stay" onClick={() => apply((ws) => distributeUnits(ws, illustration.id, freeParts(illustration, chosen.map((p) => p.id)), 'down'), `Spread ${chosen.length} parts evenly down`)}>
                  Down
                </button>
              </div>
            </>
          )}
          <div className="ilp-buttons">
            <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-duplicate" title="A second one of each, a little to the right and down (Ctrl+D)" onClick={onDuplicate}>
              Duplicate
            </button>
            <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-delete" title="Delete (Del)" onClick={onDelete}>
              Delete
            </button>
          </div>
          {chosen.length > 1 && chosen.every(canCombine) && <div className="ilp-note" data-testid="drawing-combine-where">Shape math for these shapes (Union, Subtract, Intersect, Exclude, Divide, Outline) is in the bar above the page.</div>}
        </Section>
      )}
      <PartsList illustration={illustration} selection={selection} onSelect={onSelect} apply={apply} inState={props.inState === true} />
    </aside>
  );
}

// ---- one part ------------------------------------------------------------------------------------------

function OnePart(props: IllustrationSideProps & { part: IllustrationPart }) {
  const { illustration, part, apply, onDuplicate, onDelete } = props;
  const id = illustration.id;
  const change = (c: Patch, summary = `Changed ${part.name}`): boolean =>
    apply((ws) => {
      const now = stored(ws, id, part.id);
      const patch = now && (typeof c === 'function' ? c(now) : c);
      return patch ? changeDrawnPart(ws, id, part.id, patch) : ws;
    }, summary);
  const flipped = (place: PartPlace, on: boolean): PartPlace => {
    const { flipped: _was, ...rest } = place;
    return on ? { ...rest, flipped: true } : rest;
  };
  return (
    <>
      <Section title={kindName(part)} testId="drawing-part-fields">
        <Row label="Name">
          <TextField value={part.name} ariaLabel="Name of the part" testId="drawing-field-name" onCommit={(v) => v.trim() && change({ name: v.trim() }, `Renamed ${part.name}`)} />
        </Row>
        <Row label="X">
          <NumField value={part.place.xMm} unit="mm" ariaLabel="From the left edge of the page to the middle of the part, mm" testId="drawing-x" onCommit={(v) => change((now) => ({ place: { ...now.place, xMm: round3(v) } }), `Moved ${part.name}`)} />
        </Row>
        <Row label="Y">
          <NumField value={part.place.yMm} unit="mm" ariaLabel="From the top edge of the page to the middle of the part, mm" testId="drawing-y" onCommit={(v) => change((now) => ({ place: { ...now.place, yMm: round3(v) } }), `Moved ${part.name}`)} />
        </Row>
        {canTurn(part) && (
          <Row label="Turn">
            <NumField value={part.place.turnDeg ?? 0} tidy decimals={1} unit="°" ariaLabel="Turn, degrees clockwise" testId="drawing-turn" onCommit={(v) => change((now) => ({ place: placeTurned(now.place, v) }), `Turned ${part.name}`)} />
          </Row>
        )}
        {canFlip(part) && <Check checked={part.place.flipped === true} label="Flip" title="Mirrored left to right" testId="drawing-flip" onChange={(v) => change((now) => ({ place: flipped(now.place, v) }), `Flipped ${part.name}`)} />}
        <Row label="Opacity">
          <NumField value={Math.round((part.style?.opacity ?? 1) * 100)} tidy decimals={0} min={5} max={100} unit="%" ariaLabel="Opacity, percent" testId="drawing-opacity" onCommit={(v) => change({ style: { opacity: v >= 100 ? undefined : v / 100 } })} />
        </Row>
        <div className="ilp-buttons ilp-buttons-4">
          {ORDER.map((o) => (
            <button key={o.to} type="button" className="sc-btn sc-btn-sm" title={o.title} data-testid={`drawing-order-${o.to}`} onClick={() => apply((ws) => orderParts(ws, id, [part.id], o.to), `Moved ${part.name} ${o.label.toLowerCase()}`)}>
              {o.label}
            </button>
          ))}
        </div>
        <div className="ilp-buttons">
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-duplicate" title="A second one, a little to the right and down (Ctrl+D)" onClick={onDuplicate}>
            Duplicate
          </button>
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-delete" title="Delete (Del)" onClick={onDelete}>
            Delete
          </button>
        </div>
      </Section>
      {props.points}
      <KindFields {...props} change={change} />
      {canCarryPtm(part) && part.type !== 'ion' && part.type !== 'strand' && part.type !== 'membrane' && <Modifications {...props} />}
      {part.type !== 'shape' && part.type !== 'molecule' && hasOwnColor(part) && (
        <Section title="Gradient" testId="drawing-gradient">
          <GradientRows style={part.style} change={change} first="color" />
          <div className="ilp-note">The color above is where the gradient begins. It is not shown in the Line look.</div>
        </Section>
      )}
      {part.type !== 'shape' && part.type !== 'label' && (
        <Section title="Shadow and glow" testId="drawing-effects">
          <EffectRows style={part.style} change={change} />
        </Section>
      )}
      <OriginNote part={part} illustration={props.illustration} onSelect={props.onSelect} />
      <Attached {...props} />
    </>
  );
}

type KindProps = IllustrationSideProps & { part: IllustrationPart; change: (c: Patch, summary?: string) => boolean };

/** The ways a fill can run, as they are offered. */
const FILL_WAYS = [
  { id: 'down', label: 'Down' },
  { id: 'up', label: 'Up' },
  { id: 'right', label: 'To the right' },
  { id: 'left', label: 'To the left' },
  { id: 'angle', label: 'At an angle' },
  { id: 'round', label: 'Round, from the middle' },
  { id: 'from-left', label: 'Round, from the left edge' },
  { id: 'from-right', label: 'Round, from the right edge' },
  { id: 'from-top', label: 'Round, from the top edge' },
  { id: 'from-bottom', label: 'Round, from the bottom edge' },
] as const;
type FillWay = (typeof FILL_WAYS)[number]['id'];
/** Where a round fill begins when it is not the middle: across the box of the part, from its left and its top. */
const FILL_FROM: Partial<Record<FillWay, [number, number]>> = { 'from-left': [0, 0.5], 'from-right': [1, 0.5], 'from-top': [0.5, 0], 'from-bottom': [0.5, 1] };

/**
 * A gradient: the color of a part runs into a second color, perhaps by way of a third, or fades out to
 * nothing. For a shape `first` is its fill color; for a part with a color of its own, that color.
 */
function GradientRows({ style, change, first }: { style: IllustrationPart['style']; change: KindProps['change']; first: string }) {
  // the way a straight fill runs: one of the four plain ways, or an angle of its own
  const angle = style?.fillAngleDeg ?? { down: 90, up: 270, right: 0, left: 180 }[style?.fillRun ?? 'down'];
  const from = style?.fillFrom;
  const point = from ? (Object.keys(FILL_FROM) as FillWay[]).find((k) => FILL_FROM[k]![0] === from[0] && FILL_FROM[k]![1] === from[1]) : undefined;
  const way: FillWay = style?.fillKind === 'radial' ? (point ?? 'round') : angle === 90 ? 'down' : angle === 270 ? 'up' : angle === 0 ? 'right' : angle === 180 ? 'left' : 'angle';
  const setWay = (v: FillWay) =>
    change(
      {
        style:
          v === 'round' || FILL_FROM[v]
            ? { fillKind: 'radial', fillAngleDeg: undefined, fillRun: undefined, fillFrom: FILL_FROM[v] }
            : { fillKind: undefined, fillFrom: undefined, fillRun: undefined, fillAngleDeg: v === 'angle' ? (way === 'angle' ? angle : 45) : { down: 90, up: 270, right: 0, left: 180 }[v as 'down' | 'up' | 'right' | 'left'] },
      },
      'Direction of the fill changed',
    );
  const fades = (style?.fillEndOpacity ?? 1) < 1;
  return (
    <>
      <Row label="Gradient to" title={`A second color: the ${first} runs into this one as a gradient. None: one color`}>
        <ColorField value={style?.fillTo} none ariaLabel="Second color of the fill" testId="drawing-fill-to" onCommit={(v) => change({ style: { fillTo: v === 'none' ? undefined : v } }, v && v !== 'none' ? 'Fill of two colors' : 'Fill of one color')} />
      </Row>
      <Check
        checked={fades}
        label="Fades out"
        title="The color fades to nothing where the gradient ends, and what lies behind shows through: something flowing out, a glow, a plume"
        testId="drawing-fill-fade"
        onChange={(v) => change({ style: { fillEndOpacity: v ? 0 : undefined } }, v ? 'Fill fades out' : 'Fill no longer fades')}
      />
      {(style?.fillTo || fades) && (
        <>
          <Row label="Direction" title="The way the gradient runs. It turns with the part. Round: from the middle of the part, or from one of its edges, outward">
            <SelectField value={way} ariaLabel="Direction of the fill" testId="drawing-fill-run" options={FILL_WAYS} onChange={setWay} />
          </Row>
          {way === 'angle' && (
            <Row label="Angle" title="Clockwise from to the right: 45 runs down to the right, 135 down to the left">
              <NumField value={angle} decimals={0} tidy min={0} max={359} unit="°" ariaLabel="Angle of the fill, degrees" testId="drawing-fill-angle" onCommit={(v) => change({ style: { fillAngleDeg: Math.round(v) % 360, fillRun: undefined } }, 'Angle of the fill changed')} />
            </Row>
          )}
          {style?.fillTo && (
            <Row label="By way of" title="A third color between the two. None: the two colors only">
              <ColorField value={style.fillVia} none ariaLabel="Third color of the fill, between the two" testId="drawing-fill-via" onCommit={(v) => change({ style: { fillVia: v === 'none' ? undefined : v } }, v && v !== 'none' ? 'Fill of three colors' : 'Fill of two colors')} />
            </Row>
          )}
          <Row label="Middle at" title="Where the middle of the gradient lies: below 50 the first color gives way early, above 50 late">
            <NumField value={Math.round((style?.fillMiddle ?? 0.5) * 100)} decimals={0} tidy min={5} max={95} unit="%" ariaLabel="Place of the middle of the fill, percent" testId="drawing-fill-middle" onCommit={(v) => change({ style: { fillMiddle: Math.round(v) === 50 ? undefined : round3(v / 100) } }, 'Middle of the fill moved')} />
          </Row>
          {fades && (
            <Row label="Left at the end" title="How much of the color is left where the gradient ends. 0: nothing">
              <NumField value={Math.round((style?.fillEndOpacity ?? 0) * 100)} decimals={0} tidy min={0} max={99} unit="%" ariaLabel="How much of the color is left at the end of the fill, percent" testId="drawing-fill-end" onCommit={(v) => change({ style: { fillEndOpacity: round3(Math.max(0, Math.min(99, Math.round(v))) / 100) } }, 'End of the fill changed')} />
            </Row>
          )}
        </>
      )}
    </>
  );
}

/** The shadow and the glow of a part: each a switch, and its settings while it is on. For every kind of part that draws something. */
function EffectRows({ style, change }: { style: IllustrationPart['style']; change: KindProps['change'] }) {
  const shadow = style?.shadow;
  const glow = style?.glow;
  const percent = (v: number): number => Math.round(v * 100);
  // from what the part holds at that moment, so that two fields changed one after the other both count
  const setShadow = (c: Partial<NonNullable<typeof shadow>>, summary: string) => change((now) => (now.style?.shadow ? { style: { shadow: { ...now.style.shadow, ...c } } } : null), summary);
  const setGlow = (c: Partial<NonNullable<typeof glow>>, summary: string) => change((now) => (now.style?.glow ? { style: { glow: { ...now.style.glow, ...c } } } : null), summary);
  return (
    <>
      <Check checked={!!shadow} label="Shadow" testId="drawing-shadow" onChange={(v) => change({ style: { shadow: v ? DEFAULT_SHADOW : undefined } }, v ? 'Shadow added' : 'Shadow removed')} />
      {shadow && (
        <>
          <Row label="To the right">
            <NumField value={shadow.dxMm} min={-20} max={20} unit="mm" ariaLabel="Shadow moved to the right, mm" testId="drawing-shadow-dx" onCommit={(v) => setShadow({ dxMm: round3(v) }, 'Shadow moved')} />
          </Row>
          <Row label="Down">
            <NumField value={shadow.dyMm} min={-20} max={20} unit="mm" ariaLabel="Shadow moved down, mm" testId="drawing-shadow-dy" onCommit={(v) => setShadow({ dyMm: round3(v) }, 'Shadow moved')} />
          </Row>
          <Row label="Softness" title="How far the edge of the shadow fades out. 0: a sharp edge">
            <NumField value={shadow.blurMm} min={0} max={10} unit="mm" ariaLabel="Softness of the shadow, mm" testId="drawing-shadow-blur" onCommit={(v) => setShadow({ blurMm: round3(v) }, 'Softness of the shadow changed')} />
          </Row>
          <Row label="Strength">
            <NumField value={percent(shadow.strength)} decimals={0} tidy min={1} max={100} unit="%" ariaLabel="Strength of the shadow, percent" testId="drawing-shadow-strength" onCommit={(v) => setShadow({ strength: round3(v / 100) }, 'Strength of the shadow changed')} />
          </Row>
          <Row label="Color">
            <ColorField value={shadow.color} hasDefault={false} ariaLabel="Color of the shadow" testId="drawing-shadow-color" onCommit={(v) => v && v !== 'none' && setShadow({ color: v }, 'Shadow colored')} />
          </Row>
        </>
      )}
      <Check checked={!!glow} label="Glow" testId="drawing-glow" onChange={(v) => change({ style: { glow: v ? DEFAULT_GLOW : undefined } }, v ? 'Glow added' : 'Glow removed')} />
      {glow && (
        <>
          <Row label="Size" title="How far the glow reaches from the outline">
            <NumField value={glow.sizeMm} min={0.1} max={10} unit="mm" ariaLabel="Size of the glow, mm" testId="drawing-glow-size" onCommit={(v) => setGlow({ sizeMm: round3(v) }, 'Size of the glow changed')} />
          </Row>
          <Row label="Strength">
            <NumField value={percent(glow.strength)} decimals={0} tidy min={1} max={100} unit="%" ariaLabel="Strength of the glow, percent" testId="drawing-glow-strength" onCommit={(v) => setGlow({ strength: round3(v / 100) }, 'Strength of the glow changed')} />
          </Row>
          <Row label="Color">
            <ColorField value={glow.color} hasDefault={false} ariaLabel="Color of the glow" testId="drawing-glow-color" onCommit={(v) => v && v !== 'none' && setGlow({ color: v }, 'Glow colored')} />
          </Row>
        </>
      )}
    </>
  );
}

function KindFields(props: KindProps) {
  const { part, change, ink, illustration, apply, show, pointing, onPointAt, focusText, onEditMolecule } = props;
  const id = illustration.id;
  const style = part.style;
  const line = (weight: number) => (
    <>
      <Row label="Line weight">
        <NumField value={style?.strokeWidthPt ?? weight} tidy decimals={2} min={0.05} max={20} unit="pt" ariaLabel="Line weight, points" testId="drawing-weight" onCommit={(v) => change({ style: { strokeWidthPt: v === weight ? undefined : v } })} />
      </Row>
      <Check checked={style?.dashed === true} label="Dashed" testId="drawing-dashed" onChange={(v) => change({ style: { dashed: v || undefined } })} />
    </>
  );

  if (part.type === 'shape') {
    const p = part.params;
    const closed = p.shape === 'rect' || p.shape === 'ellipse' || p.shape === 'path' || p.closed === true;
    const runs = p.shape === 'line' || p.shape === 'path' ? outlineOf(part) : null;
    const round = runs ? outlineRound(runs) : undefined;
    return (
      <>
      <Section title="Shape" testId="drawing-kind-shape">
        {(p.shape === 'rect' || p.shape === 'ellipse') && (
          <>
            <Row label="Width">
              <NumField value={p.widthMm} min={0.1} max={2000} unit="mm" ariaLabel="Width, mm" testId="drawing-width" onCommit={(v) => change({ params: { widthMm: round3(v) } }, `Resized ${part.name}`)} />
            </Row>
            <Row label="Height">
              <NumField value={p.heightMm} min={0.1} max={2000} unit="mm" ariaLabel="Height, mm" testId="drawing-height" onCommit={(v) => change({ params: { heightMm: round3(v) } }, `Resized ${part.name}`)} />
            </Row>
          </>
        )}
        {p.shape === 'rect' && (
          <Row label="Corner radius">
            <NumField value={p.cornerMm ?? 0} min={0} max={1000} unit="mm" ariaLabel="Corner radius, mm" testId="drawing-corner" onCommit={(v) => change({ params: { cornerMm: v > 0 ? round3(v) : undefined } })} />
          </Row>
        )}
        {(p.shape === 'line' || p.shape === 'curve') && <Check checked={p.closed === true} label="Closed" title="The last point is joined to the first" testId="drawing-closed" onChange={(v) => change({ params: { closed: v || undefined } })} />}
        {(p.shape === 'line' || p.shape === 'path') && !props.points && runs && round !== undefined && outlinePointCount(runs) <= MOST_OUTLINE_POINTS && (
          <RoundCorners value={round} onRound={(mm) => apply((w) => withShape(w, id, part.id, (now) => setOutlineRound(now, null, mm)), `Rounded the corners of ${part.name}`)} />
        )}
        {props.onEditPoints && (
          <div className="ilp-buttons ilp-buttons-1">
            <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-shape-points" title="Move, add and delete its points, bend its sides, round its corners. A double-click on the shape does the same" onClick={props.onEditPoints}>
              Edit points
            </button>
          </div>
        )}
      </Section>
      <Section title="Colors and effects" testId="drawing-shape-look">
        {closed && (
          <>
            <Row label="Fill color">
              <ColorField value={style?.fill} none fallback={SHAPE_FILL} ariaLabel="Fill color" testId="drawing-fill" onCommit={(v) => change({ style: { fill: v } })} />
            </Row>
            <GradientRows style={style} change={change} first="fill color" />
          </>
        )}
        <Row label="Line color">
          <ColorField value={style?.stroke} none={closed} fallback={ink} ariaLabel="Line color" testId="drawing-stroke" onCommit={(v) => change({ style: { stroke: v } })} />
        </Row>
        {line(SHAPE_LINE_PT)}
        <EffectRows style={style} change={change} />
      </Section>
      </>
    );
  }

  if (part.type === 'label') {
    const p = part.params;
    const size = p.sizePt ?? LABEL_SIZE_PT;
    const sites = sitesOf(illustration);
    const setText = (v: string) => {
      const text = v.trim();
      if (!text) return;
      change((now) => {
        if (now.type !== 'label') return null;
        // a label that was never named goes by its text in the list of parts
        const named = now.name !== 'Label' && now.name !== now.params.text.trim().slice(0, 40);
        return { params: { text: v }, ...(named ? {} : { name: text.slice(0, 40) }) };
      }, `Changed the text of ${part.name}`);
    };
    return (
      <Section title="Text" testId="drawing-kind-label">
        <Row label="Text">
          <TextField
            value={p.text}
            ariaLabel="Text of the label"
            testId="drawing-label-text"
            drawn
            max={ILLUSTRATION_TEXT_LIMITS.labelText}
            focus={focusText?.partId === part.id ? focusText.n : undefined}
            onLive={(v) => show(v === null ? null : (ws) => changeDrawnPart(ws, id, part.id, { params: { text: v } }))}
            onCommit={setText}
          />
        </Row>
        <Row label="Font" title="The font of this label. As the figure: the font that is set for the whole figure, under Text on the figure page">
          <FontField value={p.fontFamily} ariaLabel="Font of the label" testId="drawing-label-font" onChange={(fontFamily) => change({ params: { fontFamily } }, fontFamily ? `Font of ${part.name} changed` : `${part.name} in the font of the figure`)} />
        </Row>
        <Row label="Size">
          <NumField value={size} tidy decimals={2} min={1} max={200} unit="pt" ariaLabel="Text size, points" testId="drawing-label-size" onCommit={(v) => change({ params: { sizePt: v === LABEL_SIZE_PT ? undefined : v } })} />
        </Row>
        {size < 5 && (
          <div className="ilp-note" data-testid="drawing-label-size-note">
            Journals ask for at least 5 pt
          </div>
        )}
        <div className="ilp-checks">
          <Check checked={p.bold === true} label="Bold" testId="drawing-label-bold" onChange={(v) => change({ params: { bold: v || undefined } })} />
          <Check checked={p.italic === true} label="Italic" testId="drawing-label-italic" onChange={(v) => change({ params: { italic: v || undefined } })} />
        </div>
        <Row label="Align">
          <Choice
            value={p.align ?? 'center'}
            ariaLabel="Which side of the text is at its place"
            testId="drawing-label-align"
            options={[
              { id: 'left', label: 'Left' },
              { id: 'center', label: 'Center' },
              { id: 'right', label: 'Right' },
            ]}
            onChange={(v) => change({ params: { align: v === 'center' ? undefined : v } })}
          />
        </Row>
        <Row label="Color">
          <ColorField value={p.color} fallback={ink} ariaLabel="Color of the text" testId="drawing-label-color" onCommit={(v) => change({ params: { color: v } })} />
        </Row>
        <Check
          checked={p.leader === true}
          label="Leader line"
          title="A thin line from the text to what it names"
          testId="drawing-label-leader"
          onChange={(v) => change((now) => (now.type !== 'label' ? null : { params: v ? { leader: true, ...(now.attach || now.params.leaderTo ? {} : { leaderTo: [6, 6] }) } : { leader: undefined } }))}
        />
        <button type="button" className={`sc-btn sc-btn-sm${pointing === part.id ? ' sc-btn-active' : ''}`} aria-pressed={pointing === part.id} data-testid="drawing-label-point" title="Then click on the page: the label points at the part there, and follows it" onClick={() => onPointAt(pointing === part.id ? null : part.id)}>
          Point at…
        </button>
        {pointing === part.id && <div className="ilp-note">Click on the part this label names. Esc leaves it as it is.</div>}
        {sites.length > 0 && <SiteChoice sites={sites} onChoose={(hostId, siteId) => apply((ws) => attachPart(ws, id, part.id, { hostId, anchor: { kind: 'site', siteId } }), `Pointed ${part.name} at a site`)} />}
      </Section>
    );
  }

  if (part.type === 'arrow') {
    const p = part.params;
    return (
      <Section title="Arrow" testId="drawing-kind-arrow">
        <div className="ilp-buttons ilp-buttons-6" role="group" aria-label="Kind of arrow">
          {ARROW_KINDS.map((k) => (
            <button key={k.id} type="button" className={`sc-btn sc-btn-sm${arrowKindOf(p) === k.id ? ' sc-btn-active' : ''}`} aria-pressed={arrowKindOf(p) === k.id} aria-label={k.name} title={k.name} data-testid={`drawing-arrow-kind-${k.id}`} onClick={() => change({ params: { tail: undefined, pair: undefined, ...k.params } }, `Made ${part.name} ${k.id === 'both' ? 'an arrow at both ends' : k.id === 'blocks' ? 'a blocking line' : k.id === 'half' ? 'a half arrow' : k.id === 'equilibrium' ? 'an equilibrium' : k.id === 'reversible' ? 'a reversible arrow' : 'an arrow'}`)}>
              <ArrowKindIcon kind={k.id} />
            </button>
          ))}
        </div>
        <Row label={p.pair ? 'Both ends' : 'End'}>
          <SelectField value={p.head} options={ENDS} ariaLabel="What is at the end of the line" testId="drawing-arrow-head" onChange={(v) => change({ params: { head: v } })} />
        </Row>
        {!p.pair && (
          <Row label="Start">
            <SelectField value={p.tail ?? 'none'} options={ENDS} ariaLabel="What is at the start of the line" testId="drawing-arrow-tail" onChange={(v) => change({ params: { tail: v === 'none' ? undefined : v } })} />
          </Row>
        )}
        {(p.head !== 'none' || (p.tail ?? 'none') !== 'none') && (
          <Row label={/^(arrow|half)/.test(`${p.head}`) || /^(arrow|half)/.test(`${p.tail}`) ? 'Arrowhead size' : 'Size of the ends'} title="100% is the size that goes with the line weight. The line itself stays as it is">
            <NumField value={100 * (p.endScale ?? 1)} tidy decimals={1} min={10} max={2000} unit="%" ariaLabel="Size of what is at the ends of the line, percent" testId="drawing-arrow-size" onCommit={(v) => change({ params: { endScale: v === 100 ? undefined : v / 100 } })} />
            <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-arrow-smaller" aria-label="Smaller" title="Smaller" onClick={() => change({ params: { endScale: stepEnds(p.endScale, -1) } })}>
              −
            </button>
            <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-arrow-larger" aria-label="Larger" title="Larger" onClick={() => change({ params: { endScale: stepEnds(p.endScale, 1) } })}>
              +
            </button>
          </Row>
        )}
        {p.pair && (
          <>
            <Row label="Gap" title="How far apart the two lines are. Emptied, as far as their heads need">
              <NumField value={pairGapMm(p, style?.strokeWidthPt ?? ARROW_LINE_PT)} min={0} max={200} unit="mm" ariaLabel="Between the two lines, mm" testId="drawing-arrow-gap" onClear={() => change({ params: { gapMm: undefined } })} onCommit={(v) => change({ params: { gapMm: round3(v) } })} />
            </Row>
            <Row label="Line back" title="The length of the line back against the line there. Shorter for an equilibrium that lies to one side">
              <NumField value={100 * (p.backShare ?? 1)} tidy decimals={1} min={5} max={100} unit="%" ariaLabel="Length of the line back, percent" testId="drawing-arrow-back" onCommit={(v) => change({ params: { backShare: v === 100 ? undefined : v / 100 } })} />
            </Row>
          </>
        )}
        <Row label="Way" title="As drawn: through the points you set. Around parts: the arrow finds its own way between its two ends, around what lies between them, and again whenever a part moves">
          <SelectField
            value={p.route ?? 'drawn'}
            options={WAYS}
            ariaLabel="How the arrow gets from its start to its end"
            testId="drawing-arrow-route"
            onChange={(v) => change({ params: v === 'drawn' ? { route: undefined } : v === 'elbow' ? { route: v, curved: undefined } : { route: v } })}
          />
        </Row>
        {p.route !== 'elbow' && <Check checked={p.curved === true} label="Curved" title="Smooth through its points" testId="drawing-arrow-curved" onChange={(v) => change({ params: { curved: v || undefined } })} />}
        <Row label="Color">
          <ColorField value={style?.stroke} fallback={ink} ariaLabel="Color of the arrow" testId="drawing-stroke" onCommit={(v) => change({ style: { stroke: v } })} />
        </Row>
        {line(ARROW_LINE_PT)}
        <div className="ilp-note" data-testid="drawing-arrow-note">
          {p.route ? 'It finds its way again whenever a part moves. Drag an end onto a part to attach it there: it then stays on that part.' : 'Drag an end onto a part to attach it there. Double-click the line to add a point.'}
        </div>
      </Section>
    );
  }

  if (part.type === 'ion') {
    const p = part.params;
    const cloud = isCloud(part);
    const sites = sitesOf(illustration);
    const area = p.spreadMm ?? CLOUD_AREA;
    const setCount = (v: number) => {
      const count = Math.max(1, Math.min(MOST_IONS, Math.round(v)));
      change(
        (now) => {
          if (now.type !== 'ion' || count === (now.params.count ?? 1)) return null;
          // one ion is an ion again: it has no area and no arrangement
          if (count === 1) return { params: { count: undefined, spreadMm: undefined, seed: undefined } };
          return { params: { count, spreadMm: now.params.spreadMm ?? CLOUD_AREA, seed: now.params.seed ?? 1 } };
        },
        count === 1 ? `Made ${part.name} one ion` : `Changed the number of ions of ${part.name}`,
      );
    };
    const setArea = (width: number | null, height: number | null) =>
      change((now) => {
        if (now.type !== 'ion') return null;
        const was = now.params.spreadMm ?? CLOUD_AREA;
        return { params: { spreadMm: [width ?? was[0], height ?? was[1]] } };
      }, `Resized ${part.name}`);
    const choose = (c: (typeof ION_CHOICES)[number]) =>
      change((now) => {
        // an ion that was never named goes by what it is
        const plain = /^Ions?$/.test(now.name) || ION_CHOICES.some((other) => other.label === now.name);
        return { params: { label: c.label, color: c.color }, ...(plain ? { name: c.label } : {}) };
      });
    return (
      <Section title={cloud ? 'Ions' : 'Ion'} testId="drawing-kind-ion">
        <div className="ilp-buttons ilp-buttons-6">
          {ION_CHOICES.map((c) => (
            <button key={c.id} type="button" className="sc-btn sc-btn-sm" data-testid={`drawing-ion-choice-${c.id}`} title={`${c.label}, in its color`} onClick={() => choose(c)}>
              {c.label}
            </button>
          ))}
        </div>
        <Row label="Count" title="More than one makes a cloud: that many ions spread over an area">
          <NumField value={p.count ?? 1} tidy decimals={0} min={1} max={MOST_IONS} ariaLabel={`Number of ions, 1 to ${MOST_IONS}`} testId="drawing-ion-count" onCommit={setCount} />
        </Row>
        {cloud && (
          <>
            <Row label="Area width">
              <NumField value={area[0]} min={1} max={2000} unit="mm" ariaLabel="Width of the area, mm" testId="drawing-ion-area-width" onCommit={(v) => setArea(round3(v), null)} />
            </Row>
            <Row label="Area height">
              <NumField value={area[1]} min={1} max={2000} unit="mm" ariaLabel="Height of the area, mm" testId="drawing-ion-area-height" onCommit={(v) => setArea(null, round3(v))} />
            </Row>
            <Row label="Thins out" title="The cloud is dense at one side of its area and thins out toward the other: a gradient">
              <SelectField
                value={p.thins ?? 'even'}
                ariaLabel="The side the cloud thins out toward"
                testId="drawing-ion-thins"
                options={[
                  { id: 'even', label: 'No, even' },
                  { id: 'right', label: 'Toward the right' },
                  { id: 'left', label: 'Toward the left' },
                  { id: 'down', label: 'Downward' },
                  { id: 'up', label: 'Upward' },
                ]}
                onChange={(v) => change({ params: { thins: v === 'even' ? undefined : v } }, v === 'even' ? `${part.name} spread evenly` : `${part.name} thins out`)}
              />
            </Row>
            <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-ion-shuffle" title="Another arrangement of the same ions" onClick={() => change((now) => (now.type !== 'ion' ? null : { params: { seed: Math.floor(now.params.seed ?? 1) + 1 } }), `Shuffled ${part.name}`)}>
              Shuffle
            </button>
          </>
        )}
        <Row label="Radius">
          <NumField value={p.radiusMm} min={0.1} max={100} unit="mm" ariaLabel="Radius of an ion, mm" testId="drawing-ion-radius" onCommit={(v) => change({ params: { radiusMm: round3(v) } })} />
        </Row>
        <Row label="Color">
          <ColorField value={p.color} hasDefault={false} ariaLabel="Color of the ion" testId="drawing-ion-color" onCommit={(v) => v && v !== 'none' && change({ params: { color: v } })} />
        </Row>
        {!cloud && (
          <Row label="Name" title="Written to the right of the ion">
            <TextField value={p.label ?? ''} ariaLabel="Name written beside the ion" placeholder="none" testId="drawing-ion-name" drawn max={ILLUSTRATION_TEXT_LIMITS.ionLabel} onCommit={(v) => change({ params: { label: v.trim() ? v : undefined } })} />
          </Row>
        )}
        {!cloud && sites.length > 0 && <SiteChoice sites={sites} onChoose={(hostId, siteId) => apply((ws) => attachPart(ws, id, part.id, { hostId, anchor: { kind: 'site', siteId } }, { onto: true }), `Put ${part.name} on a site`)} />}
      </Section>
    );
  }

  if (part.type === 'strand') {
    const p = part.params;
    const kindName = (k: typeof p.kind): string => STRAND_KINDS.find((s) => s.id === k)!.name;
    const turn = p.kind === 'dna' ? 'Turn' : p.kind === 'rna' ? 'Wave' : 'Crossover';
    return (
      <Section title={kindName(p.kind)} testId="drawing-kind-strand">
        <Row label="Kind">
          <SelectField
            value={p.kind}
            ariaLabel="What the strand is"
            testId="drawing-strand-kind"
            options={STRAND_KINDS.map((k) => ({ id: k.id, label: k.name }))}
            onChange={(v) =>
              // from the part as it is now, not as it was when this was last drawn
              change((now) => {
                if (now.type !== 'strand') return null;
                const next = withStrandKind(now, v);
                return { name: next.name, params: { ...next.params, pitchMm: undefined } };
              }, `${part.name} as ${kindName(v)}`)
            }
          />
        </Row>
        <Row label="Width">
          <NumField value={p.widthMm} min={0.3} max={100} unit="mm" ariaLabel="Width of the strand, mm" testId="drawing-strand-width" onCommit={(v) => change({ params: { widthMm: round3(v) } })} />
        </Row>
        {p.kind !== 'microtubule' && (
          <Row label={turn} title={p.kind === 'dna' ? 'The length of one turn of the double helix' : p.kind === 'rna' ? 'The length of one wave of the strand' : 'The length after which the two rows have changed sides'}>
            <NumField value={strandPitch(p)} min={0.4} max={500} unit="mm" ariaLabel={`${turn}, mm`} testId="drawing-strand-pitch" onCommit={(v) => change({ params: { pitchMm: round3(v) } })} />
          </Row>
        )}
        <Row label="Color">
          <ColorField value={p.color} fallback={STRAND_DEFAULTS[p.kind].color} ariaLabel="Color of the strand" testId="drawing-strand-color" onCommit={(v) => v !== 'none' && change({ params: { color: v } })} />
        </Row>
        {(p.kind === 'dna' || p.kind === 'microtubule') && (
          <Row label={p.kind === 'dna' ? 'Other strand' : 'Every second'} title={p.kind === 'dna' ? 'The color of the second strand. Without one it is a darker shade of the first.' : 'The color of every second subunit. Without one it is a darker shade of the first.'}>
            <ColorField value={p.color2} ariaLabel={p.kind === 'dna' ? 'Color of the second strand' : 'Color of every second subunit'} testId="drawing-strand-color2" onCommit={(v) => v !== 'none' && change({ params: { color2: v } })} />
          </Row>
        )}
        <div className="ilp-note">It runs through its points: drag one on the page to bend it.</div>
      </Section>
    );
  }

  if (part.type === 'organelle') {
    const p = part.params;
    const kindName = (k: typeof p.kind): string => ORGANELLE_KINDS.find((s) => s.id === k)!.name;
    return (
      <Section title={kindName(p.kind)} testId="drawing-kind-organelle">
        <Row label="Kind">
          <SelectField
            value={p.kind}
            ariaLabel="Which organelle"
            testId="drawing-organelle-kind"
            options={ORGANELLE_KINDS.map((k) => ({ id: k.id, label: k.name }))}
            onChange={(v) =>
              change((now) => {
                if (now.type !== 'organelle') return null;
                const next = withOrganelleKind(now, v);
                return { name: next.name, params: next.params };
              }, `${part.name} as ${kindName(v)}`)
            }
          />
        </Row>
        <Row label="Width">
          <NumField value={p.widthMm} min={1} max={2000} unit="mm" ariaLabel="Width, mm" testId="drawing-organelle-width" onCommit={(v) => change({ params: { widthMm: round3(v) } })} />
        </Row>
        <Row label="Height">
          <NumField value={p.heightMm} min={1} max={2000} unit="mm" ariaLabel="Height, mm" testId="drawing-organelle-height" onCommit={(v) => change({ params: { heightMm: round3(v) } })} />
        </Row>
        <Row label="Color">
          <ColorField value={p.color} fallback={ORGANELLE_DEFAULTS[p.kind].color} ariaLabel="Color of the organelle" testId="drawing-organelle-color" onCommit={(v) => v !== 'none' && change({ params: { color: v } })} />
        </Row>
      </Section>
    );
  }

  if (part.type === 'protein') {
    const p = part.params;
    const kind = PROTEIN_KINDS.find((k) => k.id === p.kind)!;
    const hole = proteinHole(p);
    return (
      <Section title={kind.name} testId="drawing-kind-protein">
        <Row label="Kind">
          <SelectField
            value={p.kind}
            ariaLabel="Which protein shape"
            testId="drawing-protein-kind"
            options={PROTEIN_GROUPS.flatMap((g) => PROTEIN_KINDS.filter((k) => k.group === g.id)).map((k) => ({ id: k.id, label: k.name }))}
            onChange={(v) =>
              change((now) => {
                if (now.type !== 'protein') return null;
                const next = withProteinKind(now, v);
                return { name: next.name, params: { ...next.params, form: undefined, color: undefined, holeColor: undefined, pocket: next.params.pocket } };
              }, `${part.name} as ${PROTEIN_KINDS.find((k) => k.id === v)!.name}`)
            }
          />
        </Row>
        {kind.forms && (
          <Row label="Form" title="Its conformation. Give each form to a state of the drawing to show the two side by side">
            <SelectField value={p.form ?? kind.forms[0]!.id} ariaLabel="Conformation" testId="drawing-protein-form" options={kind.forms.map((f) => ({ id: f.id, label: f.name }))} onChange={(v) => change({ params: { form: v === kind.forms![0]!.id ? undefined : v } }, `${part.name}: ${kind.forms!.find((f) => f.id === v)!.name.toLowerCase()}`)} />
          </Row>
        )}
        <Row label="Width">
          <NumField value={p.widthMm} min={0.5} max={2000} unit="mm" ariaLabel="Width, mm" testId="drawing-protein-width" onCommit={(v) => change({ params: { widthMm: round3(v) } })} />
        </Row>
        <Row label="Height">
          <NumField value={p.heightMm} min={0.5} max={2000} unit="mm" ariaLabel="Height, mm" testId="drawing-protein-height" onCommit={(v) => change({ params: { heightMm: round3(v) } })} />
        </Row>
        <Row label="Color">
          <ColorField value={p.color} fallback={PROTEIN_DEFAULTS[p.kind].color} ariaLabel="Color of the protein shape" testId="drawing-protein-color" onCommit={(v) => v !== 'none' && change({ params: { color: v } })} />
        </Row>
        {POCKET_BY_CHOICE.includes(p.kind) && (
          <Check
            checked={p.pocket === true}
            label="Pocket for the ligand"
            title="A pocket where the ligand binds. It is empty unless it is given a color"
            testId="drawing-protein-pocket"
            onChange={(v) => change({ params: { pocket: v ? true : undefined, ...(v ? {} : { holeColor: undefined }) } }, v ? `${part.name} with a pocket` : `${part.name} without a pocket`)}
          />
        )}
        {hole && (
          <Row label={hole === 'pore' ? 'Pore color' : hole === 'cavity' ? 'Cavity color' : 'Pocket color'} title={`The color of its ${hole}. None: empty, so that the paper shows`}>
            <ColorField value={p.holeColor} none ariaLabel={`Color of the ${hole}`} testId="drawing-protein-hole" onCommit={(v) => change({ params: { holeColor: v === 'none' ? undefined : v } }, v === 'none' ? `${part.name}: ${hole} emptied` : `${part.name}: color of the ${hole}`)} />
          </Row>
        )}
        {p.kind === 'barrel' && (
          <div className="ilp-buttons ilp-buttons-6" role="group" aria-label="Color of the fluorescent protein">
            {BARREL_COLORS.map((c) => (
              <button key={c.color} type="button" className="sc-btn sc-btn-sm ilp-swatch-btn" title={c.name} aria-label={c.name} data-testid={`drawing-barrel-${c.name.toLowerCase()}`} onClick={() => change({ params: { color: c.color === PROTEIN_DEFAULTS.barrel.color ? undefined : c.color } }, `${part.name} in ${c.name.toLowerCase()}`)}>
                <span className="ilp-swatch" style={{ background: c.color }} />
              </button>
            ))}
          </div>
        )}
        {proteinBand(p) !== null && <div className="ilp-note">Drop it on a membrane and it stands in it, with the outside of the cell at its top.</div>}
      </Section>
    );
  }

  if (part.type === 'ptm') {
    const p = part.params;
    const group = PTM_KINDS.find((k) => k.id === p.kind)!.group;
    const chain = p.kind === 'ubiquitin' || p.kind === 'sumo';
    const host = illustration.parts.find((h) => h.id === part.attach?.to);
    return (
      <Section title="Modification" testId="drawing-kind-ptm">
        <Row label="Kind">
          <SelectField
            value={p.kind}
            ariaLabel="Which modification"
            testId="drawing-ptm-kind"
            options={PTM_KINDS.map((k) => ({ id: k.id, label: k.name }))}
            onChange={(v) =>
              change((now) => {
                if (now.type !== 'ptm') return null;
                const next = withPtmKind(now, v);
                return { name: next.name, params: { ...next.params, count: undefined, form: undefined, text: undefined, color: undefined } };
              }, `${part.name} as ${PTM_KINDS.find((k) => k.id === v)!.name.toLowerCase()}`)
            }
          />
        </Row>
        {(chain || p.kind === 'methyl') && (
          <Row label={chain ? 'In the chain' : 'Groups'} title={chain ? 'One alone, or a chain of up to twelve' : 'One, two or three methyl groups'}>
            <NumField
              value={p.count ?? 1}
              decimals={0}
              tidy
              min={1}
              max={chain ? MOST_IN_CHAIN : 3}
              ariaLabel={chain ? 'How many in the chain' : 'How many methyl groups'}
              testId="drawing-ptm-count"
              onCommit={(v) =>
                change((now) => {
                  if (now.type !== 'ptm') return null;
                  const count = Math.round(v) > 1 ? Math.round(v) : undefined;
                  const params = { ...now.params, count };
                  // the name follows while it is the name of its kind: Ubiquitin, Poly-ubiquitin
                  return { ...(now.name === ptmName(now.params) ? { name: ptmName(params) } : {}), params: { count } };
                }, 'Length of the chain changed')
              }
            />
          </Row>
        )}
        {p.kind === 'n-glycan' && (
          <Row label="Form">
            <SelectField
              value={p.form ?? 'core'}
              ariaLabel="Form of the glycan"
              testId="drawing-ptm-form"
              options={[
                { id: 'core', label: 'Core' },
                { id: 'high-mannose', label: 'High mannose' },
                { id: 'complex', label: 'Complex, two arms' },
              ]}
              onChange={(v) => change({ params: { form: v === 'core' ? undefined : v } }, 'Form of the glycan changed')}
            />
          </Row>
        )}
        <Row label="Site" title="Written beside the mark: S845, K48, N297">
          <TextField value={p.site ?? ''} placeholder="S845" ariaLabel="Site of the modification" testId="drawing-ptm-site" onCommit={(v) => change({ params: { site: v.trim() ? v.trim().slice(0, ILLUSTRATION_TEXT_LIMITS.ptmSite) : undefined } }, 'Site named')} />
        </Row>
        {group === 'mark' && (
          <Row label="Letters" title="In the mark, in place of the usual ones">
            <TextField value={p.text ?? ''} placeholder={PTM_DEFAULTS[p.kind].letters || 'Ne'} ariaLabel="Letters in the mark" testId="drawing-ptm-text" onCommit={(v) => change({ params: { text: v.trim() ? v.trim().slice(0, ILLUSTRATION_TEXT_LIMITS.ptmLetters) : undefined } }, 'Letters of the mark changed')} />
          </Row>
        )}
        <Row label="Size" title={group === 'lipid' ? 'The length of the tail' : group === 'glycan' ? 'The reach of three sugars' : 'The width of the mark'}>
          <NumField value={p.sizeMm} min={0.5} max={50} unit="mm" ariaLabel="Size of the modification, mm" testId="drawing-ptm-size" onCommit={(v) => change({ params: { sizeMm: round3(v) } })} />
        </Row>
        {group !== 'glycan' && (
          <Row label="Color">
            <ColorField value={p.color} fallback={PTM_DEFAULTS[p.kind].color} ariaLabel="Color of the modification" testId="drawing-ptm-color" onCommit={(v) => v !== 'none' && change({ params: { color: v } })} />
          </Row>
        )}
        <div className="ilp-note">{host ? `On ${host.name}: it goes, is copied and is deleted with it. Drag it to slide it along the edge.` : 'It is not on a part. Use the Modification tool and click the part that carries it.'} To show it in one state only, hide it in the others.</div>
      </Section>
    );
  }

  if (part.type === 'marker') {
    const p = part.params;
    const sites = sitesOf(illustration);
    return (
      <Section title="Marker" testId="drawing-kind-marker">
        <Row label="Mark">
          <SelectField
            value={p.mark}
            ariaLabel="The mark"
            testId="drawing-marker-mark"
            options={[
              { id: 'dot', label: 'Dot' },
              { id: 'ring', label: 'Ring' },
              { id: 'star', label: 'Star' },
              { id: 'triangle', label: 'Triangle' },
              { id: 'square', label: 'Square' },
              { id: 'diamond', label: 'Diamond' },
            ]}
            onChange={(v) => change({ params: { mark: v } })}
          />
        </Row>
        <Row label="Size">
          <NumField value={p.sizeMm} min={0.2} max={100} unit="mm" ariaLabel="Size, mm" testId="drawing-marker-size" onCommit={(v) => change({ params: { sizeMm: round3(v) } })} />
        </Row>
        <Row label="Color">
          <ColorField value={p.color} hasDefault={false} ariaLabel="Color of the marker" testId="drawing-marker-color" onCommit={(v) => v && v !== 'none' && change({ params: { color: v } })} />
        </Row>
        {sites.length > 0 && <SiteChoice sites={sites} onChoose={(hostId, siteId) => apply((ws) => attachPart(ws, id, part.id, { hostId, anchor: { kind: 'site', siteId } }, { onto: true }), `Put ${part.name} on a site`)} />}
      </Section>
    );
  }

  if (part.type === 'membrane') {
    const p = part.params;
    const sheet = p.form === 'sheet';
    const enough = (p.points?.length ?? 0) > 2;
    const closed = !sheet || (p.closed === true && enough);
    return (
      <Section title="Membrane" testId="drawing-kind-membrane">
        <Row label="Draw as">
          <SelectField
            value={p.draw}
            ariaLabel="How the membrane is drawn"
            testId="drawing-membrane-draw"
            options={[
              { id: 'lipids', label: 'Lipids' },
              { id: 'band', label: 'Band' },
              { id: 'line', label: 'Line' },
            ]}
            onChange={(v) => change({ params: { draw: v } })}
          />
        </Row>
        <Row label="Thickness">
          <NumField value={p.thicknessMm} min={0.2} max={50} unit="mm" ariaLabel="Thickness from head to head, mm" testId="drawing-membrane-thickness" onCommit={(v) => change({ params: { thicknessMm: round3(v) } })} />
        </Row>
        {sheet && p.closed !== true && (
          <Row label="Bend" title="How far the membrane curves between its two ends, in degrees of a circle: 0 is straight, 180 a half circle. Below zero it bends the other way">
            <NumField
              value={bendOfPart(part) ?? 0}
              min={-MOST_BEND_DEG}
              max={MOST_BEND_DEG}
              unit="°"
              ariaLabel="Bend of the membrane, degrees of a circle"
              testId="drawing-membrane-bend"
              onCommit={(v) => apply((ws) => withBend(ws, id, part.id, v), v ? `Bent ${part.name}` : `Straightened ${part.name}`)}
            />
            {bendOfPart(part) === null && (
              <span className="ilp-unit" data-testid="drawing-membrane-byhand" title="Its points were moved by hand. A bend typed here lays them on an arc again">
                by hand
              </span>
            )}
          </Row>
        )}
        {!sheet && (
          <>
            <Row label="Width">
              <NumField value={p.widthMm ?? 20} min={1} max={2000} unit="mm" ariaLabel="Width, mm" testId="drawing-width" onCommit={(v) => change({ params: { widthMm: round3(v) } }, `Resized ${part.name}`)} />
            </Row>
            <Row label="Height">
              <NumField value={p.heightMm ?? 20} min={1} max={2000} unit="mm" ariaLabel="Height, mm" testId="drawing-height" onCommit={(v) => change({ params: { heightMm: round3(v) } }, `Resized ${part.name}`)} />
            </Row>
          </>
        )}
        <Row label="Color">
          <ColorField value={p.color} fallback={MEMBRANE_COLOR} ariaLabel="Color of the membrane" testId="drawing-membrane-color" onCommit={(v) => change({ params: { color: v === 'none' ? undefined : v } })} />
        </Row>
        {p.draw === 'lipids' && (
          <Row label="Between" title="The color between the lipids, from head to head. None: what lies behind the membrane shows between them. With a color, white too, nothing behind it shows">
            <ColorField value={p.between} none ariaLabel="Color between the lipids" testId="drawing-membrane-between" onCommit={(v) => change({ params: { between: v === 'none' ? undefined : v } }, v === 'none' ? `${part.name} open between its lipids` : `${part.name} filled between its lipids`)} />
          </Row>
        )}
        {p.draw === 'lipids' && <LipidFields look={p.lipids} color={p.color ?? MEMBRANE_COLOR} usual={usualLipids(p.thicknessMm, p.lipids)} testId="drawing-lipids" onChange={(lipids, summary) => change({ params: { lipids } }, `${summary}: ${part.name}`)} />}
        {sheet && (
          <Check
            checked={p.closed === true}
            disabled={!enough && p.closed !== true}
            label="Closed"
            title={enough ? 'Its ends are joined: a cell of any outline' : 'A closed membrane needs three points or more. Double-click its line to add one'}
            testId="drawing-membrane-closed"
            onChange={(v) => change({ params: { closed: v || undefined } })}
          />
        )}
        {closed && (
          <Row label="Inside color" title="The color of what the membrane encloses">
            <ColorField value={style?.fill === 'none' ? undefined : style?.fill} none hasDefault={false} ariaLabel="Color of the inside" testId="drawing-membrane-inside" onCommit={(v) => change({ style: { fill: v === 'none' ? undefined : v } })} />
          </Row>
        )}
        {p.draw === 'lipids' && <div className="ilp-note">What was sent to the back shows between the lipids. A color under Between, white for example, hides it.</div>}
        {sheet && <div className="ilp-note">Drag the round handle at its middle to bend it. Its points can be dragged too: double-click the membrane to add one; with Alt, a click on a point takes it away.</div>}
      </Section>
    );
  }

  /**
   * Stores the settings of a diagram. The page stays as it is: a diagram that was replaced as a whole (a ready
   * example, an entry that was read) is made to fit on it, which is told, and is resized by its handles from
   * then on.
   */
  const storeOnPage = (change: (ws: SigCurveWorkspace) => SigCurveWorkspace, summary: string, fresh?: boolean): void => {
    let fitted = false;
    const done = apply((ws) => {
      const next = change(ws);
      if (!fresh) return next;
      const on = fittedOnPage(next, id, part.id);
      fitted = on !== next;
      return on;
    }, summary);
    if (done && fitted) props.onTell?.(`${part.name} was made to fit on the page. The page is as it was: resize it by its handles, or use Fit page to parts`);
  };

  if (part.type === 'topology') {
    const store = (params: TopologyParams, summary: string, fresh?: boolean) => storeOnPage((ws) => changeDrawnPart(ws, id, part.id, { params: topologyPatch(params) }), summary, fresh);
    return props.onTopologyPiece ? <TopologySection part={part} set={store} chosen={props.topologyPiece ?? null} onChoose={props.onTopologyPiece} /> : <TopologyFields key={part.id} part={part} store={store} />;
  }

  if (part.type === 'domains') {
    const store = (params: DomainMapParams, summary: string, fresh?: boolean) => storeOnPage((ws) => changeDrawnPart(ws, id, part.id, { params: domainMapPatch(params) }), summary, fresh);
    return <DomainMapSection key={part.id} part={part} workspace={props.workspace} illustration={illustration} store={store} chosenText={props.topologyPiece?.kind === 'text' ? props.topologyPiece.id : null} />;
  }

  if (part.type === 'timeline') {
    const store = (params: TimelineParams, summary: string, fresh?: boolean) => storeOnPage((ws) => changeDrawnPart(ws, id, part.id, { params: timelinePatch(params) }), summary, fresh);
    return <TimelineSection key={part.id} part={part} recordings={recordingsWithProtocol(props.workspace)} store={store} />;
  }

  if (part.type === 'artwork') return <ArtworkFields illustration={illustration} part={part} apply={apply} onSelect={props.onSelect} onTell={props.onTell} />;

  // a molecule
  return (
    <>
      <Section title="Picture" testId="drawing-kind-molecule">
        <div className="ilp-note" data-testid="drawing-molecule-size">
          {mm3(part.drawing.widthMm)} × {mm3(part.drawing.heightMm)} mm
        </div>
        <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-molecule-edit" title="Turn it, change its groups, Detail, fold layer or size" onClick={() => onEditMolecule(part.id)}>
          Molecule settings…
        </button>
        <OtherView part={part} illustration={illustration} apply={apply} onSelect={props.onSelect} onTell={props.onTell} />
      </Section>
      <MoleculeSections
        workspace={props.workspace}
        illustration={illustration}
        part={part}
        apply={apply}
        inState={props.inState === true}
        piece={props.piece ?? null}
        movingPieces={props.movingPieces === true}
        onPiece={props.onPiece ?? (() => {})}
        onMovePieces={props.onMovePieces ?? (() => {})}
        onAddConformation={() => props.onAddConformation?.(part.id)}
      />
      <Sites {...props} />
    </>
  );
}

/** A second picture of a molecule from another side, put beside it. */
function OtherView({ part, illustration, apply, onSelect, onTell }: { part: MoleculePart; illustration: Illustration; apply: Change; onSelect: (ids: string[]) => void; onTell?: (text: string) => void }) {
  const [side, setSide] = useState<MoleculeSide>('above');
  const add = () => {
    const name = MOLECULE_SIDES.find((s) => s.id === side)!.name.toLowerCase();
    // the three new parts get the next numbers of the drawing
    const made = [0, 1, 2].map((k) => `part-${illustration.nextPart + k}`);
    try {
      // the page stays as it is: a second picture that has no room beside the first reaches over the edge, and that is told
      let over = false;
      const done = apply((ws) => {
        const next = addMoleculeView(ws, illustration.id, part.id, side).workspace;
        over = overPage(next, illustration.id, made);
        return next;
      }, `Added ${part.name} ${name}`);
      if (done) onSelect(made);
      if (done && over) onTell?.('The second picture reaches over the page. The page is as it was: move or resize it, or use Fit page to parts');
    } catch (e) {
      onTell?.(e instanceof Error ? e.message : 'The second picture could not be drawn.');
    }
  };
  return (
    <>
      <Row label="Other side" title="A second picture of this molecule from another side, at the same scale, to the right of this one, with a turn mark between the two">
        <SelectField value={side} ariaLabel="The side the second picture is seen from" testId="drawing-molecule-side" options={MOLECULE_SIDES.map((s) => ({ id: s.id, label: s.name }))} onChange={setSide} />
      </Row>
      <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-molecule-view" title="The second picture is a molecule of its own: what is changed in one later is not changed in the other" onClick={add}>
        Add this view
      </button>
    </>
  );
}

function SiteChoice({ sites, onChoose }: { sites: ReturnType<typeof sitesOf>; onChoose: (hostId: string, siteId: string) => void }) {
  return (
    <select
      className="sc-select"
      aria-label="Attach to a named site of a molecule"
      data-testid="drawing-attach-site"
      value=""
      onChange={(e) => {
        const [hostId, siteId] = e.target.value.split('|');
        if (hostId && siteId) onChoose(hostId, siteId);
      }}
    >
      <option value="">Attach to site…</option>
      {sites.map((s) => (
        <option key={`${s.partId}|${s.siteId}`} value={`${s.partId}|${s.siteId}`}>
          {s.siteName} ({s.partName})
        </option>
      ))}
    </select>
  );
}

/** The named sites of a molecule: some residues that labels, markers and ions can be attached to as one place. */
function Sites({ illustration, part, apply }: KindProps) {
  const [name, setName] = useState('');
  const [residues, setResidues] = useState('');
  // what was typed, also before the screen has caught up with it
  const typed = useRef({ name: '', residues: '' });
  if (part.type !== 'molecule') return null;
  const sites = part.params.sites ?? [];
  const add = () => {
    const given = { ...typed.current };
    const siteName = given.name.trim();
    const done = apply((ws) => addMoleculeSite(ws, illustration.id, part.id, siteName, parseResidueList(given.residues)).workspace, `Named the site ${siteName} on ${part.name}`);
    if (!done) return;
    typed.current = { name: '', residues: '' };
    setName('');
    setResidues('');
  };
  return (
    <Section title="Sites" testId="drawing-sites">
      <div className="ilp-note">A site is a named place on the molecule: some of its residues. Labels, markers and ions can be attached to it.</div>
      {sites.map((s) => (
        <div key={s.id} className="ilp-site" data-testid={`drawing-site-${s.id}`}>
          <span className="ilp-site-name">{s.name}</span>
          <span className="ilp-site-residues">{residueListText(s.residues)}</span>
          <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" data-testid={`drawing-site-remove-${s.id}`} title="Takes the site away. What was attached to it stays where it is" onClick={() => apply((ws) => removeMoleculeSite(ws, illustration.id, part.id, s.id), `Removed the site ${s.name}`)}>
            Remove
          </button>
        </div>
      ))}
      <Row label="Name">
        <input
          className="sc-input"
          type="text"
          aria-label="Name of the new site"
          data-testid="drawing-site-name"
          value={name}
          onChange={(e) => {
            typed.current.name = e.target.value;
            setName(e.target.value);
          }}
        />
      </Row>
      <Row label="Residues" title="A chain and a number or a range, such as A 12-15, A 40">
        <input
          className="sc-input"
          type="text"
          aria-label="Residues of the new site"
          placeholder="A 12-15, A 40"
          data-testid="drawing-site-residues"
          value={residues}
          onChange={(e) => {
            typed.current.residues = e.target.value;
            setResidues(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
        />
      </Row>
      <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-site-add" onClick={add}>
        Add site
      </button>
    </Section>
  );
}

/** The modifications a part carries: one click adds one at a free place of its edge; each can be named by its site or taken away. */
function Modifications({ illustration, part, apply, onSelect }: IllustrationSideProps & { part: IllustrationPart }) {
  const id = illustration.id;
  const marks = ptmsOn(illustration, part.id);
  return (
    <Section title="Modifications" testId="drawing-ptms">
      <div className="ilp-buttons ilp-ptm-buttons" role="group" aria-label="Add a modification">
        {PTM_CHOICES.map((b) => (
          <button
            key={b.id}
            type="button"
            className="sc-btn sc-btn-sm"
            title={`Add: ${b.title}`}
            data-testid={`drawing-ptm-add-${b.id}`}
            onClick={() => apply((ws) => addPtm(ws, id, part.id, b.kind, { ...(b.count ? { count: b.count } : {}), ...(b.form ? { form: b.form } : {}) }).workspace, `Added ${b.title.toLowerCase()} to ${part.name}`)}
          >
            {b.label}
          </button>
        ))}
      </div>
      {marks.length > 0 && (
        <ul className="ilp-ptm-list" data-testid="drawing-ptm-list">
          {marks.map((m) => (
            <li key={m.id} className="ilp-ptm-row">
              <button type="button" className="ilp-ptm-name" title="Select it, to change its kind, size or color" data-testid={`drawing-ptm-open-${m.id}`} onClick={() => onSelect([m.id])}>
                {m.name}
              </button>
              <TextField
                value={m.params.site ?? ''}
                placeholder="Site"
                ariaLabel={`Site of ${m.name}`}
                title="Written beside the mark: S845"
                testId={`drawing-ptm-site-${m.id}`}
                onCommit={(v) => apply((ws) => changeDrawnPart(ws, id, m.id, { params: { site: v.trim() ? v.trim().slice(0, 40) : undefined } }), 'Site named')}
              />
              <button type="button" className="ilp-ptm-remove" title={`Take ${m.name} away`} aria-label={`Take ${m.name} away`} data-testid={`drawing-ptm-remove-${m.id}`} onClick={() => apply((ws) => removePart(ws, id, m.id), `Removed ${m.name}`)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {marks.length === 0 && <div className="ilp-note">A click adds one at a free place of the edge. Drag it to where it belongs.</div>}
    </Section>
  );
}

/** What the part is attached to, with a way to set it free; for a molecule or a shape, sitting in a membrane. */
function Attached({ illustration, part, apply }: IllustrationSideProps & { part: IllustrationPart }) {
  const id = illustration.id;
  const membranes = illustration.parts.filter((p) => p.type === 'membrane' && p.id !== part.id);
  const host = membraneOf(illustration, part);
  const free = (end: boolean) =>
    apply(
      (ws) => {
        const now = stored(ws, id, part.id);
        if (!now) return ws;
        // the leader of a label keeps pointing at the place it pointed at
        const tip = now.type === 'label' ? leaderEnd(now) : null;
        const next = attachPart(ws, id, part.id, null, end ? { end: true } : {});
        return tip ? changeDrawnPart(next, id, part.id, { params: { leaderTo: [round3(tip[0] - now.place.xMm), round3(tip[1] - now.place.yMm)] } }) : next;
      },
      `Detached ${part.name}`,
    );
  const sits = part.type === 'molecule' || part.type === 'shape' || (part.type === 'protein' && proteinBand(part.params) !== null);
  const endAttach = part.type === 'arrow' ? part.attachEnd : undefined;
  if (!part.attach && !endAttach && !(sits && membranes.length)) return null;
  const words = part.attach ? attachmentText(illustration, part.attach) : '';
  return (
    <Section title="Attached" testId="drawing-attachment">
      {part.attach && (
        <div className="ilp-attached">
          <span data-testid={part.type === 'arrow' ? 'drawing-attached-start' : 'drawing-attached'}>
            {part.type === 'arrow' ? `Start attached to ${words}` : part.type === 'label' ? `Points at ${words}` : host ? `Sits in ${host.name}` : `Attached to ${words}`}
          </span>
          <button type="button" className="sc-btn sc-btn-sm" data-testid={part.type === 'arrow' ? 'drawing-detach-start' : 'drawing-detach'} title="Sets it free where it is" onClick={() => free(false)}>
            Detach
          </button>
        </div>
      )}
      {endAttach && (
        <div className="ilp-attached">
          <span data-testid="drawing-attached-end">End attached to {attachmentText(illustration, endAttach)}</span>
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-detach-end" title="Sets it free where it is" onClick={() => free(true)}>
            Detach
          </button>
        </div>
      )}
      {host && part.attach && (
        <button
          type="button"
          className="sc-btn sc-btn-sm"
          data-testid="drawing-turn-over"
          title="Stands it in the membrane the other way round"
          onClick={() =>
            apply((ws) => {
              const now = stored(ws, id, part.id);
              if (!now?.attach) return ws;
              return sitInMembrane(ws, id, part.id, host.id, { ...(now.attach.anchor.kind === 'path' ? { at: now.attach.anchor.at } : {}), otherSide: !sitsTurnedOver(now) });
            }, `Turned ${part.name} over in ${host.name}`)
          }
        >
          Turn over
        </button>
      )}
      {host && part.attach && part.type === 'molecule' && (
        <button
          type="button"
          className="sc-btn sc-btn-sm"
          data-testid="drawing-membrane-scale"
          title="Gives the membrane the thickness a real one has at the size of this molecule (38 Å from head to head)"
          onClick={() =>
            apply((ws) => {
              const now = stored(ws, id, part.id);
              const thick = now?.type === 'molecule' ? suggestedMembraneBand(ws, now)?.thicknessMm : undefined;
              const membrane = stored(ws, id, host.id);
              if (!thick || membrane?.type !== 'membrane' || Math.abs(membrane.params.thicknessMm - thick) < 5e-4) return ws;
              return changeDrawnPart(ws, id, host.id, { params: { thicknessMm: thick } });
            }, `Gave ${host.name} the thickness that fits ${part.name}`)
          }
        >
          Membrane to scale
        </button>
      )}
      {sits && !host && membranes.length > 0 && (
        <select
          className="sc-select"
          aria-label="Sit in a membrane"
          title="Stands it upright in the membrane, at the place nearest to it, and attaches it so that it rides the membrane"
          data-testid="drawing-sit"
          value=""
          onChange={(e) => {
            const to = membranes.find((m) => m.id === e.target.value);
            if (to) apply((ws) => sitInMembrane(ws, id, part.id, to.id), `Put ${part.name} in ${to.name}`);
          }}
        >
          <option value="">Sit in membrane…</option>
          {membranes.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      )}
    </Section>
  );
}

// ---- the list of parts ---------------------------------------------------------------------------------

function PartsList({ illustration, selection, onSelect, apply, inState }: Pick<IllustrationSideProps, 'illustration' | 'selection' | 'onSelect' | 'apply' | 'inState'>) {
  const id = illustration.id;
  // what is hidden while a state is shown is hidden in that state
  const here = inState ? '. In this state only' : '';
  const parts = [...illustration.parts].reverse();
  const groups = groupsOf(illustration);
  const groupOf = new Map(groups.map((g) => [g.id, g]));
  return (
    <Section title="Parts" testId="drawing-parts">
      <div className="ilp-note">{parts.length ? 'From front to back' : 'No parts yet.'}</div>
      <ul className="ilp-parts">
        {parts.map((p, i) => {
          const on = selection.includes(p.id);
          // a modification is out of sight with its part, and back with it
          const host = !p.hidden && p.type === 'ptm' && p.attach ? illustration.parts.find((h) => h.id === p.attach?.to) : undefined;
          const withHost = host?.hidden === true;
          const hasMarks = p.type !== 'ptm' && illustration.parts.some((m) => m.type === 'ptm' && m.attach?.to === p.id);
          return (
            <li key={p.id} className={`ilp-part${on ? ' on' : ''}${p.hidden || withHost ? ' hidden' : ''}`}>
              <button
                type="button"
                className="ilp-part-name"
                data-testid={`drawing-part-${p.id}`}
                aria-pressed={on}
                title="Select. With Shift: add to the selection, or take out of it"
                onClick={(e) => onSelect(e.shiftKey ? (on ? selection.filter((s) => s !== p.id) : [...selection, p.id]) : [p.id])}
              >
                {p.group && groupOf.has(p.group) && (
                  <span className="ilp-part-group" data-testid={`drawing-group-of-${p.id}`} title={`In group ${groupOf.get(p.group)!.number}, with ${groupOf.get(p.group)!.partIds.length - 1} other part${groupOf.get(p.group)!.partIds.length === 2 ? '' : 's'}. A click on the page selects the whole group; a click here, this part alone`}>
                    G{groupOf.get(p.group)!.number}
                  </span>
                )}
                <span className="ilp-part-title">{p.name}</span>
                {kindName(p) !== p.name && <span className="ilp-part-kind">{kindName(p)}</span>}
              </button>
              <button
                type="button"
                className={`sc-btn sc-btn-ghost sc-btn-sm sc-btn-icon ilp-lock${p.locked ? ' on' : ''}`}
                data-testid={`drawing-lock-${p.id}`}
                aria-pressed={p.locked === true}
                aria-label={p.locked ? `Unlock ${p.name}` : `Lock ${p.name}`}
                title={p.locked ? 'Locked: it stays where it is, and a click on the page goes through it. Click to unlock' : 'Lock where it is'}
                onClick={() => apply((ws) => lockParts(ws, id, [p.id], p.locked !== true), p.locked ? `Unlocked ${p.name}` : `Locked ${p.name}`)}
              >
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3.5" y="7.5" width="9" height="6.5" rx="1.2" fill={p.locked ? 'currentColor' : 'none'} fillOpacity="0.3" />
                  <path d={p.locked ? 'M5.5 7.5V5.3a2.5 2.5 0 0 1 5 0v2.2' : 'M5.5 7.5V5.3a2.5 2.5 0 0 1 4.6-1.3'} />
                </svg>
              </button>
              <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm sc-btn-icon" data-testid={`drawing-eye-${p.id}`} aria-pressed={!p.hidden && !withHost} disabled={withHost} aria-label={withHost ? `${p.name} is hidden with ${host?.name}` : p.hidden ? `Show ${p.name}` : `Hide ${p.name}`} title={withHost ? `Hidden with ${host?.name}. Show ${host?.name} to see it again` : `${p.hidden ? 'Show' : hasMarks ? 'Hide, with its modifications' : 'Hide'}${here}`} onClick={() => apply((ws) => changeDrawnPart(ws, id, p.id, { hidden: !stored(ws, id, p.id)?.hidden }), p.hidden ? `Showed ${p.name}` : `Hid ${p.name}`)}>
                <Icon name={p.hidden || withHost ? 'eye-off' : 'eye'} size={14} />
              </button>
              <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm sc-btn-icon" data-testid={`drawing-up-${p.id}`} disabled={i === 0} aria-label={`Bring ${p.name} forward`} title="Forward" onClick={() => apply((ws) => orderParts(ws, id, [p.id], 'forward'), `Moved ${p.name} forward`)}>
                <StepIcon up />
              </button>
              <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm sc-btn-icon" data-testid={`drawing-down-${p.id}`} disabled={i === parts.length - 1} aria-label={`Send ${p.name} backward`} title="Backward" onClick={() => apply((ws) => orderParts(ws, id, [p.id], 'backward'), `Moved ${p.name} backward`)}>
                <StepIcon up={false} />
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
