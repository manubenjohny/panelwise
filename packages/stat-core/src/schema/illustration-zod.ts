/** Checks for `illustration-types.ts`, 1-to-1. */

import { z } from 'zod';
import type { ArrowPart, ArtworkPart, DrawnPart, DomainMapPart, TimelinePart, Illustration, IllustrationPanelContent, IonPart, LabelPart, MarkerPart, MembranePart, MoleculePart, OrganellePart, ProteinPart, PtmPart, ShapePart, StrandPart, TopologyPart } from './illustration-types.js';

/**
 * The most characters each text of a drawing can hold. The fields of the editor, the check before a change is
 * kept, the check of a saved project and its repair all go by these.
 */
export const ILLUSTRATION_TEXT_LIMITS = { labelText: 2000, ionLabel: 200, ptmLetters: 12, ptmSite: 40 } as const;

const Id = z.string().min(1);
const Num = z.number().finite();
const Positive = Num.positive();
/** A share of a length: 0 to 1. */
const Share = z.number().min(0).max(1);
const Color = z.string().max(32);
const Vec3 = z.tuple([Num, Num, Num]);
const Turn = z.tuple([Vec3, Vec3, Vec3]);
const Move = z.object({ turn: Turn, shift: Vec3 });

const PartPlaceSchema = z.object({ xMm: Num, yMm: Num, turnDeg: Num.optional(), flipped: z.boolean().optional() });

const Residue = z.object({ chainId: z.string(), number: z.number().int(), insertion: z.string().optional() });
const ResidueNumber = z.object({ number: z.number().int(), insertion: z.string().optional() });
const Range = z.object({ chainId: z.string(), first: ResidueNumber.optional(), last: ResidueNumber.optional() });
const FoldLayer = z.enum(['none', 'auto', 'ribbons', 'cylinders']);

const PartDrawingSchema = z.object({
  assetId: Id,
  method: Id,
  version: z.number().int().positive(),
  inputsHash: z.string(),
  widthMm: Positive,
  heightMm: Positive,
  frame: z.object({ scale: Positive, left: Num, top: Num }).optional(),
  notes: z.array(z.string()).optional(),
});

const StructureSourceSchema = z.object({
  fileName: z.string(),
  format: z.enum(['pdb', 'mmcif']),
  fileHash: z.string(),
  fileBytes: z.number().int().nonnegative(),
  fileAssetId: Id.optional(),
  pictureOnly: z.boolean().optional(),
  entryId: z.string().optional(),
  title: z.string().optional(),
  read: z.object({ atoms: z.number().int().nonnegative(), residues: z.number().int().nonnegative(), chains: z.number().int().nonnegative() }),
  license: z.string().optional(),
  credit: z.string().optional(),
  citation: z
    .object({
      authors: z.array(z.string()),
      title: z.string().optional(),
      journal: z.string().optional(),
      volume: z.string().optional(),
      firstPage: z.string().optional(),
      lastPage: z.string().optional(),
      year: z.number().int().optional(),
      pubmedId: z.string().optional(),
      doi: z.string().optional(),
    })
    .optional(),
  entryDoi: z.string().optional(),
  emdbId: z.string().optional(),
});

const MoleculePieceSchema = z.object({
  id: Id,
  name: z.string(),
  part: Range,
  turn: Turn.optional(),
  shift: Vec3.optional(),
  scale: Positive.optional(),
  detail: Num.optional(),
  foldLayer: FoldLayer.optional(),
  color: Color.optional(),
  hidden: z.boolean().optional(),
});

const MoleculePartParamsSchema = z.object({
  structureAssetId: Id,
  model: z.number().int(),
  assembly: z.string().optional(),
  view: Move,
  size: z.union([z.object({ widthMm: Positive }), z.object({ mmPerAngstrom: Positive })]),
  groups: z.array(
    z.object({ id: Id, name: z.string().optional(), parts: z.array(Range), color: Color, detail: Num, foldLayer: FoldLayer }),
  ),
  lines: z.object({ outline: Positive, between: Positive, inner: Positive }),
  ions: z.boolean(),
  ligands: z.object({ show: z.enum(['sticks', 'shape']), names: z.array(z.string()).optional(), color: Color.optional() }).optional(),
  nucleic: z.literal('ladder').optional(),
  fold: z.enum(['auto', 'file', 'geometry']),
  cut: z
    .object({
      depth: Share,
      left: Share.optional(),
      right: Share.optional(),
      top: Share.optional(),
      bottom: Share.optional(),
      shape: z.enum(['box', 'oval', 'hourglass', 'candlestick']).optional(),
      waist: Share.optional(),
      half: z.enum(['top', 'bottom']).optional(),
      chains: z.array(z.string()).optional(),
    })
    .optional(),
  pieces: z.array(MoleculePieceSchema).optional(),
  added: z
    .array(
      z.object({
        id: Id,
        name: z.string(),
        type: z.enum(['loop', 'tail', 'motif', 'phosphate', 'lipid']),
        from: Residue,
        to: Residue.optional(),
        residues: z.number().int().positive().optional(),
        color: Color.optional(),
        directionDeg: Num.optional(),
      }),
    )
    .optional(),
  sites: z.array(z.object({ id: Id, name: z.string(), residues: z.array(Residue) })).optional(),
  conformations: z
    .array(
      z.object({
        id: Id,
        name: z.string(),
        structureAssetId: Id,
        source: StructureSourceSchema,
        assembly: z.string().optional(),
        model: z.number().int().optional(),
        chains: z.record(z.string(), z.string()).optional(),
        numberShift: z.number().int().optional(),
        matchedOn: z.array(Range),
        move: Move,
        fit: z.object({ pairs: z.number().int().nonnegative(), rmsd: Num }).optional(),
        pieces: z.array(z.object({ id: Id, turn: Turn.optional(), shift: Vec3.optional(), scale: Positive.optional() })).optional(),
      }),
    )
    .optional(),
  conformation: z.string().optional(),
  compare: z.object({ with: z.string(), outline: z.boolean().optional(), arrows: z.boolean().optional(), color: z.boolean().optional() }).optional(),
  placed: z
    .object({
      on: Id,
      onStructure: z.string(),
      matchedOn: z.array(Range),
      chains: z.record(z.string(), z.string()).optional(),
      numberShift: z.number().int().optional(),
      fit: z.object({ pairs: z.number().int().nonnegative(), rmsd: Num }),
    })
    .optional(),
});

const Attach = z
  .object({
    to: Id,
    anchor: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('box'), x: Num, y: Num }),
      z.object({ kind: z.literal('path'), at: Num }),
      z.object({ kind: z.literal('residue'), chainId: z.string(), number: z.number().int(), insertion: z.string().optional() }),
      z.object({ kind: z.literal('site'), siteId: Id }),
    ]),
    offsetMm: z.tuple([Num, Num]).optional(),
    turnDeg: Num.optional(),
    far: z.boolean().optional(),
  })
  .optional();
/** What every part has. */
const base = {
  id: Id,
  name: z.string(),
  place: PartPlaceSchema,
  hidden: z.boolean().optional(),
  group: Id.max(40).optional(),
  locked: z.boolean().optional(),
  style: z
    .object({
      opacity: Num.min(0).max(1).optional(),
      fill: Color.optional(),
      stroke: Color.optional(),
      strokeWidthPt: Positive.optional(),
      dashed: z.boolean().optional(),
      fillTo: Color.optional(),
      fillRun: z.enum(['down', 'up', 'right', 'left']).optional(),
      fillKind: z.enum(['linear', 'radial']).optional(),
      fillAngleDeg: Num.optional(),
      fillVia: Color.optional(),
      fillMiddle: Num.min(0).max(1).optional(),
      fillEndOpacity: Num.min(0).max(1).optional(),
      fillFrom: z.tuple([Num.min(0).max(1), Num.min(0).max(1)]).optional(),
      shadow: z.object({ dxMm: Num, dyMm: Num, blurMm: Num.min(0), color: Color, strength: Num.min(0).max(1) }).optional(),
      glow: z.object({ sizeMm: Num.min(0), color: Color, strength: Num.min(0).max(1) }).optional(),
    })
    .optional(),
  attach: Attach,
  libraryRef: z.object({ id: z.string().min(1), name: z.string(), source: z.string().optional(), license: z.string().optional(), credit: z.string().optional(), fileName: z.string().optional(), author: z.string().optional() }).optional(),
};

const MoleculePartSchema = z.object({
  type: z.literal('molecule'),
  ...base,
  params: MoleculePartParamsSchema,
  drawing: PartDrawingSchema,
  source: StructureSourceSchema,
}) satisfies z.ZodType<MoleculePart>;

const Point = z.tuple([Num, Num]);
/** A line needs two points; more than a few thousand is a damaged file. */
const Points = z.array(Point).min(2).max(5000);
const ArrowEndSchema = z.enum(['none', 'arrow', 'bar', 'dot', 'half-left', 'half-right']);

const ShapePartSchema = z.object({
  type: z.literal('shape'),
  ...base,
  params: z.discriminatedUnion('shape', [
    z.object({ shape: z.literal('rect'), widthMm: Positive, heightMm: Positive, cornerMm: Num.min(0).optional() }),
    z.object({ shape: z.literal('ellipse'), widthMm: Positive, heightMm: Positive }),
    z.object({
      shape: z.literal('line'),
      points: Points,
      closed: z.boolean().optional(),
      handles: z.array(z.object({ in: Point.optional(), out: Point.optional() }).nullable()).max(5000).optional(),
      roundMm: z.array(Num.min(0)).max(5000).optional(),
    }),
    z.object({ shape: z.literal('curve'), points: Points, closed: z.boolean().optional() }),
    z.object({
      shape: z.literal('path'),
      commands: z
        .array(
          z.discriminatedUnion('op', [
            z.object({ op: z.literal('M'), x: Num, y: Num, r: Num.min(0).optional() }),
            z.object({ op: z.literal('L'), x: Num, y: Num, r: Num.min(0).optional() }),
            z.object({ op: z.literal('C'), x1: Num, y1: Num, x2: Num, y2: Num, x: Num, y: Num, r: Num.min(0).optional() }),
            z.object({ op: z.literal('Q'), x1: Num, y1: Num, x: Num, y: Num, r: Num.min(0).optional() }),
            z.object({ op: z.literal('Z') }),
          ]),
        )
        .min(2),
      evenOdd: z.boolean().optional(),
      byHand: z.boolean().optional(),
    }),
  ]),
}) satisfies z.ZodType<ShapePart>;

const LabelPartSchema = z.object({
  type: z.literal('label'),
  ...base,
  params: z.object({
    text: z.string().max(ILLUSTRATION_TEXT_LIMITS.labelText),
    sizePt: Positive.optional(),
    fontFamily: z.string().max(200).optional(),
    color: Color.optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    leader: z.boolean().optional(),
    leaderTo: Point.optional(),
  }),
}) satisfies z.ZodType<LabelPart>;

const ArrowPartSchema = z.object({
  type: z.literal('arrow'),
  ...base,
  params: z.object({ points: Points, curved: z.boolean().optional(), head: ArrowEndSchema, tail: ArrowEndSchema.optional(), endScale: Num.min(0.1).max(20).optional(), pair: z.boolean().optional(), gapMm: Num.min(0).max(200).optional(), backShare: Num.min(0.05).max(1).optional(), route: z.enum(['elbow', 'around']).optional() }),
  attachEnd: Attach,
}) satisfies z.ZodType<ArrowPart>;

const IonPartSchema = z.object({
  type: z.literal('ion'),
  ...base,
  params: z.object({
    radiusMm: Positive,
    color: Color,
    label: z.string().max(ILLUSTRATION_TEXT_LIMITS.ionLabel).optional(),
    count: z.number().int().min(1).max(500).optional(),
    spreadMm: z.tuple([Positive, Positive]).optional(),
    seed: z.number().int().optional(),
    thins: z.enum(['left', 'right', 'up', 'down']).optional(),
  }),
}) satisfies z.ZodType<IonPart>;

const LipidLookSchema = z.object({
  headMm: Num.min(0.1).max(20).optional(),
  gapMm: Num.min(0).max(50).optional(),
  tailColor: Color.optional(),
  innerColor: Color.optional(),
  second: z.object({ color: Color, percent: Num.min(0).max(100), side: z.enum(['outer', 'inner']).optional() }).optional(),
});
const MembranePartSchema = z.object({
  type: z.literal('membrane'),
  ...base,
  params: z.object({
    form: z.enum(['sheet', 'cell', 'vesicle']),
    points: Points.optional(),
    closed: z.boolean().optional(),
    widthMm: Positive.optional(),
    heightMm: Positive.optional(),
    thicknessMm: Positive,
    draw: z.enum(['lipids', 'band', 'line']),
    color: Color.optional(),
    between: Color.optional(),
    lipids: LipidLookSchema.optional(),
  }),
}) satisfies z.ZodType<MembranePart>;

const MarkerPartSchema = z.object({
  type: z.literal('marker'),
  ...base,
  params: z.object({ mark: z.enum(['dot', 'ring', 'star', 'triangle', 'square', 'diamond']), sizeMm: Positive, color: Color }),
}) satisfies z.ZodType<MarkerPart>;

const StrandPartSchema = z.object({
  type: z.literal('strand'),
  ...base,
  params: z.object({
    kind: z.enum(['dna', 'rna', 'actin', 'microtubule']),
    points: Points,
    widthMm: Positive,
    pitchMm: Positive.optional(),
    color: Color.optional(),
    color2: Color.optional(),
  }),
}) satisfies z.ZodType<StrandPart>;

const OrganellePartSchema = z.object({
  type: z.literal('organelle'),
  ...base,
  params: z.object({ kind: z.enum(['nucleus', 'mitochondrion', 'er', 'golgi']), widthMm: Positive, heightMm: Positive, color: Color.optional() }),
}) satisfies z.ZodType<OrganellePart>;

const ProteinPartSchema = z.object({
  type: z.literal('protein'),
  ...base,
  params: z.object({
    kind: z.enum([
      'gpcr',
      'g-protein',
      'receptor',
      'ligand-channel',
      'transporter',
      'pump',
      'igg',
      'fab',
      'nanobody',
      'barrel',
      'ion-channel',
      'voltage-channel',
      'rtk',
      'kinase',
      'kinase-complex',
      'phosphatase',
      'enzyme',
      'gtpase',
      'transcription-factor',
      'scaffold',
      'e2',
      'e3-ring',
      'e3-hect',
      'crl',
      'proteasome',
      'protease',
    ]),
    widthMm: Positive,
    heightMm: Positive,
    color: Color.optional(),
    form: z.enum(['outward', 'inward', 'closed', 'open']).optional(),
    holeColor: Color.optional(),
    pocket: z.boolean().optional(),
  }),
}) satisfies z.ZodType<ProteinPart>;

const PtmPartSchema = z.object({
  type: z.literal('ptm'),
  ...base,
  params: z.object({
    kind: z.enum(['phosphate', 'ubiquitin', 'sumo', 'acetyl', 'methyl', 'palmitoyl', 'myristoyl', 'prenyl', 'gpi', 'n-glycan', 'o-glycan', 'other']),
    sizeMm: Positive,
    count: z.number().int().min(1).max(12).optional(),
    form: z.enum(['core', 'high-mannose', 'complex']).optional(),
    text: z.string().max(ILLUSTRATION_TEXT_LIMITS.ptmLetters).optional(),
    site: z.string().max(ILLUSTRATION_TEXT_LIMITS.ptmSite).optional(),
    color: Color.optional(),
  }),
}) satisfies z.ZodType<PtmPart>;

const UniProtSourceSchema = z.object({
  database: z.literal('UniProt'),
  accession: z.string(),
  entryName: z.string().optional(),
  protein: z.string().optional(),
  gene: z.string().optional(),
  organism: z.string().optional(),
  length: z.number().int().positive().optional(),
  fileName: z.string(),
  license: z.string().optional(),
  edited: z.boolean().optional(),
  domains: z.array(z.object({ kind: z.string(), name: z.string(), from: z.number().int(), to: z.number().int() })).optional(),
});
const TextPlaces = z.record(z.string(), z.tuple([Num, Num]));
const TextLookSchema = z.object({ sizePt: Num.min(1).max(200).optional(), fontFamily: z.string().max(200).optional(), bold: z.boolean().optional(), italic: z.boolean().optional(), underline: z.boolean().optional(), color: Color.optional(), turnDeg: Num.optional() });
const TopologyLinkSchema = z.object({ sizeMm: Positive.optional(), residues: z.number().int().nonnegative().optional(), name: z.string().optional(), color: Color.optional() });
const Mark = z.enum(['dot', 'ring', 'star', 'triangle', 'square', 'diamond']);
const TopologyPartSchema = z.object({
  type: z.literal('topology'),
  ...base,
  params: z.object({
    start: z.enum(['inside', 'outside']),
    elements: z
      .array(
        z.object({
          id: z.string().min(1),
          kind: z.enum(['helix', 'pore']),
          name: z.string().optional(),
          color: Color.optional(),
          marks: z.enum(['plus', 'minus']).optional(),
          repeat: z.number().int().positive().optional(),
          residues: z.tuple([z.number().int(), z.number().int()]).optional(),
          after: TopologyLinkSchema.optional(),
        }),
      )
      .min(1),
    nTail: TopologyLinkSchema.optional(),
    helixWidthMm: Positive,
    helixHeightMm: Positive,
    gapMm: z.number().nonnegative(),
    repeatGapMm: z.number().nonnegative(),
    outsideDown: z.boolean().optional(),
    membrane: z.object({ thicknessMm: Positive, draw: z.enum(['lipids', 'band', 'line']), color: Color.optional(), between: Color.optional(), lipids: LipidLookSchema.optional(), reachMm: z.number().nonnegative().optional() }).optional(),
    color: Color.optional(),
    loopColor: Color.optional(),
    names: z.object({ prefix: z.string().optional(), helices: z.boolean().optional(), repeats: z.boolean().optional(), ends: z.boolean().optional(), sides: z.boolean().optional(), outside: z.string().optional(), inside: z.string().optional() }).optional(),
    markers: z.array(z.object({ id: z.string().min(1), at: z.string().min(1), link: z.boolean().optional(), share: z.number().min(0).max(1), mark: Mark, color: Color, label: z.string().optional(), labelAt: z.enum(['right', 'left', 'above', 'below']).optional(), residue: z.number().int().optional(), variantClass: z.string().min(1).optional() })).optional(),
    domains: z
      .array(
        z.object({
          id: z.string().min(1),
          name: z.string().optional(),
          from: z.number().int().optional(),
          to: z.number().int().optional(),
          at: z.string().min(1).optional(),
          link: z.boolean().optional(),
          share: z.number().min(0).max(1).optional(),
          shape: z.enum(['oval', 'box', 'stretch']).optional(),
          color: Color,
          widthMm: Positive.optional(),
          heightMm: Positive.optional(),
          offsetMm: z.tuple([Num, Num]).optional(),
        }),
      )
      .optional(),
    textAt: TextPlaces.optional(),
    textLook: TextLookSchema.optional(),
    textLooks: z.record(z.string(), TextLookSchema).optional(),
    variantClasses: z.array(z.object({ id: z.string().min(1), name: z.string(), mark: Mark, color: Color })).optional(),
    variantKey: z.union([z.boolean(), z.literal('counts')]).optional(),
    source: UniProtSourceSchema.optional(),
  }),
}) satisfies z.ZodType<TopologyPart>;

const DomainMapPartSchema = z.object({
  type: z.literal('domains'),
  ...base,
  params: z.object({
    first: z.number().int(),
    last: z.number().int(),
    widthMm: Positive,
    heightMm: Positive,
    domains: z.array(z.object({ id: z.string().min(1), name: z.string().optional(), from: z.number().int(), to: z.number().int(), color: Color, shape: z.literal('oval').optional() })),
    markers: z.array(z.object({ id: z.string().min(1), residue: z.number().int(), mark: Mark, color: Color, label: z.string().optional(), variantClass: z.string().min(1).optional() })).optional(),
    variantClasses: z.array(z.object({ id: z.string().min(1), name: z.string(), mark: Mark, color: Color })).optional(),
    variantKey: z.union([z.boolean(), z.literal('counts')]).optional(),
    markLabels: z.enum(['level', 'upright']).optional(),
    textAt: TextPlaces.optional(),
    textLook: TextLookSchema.optional(),
    textLooks: z.record(z.string(), TextLookSchema).optional(),
    color: Color.optional(),
    names: z.object({ domains: z.boolean().optional(), numbers: z.union([z.boolean(), z.literal('ends')]).optional(), ends: z.boolean().optional(), marks: z.boolean().optional() }).optional(),
    source: UniProtSourceSchema.optional(),
  }),
}) satisfies z.ZodType<DomainMapPart>;

const TimelineItemSchema = z.object({
  id: z.string().min(1),
  from: Num,
  to: Num.optional(),
  label: z.string().max(200).optional(),
  color: Color.optional(),
  value: Num.optional(),
  endValue: Num.optional(),
  levels: z.array(Num).max(60).optional(),
});
const TimelinePartSchema = z.object({
  type: z.literal('timeline'),
  ...base,
  params: z.object({
    from: Num,
    to: Num,
    unit: z.string().max(40).optional(),
    widthMm: Positive,
    rowMm: Positive,
    rows: z
      .array(
        z.object({
          id: z.string().min(1),
          name: z.string().max(200).optional(),
          kind: z.enum(['periods', 'events', 'protocol']),
          items: z.array(TimelineItemSchema).max(400),
          color: Color.optional(),
          mark: z.enum(['arrow', 'line', 'dot', 'ring', 'star', 'triangle', 'square', 'diamond']).optional(),
          base: Num.optional(),
          unit: z.string().max(40).optional(),
          recording: z.object({ id: z.string().min(1), name: z.string().max(400) }).optional(),
          copiedFrom: z.string().max(400).optional(),
        }),
      )
      .max(48),
    axis: z.enum(['bar', 'none']).optional(),
    tickEvery: Positive.optional(),
    names: z.object({ rows: z.boolean().optional(), items: z.boolean().optional(), levels: z.boolean().optional(), unit: z.boolean().optional() }).optional(),
  }),
}) satisfies z.ZodType<TimelinePart>;

const ArtworkPartSchema = z.object({
  type: z.literal('artwork'),
  ...base,
  art: z.object({ assetId: Id, fileName: z.string(), fileHash: z.string(), ratio: Positive, notes: z.array(z.string()).optional() }),
  params: z.object({ widthMm: Positive, source: z.string().optional(), author: z.string().optional(), license: z.string().optional(), credit: z.string().optional() }),
}) satisfies z.ZodType<ArtworkPart>;

const AnyPartSchema = z.discriminatedUnion('type', [MoleculePartSchema, ShapePartSchema, LabelPartSchema, ArrowPartSchema, IonPartSchema, MembranePartSchema, MarkerPartSchema, StrandPartSchema, OrganellePartSchema, ProteinPartSchema, PtmPartSchema, TopologyPartSchema, DomainMapPartSchema, TimelinePartSchema, ArtworkPartSchema]);

// Annotated, because the type of the whole project would be too long for the compiler to write out.
export const IllustrationSchema: z.ZodType<Illustration> = z.object({
  id: Id,
  name: z.string(),
  widthMm: Positive,
  heightMm: Positive,
  nextPart: z.number().int().positive(),
  parts: z.array(AnyPartSchema),
  look: z.enum(['flat', 'line', 'soft']).optional(),
  stateName: z.string().optional(),
  states: z
    .array(
      z.object({
        id: Id,
        name: z.string(),
        overrides: z.array(
          z.object({
            partId: Id,
            place: PartPlaceSchema.optional(),
            style: base.style,
            params: z.custom<DrawnPart['params']>((v) => typeof v === 'object' && v !== null && !Array.isArray(v)).optional(),
            hidden: z.boolean().optional(),
            conformation: z.string().optional(),
            compare: z.object({ with: z.string(), outline: z.boolean().optional(), arrows: z.boolean().optional(), color: z.boolean().optional() }).optional(),
            view: Move.optional(),
            drawing: PartDrawingSchema.optional(),
          }),
        ),
      }),
    )
    .optional(),
}).superRefine((d, ctx) => {
  // the settings a state gives a drawn part are those of the part's own kind
  d.states?.forEach((s, i) =>
    s.overrides.forEach((o, j) => {
      if (o.params === undefined) return;
      const part = d.parts.find((p) => p.id === o.partId);
      if (!part) return;
      if (part.type === 'molecule' || !AnyPartSchema.safeParse({ ...part, params: o.params }).success)
        ctx.addIssue({ code: 'custom', path: ['states', i, 'overrides', j, 'params'], message: 'These are not settings of a part of the kind "' + part.type + '"' });
    }),
  );
});

export const IllustrationPanelContentSchema = z.object({
  kind: z.literal('illustration'),
  illustrationId: Id,
  stateId: Id.optional(),
}) satisfies z.ZodType<IllustrationPanelContent>;
