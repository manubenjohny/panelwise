/**
 * Illustrations: drawings made of parts, as they are saved in a project.
 *
 * - A drawing lives in the project's list `illustrations`. A figure panel only names it
 *   (`IllustrationPanelContent`), so several panels can show one drawing in different states.
 * - A drawing is a list of parts. The order of the list is the stacking order: the first part lies at the back.
 * - A generated part (a molecule) keeps its inputs (`params`) and a finished picture of them (`drawing`). What
 *   is shown and exported is always the picture. It is made again only when somebody changes the inputs or
 *   asks for an update, never on opening a project.
 * - A drawn part (a shape, a label, an arrow, an ion, a membrane, a marker) is only its inputs: it is drawn from
 *   them each time, which is quick and always gives the same lines.
 * - Places and sizes are in mm on the page, line weights and text in points, positions inside a molecule in Å
 *   in the frame of its file. Angles are in degrees, clockwise on the page.
 * - Every field is plain data. An absent optional field means what its comment says.
 *
 * Changing this format: a program that does not know a field drops it on opening. So a new field, part type or
 * anchor kind needs a new project version (see `projectSchemaVersion`), which makes older programs refuse the
 * file and not lose part of it.
 */

export type IllustrationVec3 = [number, number, number];
/** A rotation, written row by row. */
export type IllustrationTurn = [IllustrationVec3, IllustrationVec3, IllustrationVec3];

export interface Illustration {
  id: string;
  name: string;
  /** The page of the drawing, mm. A panel shows it at its real size, its middle on the middle of the panel. */
  widthMm: number;
  heightMm: number;
  /** Number of the next part. It only goes up, so the id of a deleted part never comes back. */
  nextPart: number;
  /** From back to front. */
  parts: IllustrationPart[];
  /** Named versions of the drawing. Absent: there is only the drawing itself. */
  states?: IllustrationState[];
  /** What the drawing itself is called where its states are listed ("Resting"). Absent: "State 1". */
  stateName?: string;
  /** The look of its drawn parts. Absent: `flat`. Molecules have their own look and keep it. */
  look?: IllustrationLook;
}

/** `flat`: fills and outlines. `line`: outlines only, on white. `soft`: fills with a paler tone inside, for a little depth. */
export type IllustrationLook = 'flat' | 'line' | 'soft';

/** What a figure panel holds. */
export interface IllustrationPanelContent {
  kind: 'illustration';
  illustrationId: string;
  /** The state shown. Absent: the drawing without a state. */
  stateId?: string;
}

export interface PartPlace {
  /** Where the middle of the part lies, mm from the left and top edge of the drawing's page. */
  xMm: number;
  yMm: number;
  /** Turned in the plane of the page, clockwise. Absent: 0. */
  turnDeg?: number;
  /** Mirrored left to right, before it is turned. For a molecule this shows the wrong hand, and its source says so. */
  flipped?: boolean;
}

/** The look of a part where it differs from what its type gives. */
export interface PartStyle {
  /** 0 to 1. Absent: 1. */
  opacity?: number;
  /** `#rrggbb`. Colors of a molecule are in its groups; these are for drawn shapes. */
  fill?: string;
  stroke?: string;
  /** Points. */
  strokeWidthPt?: number;
  /** The line is dashed. */
  dashed?: boolean;
  /**
   * A second color of the fill (`#rrggbb`): the fill of a closed shape runs from `fill` to this color. A part
   * with a color of its own (a protein shape, an organelle, a strand, a membrane, an ion, a marker, a
   * modification) runs from that color to this one, in all its tones.
   */
  fillTo?: string;
  /** The way the fill runs to its second color, on the page. Absent: down. Not used when `fillAngleDeg` is given or the fill is round. */
  fillRun?: 'down' | 'up' | 'right' | 'left';
  /** `linear`: the fill runs straight, along one direction. `radial`: it is round, from the middle of the shape out to its edge. Absent: `linear`. */
  fillKind?: 'linear' | 'radial';
  /**
   * The direction a straight fill runs, degrees clockwise from "to the right" (90 is down), in the frame of the
   * shape, so that the fill turns with the shape. It runs across the whole shape. Absent: `fillRun`.
   */
  fillAngleDeg?: number;
  /** A third color (`#rrggbb`), between the two. */
  fillVia?: string;
  /** Where the middle of the run lies, 0 to 1: below 0.5 the first color gives way early, above it late. Absent: 0.5. */
  fillMiddle?: number;
  /**
   * How much of the color is left where the fill ends, 0 to 1. 0: the fill fades out to nothing there, and what
   * lies behind shows through. Without a second color the fill fades from its own color. Absent: 1.
   */
  fillEndOpacity?: number;
  /**
   * Where a round fill begins: 0 to 1 across the box of the part, from its left and from its top edge. The fill
   * is then a circle about that point that reaches the farthest point of the part. Absent: the middle of the
   * part, and the fill is an oval as wide and as high as the part.
   */
  fillFrom?: [number, number];
  /** A shadow behind a shape. */
  shadow?: PartShadow;
  /** A glow around a shape. */
  glow?: PartGlow;
}
/** A shadow: the shape again, behind it, moved aside and softened. */
export interface PartShadow {
  /** How far it is moved, mm: to the right and down. */
  dxMm: number;
  dyMm: number;
  /** How far its edge fades out, mm. 0: a sharp edge. */
  blurMm: number;
  /** `#rrggbb`. */
  color: string;
  /** 0 to 1: how dark it is where it is darkest. */
  strength: number;
}
/** A glow: a soft band of color around the outline of a shape. */
export interface PartGlow {
  /** How far it reaches from the outline, mm. */
  sizeMm: number;
  /** `#rrggbb`. */
  color: string;
  /** 0 to 1: how strong it is at the outline. */
  strength: number;
}

/** A part that rides on another part of the same drawing. */
export interface PartAttachment {
  /** Id of the part it is attached to. Never itself, and never in a circle. */
  to: string;
  anchor:
    | /** A point in the box around the host: 0 to 1 from its left and top edge. */ { kind: 'box'; x: number; y: number }
    | /** A place along the outline of the host: 0 at its start, 1 at its end. */ { kind: 'path'; at: number }
    | /** A residue of a molecule. */ { kind: 'residue'; chainId: string; number: number; insertion?: string }
    | /** A named site of a molecule. */ { kind: 'site'; siteId: string };
  /**
   * From the anchor to the place of the part, mm on the page. On a `path` anchor it is measured along the
   * path and across it (to the right of the way the path runs), so that the part keeps its side; only for a
   * label it is on the page there too. Absent: none.
   */
  offsetMm?: [number, number];
  /**
   * On a `path` anchor: the turn of the part, clockwise from the way the path runs there. Absent: it does not
   * turn with the path. For a modification on a part without an outline: its turn seen from that part, which it
   * turns and is mirrored with (absent in older drawings: it keeps its own turn until its part is turned).
   */
  turnDeg?: number;
  /** A residue or site that is on the far side of its molecule as it is drawn now. Written when the part is placed. */
  far?: boolean;
}

/** The finished picture of a part, and how it was made. */
export interface PartDrawing {
  /** The asset with the picture (a `VectorDrawing` in mm). Drawn at its own size and never stretched. */
  assetId: string;
  /** Name and version of the method that drew it. */
  method: string;
  version: number;
  /** SHA-256 of the inputs it was drawn from. */
  inputsHash: string;
  widthMm: number;
  heightMm: number;
  /** Molecules: mm = left + Å · scale from the left and top edge of the picture, to put a label on a residue. */
  frame?: { scale: number; left: number; top: number };
  /** Plain sentences from the method: what was left out, what is too small to read. */
  notes?: string[];
}

/** Where a structure came from. Kept when the file itself is taken out of the project. */
export interface StructureSource {
  fileName: string;
  format: 'pdb' | 'mmcif';
  /** SHA-256 of the file and its size, so that the same file can be linked again. */
  fileHash: string;
  fileBytes: number;
  /** The asset with the file as it was. Absent: it was taken out of the project. */
  fileAssetId?: string;
  /**
   * True: only the picture is kept. The structure as it was read (the coordinates) and the file were taken out of
   * the project on purpose, so nobody who gets the project can read them. The asset that `structureAssetId` names
   * is then not there; the same file, linked again, brings it back. Absent: the structure is kept.
   */
  pictureOnly?: boolean;
  /** The ID the file gives for itself. Absent: it gives none. */
  entryId?: string;
  title?: string;
  /** What was read from it. */
  read: { atoms: number; residues: number; chains: number };
  /** Written by the user. Absent: worked out from the ID (see `structureLicense`). */
  license?: string;
  credit?: string;
  /** The paper the file names as its primary reference, as it was read from the file. Absent: it names none. */
  citation?: StructureCitation;
  /** The DOI of the entry itself, when the file gives it. */
  entryDoi?: string;
  /** The EMDB map the structure was built into, when the file names it: `EMD-1234`. */
  emdbId?: string;
}

/**
 * A cut-away, so that the inside of a molecule shows (a pore with its ions, a binding pocket): a window laid over
 * the molecule and taken out of chosen chains, like a shape subtracted from the one below. Inside the window,
 * what is nearer to the viewer than a plane is not drawn; the rest of the molecule stays whole. All numbers are
 * shares of the box around the whole molecule as it is seen, so the cut follows the view when it is turned.
 */
export interface MoleculeCut {
  /** How deep the cut goes, from the front of the molecule: 0 nothing, 1 through. */
  depth: number;
  /** The window's sides, from the left side and down from the top of the molecule. Absent: the side of the box. */
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  /**
   * Absent: a box. `oval`: the ellipse that fits the window. `hourglass`: as wide as the window at its top and
   * bottom and narrow halfway, the shape of a pore between its two mouths. `candlestick`: a cup, a narrow neck,
   * a knob, a narrow stem and a foot, the shape of a pore with its outer mouth, filter, cavity and gate.
   */
  shape?: 'box' | 'oval' | 'hourglass' | 'candlestick';
  /** For an hourglass and a candlestick: the width at the narrow places, as a share of the window's width. Absent: 0.3. */
  waist?: number;
  /** Only the upper or the lower half of the shape, drawn over the whole window: half an hourglass is a funnel. */
  half?: 'top' | 'bottom';
  /** Chain names. Only these chains are opened. Absent: every chain. */
  chains?: string[];
}

/** A paper, as a structure file names it. Read from the file, never looked up. */
export interface StructureCitation {
  /** As `Surname Initials`, in the order of the file. */
  authors: string[];
  /** As the file writes it (a PDB file writes it in capitals). */
  title?: string;
  /** The journal's short name. Absent: the paper was not out when the file was written. */
  journal?: string;
  volume?: string;
  firstPage?: string;
  lastPage?: string;
  year?: number;
  pubmedId?: string;
  /** In lower case, without `doi:` or a web address. */
  doi?: string;
}

/** Where a placed part came from, with the terms of use the item stated. Kept in the project: the library is not needed to read it. */
export interface LibraryRef {
  id: string;
  name: string;
  source?: string;
  license?: string;
  credit?: string;
  /** Art from a file that was converted to shapes: the file, and who made the art. */
  fileName?: string;
  author?: string;
}

interface PartBase {
  /** Stays the same for the life of the part. */
  id: string;
  name: string;
  /** Where the part is now, worked out also when it is attached to another part. */
  place: PartPlace;
  hidden?: boolean;
  /** Parts with the same group are chosen, moved, resized, copied and deleted together on the page. Absent: on its own. */
  group?: string;
  /** Stays where it is: on the page it is not picked up, moved, resized or deleted. Absent: free. */
  locked?: boolean;
  style?: PartStyle;
  attach?: PartAttachment;
  /** The library item this part was placed from. For the record only: the part and everything it needs are in the project. */
  libraryRef?: LibraryRef;
}

/** A chain, or a stretch of one by the authors' residue numbers, both ends included. */
export interface MoleculeRange {
  chainId: string;
  first?: { number: number; insertion?: string };
  last?: { number: number; insertion?: string };
}
export type MoleculeFoldLayer = 'none' | 'auto' | 'ribbons' | 'cylinders';

/** Chains or stretches of chains that share one look. */
export interface MoleculeGroup {
  id: string;
  /** For the user. Not drawn. */
  name?: string;
  /** A residue that two groups name goes with the first. Residues in no group are not drawn. */
  parts: MoleculeRange[];
  /** `#rrggbb`. */
  color: string;
  /** The Detail slider: size of the smallest feature kept, Å. */
  detail: number;
  /** Helices and strands inside the body. */
  foldLayer: MoleculeFoldLayer;
}

/** The place of a piece: where it is relative to the structure. */
export interface MoleculePiecePlace {
  /** Id of the piece. */
  id: string;
  turn?: IllustrationTurn;
  shift?: IllustrationVec3;
  scale?: number;
}

/**
 * Another conformation to look at beside the one that is shown. `with` names it: the id of a conformation, or
 * '' for the structure itself.
 */
export interface MoleculeCompare {
  with: string;
  /** The other conformation as a pale shape behind the molecule. */
  outline?: boolean;
  /** An arrow for each piece (each chain, when there are no pieces) from where it was to where it is. */
  arrows?: boolean;
  /** Every residue in a color that tells how far it moved, in place of the colors of the groups. */
  color?: boolean;
}

/** A chain, or a stretch of one, with its own place or look. Everything is relative to the structure. */
export interface MoleculePiece {
  id: string;
  name: string;
  part: MoleculeRange;
  /** About the middle of the piece, in the frame of the file. Absent: not turned. */
  turn?: IllustrationTurn;
  /** Å, in the frame of the file. Absent: not moved. */
  shift?: IllustrationVec3;
  /** Absent: 1, its real size. */
  scale?: number;
  /** Absent: as the group that holds its first residue. */
  detail?: number;
  foldLayer?: MoleculeFoldLayer;
  color?: string;
  hidden?: boolean;
}

/** Something drawn by hand at a residue. It is not in the structure, and the Source part says so. */
export interface MoleculeAddedPiece {
  id: string;
  name: string;
  type: 'loop' | 'tail' | 'motif' | 'phosphate' | 'lipid';
  from: { chainId: string; number: number; insertion?: string };
  /** The other end of a loop. */
  to?: { chainId: string; number: number; insertion?: string };
  /** Its length in residues. */
  residues?: number;
  color?: string;
  /** Which way it leaves its residue in the picture, degrees clockwise from "to the right". Absent: away from the middle of the molecule. */
  directionDeg?: number;
}

export interface MoleculeSite {
  id: string;
  name: string;
  residues: { chainId: string; number: number; insertion?: string }[];
}

/**
 * Another conformation of the same molecule: another structure file, another model of the same file, or the
 * same structure with its pieces in other places. It is laid onto the first structure and shares its groups,
 * colors, view and scale.
 */
export interface MoleculeConformation {
  id: string;
  name: string;
  /** The same asset as the first structure for a conformation that only moves pieces. */
  structureAssetId: string;
  source: StructureSource;
  /** The model of its file, when the file has several (an ensemble). */
  model?: number;
  assembly?: string;
  /** Chain names of this structure that differ from the first: its own name → the name in the first. Absent: the same names. */
  chains?: Record<string, string>;
  /** Added to this structure's residue numbers to get those of the first. Absent: 0. */
  numberShift?: number;
  /** The part it is matched on, by the names and numbers of the first structure: the part that does not move. Empty: everything both have. */
  matchedOn: MoleculeRange[];
  /** Moves the file's frame of this structure into the frame of the first. */
  move: { turn: IllustrationTurn; shift: IllustrationVec3 };
  /** How well it fits: the number of residues matched, and how far apart they still are (Å, root mean square). */
  fit?: { pairs: number; rmsd: number };
  /** Where the pieces of the molecule are in this conformation, in the frame of the first structure. A piece not named is in its place. */
  pieces?: MoleculePiecePlace[];
}

export interface MoleculeLigands {
  show: 'sticks' | 'shape';
  /** Residue names as in the file (`ATP`). Absent: every ligand. */
  names?: string[];
  /** `#rrggbb`. Absent: the color for ligands. */
  color?: string;
}

/** The inputs of a molecule. */
export interface MoleculePartParams {
  /** The asset with the structure as it was read. The drawing reads only this. */
  structureAssetId: string;
  /** The model of the file that was read. */
  model: number;
  /** Id of the biological assembly. Absent: the chains as they are in the file. */
  assembly?: string;
  /** From the frame of the file into the eye's frame: x to the right, y up, z toward the viewer, Å. */
  view: { turn: IllustrationTurn; shift: IllustrationVec3 };
  /** The width of the picture, or a scale that several molecules share. */
  size: { widthMm: number } | { mmPerAngstrom: number };
  groups: MoleculeGroup[];
  /** Points. */
  lines: { outline: number; between: number; inner: number };
  ions: boolean;
  /** The small molecules bound to the chains: as sticks along their bonds, or each as one shape. Absent: not drawn. */
  ligands?: MoleculeLigands;
  /** `ladder`: nucleic acids are drawn with a backbone and a rung for each base. Absent: as a body only. */
  nucleic?: 'ladder';
  /** Where helices and strands come from. `auto`: the file's own records if it has any, or else the geometry. */
  fold: 'auto' | 'file' | 'geometry';
  /** Absent: the whole molecule is drawn. */
  cut?: MoleculeCut;
  pieces?: MoleculePiece[];
  added?: MoleculeAddedPiece[];
  sites?: MoleculeSite[];
  conformations?: MoleculeConformation[];
  /** The conformation shown. Absent: the structure itself. */
  conformation?: string;
  /** Absent: the conformation is shown alone. */
  compare?: MoleculeCompare;
  /** Set when the molecule was placed on another by matching. A record: the picture does not depend on it. */
  placed?: MoleculePlaced;
}

/** How a molecule was placed on another of the same drawing: a composite model, not one experimental structure. */
export interface MoleculePlaced {
  /** The part it was placed on. */
  on: string;
  /** The structure of that part, as its source names it: an entry id or a file name. */
  onStructure: string;
  /** The part of the host that was matched on, by the host's names and numbers. Empty: everything both have. */
  matchedOn: MoleculeRange[];
  /** Chain names of this molecule that differ: its own name → the name in the host. */
  chains?: Record<string, string>;
  /** Added to this molecule's residue numbers to get those of the host. */
  numberShift?: number;
  fit: { pairs: number; rmsd: number };
}

export interface MoleculePart extends PartBase {
  type: 'molecule';
  params: MoleculePartParams;
  drawing: PartDrawing;
  source: StructureSource;
}

/** A point of a drawn part: mm to the right of and below the middle of the part (its place), before it is turned. */
export type PartPoint = [number, number];

/** A plain shape. Its fill, line color and line weight are in `style`. */
export interface ShapePart extends PartBase {
  type: 'shape';
  params:
    | { shape: 'rect'; widthMm: number; heightMm: number; /** Rounded corners. Absent: square. */ cornerMm?: number }
    | { shape: 'ellipse'; widthMm: number; heightMm: number }
    | /** Pieces through its points, two or more: straight ones, and curves where a point has handles. */ {
        shape: 'line';
        points: PartPoint[];
        closed?: boolean;
        /** One for each point, or null for a point without: what bends the line beside it. Absent: every piece is straight. */
        handles?: (PointHandles | null)[];
        /** One for each point: the radius its corner is rounded by, mm. Absent: sharp corners. */
        roundMm?: number[];
      }
    | /** A smooth line through its points, two or more. */ { shape: 'curve'; points: PartPoint[]; closed?: boolean }
    | /** A free outline, as art converted to shapes gives it: its commands in mm from the middle of its box. */ { shape: 'path'; commands: PartPathCommand[]; evenOdd?: boolean; /** Its points were changed by hand: they are offered again just as they are. */ byHand?: boolean };
}
/** The handles of a point of a line, mm from the point: toward the point before it, and toward the next. */
export interface PointHandles {
  in?: PartPoint;
  out?: PartPoint;
}
/** One step of a free outline: move, line, curve (one or two control points) or close. `r`: the radius the corner it ends at is rounded by, mm. */
export type PartPathCommand =
  | { op: 'M'; x: number; y: number; r?: number }
  | { op: 'L'; x: number; y: number; r?: number }
  | { op: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number; r?: number }
  | { op: 'Q'; x1: number; y1: number; x: number; y: number; r?: number }
  | { op: 'Z' };

/** Text on top of the drawing, in the figure's font. It stays the size it is given when the drawing is resized. */
export interface LabelPart extends PartBase {
  type: 'label';
  params: {
    text: string;
    /** Points. Absent: 8. */
    sizePt?: number;
    /** Absent: the font of the figure. */
    fontFamily?: string;
    /** Absent: the figure's ink. */
    color?: string;
    bold?: boolean;
    italic?: boolean;
    /** Which side of the text is at its place. Absent: its middle. */
    align?: 'left' | 'center' | 'right';
    /** A thin line from the text to the place it is attached to, or to `leaderTo`. Absent: none. */
    leader?: boolean;
    /** The end of the leader of a label that is not attached: mm on the page from the place of the label. */
    leaderTo?: PartPoint;
  };
}

/** `half-left`, `half-right`: an arrowhead with one barb, on that side as seen along the line toward this end. */
export type ArrowEnd = 'none' | 'arrow' | 'bar' | 'dot' | 'half-left' | 'half-right';
/** A line with ends that mean something: an arrow for "leads to" or "moves", a bar for "blocks". */
export interface ArrowPart extends PartBase {
  type: 'arrow';
  params: {
    /** From its start to its end, two or more points. With `curved` the line is smooth through them. */
    points: PartPoint[];
    curved?: boolean;
    /** At its last point. */
    head: ArrowEnd;
    /** At its first point. Absent: none. */
    tail?: ArrowEnd;
    /** How large what is at its ends is: 1 is the size that goes with the line weight, 2 twice that. Absent: 1. */
    endScale?: number;
    /** Two lines side by side, one each way, as for a reaction that runs both ways: each has `head` at its end, and there is no `tail`. */
    pair?: boolean;
    /** Between the two lines of a pair, mm. Absent: as far as their heads need. */
    gapMm?: number;
    /** The length of the line back in a pair, as a share of the line there: below 1 for an equilibrium that lies to one side. Absent: 1. */
    backShare?: number;
    /**
     * The arrow finds its own way between its two ends, around the parts that lie between them, and again whenever
     * something on the page moves: with right angles ('elbow') or by the shortest way at any angle ('around').
     * Its points are then worked out, not set by hand. Absent: the way it was drawn.
     */
    route?: 'elbow' | 'around';
  };
  /** Where its last point is held; `attach` holds its first. An arrow with both is a link that follows both hosts. */
  attachEnd?: PartAttachment;
}

/** A ball with an optional name beside it, such as Ca²⁺; or a cloud of such balls, as one part. */
export interface IonPart extends PartBase {
  type: 'ion';
  params: {
    radiusMm: number;
    /** `#rrggbb`. */
    color: string;
    /** Drawn to its right, in the figure's font at 8 pt. Absent: none. A cloud has no name beside it. */
    label?: string;
    /** More than one makes a cloud: that many ions spread over an area about the place, evenly but not in rows. */
    count?: number;
    /** For a cloud: the width and height of its area, mm. Default 10 by 10. */
    spreadMm?: [number, number];
    /** For a cloud: which arrangement, a whole number. The same number always gives the same arrangement. */
    seed?: number;
    /** For a cloud: it thins out toward this side of its area, which shows a gradient. Absent: even. */
    thins?: 'left' | 'right' | 'up' | 'down';
  };
}

/**
 * A lipid bilayer. `sheet`: along a line through its points. `cell` and `vesicle`: closed, an oval of a width
 * and a height. Parts attached along it ride it (`PartAttachment`, anchor `path`). A closed membrane with a
 * fill in its `style` has its inside in that color.
 */
/** How a text of a diagram is written, where it is not the usual way. */
export interface DiagramTextLook {
  /** Points. Absent: 8. */
  sizePt?: number;
  /** Absent: the font of the figure. */
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** `#rrggbb`. Absent: the figure's ink, or the paper on something dark. */
  color?: string;
  /** Degrees clockwise. Absent: as the diagram writes it. */
  turnDeg?: number;
}
/** How the lipids of a membrane look, where it is not the usual way. */
export interface LipidLook {
  /** The heads, from edge to edge, mm. Absent: by the thickness of the membrane. */
  headMm?: number;
  /** Between the edges of two heads, mm. Absent: a small gap. */
  gapMm?: number;
  /** `#rrggbb` of the tails. Absent: a darker tone of the heads. */
  tailColor?: string;
  /** `#rrggbb` of the heads on the inner side (of a sheet: the lower one). Absent: as the others. */
  innerColor?: string;
  /** Some of the lipids in another color, spread evenly: this many of every hundred, on both sides or on one. */
  second?: { color: string; percent: number; side?: 'outer' | 'inner' };
}
export interface MembranePart extends PartBase {
  type: 'membrane';
  params: {
    form: 'sheet' | 'cell' | 'vesicle';
    /** For a sheet: its middle line, two or more points, smooth through them. */
    points?: PartPoint[];
    /** For a sheet: its ends are joined, which makes a cell of any outline. */
    closed?: boolean;
    /** For a cell and a vesicle. */
    widthMm?: number;
    heightMm?: number;
    /** From head to head, mm. */
    thicknessMm: number;
    /** `lipids`: heads and tails. `band`: two lines with a fill between. `line`: one thick line. */
    draw: 'lipids' | 'band' | 'line';
    /** `#rrggbb`. Absent: the usual warm gray. */
    color?: string;
    /** For `lipids`, `#rrggbb`: what fills the membrane from head to head, so that nothing behind it shows. Absent: open between the lipids. */
    between?: string;
    lipids?: LipidLook;
  };
}

/** A small mark, mostly put on a residue of a molecule. */
export interface MarkerPart extends PartBase {
  type: 'marker';
  params: {
    mark: 'dot' | 'ring' | 'star' | 'triangle' | 'square' | 'diamond';
    sizeMm: number;
    /** `#rrggbb`. */
    color: string;
  };
}

export type StrandKind = 'dna' | 'rna' | 'actin' | 'microtubule';
/**
 * A strand along a line, as a schematic: DNA as a double helix with its base pairs, RNA as one strand with its
 * bases, an actin filament as two twisted rows of subunits, a microtubule as rows of paired subunits.
 */
export interface StrandPart extends PartBase {
  type: 'strand';
  params: {
    kind: StrandKind;
    /** Its middle line, two or more points, smooth through them. */
    points: PartPoint[];
    /** Across, mm. */
    widthMm: number;
    /** DNA and RNA: the length of one turn or wave, mm. Actin: of one crossover. Absent: what suits the width. */
    pitchMm?: number;
    /** `#rrggbb`. Absent: the usual color of its kind. */
    color?: string;
    /** The second strand of DNA, and every second subunit of a microtubule. Absent: a darker shade of the first. */
    color2?: string;
  };
}

export type ProteinKind =
  | 'gpcr'
  | 'g-protein'
  | 'receptor'
  | 'ligand-channel'
  | 'transporter'
  | 'pump'
  | 'igg'
  | 'fab'
  | 'nanobody'
  | 'barrel'
  | 'ion-channel'
  | 'voltage-channel'
  | 'rtk'
  | 'kinase'
  | 'kinase-complex'
  | 'phosphatase'
  | 'enzyme'
  | 'gtpase'
  | 'transcription-factor'
  | 'scaffold'
  | 'e2'
  | 'e3-ring'
  | 'e3-hect'
  | 'crl'
  | 'proteasome'
  | 'protease';
/**
 * A ready protein shape, as a schematic of a width and a height: a seven-helix receptor, a G protein of three
 * subunits, a receptor with one helix, a ligand-gated channel, a transporter, a pump, an antibody (IgG), a Fab,
 * a nanobody, the barrel of a fluorescent protein. A shape that sits in a membrane has the outside at its top.
 * Its place is the middle of its box.
 */
export interface ProteinPart extends PartBase {
  type: 'protein';
  params: {
    kind: ProteinKind;
    widthMm: number;
    heightMm: number;
    /** `#rrggbb`. Absent: the usual color of its kind. */
    color?: string;
    /** Its conformation. A transporter: open to the outside (absent) or to the inside. A channel: closed (absent) or open. */
    form?: 'outward' | 'inward' | 'closed' | 'open';
    /**
     * The color of its hole: the pore of a channel, the cavity of a transporter, the pocket of a receptor, a
     * kinase or an enzyme. `#rrggbb`. Absent: the color of the paper, so that the hole is empty.
     */
    holeColor?: string;
    /** A receptor: it has a pocket where its ligand binds. Absent: none, as it was drawn before there was one. */
    pocket?: boolean;
  };
}

export type PtmKind = 'phosphate' | 'ubiquitin' | 'sumo' | 'acetyl' | 'methyl' | 'palmitoyl' | 'myristoyl' | 'prenyl' | 'gpi' | 'n-glycan' | 'o-glycan' | 'other';
/**
 * A modification of a protein: a phosphate, ubiquitin (one or a chain), SUMO, an acetyl or methyl group, a
 * lipid anchor, a glycan, or a mark of the user's own letters. It stands on the edge of the part it is
 * attached to, with its foot at its place, and goes, is copied and is deleted with that part.
 */
export interface PtmPart extends PartBase {
  type: 'ptm';
  params: {
    kind: PtmKind;
    /** The size of one symbol, mm: the circle of a phosphate, one ubiquitin, one sugar. A lipid tail is as wide. */
    sizeMm: number;
    /** Ubiquitin and SUMO: how many in the chain; 1 is one alone. Methyl: one to three groups. Absent: 1. */
    count?: number;
    /** A glycan: its core, the core with more mannose, or the core with two full arms. Absent: `core`. */
    form?: 'core' | 'high-mannose' | 'complex';
    /** Letters in the symbol in place of the usual ones. */
    text?: string;
    /** The site, written beside it: `S845`. */
    site?: string;
    /** `#rrggbb`. Absent: the usual color of its kind. A glycan keeps the usual colors of its sugars. */
    color?: string;
  };
}

export type OrganelleKind = 'nucleus' | 'mitochondrion' | 'er' | 'golgi';
/** An organelle as a schematic of a width and a height: a nucleus, a mitochondrion, a stack of ER or a Golgi. */
export interface OrganellePart extends PartBase {
  type: 'organelle';
  params: {
    kind: OrganelleKind;
    widthMm: number;
    heightMm: number;
    /** `#rrggbb`. Absent: the usual color of its kind. */
    color?: string;
  };
}

/** The loop after a piece of a topology diagram, or one of its two tails. */
export interface TopologyLink {
  /** How far it reaches from the membrane, mm. Absent: from `residues`, or the usual size for its place. */
  sizeMm?: number;
  /** Its length in residues, when known (from a UniProt entry). */
  residues?: number;
  name?: string;
  /** `#rrggbb`. */
  color?: string;
}
/** One piece of a topology diagram: a helix that crosses the membrane, or a pore loop that dips in and comes back. */
export interface TopologyElement {
  id: string;
  kind: 'helix' | 'pore';
  /** Absent: numbered within its repeat (S1, S2). '' shows none. */
  name?: string;
  /** `#rrggbb`. Absent: the color of the diagram, or of its repeat. */
  color?: string;
  /** Charges drawn down a helix. */
  marks?: 'plus' | 'minus';
  /** The repeat or subunit it belongs to, from 1. Absent: the diagram has one. */
  repeat?: number;
  /** First and last residue, when known. */
  residues?: [number, number];
  /** The loop to the next piece; after the last piece, the C tail. */
  after?: TopologyLink;
}
/** A mark at a place along the chain of a topology diagram: a mutation, a site. */
export interface TopologyMarker {
  id: string;
  /** The piece it sits on, or `n` for the N tail. */
  at: string;
  /** It sits on the loop after that piece, not on the piece. */
  link?: boolean;
  /** How far along, 0 to 1. */
  share: number;
  mark: 'dot' | 'ring' | 'star' | 'triangle' | 'square' | 'diamond';
  /** `#rrggbb`. */
  color: string;
  label?: string;
  /** Where the label is written. Absent: beside a mark on a loop; above or below the diagram, with a thin line, for a mark on a helix. */
  labelAt?: 'right' | 'left' | 'above' | 'below';
  residue?: number;
  /** The class of variants it belongs to. Its mark and color are then those of the class. */
  variantClass?: string;
}
/**
 * A domain on the chain of a topology diagram: on a loop or a tail, as a shape that the chain runs through, or a
 * stretch of the chain in a color of its own.
 */
export interface TopologyDomain {
  id: string;
  name?: string;
  /** First and last residue, when they are known. They say where it is on a diagram that knows its residues. */
  from?: number;
  to?: number;
  /** Without residues: where its middle is, as for a marker. */
  at?: string;
  link?: boolean;
  share?: number;
  /** `stretch`: the chain itself is drawn thick in its color. One that reaches over helices is always drawn so. Absent: `oval`. */
  shape?: 'oval' | 'box' | 'stretch';
  /** `#rrggbb`. */
  color: string;
  /** Absent: by its residues and its name. */
  widthMm?: number;
  heightMm?: number;
  /** It was moved this far from its usual place, mm; the chain goes with it. */
  offsetMm?: [number, number];
}
/** A class of variants of a protein, with the mark its variants are drawn with: loss of function as a star, and so on. The user's own. */
export interface TopologyVariantClass {
  id: string;
  name: string;
  mark: TopologyMarker['mark'];
  /** `#rrggbb`. */
  color: string;
}
/** The entry a topology diagram was read from. The file itself is not kept. */
export interface TopologySource {
  database: 'UniProt';
  accession: string;
  entryName?: string;
  protein?: string;
  gene?: string;
  organism?: string;
  length?: number;
  fileName: string;
  /** The license line the file itself carries. */
  license?: string;
  /** Helices or pore loops were added or taken away by hand since it was read. */
  edited?: boolean;
  /** The domains, regions and motifs outside the membrane that the entry names, to choose from. */
  domains?: { kind: string; name: string; from: number; to: number }[];
}
export interface TopologyParams {
  /** The side the chain begins on. */
  start: 'inside' | 'outside';
  /** From the N end to the C end. */
  elements: TopologyElement[];
  nTail?: TopologyLink;
  helixWidthMm: number;
  helixHeightMm: number;
  /** Between two pieces of one repeat, and between two repeats, mm. */
  gapMm: number;
  repeatGapMm: number;
  /** The outside is drawn below. Absent: above. */
  outsideDown?: boolean;
  /** Its own membrane. Absent: none is drawn (the diagram sits on a membrane part). */
  membrane?: {
    thicknessMm: number;
    draw: 'lipids' | 'band' | 'line';
    color?: string;
    /** As for a membrane part. */
    between?: string;
    lipids?: LipidLook;
    /** How far it reaches beyond the diagram on each side, mm. Absent: the usual. */
    reachMm?: number;
  };
  /** `#rrggbb` of helices and of loops that have none of their own. */
  color?: string;
  loopColor?: string;
  /** Which names are written; all unless set to false. `prefix` is written before the number of a helix ("S"); `outside` and `inside` are the words for the two sides. */
  names?: { prefix?: string; helices?: boolean; repeats?: boolean; ends?: boolean; sides?: boolean; outside?: string; inside?: string };
  markers?: TopologyMarker[];
  domains?: TopologyDomain[];
  /**
   * Texts that were moved by hand: how far the middle of each is from what it belongs to, mm. By the key of the
   * text (`helix:h1`, `link:h2`, `marker:m1`, `side:outside`, ...), see `topology.ts`.
   */
  textAt?: Record<string, [number, number]>;
  /** How all texts of the diagram are written, and single ones of them, by the same keys. */
  textLook?: DiagramTextLook;
  textLooks?: Record<string, DiagramTextLook>;
  /** The classes of variants that can be marked on the chain. */
  variantClasses?: TopologyVariantClass[];
  /** The key of the classes in use is drawn under the diagram, unless this is false. `counts`: with the number of variants of each class. */
  variantKey?: boolean | 'counts';
  source?: TopologySource;
}
/** The topology diagram of a membrane protein. It needs no structure; see `illustration/topology.ts`. */
export interface TopologyPart extends PartBase {
  type: 'topology';
  params: TopologyParams;
}

/** A stretch of the chain on a domain map, both residues included. */
export interface DomainMapDomain {
  id: string;
  name?: string;
  from: number;
  to: number;
  /** `#rrggbb`. */
  color: string;
  /** `oval`: an ellipse. Absent: a box. */
  shape?: 'oval';
}
/** A mark at one residue of a domain map, on a stem above the bar: a mutation, a site. */
export interface DomainMapMarker {
  id: string;
  residue: number;
  mark: 'dot' | 'ring' | 'star' | 'triangle' | 'square' | 'diamond';
  /** `#rrggbb`. */
  color: string;
  label?: string;
  /** The class of variants it belongs to. Its mark and color are then those of the class. */
  variantClass?: string;
}
export interface DomainMapParams {
  /** The residue numbers of the two ends of the chain. */
  first: number;
  last: number;
  /** The length of the bar on the page, and the height of its domains, mm. */
  widthMm: number;
  heightMm: number;
  domains: DomainMapDomain[];
  markers?: DomainMapMarker[];
  /** The classes of variants that can be marked on the chain, as on a topology diagram. */
  variantClasses?: TopologyVariantClass[];
  /** The key of the classes in use is drawn under the map, unless this is false. `counts`: with the number of variants of each class. */
  variantKey?: boolean | 'counts';
  /** How the labels of the marks are written. Absent: level, and upright where they stand too close for that. */
  markLabels?: 'level' | 'upright';
  /** Texts that were moved by hand, and how texts are written, as on a topology diagram. */
  textAt?: Record<string, [number, number]>;
  textLook?: DiagramTextLook;
  textLooks?: Record<string, DiagramTextLook>;
  /** `#rrggbb` of the chain between the domains. */
  color?: string;
  /** What is written; all unless set to false. `numbers`: `ends` writes only the first and the last residue. `marks`: the labels of the marks. */
  names?: { domains?: boolean; numbers?: boolean | 'ends'; ends?: boolean; marks?: boolean };
  /** The entry it was read from, when it was. */
  source?: TopologySource;
}
/** A protein as a bar with its domains at their residue numbers. It needs no structure; see `illustration/domain-map.ts`. */
export interface DomainMapPart extends PartBase {
  type: 'domains';
  params: DomainMapParams;
}

/**
 * One thing on a row of a timeline. A period lasts from `from` to `to`. An event is at `from`. A step of a
 * protocol holds `value` from `from` to `to`; with `endValue` it is a ramp from the one to the other, and with
 * `levels` a family of steps: the further levels are drawn fainter over the first.
 */
export interface TimelineItem {
  id: string;
  from: number;
  to?: number;
  label?: string;
  /** `#rrggbb`. Absent: the color of its row. */
  color?: string;
  value?: number;
  endValue?: number;
  levels?: number[];
}
export interface TimelineRow {
  id: string;
  name?: string;
  /** `periods`: bars that last. `events`: marks at single times. `protocol`: a line of steps and ramps. */
  kind: 'periods' | 'events' | 'protocol';
  items: TimelineItem[];
  /** `#rrggbb` of its bars or marks. Absent: one by its place among the rows. */
  color?: string;
  /** Of events: how each is drawn. Absent: an arrow that points down. */
  mark?: 'arrow' | 'line' | 'dot' | 'ring' | 'star' | 'triangle' | 'square' | 'diamond';
  /** Of a protocol: the level between the steps (absent: 0), and the unit of the levels (`mV`). */
  base?: number;
  unit?: string;
  /**
   * Of a protocol: the recording of the project whose protocol this row follows. `items`, `base` and `unit` are
   * then a copy of that protocol, kept in step with it (see `illustration/timeline-recording.ts`); `name` is the
   * name of the recording when the copy was made. The times of the copy are in the unit of the timeline when
   * that is a unit of time (the times of the recording are converted), else as the recording has them.
   */
  recording?: { id: string; name: string };
  /**
   * Of a protocol that came out of a library item: the name of the recording its steps were copied from. An item
   * is a copy: where it is placed the row follows no recording, until the user chooses one there.
   */
  copiedFrom?: string;
}
export interface TimelineParams {
  /** The times at the two ends of the axis, in `unit`. */
  from: number;
  to: number;
  /** `min`, `days`, `weeks`, `ms`: written at the axis. */
  unit?: string;
  /** The length of the axis and the height of a row, mm. */
  widthMm: number;
  rowMm: number;
  rows: TimelineRow[];
  /** What is drawn under the rows. Absent: a line with ticks and numbers. `bar`: a scale bar. `none`: nothing. */
  axis?: 'bar' | 'none';
  /** A tick with its number every so many units. Absent: chosen for the length of the axis. */
  tickEvery?: number;
  /** What is written; all unless set to false. `items`: the labels of periods and events. `levels`: the levels of a protocol. `unit`: the line under the numbers. */
  names?: { rows?: boolean; items?: boolean; levels?: boolean; unit?: boolean };
}
/** The course of an experiment along an axis of time, in rows. It needs no data; see `illustration/timeline.ts`. */
export interface TimelinePart extends PartBase {
  type: 'timeline';
  params: TimelineParams;
}

/**
 * Art brought in from a file (an SVG), drawn as it is at the width the user sets. It is moved, turned, mirrored
 * and resized as one thing; its lines and text grow and shrink with it.
 */
export interface ArtworkPart extends PartBase {
  type: 'artwork';
  art: {
    /** The asset with the art (a `VectorDrawing`, as Panelwise read it from the file). */
    assetId: string;
    fileName: string;
    /** SHA-256 of the file. */
    fileHash: string;
    /** Its height for a width of 1. */
    ratio: number;
    /** Plain sentences from the reader: what was left out or drawn as a picture. */
    notes?: string[];
  };
  params: {
    /** Its width on the page, mm. Its height follows. */
    widthMm: number;
    /** Where it is from, who made it, its license and the line to credit it with, as the user states them. */
    source?: string;
    author?: string;
    license?: string;
    credit?: string;
  };
}

/** The parts that are drawn from their inputs each time. */
export type DrawnPart = ShapePart | LabelPart | ArrowPart | IonPart | MembranePart | MarkerPart | StrandPart | OrganellePart | ProteinPart | PtmPart | TopologyPart | DomainMapPart | TimelinePart | ArtworkPart;
/** Each kind has its own `type` and `params`; a molecule also has a stored picture and a source. */
export type IllustrationPart = MoleculePart | DrawnPart;

/** A named version of a drawing. What it does not name is shared with the drawing. */
export interface IllustrationState {
  id: string;
  name: string;
  overrides: PartOverride[];
}
export interface PartOverride {
  partId: string;
  place?: PartPlace;
  /** The look of the part in this state, whole: the look the drawing itself gives the part does not show through. {} is "no look of its own". */
  style?: PartStyle;
  /** For a drawn part: its settings in this state, whole, of the part's own kind. */
  params?: DrawnPart['params'];
  hidden?: boolean;
  /** For a molecule: the conformation and the view of this state, and the picture made from them. '' is the structure itself. */
  conformation?: string;
  /** For a molecule: what it is compared with in this state. One that shows nothing ({ with: '' }) is "no comparison here". */
  compare?: MoleculeCompare;
  view?: MoleculePartParams['view'];
  drawing?: PartDrawing;
}
