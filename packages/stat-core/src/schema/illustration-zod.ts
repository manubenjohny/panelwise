/** Checks for `illustration-types.ts`, 1-to-1. */

import { z } from 'zod';
import type { Illustration, IllustrationPanelContent, MoleculePart } from './illustration-types.js';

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
        matchedOn: z.array(Range),
        move: Move,
        pieces: z.array(MoleculePieceSchema).optional(),
      }),
    )
    .optional(),
  conformation: z.string().optional(),
});

const MoleculePartSchema = z.object({
  type: z.literal('molecule'),
  id: Id,
  name: z.string(),
  place: PartPlaceSchema,
  hidden: z.boolean().optional(),
  style: z
    .object({ opacity: Num.min(0).max(1).optional(), fill: Color.optional(), stroke: Color.optional(), strokeWidthPt: Positive.optional() })
    .optional(),
  attach: z
    .object({
      to: Id,
      anchor: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('box'), x: Num, y: Num }),
        z.object({ kind: z.literal('path'), at: Num }),
        z.object({ kind: z.literal('residue'), chainId: z.string(), number: z.number().int(), insertion: z.string().optional() }),
        z.object({ kind: z.literal('site'), siteId: Id }),
      ]),
      offsetMm: z.tuple([Num, Num]).optional(),
    })
    .optional(),
  params: MoleculePartParamsSchema,
  drawing: PartDrawingSchema,
  source: StructureSourceSchema,
}) satisfies z.ZodType<MoleculePart>;

// Annotated, because the type of the whole project would be too long for the compiler to write out.
export const IllustrationSchema: z.ZodType<Illustration> = z.object({
  id: Id,
  name: z.string(),
  widthMm: Positive,
  heightMm: Positive,
  nextPart: z.number().int().positive(),
  parts: z.array(z.discriminatedUnion('type', [MoleculePartSchema])),
  states: z
    .array(
      z.object({
        id: Id,
        name: z.string(),
        overrides: z.array(
          z.object({
            partId: Id,
            place: PartPlaceSchema.optional(),
            hidden: z.boolean().optional(),
            conformation: z.string().optional(),
            view: Move.optional(),
            drawing: PartDrawingSchema.optional(),
          }),
        ),
      }),
    )
    .optional(),
});

export const IllustrationPanelContentSchema = z.object({
  kind: z.literal('illustration'),
  illustrationId: Id,
  stateId: Id.optional(),
}) satisfies z.ZodType<IllustrationPanelContent>;
