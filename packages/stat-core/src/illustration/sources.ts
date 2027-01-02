/** What the parts of an illustration came from, in plain words: for the Source part, Check Project and the figure legend. */

import type { TopologySource } from '../schema/illustration-types.js';
import type { Illustration, MoleculePart, MoleculePartParams, StructureSource } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { shownParts, storedDrawing, type ShownPart } from '../scene/stored-drawing.js';
import { whatChanged } from '../structure/pieces.js';
import { rangeText } from '../structure/ranges.js';
import { citationAuthors, citationText } from '../structure/references.js';
import { isDrawnByOlderMethod } from './molecule.js';
import { stillPlaced } from './place-on.js';
import { illustrationInState, stateOf } from './states.js';
import { rowsWithoutTimeUnit } from './timeline-recording.js';
import { TRACE_TIME_UNIT_LABEL } from '../traces/samples.js';

/** Whether an ID has the form of a Protein Data Bank entry: `9XYZ`, `pdb_00009xyz`. */
export function isPdbId(id: string | undefined): boolean {
  return !!id && /^(?:[1-9][a-z0-9]{3}|pdb_[a-z0-9]{8})$/i.test(id);
}

/**
 * What can be said about the license of a structure. Only the ID in the file is known, so an entry of the
 * Protein Data Bank is named as what the file says it is, and nothing is claimed for any other file.
 */
export function structureLicense(source: Pick<StructureSource, 'entryId' | 'license'>): string {
  if (source.license?.trim()) return source.license.trim();
  if (isPdbId(source.entryId)) return "Data files of the Protein Data Bank are CC0 1.0 (public domain). Crediting the authors of the structure is encouraged";
  if (source.entryId) return `The ID ${source.entryId} is not one of the Protein Data Bank, so the license is not known. Check it before publishing`;
  return 'The file gives no ID, so the license is not known. Check it before publishing';
}

/**
 * The sentence for a project that holds the coordinates of a structure nobody else may have: one whose file gives
 * no ID of the Protein Data Bank. '' for a public structure. `willHold`: said before the molecule is made.
 */
export function privateStructureNote(source: Pick<StructureSource, 'entryId' | 'fileName'>, willHold = false): string {
  if (isPdbId(source.entryId)) return '';
  return `This project ${willHold ? 'will hold' : 'holds'} the atomic coordinates of ${source.fileName}. Anyone who gets the project can read them.`;
}

const listed = (items: readonly string[]): string => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : (items[0] ?? ''));

/** The chains a molecule draws: "chains A and B, chain C residues 5 to 40". */
export function moleculeChains(params: Pick<MoleculePartParams, 'groups'>): string {
  const ranges = params.groups.flatMap((g) => g.parts);
  const whole = [...new Set(ranges.filter((r) => !r.first && !r.last).map((r) => r.chainId))];
  const parts = [...new Set(ranges.filter((r) => (r.first || r.last) && !whole.includes(r.chainId)).map(rangeText))];
  const named = whole.filter((id) => id);
  const chains = [...(named.length ? [`${named.length > 1 ? 'chains' : 'chain'} ${listed(named)}`] : []), ...(whole.includes('') ? ['the chain without a name'] : [])];
  return [...chains, ...parts].join(', ');
}

/**
 * The DOI of a structure's entry: the one its file gives, else the one every entry of the Protein Data Bank with
 * an ID of four characters has. '' for any other structure.
 */
export function structureEntryDoi(source: Pick<StructureSource, 'entryId' | 'entryDoi'>): string {
  if (source.entryDoi?.trim()) return source.entryDoi.trim();
  return source.entryId && /^[1-9][a-z0-9]{3}$/i.test(source.entryId) ? `10.2210/pdb${source.entryId.toLowerCase()}/pdb` : '';
}

/** `missing`: not in the project. `damaged`: there, but it cannot be read. */
export type StoredState = 'ok' | 'missing' | 'damaged';

export interface PartOrigin {
  partId: string;
  partName: string;
  fileName: string;
  /** '' when the file gives none. */
  entryId: string;
  title: string;
  chains: string;
  read: StructureSource['read'];
  /** The method that drew the picture, and whether a newer one is there. */
  method: string;
  version: number;
  olderMethod: boolean;
  license: string;
  /** One line that names the structure, for the legend. */
  credit: string;
  /** The paper the structure file names for itself, in one line, or '' when it names none. Read from the file, not looked up. */
  reference: string;
  /** The DOI of the structure's entry, or ''. */
  entryDoi: string;
  /** The EMDB map the file names (`EMD-1234`), or ''. */
  emdbId: string;
  /** Where the picture differs from the structure in the file. */
  changes: string[];
  /** `removed`: taken out on purpose. */
  originalFile: 'kept' | 'removed' | 'missing';
  /** `removed`: taken out on purpose with the file, the picture only is kept. */
  structure: 'ok' | 'removed' | 'missing';
  picture: StoredState;
  /** What to say when the project holds coordinates that nobody else may have (see `privateStructureNote`), or ''. */
  privateNote: string;
}

/** "PDB ID 9XYZ", "structure ABC", "structure file my.pdb". */
const sourceName = (source: Pick<StructureSource, 'entryId' | 'fileName'>): string =>
  isPdbId(source.entryId) ? `PDB ID ${source.entryId}` : source.entryId ? `structure ${source.entryId}` : `structure file ${source.fileName}`;

/**
 * What one part came from, as it is shown: a molecule that shows one of its conformations is described by the
 * structure of that conformation. With `shown`, the picture and place of a state are looked at.
 */
export function describePart(ws: Pick<SigCurveWorkspace, 'assets'>, part: MoleculePart, shown: Pick<MoleculePart, 'drawing' | 'place'> = part): PartOrigin {
  const { params } = part;
  const { drawing, place } = shown;
  const has = (id: string | undefined): boolean => !!ws.assets?.some((a) => a.id === id && a.data);
  const conformation = params.conformation ? params.conformations?.find((c) => c.id === params.conformation) : undefined;
  // another structure file: that file is the source of what is seen
  const ownFile = conformation && conformation.structureAssetId !== params.structureAssetId ? conformation : undefined;
  const source = ownFile ? ownFile.source : part.source;
  const structureAssetId = ownFile ? ownFile.structureAssetId : params.structureAssetId;
  const structureName = source.entryId || source.fileName;
  const places = (params.pieces ?? []).map((p) => {
    if (!conformation) return p;
    const { turn: _turn, shift: _shift, scale: _scale, ...rest } = p;
    return { ...rest, ...(conformation.pieces?.find((x) => x.id === p.id) ?? {}), id: p.id };
  });
  const moved = whatChanged(places.filter((p) => !p.hidden), structureName);
  const hiddenPieces = (params.pieces ?? []).filter((p) => p.hidden).map((p) => p.name);
  const first = part.source.entryId || part.source.fileName;
  const matched = ownFile
    ? `Laid onto ${first} by matching ${ownFile.matchedOn.length ? ownFile.matchedOn.map(rangeText).join(', ') : 'every residue both structures have'}${ownFile.fit ? ` (${ownFile.fit.pairs} residues, r.m.s.d. ${ownFile.fit.rmsd.toFixed(2)} Å)` : ''}`
    : '';
  const compared = params.compare && params.conformations?.length && (params.compare.outline || params.compare.arrows || params.compare.color) ? params.compare : undefined;
  const other = compared ? params.conformations!.find((c) => c.id === compared.with) : undefined;
  const otherName = compared ? (other ? `${other.name}${other.structureAssetId !== params.structureAssetId ? ` (${sourceName(other.source)})` : ''}` : `the first structure (${sourceName(part.source)})`) : '';
  const comparedHow = compared ? [compared.outline ? 'shown as a pale shape behind' : '', compared.arrows ? 'arrows show how the pieces moved from it' : '', compared.color ? 'colors show how far each residue is from its place in it' : ''].filter(Boolean) : [];
  const placed = params.placed;
  const placedHow = placed
    ? `Placed on ${placed.onStructure} by matching ${placed.matchedOn.length ? placed.matchedOn.map(rangeText).join(', ') : 'every residue both structures have'} (${placed.fit.pairs} residues, r.m.s.d. ${placed.fit.rmsd.toFixed(2)} Å): a composite model, not one experimental structure`
    : '';
  const chains = moleculeChains(params);
  const named = sourceName(source);
  // "Smith et al., 2020": enough to find the paper, which the Source record gives in full
  const paper = source.citation ? [citationAuthors(source.citation), source.citation.journal ? source.citation.year : 'to be published'].filter(Boolean).join(', ') : '';
  const inBrackets = [paper, chains].filter(Boolean).join('; ');
  const percent = (shareOf: number): string => `${Math.round(shareOf * 100)}%`;
  const cutOpen = params.cut && params.cut.depth > 0 ? cutText(params.cut, percent) : '';
  const structure = has(structureAssetId) ? 'ok' : source.pictureOnly ? 'removed' : 'missing';
  const originalFile = source.fileAssetId === undefined ? 'removed' : has(source.fileAssetId) ? 'kept' : 'missing';
  return {
    partId: part.id,
    partName: part.name,
    fileName: source.fileName,
    entryId: source.entryId ?? '',
    title: source.title ?? '',
    chains,
    read: source.read,
    method: drawing.method,
    version: drawing.version,
    olderMethod: isDrawnByOlderMethod(drawing),
    license: structureLicense(source),
    reference: source.citation ? citationText(source.citation) : '',
    entryDoi: structureEntryDoi(source),
    emdbId: source.emdbId ?? '',
    credit: `Drawn from ${named}${inBrackets ? ` (${inBrackets})` : ''}${source.credit?.trim() ? `, ${source.credit.trim()}` : ''}${moved || params.added?.length ? '; positions are schematic' : ''}${cutOpen ? '; cut open to show the inside' : ''}${compared ? `; compared with ${otherName}` : ''}${placed ? `; placed on ${placed.onStructure} by matching, a composite model` : ''}`,
    changes: [
      ...((ownFile ? ownFile.assembly : params.assembly) !== undefined ? [`Biological assembly ${ownFile ? ownFile.assembly : params.assembly} built from the operators in the file`] : []),
      ...(conformation ? [`Conformation shown: ${conformation.name}${conformation.model !== undefined && conformation.name !== `Model ${conformation.model}` ? ` (model ${conformation.model} of the file)` : ''}`] : []),
      ...(matched ? [matched] : []),
      ...(placedHow ? [placedHow] : []),
      ...(moved ? [moved] : []),
      ...(hiddenPieces.length ? [`Not shown: ${listed(hiddenPieces)}`] : []),
      ...(params.added ?? []).map((a) => `${a.name} added by hand, not in the structure`),
      ...(compared ? [`Compared with ${otherName}: ${comparedHow.join('; ')}`] : []),
      ...(cutOpen ? [cutOpen] : []),
      ...(place.flipped ? ['Shown as a mirror image, which has the wrong hand'] : []),
    ],
    originalFile,
    structure,
    picture: storedDrawing(ws.assets?.find((a) => a.id === drawing.assetId)) ? 'ok' : has(drawing.assetId) ? 'damaged' : 'missing',
    privateNote: structure === 'ok' || originalFile === 'kept' ? privateStructureNote(source) : '',
  };
}

/** The parts a state shows, each with the settings it has in that state (a molecule keeps its own: see `describeIllustration`). */
export function partsInState(illustration: Illustration, stateId?: string): ShownPart[] {
  const overrides = stateOf(illustration, stateId)?.overrides ?? [];
  return shownParts(illustration, stateId).map((s) => {
    const params = s.part.type === 'molecule' ? undefined : overrides.find((o) => o.partId === s.part.id)?.params;
    return params ? { ...s, part: { ...s.part, params } as ShownPart['part'] } : s;
  });
}

/** What the visible parts of a drawing came from, from back to front. */
export function describeIllustration(ws: Pick<SigCurveWorkspace, 'assets'>, illustration: Illustration, stateId?: string): PartOrigin[] {
  const shown = illustrationInState(ws, illustration, stateId);
  return shown.parts
    .filter((p) => !p.hidden)
    .flatMap((p) => {
      if (p.type !== 'molecule') return [];
      const origin = describePart(ws, p);
      // a molecule that was placed on another by matching and then moved: the drawing knows, the part alone does not
      const still = stillPlaced(shown, p);
      if (still !== 'moved' && still !== 'lost') return [origin];
      const since = still === 'moved' ? '; moved, turned or resized by hand since' : '; the molecule it was placed on is no longer in the drawing';
      return [{ ...origin, changes: origin.changes.map((c) => (c.startsWith('Placed on ') ? `${c}${since}` : c)) }];
    });
}

/** "Cut open to show the inside: chain A, the front 60% of the depth, in an oval window (30% to 70% of the width, 20% to 80% of the height)". */
function cutText(cut: NonNullable<MoleculePartParams['cut']>, percent: (share: number) => string): string {
  const [l, r] = [Math.min(cut.left ?? 0, cut.right ?? 1), Math.max(cut.left ?? 0, cut.right ?? 1)];
  const [t, b] = [Math.min(cut.top ?? 0, cut.bottom ?? 1), Math.max(cut.top ?? 0, cut.bottom ?? 1)];
  const whole = l <= 0 && r >= 1 && t <= 0 && b >= 1;
  const chains = cut.chains?.length ? `${cut.chains.length === 1 ? 'chain' : 'chains'} ${listed(cut.chains)}` : 'all chains';
  const deep = cut.depth >= 1 ? 'cut through' : `the front ${percent(cut.depth)} of the depth of the molecule`;
  const kind = cut.shape ?? 'box';
  const halved = kind !== 'box' && cut.half ? `the ${cut.half} half of ` : '';
  const shape = halved + (kind === 'oval' ? 'an oval window' : kind === 'hourglass' ? 'an hourglass-shaped window' : kind === 'candlestick' ? 'a candlestick-shaped window' : 'a window');
  const where = whole && kind === 'box' ? '' : `, in ${shape} (${percent(l)} to ${percent(r)} of the width, ${percent(t)} to ${percent(b)} of the height)`;
  return `Cut open to show the inside: ${chains}, ${deep}${where}`;
}

/** What a license asks for that a figure in a journal may not meet. */
export interface LicenseLimits {
  noCommercial: boolean;
  noChanges: boolean;
  allRightsReserved: boolean;
}
export function licenseLimits(license: string | undefined): LicenseLimits {
  const t = (license ?? '').toLowerCase();
  return {
    noCommercial: /(^|[^a-z])nc([^a-z]|$)|non-?\s?commercial/.test(t),
    noChanges: /(^|[^a-z])nd([^a-z]|$)|no-?\s?deriv/.test(t),
    allRightsReserved: /all rights reserved/.test(t),
  };
}
/** What to tell the user about a license, in sentences, or '' when it sets no limit that matters for a figure. */
export function licenseWarning(license: string | undefined): string {
  const l = licenseLimits(license);
  return [
    l.allRightsReserved ? 'All rights are reserved: it may be published only with the permission of its owner.' : '',
    l.noCommercial ? 'This license does not allow commercial use, and many journals publish commercially: ask the journal, or use other art.' : '',
    l.noChanges ? 'This license does not allow changed versions: recoloring it, cutting it or converting it to shapes makes one.' : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Art in a drawing that came from elsewhere and has terms of use. */
export interface ArtOrigin {
  /** The name of the library item, or of the art. */
  name: string;
  from: 'library' | 'artwork';
  /** Art from a file: the file, who made it, and whether its picture is in the project. */
  fileName?: string;
  author?: string;
  pictureMissing?: boolean;
  source?: string;
  license?: string;
  credit?: string;
  /** What the license asks for that a figure may not meet, or ''. */
  warning: string;
}
/**
 * The art from files among the visible parts of a drawing, and the library items its visible parts were placed
 * from, each once, in the order of the parts. With `ws`, art whose picture is not in the project is marked.
 */
export function artOrigins(illustration: Illustration, stateId?: string, ws?: Pick<SigCurveWorkspace, 'assets'>): ArtOrigin[] {
  const seen = new Set<string>();
  return partsInState(illustration, stateId).flatMap((s): ArtOrigin[] => [...ofArt(s), ...ofItem(s)]);
  function ofArt(s: ShownPart): ArtOrigin[] {
    if (s.hidden || s.part.type !== 'artwork') return [];
    {
      const { art, params: p } = s.part;
      const key = `art ${art.assetId} ${p.source ?? ''} ${p.license ?? ''} ${p.credit ?? ''} ${p.author ?? ''}`;
      if (seen.has(key)) return [];
      seen.add(key);
      const missing = ws ? !storedDrawing(ws.assets?.find((a) => a.id === art.assetId)) : false;
      return [{ name: s.part.name, from: 'artwork', fileName: art.fileName, ...(p.source ? { source: p.source } : {}), ...(p.author ? { author: p.author } : {}), ...(p.license ? { license: p.license } : {}), ...(p.credit ? { credit: p.credit } : {}), ...(missing ? { pictureMissing: true } : {}), warning: licenseWarning(p.license) }];
    }
  }
  function ofItem(s: ShownPart): ArtOrigin[] {
    const ref = s.hidden ? undefined : s.part.libraryRef;
    if (!ref || seen.has(ref.id)) return [];
    seen.add(ref.id);
    return [{ name: ref.name, from: ref.fileName ? 'artwork' : 'library', ...(ref.fileName ? { fileName: ref.fileName } : {}), ...(ref.author ? { author: ref.author } : {}), ...(ref.source ? { source: ref.source } : {}), ...(ref.license ? { license: ref.license } : {}), ...(ref.credit ? { credit: ref.credit } : {}), warning: licenseWarning(ref.license) }];
  }
}
/** One line for the Source part: "Channel in its membrane, from the library. Source: …. License: …. Credit: …." */
export function artOriginText(o: ArtOrigin): string {
  const end = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);
  const first = o.from === 'artwork' ? `${o.name}, art from the file ${o.fileName ?? ''}`.trim().replace(/[.\s]+$/, '') + '.' : `${o.name}, placed from the library.`;
  return [first, o.source ? end(`Source: ${o.source}`) : '', o.author ? end(`Made by: ${o.author}`) : '', o.license ? end(`License: ${o.license}`) : o.from === 'artwork' ? 'License: not stated.' : '', o.credit ? end(`Credit: ${o.credit}`) : ''].filter(Boolean).join(' ');
}
/** The credit line of that art for the figure legend, or '': those that state a credit or a license. */
export function artCredit(illustration: Illustration, stateId?: string): string {
  const lines = artOrigins(illustration, stateId).flatMap((o) => {
    if (!o.credit && !o.license && !o.author) return [];
    if (/^own work$/i.test(o.license ?? '') && !o.credit) return [];
    const what = o.credit ?? (o.author ? `${o.name} by ${o.author}` : o.name);
    return [`${what}${o.license ? ` (${o.license})` : ''}`.replace(/[.\s]+$/, '') + '.'];
  });
  return [...new Set(lines)].join(' ');
}

/** The credit line for the figure legend: one sentence for each different structure. '' when there is nothing to credit. */
export function illustrationCredit(origins: readonly Pick<PartOrigin, 'credit'>[]): string {
  return [...new Set(origins.map((o) => `${o.credit}.`))].join(' ');
}

/** "Drawn in Panelwise: 2 shapes, 1 arrow and 3 labels." for the visible parts that were drawn by hand, or '' when there are none. */
export function describeDrawnParts(illustration: Illustration, stateId?: string): string {
  const names: [string, string][] = [['shape', 'shape'], ['arrow', 'arrow'], ['membrane', 'membrane'], ['label', 'label'], ['ion', 'ion'], ['marker', 'marker'], ['topology', 'topology diagram'], ['domains', 'domain map'], ['timeline', 'timeline'], ['strand', 'strand'], ['organelle', 'organelle'], ['protein', 'protein shape'], ['ptm', 'modification']];
  // art from a file is not drawn here: it is listed with its source
  const shown = partsInState(illustration, stateId).filter((s) => !s.hidden);
  const counts = names.flatMap(([type, word]) => {
    // the ions of a cloud are counted one by one
    const n = shown.reduce((sum, s) => sum + (s.part.type !== type ? 0 : s.part.type === 'ion' ? Math.max(1, Math.floor(s.part.params.count ?? 1)) : 1), 0);
    return n ? [`${n} ${word}${n === 1 ? '' : 's'}`] : [];
  });
  const read = topologySources(illustration, stateId).map((s) => `Topology of ${s.protein || s.entryName || s.accession} read from UniProt entry ${[s.accession, s.entryName].filter(Boolean).join(', ')} (file ${s.fileName}${s.license ? `; ${s.license.replace(/\.$/, '')}` : ''})${s.edited ? ', pieces added or taken away by hand since' : ''}: a schematic, lengths not to scale.`);
  const maps = domainMapSources(illustration, stateId).map((s) => `Domains of ${s.protein || s.entryName || s.accession} read from UniProt entry ${[s.accession, s.entryName].filter(Boolean).join(', ')} (file ${s.fileName}${s.license ? `; ${s.license.replace(/\.$/, '')}` : ''})${s.edited ? ', changed by hand since' : ''}.`);
  // a timeline row that follows a recording says which
  const followed = [...new Set(shown.flatMap((s) => (s.part.type === 'timeline' ? s.part.params.rows.flatMap((r) => (r.recording ? [r.recording.name] : [])) : [])))].map((name) => `Protocol of the recording ${name}.`);
  // a row that came out of a library item is a copy: it says of which recording, and follows none
  const copied = [...new Set(shown.flatMap((s) => (s.part.type === 'timeline' ? s.part.params.rows.flatMap((r) => (!r.recording && r.copiedFrom ? [r.copiedFrom] : [])) : [])))].map((name) => `Protocol copied from the recording ${name}, which it does not follow.`);
  return [counts.length ? `Drawn in Panelwise: ${listed(counts)}.` : '', ...read, ...maps, ...followed, ...copied].filter(Boolean).join(' ');
}

/** A visible timeline with rows that follow a recording while the timeline counts in no unit of time. */
export interface TimelineUnitProblem {
  /** The name of the timeline, its unit as it is written ('' when it has none) and the rows concerned. */
  name: string;
  unit: string;
  rows: string[];
  /** The units of time of the recordings those rows follow, as far as the recordings are in the project. */
  recordingUnits: string[];
}
/**
 * The visible timelines whose rows that follow a recording could not be put in the unit of the timeline, because
 * that is no unit of time: their steps are placed by the numbers of the recording.
 */
export function timelineUnitProblems(illustration: Illustration, stateId?: string, ws?: Pick<SigCurveWorkspace, 'traceSets'>): TimelineUnitProblem[] {
  return partsInState(illustration, stateId).flatMap((s) => {
    if (s.hidden || s.part.type !== 'timeline') return [];
    const rows = rowsWithoutTimeUnit(s.part.params);
    if (!rows.length) return [];
    const recordingUnits = [
      ...new Set(
        s.part.params.rows.flatMap((r) => {
          const set = r.recording ? ws?.traceSets?.find((t) => t.id === r.recording!.id) : undefined;
          return set ? [TRACE_TIME_UNIT_LABEL[set.timeUnit]] : [];
        }),
      ),
    ];
    return [{ name: s.part.name, unit: (s.part.params.unit ?? '').trim(), rows, recordingUnits }];
  });
}

/** The entries that the visible domain maps of a drawing were read from, each once. */
export function domainMapSources(illustration: Illustration, stateId?: string): TopologySource[] {
  const seen = new Set<string>();
  return partsInState(illustration, stateId).flatMap((s) => {
    const source = !s.hidden && s.part.type === 'domains' ? s.part.params.source : undefined;
    if (!source || seen.has(source.accession + source.fileName)) return [];
    seen.add(source.accession + source.fileName);
    return [source];
  });
}

/** The entries that the visible topology diagrams of a drawing were read from, each once. */
export function topologySources(illustration: Illustration, stateId?: string): TopologySource[] {
  const seen = new Set<string>();
  return partsInState(illustration, stateId).flatMap((s) => {
    const source = !s.hidden && s.part.type === 'topology' ? s.part.params.source : undefined;
    if (!source || seen.has(source.accession + source.fileName)) return [];
    seen.add(source.accession + source.fileName);
    return [source];
  });
}
/** The credit line for the figure legend of the entries that topology diagrams and domain maps were read from, or ''. */
export function topologyCredit(illustration: Illustration, stateId?: string): string {
  const line = (word: string) => (s: TopologySource): string => `${word} after UniProt ${s.accession}${s.entryName ? ` (${s.entryName})` : ''}.`;
  return [...topologySources(illustration, stateId).map(line('Topology')), ...domainMapSources(illustration, stateId).map(line('Domains'))].join(' ');
}
