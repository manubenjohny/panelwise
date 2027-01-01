/**
 * The settings of a domain map on the drawing page: the chain and its size, the domains one by one, marks at
 * residues, and filling it in from a UniProt file or from the groups of a molecule on the same page.
 */
import { useRef, useState } from 'react';
import {
  addDomain,
  addDomainMarker,
  addDomainVariants,
  addVariantClass,
  changeVariantClass,
  domainVariants,
  removeVariantClass,
  changeDomain,
  changeDomainMapEnds,
  changeDomainMarker,
  DOMAIN_MAP_DEFAULTS,
  domainMapFromChain,
  domainMapFromUniProt,
  domainMapWithLook,
  layoutDomainMap,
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
import { DiagramTextFields } from './DiagramTextFields';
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
  /** The text that was clicked on the map, by its key. */
  chosenText?: string | null;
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

export function DomainMapSection({ part, workspace, illustration, store, chosenText = null }: DomainMapSectionProps) {
  const p = part.params;
  const text = chosenText ? layoutDomainMap(p).texts.find((t) => t.key === chosenText) : undefined;
  const fileRef = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState<{ notes: string[]; sites: UniProtFeature[] } | null>(null);
  const [problem, setProblem] = useState('');
  const chains = chainsOf(illustration);
  const [chain, setChain] = useState('');
  const chosenChain = chains.find((c) => c.id === chain) ?? chains[0];
  const names = p.names ?? {};
  const numbers = names.numbers === false ? 'none' : names.numbers === 'ends' ? 'ends' : 'all';
  // variants: typed by the user, each a member of a class with a mark of its own
  const [variantTyped, setVariantTyped] = useState('');
  const [variantClass, setVariantClass] = useState('');
  const [variantProblems, setVariantProblems] = useState<string[]>([]);
  const classes = p.variantClasses ?? [];
  const classId = classes.some((c) => c.id === variantClass) ? variantClass : (classes[0]?.id ?? '');
  const variants = domainVariants(p);
  const markVariants = () => {
    if (!variantTyped.trim() || !classId) return;
    try {
      const made = addDomainVariants(p, variantTyped, classId);
      setVariantProblems(made.problems);
      if (!made.added.length) return;
      store(made.params, made.added.length === 1 ? 'Variant marked' : `${made.added.length} variants marked`);
      setVariantTyped('');
    } catch (err) {
      setVariantProblems([err instanceof Error ? err.message : String(err)]);
    }
  };
  const withNames = (change: NonNullable<DomainMapParams['names']>): DomainMapParams => {
    const next = { ...names, ...change };
    // what is written by default is not stored
    if (next.domains !== false) delete next.domains;
    if (next.ends !== false) delete next.ends;
    if (next.marks !== false) delete next.marks;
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
      {text && (
        <Section title={text.text} testId="drawing-domains-text">
          <DiagramTextFields params={p} textKey={text.key} name={text.text} set={store} testId="domain-text" />
        </Section>
      )}
      <Section title="From UniProt" testId="drawing-domains-uniprot">
        {p.source ? (
          <p className="ilp-note" data-testid="domain-source">
            {[p.source.accession, p.source.entryName, p.source.protein].filter(Boolean).join(' · ')} (file {p.source.fileName}){p.source.edited ? '. Changed by hand since.' : '.'} {p.source.license ? `${p.source.license}.` : ''}
          </p>
        ) : (
          <p className="ilp-note">Start with your protein: get its entry by its accession below, or open it as a file. (Download the entry of the protein from UniProt as Text or JSON.) Its length and its domains are read from it. Panelwise goes online only when you ask it to.</p>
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
      <Section title="Set up by hand" testId="drawing-kind-domains">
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
        <Check checked={names.marks !== false} label="Labels of the marks" testId="domain-mark-names" title="What is written above each mark. Off: the marks alone" onChange={(v) => store(withNames({ marks: v }), v ? 'Labels of the marks shown' : 'Labels of the marks hidden')} />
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
            {classes.length > 0 && (
              <Row label="Class" title="A mark of a class of variants is drawn with the mark and the color of its class">
                <SelectField
                  value={m.variantClass && classes.some((c) => c.id === m.variantClass) ? m.variantClass : ''}
                  ariaLabel="Class of variants of the mark"
                  testId={`domain-mark-${m.id}-class`}
                  options={[{ id: '', label: 'None' }, ...classes.map((c) => ({ id: c.id, label: c.name }))]}
                  onChange={(v) => store(changeDomainMarker(p, m.id, { variantClass: v || undefined }), v ? 'Mark given a class' : 'Mark taken out of its class')}
                />
              </Row>
            )}
            {!(m.variantClass && classes.some((c) => c.id === m.variantClass)) && (
              <>
                <Row label="Mark">
                  <SelectField value={m.mark} ariaLabel="Shape of the mark" testId={`domain-mark-${m.id}-mark`} options={MARKS} onChange={(v) => store(changeDomainMarker(p, m.id, { mark: v }), 'Mark changed')} />
                </Row>
                <Row label="Color">
                  <ColorField value={m.color} hasDefault={false} ariaLabel="Color of the mark" testId={`domain-mark-${m.id}-color`} onCommit={(v) => v && store(changeDomainMarker(p, m.id, { color: v }), 'Mark colored')} />
                </Row>
              </>
            )}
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
        {(p.markers?.length ?? 0) > 0 && (
          <Row label="Labels" title="Automatic: level, and upright where the marks stand too close for that">
            <SelectField
              value={p.markLabels ?? 'auto'}
              ariaLabel="How the labels of the marks are written"
              testId="domain-mark-labels"
              options={[
                { id: 'auto', label: 'Automatic' },
                { id: 'level', label: 'Level' },
                { id: 'upright', label: 'Upright' },
              ]}
              onChange={(v) => {
                const { markLabels: _old, ...rest } = p;
                store(v === 'auto' ? rest : { ...rest, markLabels: v as 'level' | 'upright' }, 'Labels of the marks');
              }}
            />
          </Row>
        )}
      </Section>

      <Section title={`Variants${variants.length ? ` (${variants.length})` : ''}`} testId="drawing-domains-variants">
        <p className="ilp-note">Type a variant, such as V57E, and choose its class. It is marked at that residue with the mark of its class. Variants of one residue share a stem and a label.</p>
        {classes.map((c) => (
          <div key={c.id} className="ilp-variant-class" data-testid={`domain-class-${c.id}`}>
            <TextField value={c.name} ariaLabel="Name of the class" testId={`domain-class-name-${c.id}`} onCommit={(v) => v.trim() && store(changeVariantClass(p, c.id, { name: v.trim() }), 'Class renamed')} />
            <SelectField value={c.mark} ariaLabel="Mark of the class" testId={`domain-class-mark-${c.id}`} options={MARKS} onChange={(v) => store(changeVariantClass(p, c.id, { mark: v }), `Mark of ${c.name} changed`)} />
            <ColorField value={c.color} hasDefault={false} ariaLabel="Color of the class" testId={`domain-class-color-${c.id}`} onCommit={(v) => v && store(changeVariantClass(p, c.id, { color: v }), `Color of ${c.name} changed`)} />
            <button type="button" className="sc-btn sc-btn-sm" title="Takes the class away. Its variants stay on the chain as marks" data-testid={`domain-class-remove-${c.id}`} onClick={() => store(removeVariantClass(p, c.id), `Class ${c.name} removed`)}>
              Remove
            </button>
          </div>
        ))}
        <div className="ilp-buttons">
          <button
            type="button"
            className="sc-btn sc-btn-sm"
            title="A class is a kind of variant with a mark of its own, such as loss of function with a star"
            data-testid="domain-class-add"
            onClick={() => {
              const made = addVariantClass(p);
              store(made.params, 'Class of variants added');
              setVariantClass(made.id);
            }}
          >
            Add class
          </button>
        </div>
        {classes.length > 0 && (
          <>
            <div className="ilp-online-row ilp-variant-add">
              <input
                className="pw-input"
                type="text"
                value={variantTyped}
                placeholder="V57E, or several: A30T, L80P"
                aria-label="Variants to mark"
                data-testid="domain-variant-typed"
                onChange={(e) => setVariantTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') markVariants();
                }}
              />
              <SelectField value={classId} ariaLabel="Class of the variants" testId="domain-variant-class" options={classes.map((c) => ({ id: c.id, label: c.name }))} onChange={setVariantClass} />
              <button type="button" className="sc-btn sc-btn-sm" data-testid="domain-variant-add" disabled={!variantTyped.trim()} onClick={markVariants}>
                Mark
              </button>
            </div>
            {variantProblems.length > 0 && (
              <div className="ilp-note ilp-problem" role="alert" data-testid="domain-variant-problem">
                {variantProblems.map((line) => (
                  <div key={line}>{line}</div>
                ))}
              </div>
            )}
            <Check
              checked={p.variantKey !== false}
              label="Key of the classes under the map"
              testId="domain-variant-key"
              onChange={(v) => {
                const { variantKey: _old, ...rest } = p;
                store(v ? rest : { ...rest, variantKey: false }, v ? 'Key of the classes shown' : 'Key of the classes hidden');
              }}
            />
            {p.variantKey !== false && (
              <Check
                checked={p.variantKey === 'counts'}
                label="With the number of variants of each class"
                testId="domain-variant-counts"
                onChange={(v) => {
                  const { variantKey: _old, ...rest } = p;
                  store(v ? { ...rest, variantKey: 'counts' } : rest, v ? 'Numbers of variants written in the key' : 'Numbers of variants left out of the key');
                }}
              />
            )}
          </>
        )}
      </Section>


      <Section title="All texts of the map" testId="drawing-domains-texts">
        <p className="ilp-note">To change or move one text only, click it on the map, or drag it.</p>
        <DiagramTextFields params={p} textKey={null} name="the texts of the map" set={store} testId="domain-texts" />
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
