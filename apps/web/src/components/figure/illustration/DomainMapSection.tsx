/**
 * The settings of a domain map on the drawing page: the chain and its size, the domains one by one, marks at
 * residues, and filling it in from a UniProt file or from the groups of a molecule on the same page.
 */
import { useRef, useState } from 'react';
import {
  addDomain,
  addDomainMarker,
  changeDomain,
  changeDomainMapEnds,
  changeDomainMarker,
  DOMAIN_MAP_DEFAULTS,
  domainMapFromChain,
  domainMapFromUniProt,
  domainMapWithLook,
  moleculeStructure,
  readUniProt,
  removeDomain,
  removeDomainMarker,
  uniProtSites,
  type DomainMapMarker,
  type DomainMapParams,
  type DomainMapPart,
  type Illustration,
  type MoleculePart,
  type SigCurveWorkspace,
  type UniProtFeature,
  uniProtRequest,
} from '@sigcurve/stat-core';
import { OnlineFetch } from './OnlineFetch';
import { Check, ColorField, NumField, Row, Section, SelectField, TextField } from './fields';
import { siteLabel, UNIPROT_FILE_ACCEPT } from './TopologySection';

export interface DomainMapSectionProps {
  part: DomainMapPart;
  /** The project and the drawing, for the molecules a map can be taken from. */
  workspace: SigCurveWorkspace;
  illustration: Illustration;
  /** Stores new settings as one step that can be undone. `fresh`: the whole map was replaced (read from a file, or taken from a molecule). */
  store: (params: DomainMapParams, summary: string, fresh?: boolean) => void;
}

const MARKS: ReadonlyArray<{ id: DomainMapMarker['mark']; label: string }> = [
  { id: 'dot', label: 'Dot' },
  { id: 'ring', label: 'Ring' },
  { id: 'star', label: 'Star' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'square', label: 'Square' },
  { id: 'diamond', label: 'Diamond' },
];
const NUMBERS = [
  { id: 'all', label: 'At the ends and the domains' },
  { id: 'ends', label: 'At the two ends only' },
  { id: 'none', label: 'None' },
] as const;

/** The chains of the molecules of a drawing, as they are named in the groups of each. */
function chainsOf(illustration: Illustration): { id: string; label: string; part: MoleculePart; chainId: string }[] {
  return illustration.parts.flatMap((p) => {
    if (p.type !== 'molecule') return [];
    const chains = [...new Set(p.params.groups.flatMap((g) => g.parts.map((r) => r.chainId)))];
    return chains.map((chainId) => ({ id: `${p.id}|${chainId}`, label: `${p.name}: chain ${chainId || '(no name)'}`, part: p, chainId }));
  });
}

export function DomainMapSection({ part, workspace, illustration, store }: DomainMapSectionProps) {
  const p = part.params;
  const fileRef = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState<{ notes: string[]; sites: UniProtFeature[] } | null>(null);
  const [problem, setProblem] = useState('');
  const chains = chainsOf(illustration);
  const [chain, setChain] = useState('');
  const chosenChain = chains.find((c) => c.id === chain) ?? chains[0];
  const names = p.names ?? {};
  const numbers = names.numbers === false ? 'none' : names.numbers === 'ends' ? 'ends' : 'all';
  const withNames = (change: NonNullable<DomainMapParams['names']>): DomainMapParams => {
    const next = { ...names, ...change };
    // what is written by default is not stored
    if (next.domains !== false) delete next.domains;
    if (next.ends !== false) delete next.ends;
    if (next.numbers === true || next.numbers === undefined) delete next.numbers;
    const { names: _old, ...rest } = p;
    return Object.keys(next).length ? { ...rest, names: next } : rest;
  };

  const openFile = async (file: File) => {
    setProblem('');
    try {
      const entry = readUniProt(await file.text());
      const made = domainMapFromUniProt(entry, file.name);
      // the look that was chosen stays; marks are those of the protein that was there, so they go
      const { markers: _marks, ...look } = p;
      store(domainMapWithLook(made.params, look), `Domains read from ${entry.entryName || entry.accession || file.name}`, true);
      setRead({ notes: made.notes, sites: uniProtSites(entry) });
    } catch (e) {
      setRead(null);
      setProblem(e instanceof Error ? e.message : 'This file could not be read.');
    }
  };
  const fromMolecule = () => {
    if (!chosenChain) return;
    setProblem('');
    try {
      const made = domainMapFromChain(moleculeStructure(workspace, chosenChain.part), chosenChain.chainId, chosenChain.part.params.groups);
      if (!made) throw new Error('This chain is not in the structure of the molecule.');
      const { markers: _marks, source: _source, ...look } = p;
      store(domainMapWithLook(made, look), `Domain map of ${chosenChain.label}`, true);
      setRead(null);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The structure of this molecule could not be read.');
    }
  };

  return (
    <>
      <Section title="Domain map" testId="drawing-kind-domains">
        <Row label="Residues" title="The numbers of the first and the last residue of the chain">
          <span className="ilp-pair">
            <NumField value={p.first} decimals={0} tidy ariaLabel="Number of the first residue" testId="domain-first" onCommit={(v) => store(changeDomainMapEnds(p, v, Math.max(v, p.last)), 'First residue')} />
            <NumField value={p.last} decimals={0} tidy min={p.first} ariaLabel="Number of the last residue" testId="domain-last" onCommit={(v) => store(changeDomainMapEnds(p, p.first, v), 'Last residue')} />
          </span>
        </Row>
        <Row label="Length" title="How long the bar is on the page">
          <NumField value={p.widthMm} min={5} unit="mm" ariaLabel="Length of the bar, mm" testId="domain-width" onCommit={(v) => store({ ...p, widthMm: v }, 'Length of the bar')} />
        </Row>
        <Row label="Height" title="How high the domains are">
          <NumField value={p.heightMm} min={1} unit="mm" ariaLabel="Height of the domains, mm" testId="domain-height" onCommit={(v) => store({ ...p, heightMm: v }, 'Height of the domains')} />
        </Row>
        <Row label="Chain" title="The color of the chain between the domains">
          <ColorField
            value={p.color}
            fallback={DOMAIN_MAP_DEFAULTS.color}
            ariaLabel="Color of the chain"
            testId="domain-color"
            onCommit={(v) => {
              const { color: _old, ...rest } = p;
              store(v ? { ...rest, color: v } : rest, 'Color of the chain');
            }}
          />
        </Row>
        <Row label="Numbers" title="Residue numbers under the bar. One that would run into another is left out.">
          <SelectField value={numbers} ariaLabel="Residue numbers under the bar" testId="domain-numbers" options={NUMBERS} onChange={(v) => store(withNames({ numbers: v === 'none' ? false : v === 'ends' ? 'ends' : true }), 'Residue numbers')} />
        </Row>
        <Check checked={names.domains !== false} label="Names of the domains" testId="domain-names" title="On the domain where the name fits, otherwise beside the bar" onChange={(v) => store(withNames({ domains: v }), 'Names of the domains')} />
        <Check checked={names.ends !== false} label="N and C at the ends" testId="domain-ends" onChange={(v) => store(withNames({ ends: v }), 'N and C')} />
      </Section>

      <Section title={`Domains${p.domains.length ? ` (${p.domains.length})` : ''}`} testId="drawing-domains-list">
        {!p.domains.length && <p className="ilp-note">No domains yet: the bar is the bare chain.</p>}
        {p.domains.map((d) => (
          <div key={d.id} className="ilp-topology-marker" data-testid={`domain-${d.id}`}>
            <Row label="Name">
              <TextField value={d.name ?? ''} ariaLabel="Name of the domain" placeholder="no name" testId={`domain-${d.id}-name`} onCommit={(v) => store(changeDomain(p, d.id, { name: v.trim() }), 'Domain named')} />
            </Row>
            <Row label="Residues" title="Its first and its last residue">
              <span className="ilp-pair">
                <NumField value={d.from} decimals={0} tidy min={p.first} max={p.last} ariaLabel={`First residue of ${d.name ?? 'the domain'}`} testId={`domain-${d.id}-from`} onCommit={(v) => store(changeDomain(p, d.id, { from: v, to: Math.max(v, d.to) }), 'Domain moved')} />
                <NumField value={d.to} decimals={0} tidy min={p.first} max={p.last} ariaLabel={`Last residue of ${d.name ?? 'the domain'}`} testId={`domain-${d.id}-to`} onCommit={(v) => store(changeDomain(p, d.id, { to: v, from: Math.min(v, d.from) }), 'Domain moved')} />
              </span>
            </Row>
            <Row label="Color">
              <ColorField value={d.color} hasDefault={false} ariaLabel={`Color of ${d.name ?? 'the domain'}`} testId={`domain-${d.id}-color`} onCommit={(v) => v && store(changeDomain(p, d.id, { color: v }), 'Domain colored')} />
            </Row>
            <div className="ilp-buttons">
              <button type="button" className="sc-btn sc-btn-sm" aria-pressed={d.shape === 'oval'} data-testid={`domain-${d.id}-shape`} title="A box or an oval" onClick={() => store(changeDomain(p, d.id, { shape: d.shape === 'oval' ? undefined : 'oval' }), 'Shape of the domain')}>
                {d.shape === 'oval' ? 'Make it a box' : 'Make it an oval'}
              </button>
              <button type="button" className="sc-btn sc-btn-sm" data-testid={`domain-${d.id}-remove`} onClick={() => store(removeDomain(p, d.id), 'Domain taken away')}>
                Remove
              </button>
            </div>
          </div>
        ))}
        <div className="ilp-buttons ilp-buttons-1">
          <button type="button" className="sc-btn sc-btn-sm" data-testid="domain-add" title="A new domain in the longest stretch that has none" onClick={() => store(addDomain(p).params, 'Domain added')}>
            Add a domain
          </button>
        </div>
      </Section>

      <Section title={`Marks${p.markers?.length ? ` (${p.markers.length})` : ''}`} testId="drawing-domains-marks">
        {!p.markers?.length && <p className="ilp-note">A mark stands on a stem above its residue: a mutation or a site, with a label.</p>}
        {(p.markers ?? []).map((m) => (
          <div key={m.id} className="ilp-topology-marker" data-testid={`domain-mark-${m.id}`}>
            <Row label="Residue">
              <NumField value={m.residue} decimals={0} tidy min={p.first} max={p.last} ariaLabel="Residue of the mark" testId={`domain-mark-${m.id}-residue`} onCommit={(v) => store(changeDomainMarker(p, m.id, { residue: v }), 'Mark moved')} />
            </Row>
            <Row label="Label">
              <TextField value={m.label ?? ''} ariaLabel="Label of the mark" testId={`domain-mark-${m.id}-label`} onCommit={(v) => store(changeDomainMarker(p, m.id, { label: v.trim() }), 'Mark labeled')} />
            </Row>
            <Row label="Mark">
              <SelectField value={m.mark} ariaLabel="Shape of the mark" testId={`domain-mark-${m.id}-mark`} options={MARKS} onChange={(v) => store(changeDomainMarker(p, m.id, { mark: v }), 'Mark changed')} />
            </Row>
            <Row label="Color">
              <ColorField value={m.color} hasDefault={false} ariaLabel="Color of the mark" testId={`domain-mark-${m.id}-color`} onCommit={(v) => v && store(changeDomainMarker(p, m.id, { color: v }), 'Mark colored')} />
            </Row>
            <div className="ilp-buttons ilp-buttons-1">
              <button type="button" className="sc-btn sc-btn-sm" data-testid={`domain-mark-${m.id}-remove`} onClick={() => store(removeDomainMarker(p, m.id), 'Mark taken away')}>
                Remove mark
              </button>
            </div>
          </div>
        ))}
        <Row label="At residue" title="Puts a mark at this residue of the chain">
          <NumField value={undefined} decimals={0} tidy min={p.first} max={p.last} placeholder="number" ariaLabel="Residue number for a new mark" testId="domain-mark-at" onCommit={(v) => store(addDomainMarker(p, v).params, `Mark at residue ${Math.round(v)}`)} />
        </Row>
      </Section>

      <Section title="From a UniProt file" testId="drawing-domains-uniprot">
        {p.source ? (
          <p className="ilp-note" data-testid="domain-source">
            {[p.source.accession, p.source.entryName, p.source.protein].filter(Boolean).join(' · ')} (file {p.source.fileName}){p.source.edited ? '. Changed by hand since.' : '.'} {p.source.license ? `${p.source.license}.` : ''}
          </p>
        ) : (
          <p className="ilp-note">Download the entry of the protein from UniProt as Text or JSON and open it here, or get it by its accession below. Its length and its domains are read from it. Panelwise goes online only when you ask it to.</p>
        )}
        <div className="ilp-buttons ilp-buttons-1">
          <button type="button" className="sc-btn sc-btn-sm" data-testid="domain-uniprot-open" onClick={() => fileRef.current?.click()}>
            {p.source ? 'Open another file…' : 'Open a UniProt file…'}
          </button>
        </div>
        <OnlineFetch
          source="uniprot"
          label="accession"
          placeholder="UniProt accession"
          action="Get from UniProt"
          testId="domain-uniprot-online"
          run={async (typed, get) => {
            const got = await get(uniProtRequest(typed));
            await openFile(new File([got.text], got.request.fileName, { type: 'text/plain' }));
          }}
        />
        <input
          ref={fileRef}
          type="file"
          accept={UNIPROT_FILE_ACCEPT}
          style={{ display: 'none' }}
          data-testid="domain-uniprot-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void openFile(f);
          }}
        />
        {read?.notes.map((n) => (
          <p key={n} className="ilp-note" data-testid="domain-uniprot-note">
            {n}
          </p>
        ))}
        {read && read.sites.length > 0 && (
          <div data-testid="domain-uniprot-sites">
            <p className="ilp-note">Sites and variants named in the file. Mark puts one on the map.</p>
            {read.sites.slice(0, 40).map((f) => (
              <div key={`${f.key}-${f.first}-${f.note}`} className="ilp-topology-site">
                <span title={f.note}>{siteLabel(f)}</span>
                <button type="button" className="sc-btn sc-btn-sm" data-testid={`domain-site-${f.first}`} onClick={() => store(addDomainMarker(p, f.first, { label: siteLabel(f) }).params, `Mark at residue ${f.first}`)}>
                  Mark
                </button>
              </div>
            ))}
            {read.sites.length > 40 && <p className="ilp-note">And {read.sites.length - 40} more: use At residue under Marks.</p>}
          </div>
        )}
      </Section>

      {chains.length > 0 && (
        <Section title="From a molecule on this page" testId="drawing-domains-molecule">
          <p className="ilp-note">The residues of a chain, with the groups of its molecule as the domains, in their colors.</p>
          <SelectField value={chosenChain?.id ?? ''} ariaLabel="The chain to make the map of" testId="domain-molecule-chain" options={chains.map((c) => ({ id: c.id, label: c.label }))} onChange={setChain} />
          <div className="ilp-buttons ilp-buttons-1">
            <button type="button" className="sc-btn sc-btn-sm" data-testid="domain-molecule-use" onClick={fromMolecule}>
              Use this chain
            </button>
          </div>
        </Section>
      )}
      {problem && (
        <p className="ilp-note ilp-problem" role="alert" data-testid="domain-problem">
          {problem}
        </p>
      )}
    </>
  );
}
