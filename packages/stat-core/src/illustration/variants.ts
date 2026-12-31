/**
 * Variants of a protein on its topology diagram and on its domain map. The user types a variant (V57E) and
 * gives it a class (loss of function, with a star); the mark is put at that residue of the chain. The classes
 * are the user's own: a name, a mark and a color each. Nothing here is read from a database.
 *
 * A topology diagram can place a variant only when it knows its residue numbers (one read from a UniProt
 * entry). A domain map always knows them.
 */
import type { DomainMapMarker, DomainMapParams, TopologyMarker, TopologyParams, TopologyVariantClass } from '../schema/illustration-types.js';
import { addDomainMarker } from './domain-map.js';
import { addTopologyResidueMarker } from './uniprot.js';

/** What a diagram with classes of variants holds: a topology diagram or a domain map. */
interface WithVariants {
  variantClasses?: TopologyVariantClass[];
  markers?: { variantClass?: string; mark: TopologyMarker['mark']; color: string }[];
}

export interface VariantRead {
  residue: number;
  /** What is written beside the mark: the variant as it was typed. */
  label: string;
}

/**
 * Reads a variant of a protein as people write it: V57E, p.V57E, p.Val57Glu, p.(Val57Glu), R123*, V57del,
 * V57fs, V57_K60del (placed at its first residue), or the bare number of a residue.
 */
export function readVariant(typed: string): VariantRead {
  const label = typed.trim();
  if (!label) throw new Error('Type a variant, such as V57E');
  if (/^[cgmn]\./i.test(label)) throw new Error(`${label} is a change in the DNA or RNA. Type the change in the protein, such as V57E`);
  const m = /^(?:p\.)?\(?([A-Za-z]{0,3})(\d{1,5})([A-Za-z*=?_>\d]{0,24})\)?$/.exec(label);
  const residue = m ? Number(m[2]) : 0;
  if (!m || residue < 1) throw new Error(`“${label}” is not read as a variant. Type it such as V57E, p.Val57Glu or R123*`);
  return { residue, label };
}

/** General classes to begin with. Each can be renamed, redrawn or removed. */
export const READY_VARIANT_CLASSES: ReadonlyArray<Omit<TopologyVariantClass, 'id'>> = [
  { name: 'Loss of function', mark: 'star', color: '#c0392b' },
  { name: 'Gain of function', mark: 'triangle', color: '#2471a3' },
  { name: 'Benign', mark: 'ring', color: '#5f6b76' },
  { name: 'Uncertain', mark: 'diamond', color: '#b9770e' },
];
const MARK_ORDER: TopologyMarker['mark'][] = ['star', 'triangle', 'ring', 'diamond', 'square', 'dot'];

/** The diagram can place a residue by its number. */
export const topologyKnowsResidues = (params: TopologyParams): boolean => params.elements.some((e) => e.residues !== undefined);

/** A new class: the one given, or the next ready one that is not there yet, or a plain one with a mark that is still free. */
export function addVariantClass<T extends WithVariants>(params: T, cls: Partial<Omit<TopologyVariantClass, 'id'>> = {}): { params: T; id: string } {
  const have = params.variantClasses ?? [];
  let n = have.length + 1;
  while (have.some((c) => c.id === `v${n}`)) n++;
  const ready = READY_VARIANT_CLASSES.find((r) => !have.some((c) => c.name.toLowerCase() === r.name.toLowerCase()));
  const free = MARK_ORDER.find((mark) => !have.some((c) => c.mark === mark)) ?? 'dot';
  const base = cls.name === undefined && ready ? ready : { name: `Class ${n}`, mark: free, color: '#5f6b76' };
  const made: TopologyVariantClass = { id: `v${n}`, name: cls.name ?? base.name, mark: cls.mark ?? base.mark, color: cls.color ?? base.color };
  return { params: { ...params, variantClasses: [...have, made] }, id: made.id };
}

/** Changes a class; the variants of the class change their mark and color with it. */
export function changeVariantClass<T extends WithVariants>(params: T, id: string, change: Partial<Omit<TopologyVariantClass, 'id'>>): T {
  const classes = (params.variantClasses ?? []).map((c) => (c.id === id ? { ...c, ...change } : c));
  const now = classes.find((c) => c.id === id);
  if (!now) return params;
  const markers = params.markers?.map((m) => (m.variantClass === id ? { ...m, mark: now.mark, color: now.color } : m));
  return { ...params, variantClasses: classes, ...(markers ? { markers } : {}) } as T;
}

/** Takes a class away. Its variants stay on the chain as markers of their own, looking as they did. */
export function removeVariantClass<T extends WithVariants>(params: T, id: string): T {
  const cls = params.variantClasses?.find((c) => c.id === id);
  if (!cls) return params;
  const classes = params.variantClasses!.filter((c) => c.id !== id);
  const markers = params.markers?.map((m) => {
    if (m.variantClass !== id) return m;
    const { variantClass: _gone, ...rest } = m;
    return { ...rest, mark: cls.mark, color: cls.color };
  });
  const { variantClasses: _old, ...rest } = params;
  return { ...rest, ...(classes.length ? { variantClasses: classes } : {}), ...(markers ? { markers } : {}) } as unknown as T;
}

/** The variants on the chain: the markers that belong to a class, by residue. */
export const topologyVariants = (params: TopologyParams): TopologyMarker[] =>
  (params.markers ?? []).filter((m) => m.variantClass !== undefined).sort((a, b) => (a.residue ?? 0) - (b.residue ?? 0));

/**
 * Marks variants on the chain, each at its residue, as members of a class. `typed` holds one variant or several,
 * set apart by commas, semicolons, spaces or new lines. A variant that cannot be placed is left out and named in
 * `problems`; the others are still marked.
 */
export function addTopologyVariants(params: TopologyParams, typed: string, classId: string): { params: TopologyParams; added: string[]; problems: string[] } {
  const cls = params.variantClasses?.find((c) => c.id === classId);
  if (!cls) throw new Error('Choose a class for the variant first');
  if (!topologyKnowsResidues(params)) throw new Error('This diagram does not know its residue numbers, so it cannot place a variant. Read the diagram from a UniProt entry, or add a marker by hand');
  const pieces = typed.split(/[\s,;]+/).filter(Boolean);
  if (!pieces.length) throw new Error('Type a variant, such as V57E');
  const length = params.source?.length;
  const added: string[] = [];
  const problems: string[] = [];
  let now = params;
  for (const piece of pieces) {
    let read: VariantRead;
    try {
      read = readVariant(piece);
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err));
      continue;
    }
    if (length !== undefined && read.residue > length) {
      problems.push(`${read.label}: residue ${read.residue} is beyond the end of the chain (${length} residues)`);
      continue;
    }
    if ((now.markers ?? []).some((m) => m.variantClass === classId && m.label === read.label)) {
      problems.push(`${read.label} is already marked as ${cls.name}`);
      continue;
    }
    const made = addTopologyResidueMarker(now, read.residue, { label: read.label, mark: cls.mark, color: cls.color, variantClass: classId });
    if (!made) {
      problems.push(`${read.label}: residue ${read.residue} is not on this chain`);
      continue;
    }
    now = made.params;
    added.push(made.id);
  }
  return { params: now, added, problems };
}

/** The variants on a domain map: the marks that belong to a class, by residue. */
export const domainVariants = (params: DomainMapParams): DomainMapMarker[] => (params.markers ?? []).filter((m) => m.variantClass !== undefined).sort((a, b) => a.residue - b.residue);

/**
 * Marks variants on a domain map, each on a stem at its residue, as members of a class. `typed` holds one
 * variant or several, as for a topology diagram. Several variants of one residue stand on one stem.
 */
export function addDomainVariants(params: DomainMapParams, typed: string, classId: string): { params: DomainMapParams; added: string[]; problems: string[] } {
  const cls = params.variantClasses?.find((c) => c.id === classId);
  if (!cls) throw new Error('Choose a class for the variant first');
  const pieces = typed.split(/[\s,;]+/).filter(Boolean);
  if (!pieces.length) throw new Error('Type a variant, such as V57E');
  const added: string[] = [];
  const problems: string[] = [];
  let now = params;
  for (const piece of pieces) {
    let read: VariantRead;
    try {
      read = readVariant(piece);
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err));
      continue;
    }
    if (read.residue < params.first || read.residue > params.last) {
      problems.push(`${read.label}: residue ${read.residue} is not on this chain (residues ${params.first} to ${params.last})`);
      continue;
    }
    if ((now.markers ?? []).some((m) => m.variantClass === classId && m.label === read.label)) {
      problems.push(`${read.label} is already marked as ${cls.name}`);
      continue;
    }
    const made = addDomainMarker(now, read.residue, { label: read.label, mark: cls.mark, color: cls.color, variantClass: classId });
    now = made.params;
    added.push(made.id);
  }
  return { params: now, added, problems };
}
