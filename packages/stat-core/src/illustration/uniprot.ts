/**
 * Reads a UniProt entry, one that the user downloaded or one fetched at their request, and makes a
 * topology diagram from what the entry says: membrane-crossing segments, the side of each stretch, segments
 * that dip into the membrane, repeats, and sites that can become markers.
 *
 * Two forms are read: the flat text form (`.txt`; its layout is from the UniProtKB user manual) and the JSON
 * form. Nothing is looked up: what the file does not say is not known.
 */
import type { TopologyDomain, TopologyElement, TopologyParams, TopologySource } from '../schema/illustration-types.js';
import { addTopologyMarker, TOPOLOGY_DEFAULTS, TOPOLOGY_TIGHT, type TopologyHit } from './topology.js';

export interface UniProtFeature {
  /** The key of the flat text form: TRANSMEM, TOPO_DOM, INTRAMEM, REPEAT, SIGNAL, MOD_RES, ... */
  key: string;
  first: number;
  last: number;
  note: string;
}
export interface UniProtEntry {
  accession: string;
  entryName: string;
  protein: string;
  gene: string;
  organism: string;
  /** Residues in the sequence, 0 when the file does not say. */
  length: number;
  /** The license line the file itself carries, or ''. */
  license: string;
  features: UniProtFeature[];
}

const JSON_KEYS: Record<string, string> = {
  Transmembrane: 'TRANSMEM',
  'Topological domain': 'TOPO_DOM',
  Intramembrane: 'INTRAMEM',
  Repeat: 'REPEAT',
  Signal: 'SIGNAL',
  'Modified residue': 'MOD_RES',
  'Binding site': 'BINDING',
  'Active site': 'ACT_SITE',
  Site: 'SITE',
  Glycosylation: 'CARBOHYD',
  'Disulfide bond': 'DISULFID',
  'Natural variant': 'VARIANT',
  Mutagenesis: 'MUTAGEN',
};
const NOT_AN_ENTRY = 'This file is not a UniProt entry in text or JSON form. On the page of the entry at UniProt choose Download, then Text or JSON.';
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const tidy = (s: string): string => s.replace(/\s*\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim();

/** A position of the flat text form: `23`, `<1`, `?77`. Null for `?` alone and for a position of another isoform. */
function position(s: string | undefined): number | null {
  if (!s || s.includes(':')) return null;
  const n = Number(s.replace(/[<>?]/g, ''));
  return Number.isInteger(n) && n > 0 ? n : null;
}

function readFlat(source: string): UniProtEntry {
  const entry: UniProtEntry = { accession: '', entryName: '', protein: '', gene: '', organism: '', length: 0, license: '', features: [] };
  let feature: UniProtFeature | null = null;
  /** The qualifier whose text goes on in the next line: only a note is kept. */
  let open: 'note' | 'other' | null = null;
  const organism: string[] = [];
  for (const line of source.split(/\r?\n/)) {
    if (line.startsWith('//')) break;
    const code = line.slice(0, 2);
    const rest = line.slice(5);
    if (code === 'ID' && !entry.entryName) {
      entry.entryName = /^(\S+)/.exec(rest)?.[1] ?? '';
      entry.length = Number(/(\d+)\s+AA/.exec(rest)?.[1] ?? 0);
    } else if (code === 'AC' && !entry.accession) entry.accession = rest.split(';')[0]!.trim();
    else if (code === 'DE' && !entry.protein) entry.protein = tidy(/(?:RecName|SubName): Full=([^;]+)/.exec(rest)?.[1] ?? '');
    else if (code === 'GN' && !entry.gene) entry.gene = tidy(/Name=([^;]+)/.exec(rest)?.[1] ?? '');
    else if (code === 'OS') organism.push(rest.trim());
    else if (code === 'CC' && /Distributed under/i.test(rest)) entry.license = rest.trim();
    else if (code === 'FT') {
      if (rest[0] && rest[0] !== ' ') {
        feature = null;
        open = null;
        const m = /^(\S+)\s+(\S+)(?:\s+(\S+))?(?:\s+(.*))?$/.exec(rest.trimEnd());
        if (!m) continue;
        // today's form has `first..last` (or one position); the form before 2019 had two columns and the note beside them
        const [a, b] = m[2]!.includes('..') ? m[2]!.split('..') : m[3] !== undefined && /^[<>?]?\d+$/.test(m[3]) ? [m[2], m[3]] : [m[2], m[2]];
        const first = position(a);
        const last = position(b);
        if (first === null || last === null || last < first) continue;
        const beside = m[2]!.includes('..') ? '' : (m[4] ?? '');
        feature = { key: m[1]!, first, last, note: beside.replace(/\.$/, '').trim() };
        entry.features.push(feature);
      } else if (feature) {
        const t = rest.trim();
        if (t.startsWith('/')) {
          open = null;
          const note = /^\/note="(.*)$/.exec(t);
          if (note) {
            feature.note = note[1]!.replace(/"$/, '');
            open = note[1]!.endsWith('"') ? null : 'note';
          } else if (/^\/\w+="[^"]*$/.test(t)) open = 'other';
        } else if (open === 'note') {
          feature.note = `${feature.note} ${t.replace(/"$/, '')}`.trim();
          if (t.endsWith('"')) open = null;
        } else if (open === 'other') {
          if (t.endsWith('"')) open = null;
        } else if (t && !feature.note.endsWith(t)) feature.note = `${feature.note} ${t.replace(/\.$/, '')}`.trim();
      }
    }
  }
  entry.organism = organism.join(' ').replace(/\.$/, '');
  if (!entry.accession && !entry.entryName) throw new Error(NOT_AN_ENTRY);
  return entry;
}

function readJson(source: string): UniProtEntry {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error(NOT_AN_ENTRY);
  }
  type Loose = Record<string, any>;
  const root = (Array.isArray(data) ? data[0] : Array.isArray((data as Loose)?.results) ? (data as Loose).results[0] : data) as Loose | undefined;
  if (!root || typeof root !== 'object' || (!root.primaryAccession && !root.uniProtkbId)) throw new Error(NOT_AN_ENTRY);
  const named = root.proteinDescription?.recommendedName ?? root.proteinDescription?.submissionNames?.[0];
  const features: UniProtFeature[] = [];
  for (const f of Array.isArray(root.features) ? (root.features as Loose[]) : []) {
    const first = Number(f?.location?.start?.value);
    const last = Number(f?.location?.end?.value);
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || f?.location?.sequence) continue;
    features.push({ key: JSON_KEYS[text(f.type)] ?? text(f.type).toUpperCase(), first, last, note: text(f.description) });
  }
  return {
    accession: text(root.primaryAccession),
    entryName: text(root.uniProtkbId),
    protein: text(named?.fullName?.value),
    gene: text(root.genes?.[0]?.geneName?.value),
    organism: [text(root.organism?.scientificName), root.organism?.commonName ? `(${text(root.organism.commonName)})` : ''].filter(Boolean).join(' '),
    length: Number(root.sequence?.length) || 0,
    license: '',
    features,
  };
}

/** A UniProt entry from the text of a downloaded file. Throws, in plain words, when the file is something else. */
export function readUniProt(source: string): UniProtEntry {
  const start = source.trimStart();
  if (start.startsWith('{') || start.startsWith('[')) return readJson(source);
  if (!/^(ID|AC) {3}\S/m.test(source)) throw new Error(NOT_AN_ENTRY);
  return readFlat(source);
}

const INSIDE = /cytoplasm|cytosol|matrix|nucle|stroma|intravirion/i;
const OUTSIDE = /extracellular|lumen|periplasm|exoplasm|intermembrane|vesicular|vacuol|thylakoid|external|virion surface|cell surface/i;

export interface UniProtTopology {
  params: TopologyParams;
  /** What was read and what had to be assumed, in plain sentences for the screen. */
  notes: string[];
}

/**
 * A topology diagram from an entry: a helix for each membrane-crossing segment, a pore loop for segments that
 * dip in, loops sized by their number of residues, names and repeats as the entry gives them. Throws when the
 * entry names no membrane-crossing segment.
 */
export function topologyFromUniProt(entry: UniProtEntry, fileName: string): UniProtTopology {
  const by = (key: string): UniProtFeature[] => entry.features.filter((f) => f.key === key).sort((a, b) => a.first - b.first);
  const crossing = by('TRANSMEM');
  if (!crossing.length) throw new Error(`${entry.entryName || entry.accession || 'This entry'} names no membrane-crossing segment, so there is no topology to draw from it.`);
  // pieces of one dip (often written as two) become one pore loop
  const dips: UniProtFeature[] = [];
  for (const f of by('INTRAMEM')) {
    const before = dips[dips.length - 1];
    if (before && f.first - before.last <= 12 && !crossing.some((c) => c.first > before.last && c.last < f.first)) before.last = Math.max(before.last, f.last);
    else dips.push({ ...f });
  }
  const pieces = [...crossing.map((f) => ({ f, kind: 'helix' as const })), ...dips.map((f) => ({ f, kind: 'pore' as const }))].sort((a, b) => a.f.first - b.f.first);
  const repeats = by('REPEAT').filter((r) => crossing.some((c) => c.first >= r.first && c.last <= r.last));
  const repeatOf = (f: UniProtFeature): number | undefined => {
    if (repeats.length < 2) return undefined;
    const middle = (f.first + f.last) / 2;
    const inside = repeats.findIndex((r) => middle >= r.first && middle <= r.last);
    if (inside >= 0) return inside + 1;
    // between two repeats or beyond the last: with the one before it
    return Math.max(1, repeats.filter((r) => r.first <= middle).length);
  };
  const notes: string[] = [];
  const elements: TopologyElement[] = pieces.map(({ f, kind }, i) => {
    const next = pieces[i + 1];
    const name = /Name=([^;]+)/.exec(f.note)?.[1]?.replace(/\s+of\s+repeat.*$/i, '').trim();
    const repeat = repeatOf(f);
    const after = next ? Math.max(0, next.f.first - f.last - 1) : entry.length ? Math.max(0, entry.length - f.last) : undefined;
    return {
      id: `${kind === 'helix' ? 'h' : 'p'}${i + 1}`,
      kind,
      ...(name && name.length <= 6 ? { name } : {}),
      ...(kind === 'helix' && /voltage.sensor/i.test(f.note) ? { marks: 'plus' as const } : {}),
      ...(repeat !== undefined ? { repeat } : {}),
      residues: [f.first, f.last] as [number, number],
      ...(after !== undefined ? { after: { residues: after } } : {}),
    };
  });
  // the side the chain begins on: from the first stretch whose side the entry names, counting the crossings before it
  let start: 'inside' | 'outside' | null = null;
  /** The entry's own words for the two sides ("Cytoplasmic", "Lumenal"). */
  const words: { inside?: string; outside?: string } = {};
  for (const d of by('TOPO_DOM')) {
    const side = INSIDE.test(d.note) ? 'inside' : OUTSIDE.test(d.note) ? 'outside' : null;
    if (!side) continue;
    const before = crossing.filter((c) => c.last < d.first).length;
    start ??= before % 2 === 0 ? side : side === 'inside' ? 'outside' : 'inside';
    const word = d.note.split(';')[0]!.trim();
    if (word && word.length <= 24) words[side] ??= word;
  }
  notes.push(`Read from ${entry.entryName || entry.accession}: ${crossing.length} membrane-crossing segment${crossing.length === 1 ? '' : 's'}${dips.length ? `, ${dips.length} that dip${dips.length === 1 ? 's' : ''} into the membrane` : ''}${repeats.length > 1 ? `, ${repeats.length} repeats` : ''}.`);
  if (!start) notes.push('The entry does not say which side the chain begins on: drawn as beginning inside. Change it under Begins.');
  const signal = by('SIGNAL')[0];
  if (signal) notes.push(`The entry has a signal peptide (residues ${signal.first} to ${signal.last}), which is cut off in the mature protein. It is not drawn.`);
  const { helixHeightMm, membrane } = TOPOLOGY_DEFAULTS;
  const { helixWidthMm, gapMm, repeatGapMm } = crossing.length > 14 ? TOPOLOGY_TIGHT : TOPOLOGY_DEFAULTS;
  const domains = uniProtDomains(entry);
  if (domains.length) notes.push(`The entry names ${domains.length} domain${domains.length === 1 ? '' : 's'}, region${domains.length === 1 ? '' : 's'} or motif${domains.length === 1 ? '' : 's'}. Choose under Domains which ones to draw.`);
  const source: TopologySource = {
    database: 'UniProt',
    accession: entry.accession,
    ...(entry.entryName ? { entryName: entry.entryName } : {}),
    ...(entry.protein ? { protein: entry.protein } : {}),
    ...(entry.gene ? { gene: entry.gene } : {}),
    ...(entry.organism ? { organism: entry.organism } : {}),
    ...(entry.length ? { length: entry.length } : {}),
    fileName,
    ...(entry.license ? { license: entry.license } : {}),
    ...(domains.length ? { domains } : {}),
  };
  return {
    params: { start: start ?? 'inside', elements, nTail: { residues: Math.max(0, pieces[0]!.f.first - 1) }, helixWidthMm, helixHeightMm, gapMm, repeatGapMm, membrane: { ...membrane }, ...(words.inside || words.outside ? { names: words } : {}), source },
    notes,
  };
}

/** The features of an entry that name a domain, a region or a motif, in both forms of their keys, with a name for one without a note. */
const PLACES_ON_THE_CHAIN: Record<string, { kind: string; name: string }> = {
  DOMAIN: { kind: 'Domain', name: '' },
  REGION: { kind: 'Region', name: '' },
  MOTIF: { kind: 'Motif', name: '' },
  REPEAT: { kind: 'Repeat', name: '' },
  COILED: { kind: 'Coiled coil', name: 'Coiled coil' },
  'COILED COIL': { kind: 'Coiled coil', name: 'Coiled coil' },
  ZN_FING: { kind: 'Zinc finger', name: 'Zinc finger' },
  'ZINC FINGER': { kind: 'Zinc finger', name: 'Zinc finger' },
  DNA_BIND: { kind: 'DNA binding', name: 'DNA binding' },
  'DNA BINDING': { kind: 'DNA binding', name: 'DNA binding' },
  CA_BIND: { kind: 'Calcium binding', name: 'Calcium binding' },
  'CALCIUM BINDING': { kind: 'Calcium binding', name: 'Calcium binding' },
  NP_BIND: { kind: 'Nucleotide binding', name: 'Nucleotide binding' },
  'NUCLEOTIDE BINDING': { kind: 'Nucleotide binding', name: 'Nucleotide binding' },
  SIGNAL: { kind: 'Signal peptide', name: 'Signal' },
  PROPEP: { kind: 'Propeptide', name: 'Propeptide' },
  PROPEPTIDE: { kind: 'Propeptide', name: 'Propeptide' },
};
/**
 * The domains, regions and motifs of an entry that could be drawn on its topology diagram, in the order of the
 * chain. Repeats that hold membrane-crossing segments are left out: they are the repeats of the diagram.
 */
export function uniProtDomains(entry: UniProtEntry): NonNullable<TopologySource['domains']> {
  const crossing = entry.features.filter((f) => f.key === 'TRANSMEM');
  const seen = new Set<string>();
  return entry.features
    .filter((f) => f.key in PLACES_ON_THE_CHAIN && !(f.key === 'REPEAT' && crossing.some((c) => c.first >= f.first && c.last <= f.last)))
    .sort((a, b) => a.first - b.first || b.last - a.last)
    .map((f) => {
      const { kind, name } = PLACES_ON_THE_CHAIN[f.key]!;
      return { kind, name: f.note.split(';')[0]!.trim() || name || kind, from: f.first, to: f.last };
    })
    .filter((d) => {
      const id = `${d.from}-${d.to}-${d.name}`;
      return seen.has(id) ? false : (seen.add(id), true);
    })
    .slice(0, 200);
}
/** A domain of the entry as it is drawn when it is chosen: short pieces and regions without a fold of their own as a stretch of the chain, the others as a shape. */
export function topologyDomainFrom(d: NonNullable<TopologySource['domains']>[number]): Pick<TopologyDomain, 'name' | 'from' | 'to' | 'shape'> {
  const stretch = d.kind === 'Motif' || d.kind === 'Signal peptide' || d.kind === 'Propeptide' || /^disordered$/i.test(d.name) || d.to - d.from + 1 < 25;
  return { name: d.name, from: d.from, to: d.to, ...(stretch ? { shape: 'stretch' as const } : d.kind === 'Coiled coil' ? { shape: 'box' as const } : {}) };
}

const SITE_KEYS = ['MOD_RES', 'BINDING', 'ACT_SITE', 'SITE', 'CARBOHYD', 'DISULFID', 'VARIANT', 'MUTAGEN'];
/** The sites and variants of an entry that could be put on the diagram as markers, in the order of the chain. */
export function uniProtSites(entry: UniProtEntry): UniProtFeature[] {
  return entry.features.filter((f) => SITE_KEYS.includes(f.key)).sort((a, b) => a.first - b.first);
}

/** Where a residue lies on a diagram whose pieces know their residue numbers. Null when they do not, or for a residue before 1. */
export function topologyResiduePlace(params: TopologyParams, residue: number): Pick<TopologyHit, 'kind' | 'id' | 'share'> | null {
  const known = params.elements.filter((e) => e.residues);
  if (!known.length || !(residue >= 1)) return null;
  const share = (a: number, b: number): number => Math.max(0, Math.min(1, b > a ? (residue - a) / (b - a) : 0.5));
  const first = known[0]!;
  // the N tail is drawn from the first piece out to its end
  if (residue < first.residues![0]) return { kind: 'link', id: 'n', share: 1 - share(1, first.residues![0]) };
  for (let i = 0; i < known.length; i++) {
    const e = known[i]!;
    const [a, b] = e.residues!;
    if (residue <= b) return { kind: e.kind, id: e.id, share: share(a, b) };
    const next = known[i + 1];
    if (!next || residue < next.residues![0]) {
      const end = next ? next.residues![0] : Math.max(b + 1, params.source?.length ?? b + (e.after?.residues ?? 0));
      return { kind: 'link', id: e.id, share: share(b, end) };
    }
  }
  return null;
}

/** A marker at a residue (a mutation, a site). Null when the diagram does not know its residue numbers. */
export function addTopologyResidueMarker(params: TopologyParams, residue: number, marker: Parameters<typeof addTopologyMarker>[2] = {}): { params: TopologyParams; id: string } | null {
  const at = topologyResiduePlace(params, residue);
  return at ? addTopologyMarker(params, at, { ...marker, residue }) : null;
}
