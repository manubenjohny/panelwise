/**
 * The settings of a topology diagram on the drawing page: set up with a few numbers or a ready starting point,
 * one piece at a time (a helix, a loop, a tail), markers, and filling it in from a UniProt file.
 */
import { useEffect, useRef, useState } from 'react';
import {
  addTopologyDomain,
  addTopologyElement,
  addTopologyMarker,
  addTopologyResidueMarker,
  addTopologyVariants,
  addVariantClass,
  changeVariantClass,
  removeVariantClass,
  topologyVariants,
  changeTopologyDomain,
  changeTopologyElement,
  changeTopologyLink,
  changeTopologyMarker,
  layoutTopology,
  MEMBRANE_COLOR,
  readUniProt,
  removeTopologyDomain,
  removeTopologyElement,
  removeTopologyMarker,
  TOPOLOGY_DEFAULTS,
  TOPOLOGY_STARTS,
  topologyDomainFrom,
  topologyFromNumbers,
  topologyFromUniProt,
  topologyLinkSize,
  topologyNumbers,
  topologyWithNumbers,
  uniProtSites,
  type TopologyDomain,
  type TopologyHit,
  type TopologyMarker,
  type TopologyParams,
  type TopologyPart,
  type UniProtFeature,
  uniProtRequest,
} from '@sigcurve/stat-core';
import { DiagramTextFields } from './DiagramTextFields';
import { LipidFields, usualLipids } from './LipidFields';
import { OnlineFetch } from './OnlineFetch';
import { Check, Choice, ColorField, NumField, Row, Section, SelectField, TextField } from './fields';

/** A piece of a diagram that is chosen. `text`: a text that belongs to no piece (N, Outside), by its key. */
export type TopologyChoice = Pick<TopologyHit, 'id' | 'share'> & { kind: TopologyHit['kind'] | 'text' };

export interface TopologySectionProps {
  part: TopologyPart;
  /** Stores new settings as one step that can be undone. `fresh`: the whole diagram was replaced (a ready one, or one read from a file). */
  set: (params: TopologyParams, summary: string, fresh?: boolean) => void;
  /** The piece that is chosen, on the diagram or in the row of pieces. */
  chosen: TopologyChoice | null;
  onChoose: (piece: TopologyChoice | null) => void;
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000;
export const UNIPROT_FILE_ACCEPT = '.txt,.json,.dat,text/plain,application/json';
const MARKS: ReadonlyArray<{ id: TopologyMarker['mark']; label: string }> = [
  { id: 'dot', label: 'Dot' },
  { id: 'ring', label: 'Ring' },
  { id: 'star', label: 'Star' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'square', label: 'Square' },
  { id: 'diamond', label: 'Diamond' },
];

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
/** The pieces of a diagram by repeat, in the order of the chain: one row of buttons for each. */
function repeatsOf(p: TopologyParams): { repeat: number; elements: TopologyParams['elements'] }[] {
  const groups: { repeat: number; elements: TopologyParams['elements'] }[] = [];
  for (const e of p.elements) {
    const repeat = e.repeat ?? 1;
    const last = groups[groups.length - 1];
    if (last && last.repeat === repeat) last.elements.push(e);
    else groups.push({ repeat, elements: [e] });
  }
  return groups;
}

/** A short label for a site of an entry: "R250Q" for a variant, else its first words and the residue. */
export function siteLabel(f: UniProtFeature): string {
  const variant = /^([A-Z])\s*->\s*([A-Z])\b/.exec(f.note);
  if (variant && f.first === f.last) return `${variant[1]}${f.first}${variant[2]}`;
  const words = f.note.split(/[;(]/)[0]!.trim().slice(0, 22);
  return words ? `${words} ${f.first}` : String(f.first);
}

/** The section in the side panel: it keeps the chosen piece itself, and stores a change as one step. */
export function TopologyFields({ part, store }: { part: TopologyPart; store: (params: TopologyParams, summary: string, fresh?: boolean) => void }) {
  const [chosen, setChosen] = useState<TopologyChoice | null>(null);
  return <TopologySection part={part} set={store} chosen={chosen} onChoose={setChosen} />;
}

export function TopologySection({ part, set, chosen, onChoose }: TopologySectionProps) {
  const p = part.params;
  const layout = layoutTopology(p);
  const numbers = topologyNumbers(p);
  const fileRef = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState<{ notes: string[]; sites: UniProtFeature[] } | null>(null);
  const [problem, setProblem] = useState('');
  const [variantTyped, setVariantTyped] = useState('');
  const [variantClass, setVariantClass] = useState('');
  const [variantProblems, setVariantProblems] = useState<string[]>([]);
  const names = p.names ?? {};
  const setNames = (change: Partial<NonNullable<TopologyParams['names']>>, summary: string) => {
    const next = Object.fromEntries(Object.entries({ ...names, ...change }).filter(([, v]) => v !== undefined && v !== true));
    const { names: _old, ...rest } = p;
    set(Object.keys(next).length ? { ...rest, names: next } : rest, summary);
  };
  const helixName = (id: string): string => layout.helices.find((h) => h.id === id)?.name || 'helix';
  const nameOf = (c: TopologyChoice): string => {
    if (c.kind === 'helix') return `helix ${helixName(c.id)}`;
    if (c.kind === 'pore') return 'the pore loop';
    if (c.kind === 'marker') return p.markers?.find((m) => m.id === c.id)?.label || 'the marker';
    if (c.kind === 'domain') return p.domains?.find((d) => d.id === c.id)?.name || 'the domain';
    if (c.kind === 'text') return layout.texts.find((t) => t.key === c.id)?.text ?? 'the text';
    if (c.id === 'n') return 'the N tail';
    if (c.id === p.elements[p.elements.length - 1]?.id) return 'the C tail';
    const e = p.elements.find((x) => x.id === c.id);
    return `the loop after ${e?.kind === 'pore' ? 'the pore loop' : helixName(c.id)}`;
  };
  /** The text that belongs to what is chosen. */
  const textOf = (c: TopologyChoice): string | null => {
    const key = c.kind === 'text' ? c.id : `${c.kind}:${c.id}`;
    return layout.texts.some((t) => t.key === key) ? key : null;
  };
  const is = (kind: TopologyChoice['kind'], id: string): boolean => chosen?.kind === kind && chosen.id === id;
  const pieceButton = (kind: TopologyChoice['kind'], id: string, label: string, title: string) => (
    <button key={`${kind}-${id}`} type="button" className={`ilp-topology-piece${kind === 'link' ? ' is-link' : ''}${is(kind, id) ? ' is-on' : ''}`} aria-pressed={is(kind, id)} title={title} data-testid={`topology-piece-${kind}-${id}`} onClick={() => onChoose(is(kind, id) ? null : { kind, id, share: kind === 'helix' ? 0.25 : 0.5 })}>
      {label}
    </button>
  );

  const openFile = async (file: File) => {
    setProblem('');
    try {
      const entry = readUniProt(await file.text());
      const made = topologyFromUniProt(entry, file.name);
      // the look that was chosen stays: the membrane, the colors, which way up
      const { membrane: _usual, ...fresh } = made.params;
      const membrane = p.membrane;
      set({ ...fresh, ...(membrane ? { membrane } : {}), ...(p.outsideDown ? { outsideDown: true } : {}), ...(p.color ? { color: p.color } : {}), ...(p.loopColor ? { loopColor: p.loopColor } : {}), ...(p.textLook ? { textLook: p.textLook } : {}) }, `Topology read from ${entry.entryName || entry.accession}`, true);
      setRead({ notes: made.notes, sites: uniProtSites(entry) });
      onChoose(null);
    } catch (e) {
      setRead(null);
      setProblem(e instanceof Error ? e.message : 'This file could not be read.');
    }
  };

  const element = chosen && (chosen.kind === 'helix' || chosen.kind === 'pore') ? p.elements.find((e) => e.id === chosen.id) : undefined;
  const link = chosen?.kind === 'link' ? (chosen.id === 'n' ? (p.nTail ?? {}) : p.elements.find((e) => e.id === chosen.id) ? (p.elements.find((e) => e.id === chosen.id)!.after ?? {}) : undefined) : undefined;
  const domain = chosen?.kind === 'domain' ? p.domains?.find((d) => d.id === chosen.id) : undefined;
  const textKey = chosen ? textOf(chosen) : null;
  const thing = chosen && (element || link || domain || textKey) ? chosen : null;
  // what was chosen on the diagram is brought into view
  const top = useRef<HTMLDivElement>(null);
  const chosenKey = chosen ? `${chosen.kind}:${chosen.id}` : '';
  useEffect(() => {
    if (chosenKey) top.current?.scrollIntoView?.({ block: 'nearest' });
  }, [chosenKey]);
  const chains = layout.links.map((l) => ({ id: l.id, label: nameOf({ kind: 'link', id: l.id, share: 0.5 }).replace(/^the /, '').replace(/^\w/, (x) => x.toUpperCase()) }));
  const setDomain = (d: TopologyDomain, change: Partial<Omit<TopologyDomain, 'id'>>, summary: string) => set(changeTopologyDomain(p, d.id, change), summary);
  const addDomain = (given: Parameters<typeof addTopologyDomain>[1]) => {
    const made = addTopologyDomain(p, given);
    set(made.params, `Domain ${made.params.domains!.find((d) => d.id === made.id)?.name ?? ''} added`);
    onChoose({ kind: 'domain', id: made.id, share: 0.5 });
  };
  const candidates = p.source?.domains ?? [];
  const drawnOf = (c: (typeof candidates)[number]) => p.domains?.find((d) => d.from === c.from && d.to === c.to);
  const marker = chosen?.kind === 'marker' ? p.markers?.find((m) => m.id === chosen.id) : undefined;
  const knowsResidues = p.elements.some((e) => e.residues);
  const variants = topologyVariants(p);
  const classId = p.variantClasses?.some((c) => c.id === variantClass) ? variantClass : (p.variantClasses?.[0]?.id ?? '');
  const markVariants = () => {
    if (!variantTyped.trim()) return;
    try {
      const got = addTopologyVariants(p, variantTyped, classId);
      const cls = p.variantClasses?.find((c) => c.id === classId)?.name ?? '';
      if (got.added.length) set(got.params, got.added.length === 1 ? `Variant marked as ${cls}` : `${got.added.length} variants marked as ${cls}`);
      setVariantProblems(got.problems);
      if (!got.problems.length) setVariantTyped('');
    } catch (err) {
      setVariantProblems([err instanceof Error ? err.message : String(err)]);
    }
  };
  const start = (id: string) => {
    const preset = TOPOLOGY_STARTS.find((s) => s.id === id);
    if (!preset) return;
    const { membrane: _usual, ...fresh } = topologyFromNumbers(preset.numbers);
    set({ ...fresh, ...(p.membrane ? { membrane: p.membrane } : {}), ...(p.outsideDown ? { outsideDown: true } : {}) }, `Topology set to ${preset.name.toLowerCase()}`, true);
    setRead(null);
    onChoose(null);
  };

  const shapeOf = (d: TopologyDomain): { w: string; h: string } | null => {
    const box = layout.domains.find((x) => x.id === d.id)?.box;
    return box ? { w: (box.x1 - box.x0).toFixed(3), h: (box.y1 - box.y0).toFixed(3) } : null;
  };
  const setMembrane = (change: Partial<NonNullable<TopologyParams['membrane']>>, summary: string) => {
    const next = Object.fromEntries(Object.entries({ ...(p.membrane ?? TOPOLOGY_DEFAULTS.membrane), ...change }).filter(([, v]) => v !== undefined)) as NonNullable<TopologyParams['membrane']>;
    set({ ...p, membrane: next }, summary);
  };
  const plain = (v: string | undefined): string | undefined => (v === 'none' ? undefined : v);

  return (
    <>
      {thing && (
        <div ref={top}>
          <Section title={nameOf(thing).replace(/^(the )?(\w)/, (_, _the, first: string) => first.toUpperCase())} testId="drawing-topology-chosen">
          {element && chosen && (
            <div data-testid="topology-piece-fields">
              <Row label="Name" title="Empty: numbered like the others">
                <TextField value={element.name ?? ''} placeholder={element.kind === 'helix' ? helixName(element.id) : ''} ariaLabel="Name of the piece" testId="topology-piece-name" onCommit={(v) => set(changeTopologyElement(p, element.id, { name: v.trim() || undefined }), `Named ${nameOf(chosen)}`)} />
              </Row>
              <Row label="Color">
                <ColorField value={element.color} fallback={element.kind === 'helix' ? layout.helices.find((h) => h.id === element.id)?.color : layout.pores.find((x) => x.id === element.id)?.color} ariaLabel="Color of the piece" testId="topology-piece-color" onCommit={(v) => set(changeTopologyElement(p, element.id, { color: v }), `Colored ${nameOf(chosen)}`)} />
              </Row>
              {element.kind === 'helix' && (
                <Row label="Charges">
                  <SelectField
                    value={element.marks ?? 'none'}
                    ariaLabel="Charges drawn on the helix"
                    testId="topology-piece-marks"
                    options={[
                      { id: 'none', label: 'None' },
                      { id: 'plus', label: 'Plus' },
                      { id: 'minus', label: 'Minus' },
                    ]}
                    onChange={(v) => set(changeTopologyElement(p, element.id, { marks: v === 'none' ? undefined : v }), `Charges on ${nameOf(chosen)}`)}
                  />
                </Row>
              )}
            </div>
          )}
          {link && chosen && (
            <div data-testid="topology-link-fields">
              <Row label="Length" title="How far it reaches from the membrane. Empty: the usual length for its place.">
                <NumField
                  value={link.sizeMm}
                  placeholder={String(topologyLinkSize(p, chosen.id))}
                  min={0.5}
                  max={80}
                  unit="mm"
                  ariaLabel="Length of the loop or tail, mm"
                  testId="topology-link-size"
                  onCommit={(v) => set(changeTopologyLink(p, chosen.id, { sizeMm: round3(v) }), `Resized ${nameOf(chosen)}`)}
                  onClear={() => set(changeTopologyLink(p, chosen.id, { sizeMm: undefined }), `${nameOf(chosen)} back to its usual length`)}
                />
              </Row>
              <Row label="Name">
                <TextField value={link.name ?? ''} ariaLabel="Name written at the loop or tail" testId="topology-link-name" onCommit={(v) => set(changeTopologyLink(p, chosen.id, { name: v.trim() || undefined }), `Named ${nameOf(chosen)}`)} />
              </Row>
              <Row label="Color">
                <ColorField value={link.color} fallback={layout.links.find((l) => l.id === chosen.id)?.color} ariaLabel="Color of the loop or tail" testId="topology-link-color" onCommit={(v) => set(changeTopologyLink(p, chosen.id, { color: v }), `Colored ${nameOf(chosen)}`)} />
              </Row>
            </div>
          )}
          {chosen && (element || link) && (
            <div className="ilp-buttons">
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="topology-marker-add"
                title="A mark at this place of the chain, for a mutation or a site"
                onClick={() => {
                  const made = addTopologyMarker(p, chosen as TopologyHit);
                  set(made.params, `Marker on ${nameOf(chosen)}`);
                  onChoose({ kind: 'marker', id: made.id, share: 0 });
                }}
              >
                Add marker
              </button>
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="topology-add-helix"
                onClick={() => {
                  const made = addTopologyElement(p, chosen.id, 'helix');
                  set(made.params, `Helix added after ${nameOf(chosen)}`);
                  onChoose({ kind: 'helix', id: made.id, share: 0.5 });
                }}
              >
                Helix after
              </button>
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="topology-add-pore"
                onClick={() => {
                  const made = addTopologyElement(p, chosen.id, 'pore');
                  set(made.params, `Pore loop added after ${nameOf(chosen)}`);
                  onChoose({ kind: 'pore', id: made.id, share: 0.5 });
                }}
              >
                Pore loop after
              </button>
              {element && (
                <button
                  type="button"
                  className="sc-btn sc-btn-sm"
                  data-testid="topology-remove-piece"
                  disabled={p.elements.length < 2}
                  onClick={() => {
                    set(removeTopologyElement(p, element.id), `Took away ${nameOf(chosen)}`);
                    onChoose(null);
                  }}
                >
                  Remove
                </button>
              )}
            </div>
          )}

          {domain && (
            <div data-testid="topology-domain-fields">
              <Row label="Name">
                <TextField value={domain.name ?? ''} placeholder="no name" ariaLabel="Name of the domain" testId="topology-domain-name" onCommit={(v) => setDomain(domain, { name: v.trim() || undefined }, 'Domain named')} />
              </Row>
              <Row label="Color">
                <ColorField value={domain.color} hasDefault={false} ariaLabel="Color of the domain" testId="topology-domain-color" onCommit={(v) => v && v !== 'none' && setDomain(domain, { color: v }, `Colored ${nameOf(chosen!)}`)} />
              </Row>
              <Row label="Drawn as" title="A stretch: the chain itself, thick and in the color of the domain. A domain that reaches over helices colors those helices and the loops between them">
                <SelectField
                  value={domain.shape ?? 'oval'}
                  ariaLabel="How the domain is drawn"
                  testId="topology-domain-shape"
                  options={[
                    { id: 'oval', label: 'Oval' },
                    { id: 'box', label: 'Box' },
                    { id: 'stretch', label: 'Stretch of the chain' },
                  ]}
                  onChange={(v) => setDomain(domain, { shape: v === 'oval' ? undefined : v }, 'Shape of the domain changed')}
                />
              </Row>
              {knowsResidues ? (
                <Row label="Residues" title="Its first and its last residue: they say where it is on the chain">
                  <span className="ilp-pair">
                    <NumField value={domain.from} placeholder="first" decimals={0} tidy min={1} max={p.source?.length} ariaLabel="First residue of the domain" testId="topology-domain-from" onCommit={(v) => setDomain(domain, { from: Math.round(v), to: Math.max(Math.round(v), domain.to ?? Math.round(v)) }, 'Domain moved')} onClear={() => setDomain(domain, { from: undefined, to: undefined }, 'Domain placed by hand')} />
                    <NumField value={domain.to} placeholder="last" decimals={0} tidy min={1} max={p.source?.length} ariaLabel="Last residue of the domain" testId="topology-domain-to" onCommit={(v) => setDomain(domain, { to: Math.round(v), from: Math.min(Math.round(v), domain.from ?? Math.round(v)) }, 'Domain moved')} onClear={() => setDomain(domain, { from: undefined, to: undefined }, 'Domain placed by hand')} />
                  </span>
                </Row>
              ) : null}
              {(!knowsResidues || domain.from === undefined) && (
                <>
                  <Row label="It is on">
                    <SelectField value={domain.at ?? p.elements[p.elements.length - 1]!.id} ariaLabel="The loop or tail the domain is on" testId="topology-domain-at" options={chains} onChange={(v) => setDomain(domain, { at: v, link: true, offsetMm: undefined }, 'Domain moved')} />
                  </Row>
                  <Row label="Along" title="How far along the loop or tail it sits">
                    <NumField value={Math.round((domain.share ?? 0.5) * 100)} decimals={0} tidy min={0} max={100} unit="%" ariaLabel="How far along the loop or tail, percent" testId="topology-domain-share" onCommit={(v) => setDomain(domain, { share: round3(v / 100) }, 'Domain moved')} />
                  </Row>
                </>
              )}
              {(domain.shape !== 'stretch' || domain.from === undefined) && (
                <Row label={domain.shape === 'stretch' ? 'Length' : 'Width'} title="Empty: by its residues and its name">
                  <NumField value={domain.widthMm} placeholder={shapeOf(domain)?.w ?? '4.000'} min={1} max={80} unit="mm" ariaLabel={domain.shape === 'stretch' ? 'Length of the domain, mm' : 'Width of the domain, mm'} testId="topology-domain-width" onCommit={(widthMm) => setDomain(domain, { widthMm: round3(widthMm) }, 'Domain resized')} onClear={() => setDomain(domain, { widthMm: undefined }, 'Domain back to its usual size')} />
                </Row>
              )}
              {domain.shape !== 'stretch' && (
                <Row label="Height" title="Empty: by its residues">
                  <NumField value={domain.heightMm} placeholder={shapeOf(domain)?.h} min={1} max={80} unit="mm" ariaLabel="Height of the domain, mm" testId="topology-domain-height" onCommit={(heightMm) => setDomain(domain, { heightMm: round3(heightMm) }, 'Domain resized')} onClear={() => setDomain(domain, { heightMm: undefined }, 'Domain back to its usual size')} />
                </Row>
              )}
              <div className="ilp-buttons">
                {domain.offsetMm && (
                  <button type="button" className="sc-btn sc-btn-sm" data-testid="topology-domain-home" onClick={() => setDomain(domain, { offsetMm: undefined }, 'Domain back at its usual place')}>
                    Back to its place
                  </button>
                )}
                <button
                  type="button"
                  className="sc-btn sc-btn-sm"
                  data-testid="topology-domain-remove"
                  onClick={() => {
                    set(removeTopologyDomain(p, domain.id), `Domain ${domain.name ?? ''} taken away`);
                    onChoose(null);
                  }}
                >
                  Remove domain
                </button>
              </div>
            </div>
          )}

          {(element || link) && (
            <div className="ilp-buttons ilp-buttons-1">
              <button type="button" className="sc-btn sc-btn-sm" data-testid="topology-domain-add-here" title="A domain outside the membrane on this loop or tail" disabled={!link} onClick={() => addDomain({ at: thing.id, link: true, share: 0.5 })}>
                Add a domain here
              </button>
            </div>
          )}
          {textKey && (
            <>
              <h4 className="ilp-subtitle">Its text</h4>
              <DiagramTextFields params={p} textKey={textKey} name={nameOf(thing)} set={set} testId="topology-text" />
            </>
          )}
          </Section>
        </div>
      )}
      <Section title="From UniProt" testId="drawing-topology-uniprot">
        {p.source ? (
          <p className="ilp-note" data-testid="topology-source">
            {[p.source.accession, p.source.entryName, p.source.protein].filter(Boolean).join(' · ')} (file {p.source.fileName}){p.source.edited ? '. Pieces were added or taken away by hand since.' : '.'} {p.source.license ? `${p.source.license}.` : 'The file carries no license line: see the terms of UniProt before publishing.'}
          </p>
        ) : (
          <p className="ilp-note">Start with your protein: get its entry by its accession below, or open it as a file. (Download the entry of the protein from UniProt as Text or JSON.) The helices, the sides and the loop lengths are read from it. Panelwise goes online only when you ask it to.</p>
        )}
        <div className="ilp-buttons">
          <button type="button" className="sc-btn sc-btn-sm" data-testid="topology-uniprot-open" onClick={() => fileRef.current?.click()}>
            {p.source ? 'Open another file…' : 'Open a UniProt file…'}
          </button>
        </div>
        <OnlineFetch
          source="uniprot"
          label="accession"
          placeholder="UniProt accession"
          action="Get from UniProt"
          testId="topology-uniprot-online"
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
          data-testid="topology-uniprot-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void openFile(f);
          }}
        />
        {problem && (
          <p className="ilp-note ilp-problem" role="alert" data-testid="topology-uniprot-problem">
            {problem}
          </p>
        )}
        {read?.notes.map((n) => (
          <p key={n} className="ilp-note" data-testid="topology-uniprot-note">
            {n}
          </p>
        ))}
        {read && read.sites.length > 0 && (
          <div data-testid="topology-uniprot-sites">
            <p className="ilp-note">Sites and variants named in the file. Mark puts one on the diagram.</p>
            {read.sites.slice(0, 40).map((f) => (
              <div key={`${f.key}-${f.first}-${f.note}`} className="ilp-topology-site">
                <span title={f.note}>{siteLabel(f)}</span>
                <button
                  type="button"
                  className="sc-btn sc-btn-sm"
                  data-testid={`topology-site-${f.first}`}
                  onClick={() => {
                    const made = addTopologyResidueMarker(p, f.first, { label: siteLabel(f) });
                    if (made) set(made.params, `Marker at residue ${f.first}`);
                  }}
                >
                  Mark
                </button>
              </div>
            ))}
            {read.sites.length > 40 && <p className="ilp-note">And {read.sites.length - 40} more: use At residue under Markers.</p>}
          </div>
        )}
      </Section>
      <Section title="Set up by hand" testId="drawing-kind-topology">
        <Row label="Repeats" title="Repeats or subunits, drawn side by side">
          <NumField value={numbers.repeats} decimals={0} tidy min={1} max={12} ariaLabel="Repeats or subunits" testId="topology-repeats" onCommit={(v) => set(topologyWithNumbers(p, { repeats: v }), `Topology with ${Math.round(v)} repeat${Math.round(v) === 1 ? '' : 's'}`)} />
        </Row>
        <Row label="Helices in each">
          <NumField value={numbers.helices} decimals={0} tidy min={1} max={24} ariaLabel="Helices in each repeat" testId="topology-helices" onCommit={(v) => set(topologyWithNumbers(p, { helices: v, poreAfter: Math.min(numbers.poreAfter, Math.round(v) - 1), chargedHelix: numbers.chargedHelix > v ? 0 : numbers.chargedHelix }), `Topology with ${Math.round(v)} helices in each repeat`)} />
        </Row>
        <Row label="Pore loop after" title="The helix after which a loop dips into the membrane and comes back. 0: none.">
          <NumField value={numbers.poreAfter} decimals={0} tidy min={0} max={Math.max(0, numbers.helices - 1)} ariaLabel="Pore loop after helix number, 0 for none" testId="topology-pore" onCommit={(v) => set(topologyWithNumbers(p, { poreAfter: v }), v ? `Pore loop after helix ${Math.round(v)}` : 'Pore loop taken away')} />
        </Row>
        <Row label="Charges on" title="The helix that carries charges, as S4 of a voltage sensor. 0: none.">
          <NumField value={numbers.chargedHelix} decimals={0} tidy min={0} max={numbers.helices} ariaLabel="Charges on helix number, 0 for none" testId="topology-charged" onCommit={(v) => set(topologyWithNumbers(p, { chargedHelix: v }), v ? `Charges on helix ${Math.round(v)}` : 'Charges taken away')} />
        </Row>
        <Row label="Begins">
          <Choice
            value={p.start}
            ariaLabel="The side the chain begins on"
            testId="topology-begins"
            options={[
              { id: 'inside', label: 'Inside' },
              { id: 'outside', label: 'Outside' },
            ]}
            onChange={(v) => set({ ...p, start: v }, `The chain begins ${v}`)}
          />
        </Row>
        <Check
          checked={p.outsideDown === true}
          label="Outside below"
          testId="topology-outside-down"
          onChange={(v) => {
            const { outsideDown: _old, ...rest } = p;
            set(v ? { ...rest, outsideDown: true } : rest, v ? 'Outside drawn below' : 'Outside drawn above');
          }}
        />
        <Row label="Example" title="A ready example to begin from, such as a channel of six helices. It replaces the pieces of this diagram; the membrane stays.">
          <SelectField value="" ariaLabel="Begin from a ready example" testId="topology-start" options={[{ id: '', label: 'Choose…' }, ...TOPOLOGY_STARTS.map((s) => ({ id: s.id, label: s.name }))]} onChange={start} />
        </Row>
      </Section>

      <Section title="Pieces" testId="drawing-topology-pieces">
        <p className="ilp-note">Choose a piece here, or click it on the diagram, to color, name or resize it. Any text can be dragged to another place; so can a domain.</p>
        <div role="group" aria-label="The pieces of the chain, from N to C">
          {repeatsOf(p).map((group, g, groups) => (
            <div key={group.repeat} className="ilp-topology-strip">
              {groups.length > 1 && <span className="ilp-topology-repeat">{ROMAN[group.repeat - 1] ?? group.repeat}</span>}
              {g === 0 && pieceButton('link', 'n', 'N', 'The N tail')}
              {group.elements.flatMap((e) => {
                const last = e.id === p.elements[p.elements.length - 1]!.id;
                const name = e.kind === 'helix' ? helixName(e.id) : 'P';
                return [pieceButton(e.kind, e.id, name, e.kind === 'helix' ? `Helix ${name}` : 'Pore loop'), pieceButton('link', e.id, last ? 'C' : '·', last ? 'The C tail' : `The loop after ${e.kind === 'helix' ? name : 'the pore loop'}`)];
              })}
            </div>
          ))}
        </div>
      </Section>

      <Section title={`Domains${p.domains?.length ? ` (${p.domains.length})` : ''}`} testId="drawing-topology-domains">
        <p className="ilp-note">Domains outside the membrane, on a loop or a tail. Drag one on the diagram to move it: the chain goes along.</p>
        {candidates.length > 0 ? (
          <div data-testid="topology-domain-candidates">
            <p className="ilp-note">In the UniProt entry. Tick what the diagram should show.</p>
            {candidates.map((c) => {
              const drawn = drawnOf(c);
              return (
                <Check
                  key={`${c.from}-${c.to}-${c.name}`}
                  checked={drawn !== undefined}
                  label={`${c.name} (${c.from} to ${c.to})`}
                  title={c.kind}
                  testId={`topology-candidate-${c.from}-${c.to}`}
                  onChange={(v) => {
                    if (v) addDomain(topologyDomainFrom(c));
                    else if (drawn) {
                      set(removeTopologyDomain(p, drawn.id), `Domain ${c.name} taken away`);
                      if (chosen?.kind === 'domain' && chosen.id === drawn.id) onChoose(null);
                    }
                  }}
                />
              );
            })}
            {candidates.length > 1 && (
              <div className="ilp-buttons">
                <button type="button" className="sc-btn sc-btn-sm" data-testid="topology-candidates-all" disabled={candidates.every(drawnOf)} onClick={() => set(candidates.filter((c) => !drawnOf(c)).reduce((q, c) => addTopologyDomain(q, topologyDomainFrom(c)).params, p), 'All domains of the entry drawn')}>
                  Show all
                </button>
                <button
                  type="button"
                  className="sc-btn sc-btn-sm"
                  data-testid="topology-candidates-none"
                  disabled={!candidates.some(drawnOf)}
                  onClick={() => {
                    set(candidates.reduce((q, c) => (drawnOf(c) ? removeTopologyDomain(q, drawnOf(c)!.id) : q), p), 'Domains of the entry taken away');
                    if (chosen?.kind === 'domain') onChoose(null);
                  }}
                >
                  Show none
                </button>
              </div>
            )}
          </div>
        ) : p.source ? (
          <p className="ilp-note">{p.source.domains ? 'The entry names no domains.' : 'To list the domains of the entry here, get it from UniProt again, or open its file again.'} You can add your own.</p>
        ) : null}
        {(p.domains?.length ?? 0) > 0 && (
          <div className="ilp-topology-strip" role="group" aria-label="The domains on the diagram">
            {p.domains!.map((d) => (
              <button key={d.id} type="button" className={`ilp-topology-piece${is('domain', d.id) ? ' is-on' : ''}`} aria-pressed={is('domain', d.id)} data-testid={`topology-domain-${d.id}`} onClick={() => onChoose(is('domain', d.id) ? null : { kind: 'domain', id: d.id, share: 0.5 })}>
                <span className="ilp-dot" style={{ background: d.color }} aria-hidden="true" />
                {d.name ?? 'Domain'}
              </button>
            ))}
          </div>
        )}
        <div className="ilp-buttons ilp-buttons-1">
          <button type="button" className="sc-btn sc-btn-sm" data-testid="topology-domain-add" title="A domain of your own, on the loop or tail that is chosen, or else on the C tail. Its name, place, size and color can then be changed" onClick={() => addDomain(chosen?.kind === 'link' ? { at: chosen.id, link: true, share: 0.5 } : { at: p.elements[p.elements.length - 1]!.id, link: true, share: 0.5 })}>
            Add your own domain
          </button>
        </div>
      </Section>

      <Section title={`Markers${p.markers?.length ? ` (${p.markers.length})` : ''}`} testId="drawing-topology-markers">
        {!p.markers?.length && <p className="ilp-note">Choose a piece, then Add marker: a mark for a mutation or a site, with a label.</p>}
        {(p.markers ?? []).map((m) => (
          <div key={m.id} className={`ilp-topology-marker${marker?.id === m.id ? ' is-on' : ''}`} data-testid={`topology-marker-${m.id}`}>
            <Row label="Label">
              <TextField value={m.label ?? ''} ariaLabel="Label of the marker" testId={`topology-marker-label-${m.id}`} focus={marker?.id === m.id ? 1 : undefined} onCommit={(v) => set(changeTopologyMarker(p, m.id, { label: v.trim() || undefined }), 'Marker labeled')} />
            </Row>
            {p.variantClasses?.length ? (
              <Row label="Class" title="A variant takes the mark and the color of its class">
                <SelectField
                  value={m.variantClass ?? ''}
                  ariaLabel="Class of the variant"
                  testId={`topology-marker-class-${m.id}`}
                  options={[{ id: '', label: 'None: its own mark' }, ...p.variantClasses.map((c) => ({ id: c.id, label: c.name }))]}
                  onChange={(v) => {
                    const cls = p.variantClasses!.find((c) => c.id === v);
                    set(changeTopologyMarker(p, m.id, cls ? { variantClass: cls.id, mark: cls.mark, color: cls.color } : { variantClass: undefined }), cls ? `Marker put in the class ${cls.name}` : 'Marker taken out of its class');
                  }}
                />
              </Row>
            ) : null}
            {!m.variantClass && (
              <>
                <Row label="Mark">
                  <SelectField value={m.mark} ariaLabel="Shape of the marker" testId={`topology-marker-mark-${m.id}`} options={MARKS} onChange={(v) => set(changeTopologyMarker(p, m.id, { mark: v }), 'Marker changed')} />
                </Row>
                <Row label="Color">
                  <ColorField value={m.color} hasDefault={false} ariaLabel="Color of the marker" testId={`topology-marker-color-${m.id}`} onCommit={(v) => v && set(changeTopologyMarker(p, m.id, { color: v }), 'Marker colored')} />
                </Row>
              </>
            )}
            <Row label="Along" title="How far along its piece the marker sits">
              <NumField value={Math.round(m.share * 100)} decimals={0} tidy min={0} max={100} unit="%" ariaLabel="How far along its piece, percent" testId={`topology-marker-share-${m.id}`} onCommit={(v) => set(changeTopologyMarker(p, m.id, { share: round3(v / 100) }), 'Marker moved')} />
            </Row>
            <Row label="Label at">
              <SelectField
                value={m.labelAt ?? 'auto'}
                ariaLabel="Where the label of the marker is written"
                testId={`topology-marker-side-${m.id}`}
                options={[
                  { id: 'auto', label: 'Automatic' },
                  { id: 'above', label: 'Above' },
                  { id: 'below', label: 'Below' },
                  { id: 'right', label: 'Right' },
                  { id: 'left', label: 'Left' },
                ]}
                onChange={(v) => set(changeTopologyMarker(p, m.id, { labelAt: v === 'auto' ? undefined : v }), 'Marker label moved')}
              />
            </Row>
            <div className="ilp-buttons">
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid={`topology-marker-remove-${m.id}`}
                onClick={() => {
                  set(removeTopologyMarker(p, m.id), 'Marker taken away');
                  if (marker?.id === m.id) onChoose(null);
                }}
              >
                Remove marker
              </button>
            </div>
          </div>
        ))}
        {knowsResidues && (
          <Row label="At residue" title="Puts a marker at this residue of the chain">
            <NumField
              value={undefined}
              decimals={0}
              tidy
              min={1}
              placeholder="number"
              ariaLabel="Residue number for a new marker"
              testId="topology-marker-residue"
              onCommit={(v) => {
                const made = addTopologyResidueMarker(p, Math.round(v), { label: String(Math.round(v)) });
                if (made) set(made.params, `Marker at residue ${Math.round(v)}`);
              }}
            />
          </Row>
        )}
      </Section>

      <Section title={`Variants${variants.length ? ` (${variants.length})` : ''}`} testId="drawing-topology-variants">
        {!knowsResidues ? (
          <p className="ilp-note" data-testid="topology-variant-needs-residues">
            A variant is placed by its residue number, which this diagram does not know. Read the diagram from a UniProt entry (below); then a variant you type, such as V57E, is marked at its residue.
          </p>
        ) : (
          <>
            <p className="ilp-note">Type a variant, such as V57E, and choose its class. It is marked at that residue with the mark of its class.</p>
            {(p.variantClasses ?? []).map((c) => (
              <div key={c.id} className="ilp-variant-class" data-testid={`topology-class-${c.id}`}>
                <TextField value={c.name} ariaLabel="Name of the class" testId={`topology-class-name-${c.id}`} onCommit={(v) => v.trim() && set(changeVariantClass(p, c.id, { name: v.trim() }), 'Class renamed')} />
                <SelectField value={c.mark} ariaLabel="Mark of the class" testId={`topology-class-mark-${c.id}`} options={MARKS} onChange={(v) => set(changeVariantClass(p, c.id, { mark: v }), `Mark of ${c.name} changed`)} />
                <ColorField value={c.color} hasDefault={false} ariaLabel="Color of the class" testId={`topology-class-color-${c.id}`} onCommit={(v) => v && set(changeVariantClass(p, c.id, { color: v }), `Color of ${c.name} changed`)} />
                <button type="button" className="sc-btn sc-btn-sm" title="Takes the class away. Its variants stay on the chain as markers" data-testid={`topology-class-remove-${c.id}`} onClick={() => set(removeVariantClass(p, c.id), `Class ${c.name} removed`)}>
                  Remove
                </button>
              </div>
            ))}
            <div className="ilp-buttons">
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                title="A class is a kind of variant with a mark of its own, such as loss of function with a star"
                data-testid="topology-class-add"
                onClick={() => {
                  const made = addVariantClass(p);
                  set(made.params, 'Class of variants added');
                  setVariantClass(made.id);
                }}
              >
                Add class
              </button>
            </div>
            {p.variantClasses?.length ? (
              <>
                <div className="ilp-online-row ilp-variant-add">
                  <input
                    className="pw-input"
                    type="text"
                    value={variantTyped}
                    placeholder="V57E, or several: A30T, L80P"
                    aria-label="Variants to mark"
                    data-testid="topology-variant-typed"
                    onChange={(e) => setVariantTyped(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') markVariants();
                    }}
                  />
                  <SelectField value={classId} ariaLabel="Class of the variants" testId="topology-variant-class" options={p.variantClasses.map((c) => ({ id: c.id, label: c.name }))} onChange={setVariantClass} />
                  <button type="button" className="sc-btn sc-btn-sm" data-testid="topology-variant-add" disabled={!variantTyped.trim()} onClick={markVariants}>
                    Mark
                  </button>
                </div>
                {variantProblems.length > 0 && (
                  <div className="ilp-note ilp-problem" role="alert" data-testid="topology-variant-problem">
                    {variantProblems.map((line) => (
                      <div key={line}>{line}</div>
                    ))}
                  </div>
                )}
                <Check
                  checked={p.variantKey !== false}
                  label="Key of the classes under the diagram"
                  testId="topology-variant-key"
                  onChange={(v) => {
                    const { variantKey: _old, ...rest } = p;
                    set(v ? rest : { ...rest, variantKey: false }, v ? 'Key of the classes shown' : 'Key of the classes hidden');
                  }}
                />
                {p.variantKey !== false && (
                  <Check
                    checked={p.variantKey === 'counts'}
                    label="With the number of variants of each class"
                    testId="topology-variant-counts"
                    onChange={(v) => {
                      const { variantKey: _old, ...rest } = p;
                      set(v ? { ...rest, variantKey: 'counts' } : rest, v ? 'Numbers of variants written in the key' : 'Numbers of variants left out of the key');
                    }}
                  />
                )}
                <p className="ilp-note">Variants of one residue stand side by side and share one label (V57E/G). Labels that would run into each other make room.</p>
              </>
            ) : null}
          </>
        )}
      </Section>

      <Section title="Membrane" testId="drawing-topology-membrane">
        <Row label="Draw as">
          <SelectField
            value={p.membrane?.draw ?? 'none'}
            ariaLabel="How the membrane of the diagram is drawn"
            testId="topology-membrane"
            options={[
              { id: 'lipids', label: 'Lipids' },
              { id: 'band', label: 'Band' },
              { id: 'line', label: 'Line' },
              { id: 'none', label: 'None' },
            ]}
            onChange={(v) => {
              const { membrane: old, ...rest } = p;
              set(v === 'none' ? rest : { ...rest, membrane: { ...(old ?? TOPOLOGY_DEFAULTS.membrane), draw: v } }, v === 'none' ? 'Membrane of the diagram taken away' : `Membrane drawn as ${v}`);
            }}
          />
        </Row>
        {p.membrane && (
          <Row label="Thickness">
            <NumField value={p.membrane.thicknessMm} min={0.5} max={60} unit="mm" ariaLabel="Thickness of the membrane, mm" testId="topology-membrane-thickness" onCommit={(v) => set({ ...p, membrane: { ...p.membrane!, thicknessMm: round3(v) } }, 'Membrane thickness changed')} />
          </Row>
        )}
        {p.membrane && (
          <>
            <Row label="Color" title="Of the heads of the lipids, or of the band or line">
              <ColorField value={p.membrane.color} fallback={MEMBRANE_COLOR} ariaLabel="Color of the membrane of the diagram" testId="topology-membrane-color" onCommit={(v) => setMembrane({ color: plain(v) }, 'Membrane colored')} />
            </Row>
            {p.membrane.draw === 'lipids' && (
              <>
                <LipidFields look={p.membrane.lipids} color={p.membrane.color ?? MEMBRANE_COLOR} usual={usualLipids(p.membrane.thicknessMm, p.membrane.lipids)} testId="topology-lipids" onChange={(lipids, summary) => setMembrane({ lipids }, summary)} />
                <Row label="Between" title="The color between the lipids, from head to head. None: open">
                  <ColorField value={p.membrane.between} none ariaLabel="Color between the lipids of the diagram" testId="topology-membrane-between" onCommit={(v) => setMembrane({ between: plain(v) }, 'Color between the lipids changed')} />
                </Row>
              </>
            )}
            <Row label="Reaches" title="How far the membrane goes on beyond the diagram, on each side. Empty: 4 mm">
              <NumField value={p.membrane.reachMm} placeholder="4.000" min={0} max={200} unit="mm" ariaLabel="How far the membrane goes beyond the diagram, mm" testId="topology-membrane-reach" onCommit={(reachMm) => setMembrane({ reachMm: round3(reachMm) }, 'Membrane made longer or shorter')} onClear={() => setMembrane({ reachMm: undefined }, 'Membrane back to its usual length')} />
            </Row>
          </>
        )}
      </Section>

      <Section title="All texts of the diagram" testId="drawing-topology-texts">
        <p className="ilp-note">To change or move one text only, click it on the diagram, or drag it.</p>
        <DiagramTextFields params={p} textKey={null} name="the texts of the diagram" set={set} testId="topology-texts" />
      </Section>

      <Section title="Sizes and names" testId="drawing-topology-sizes">
        <Row label="Helix width">
          <NumField value={p.helixWidthMm} min={1} max={30} unit="mm" ariaLabel="Width of a helix, mm" testId="topology-helix-width" onCommit={(v) => set({ ...p, helixWidthMm: round3(v) }, 'Helix width changed')} />
        </Row>
        <Row label="Helix height">
          <NumField value={p.helixHeightMm} min={2} max={80} unit="mm" ariaLabel="Height of a helix, mm" testId="topology-helix-height" onCommit={(v) => set({ ...p, helixHeightMm: round3(v) }, 'Helix height changed')} />
        </Row>
        <Row label="Gap">
          <NumField value={p.gapMm} min={0} max={30} unit="mm" ariaLabel="Gap between two helices, mm" testId="topology-gap" onCommit={(v) => set({ ...p, gapMm: round3(v) }, 'Gap between helices changed')} />
        </Row>
        {numbers.repeats > 1 && (
          <Row label="Repeat gap" title="The gap between two repeats">
            <NumField value={p.repeatGapMm} min={0} max={60} unit="mm" ariaLabel="Gap between two repeats, mm" testId="topology-repeat-gap" onCommit={(v) => set({ ...p, repeatGapMm: round3(v) }, 'Gap between repeats changed')} />
          </Row>
        )}
        <Row label="Helices" title={numbers.repeats > 1 ? 'One color for all helices. Without it each repeat has its own.' : undefined}>
          <ColorField
            value={p.color}
            fallback={numbers.repeats > 1 ? undefined : TOPOLOGY_DEFAULTS.color}
            ariaLabel="Color of the helices"
            testId="topology-color"
            onCommit={(v) => {
              const { color: _old, ...rest } = p;
              set(v ? { ...rest, color: v } : rest, 'Helices colored');
            }}
          />
        </Row>
        <Row label="Chain">
          <ColorField
            value={p.loopColor}
            fallback={TOPOLOGY_DEFAULTS.loopColor}
            ariaLabel="Color of the loops and tails"
            testId="topology-loop-color"
            onCommit={(v) => {
              const { loopColor: _old, ...rest } = p;
              set(v ? { ...rest, loopColor: v } : rest, 'Loops colored');
            }}
          />
        </Row>
        <Row label="Helix names" title="Written before the number of each helix: S gives S1, S2">
          <TextField value={names.prefix ?? 'S'} ariaLabel="Written before the number of a helix" testId="topology-prefix" onCommit={(v) => setNames({ prefix: v.trim() === 'S' ? undefined : v.trim() }, 'Helix names changed')} />
        </Row>
        <Check checked={names.helices !== false} label="Names of helices" testId="topology-names-helices" onChange={(v) => setNames({ helices: v ? undefined : false }, v ? 'Helix names shown' : 'Helix names hidden')} />
        {numbers.repeats > 1 && <Check checked={names.repeats !== false} label="Names of repeats (I, II)" testId="topology-names-repeats" onChange={(v) => setNames({ repeats: v ? undefined : false }, v ? 'Repeat names shown' : 'Repeat names hidden')} />}
        <Check checked={names.ends !== false} label="N and C" testId="topology-names-ends" onChange={(v) => setNames({ ends: v ? undefined : false }, v ? 'N and C shown' : 'N and C hidden')} />
        {p.membrane && (
          <>
            <Check checked={names.sides !== false} label="Names of the two sides" testId="topology-names-sides" onChange={(v) => setNames({ sides: v ? undefined : false }, v ? 'Side names shown' : 'Side names hidden')} />
            {names.sides !== false && (
              <>
                <Row label="Outside is">
                  <TextField value={names.outside ?? 'Outside'} ariaLabel="Word for the outside" testId="topology-word-outside" onCommit={(v) => setNames({ outside: v.trim() && v.trim() !== 'Outside' ? v.trim() : undefined }, 'Side name changed')} />
                </Row>
                <Row label="Inside is">
                  <TextField value={names.inside ?? 'Inside'} ariaLabel="Word for the inside" testId="topology-word-inside" onCommit={(v) => setNames({ inside: v.trim() && v.trim() !== 'Inside' ? v.trim() : undefined }, 'Side name changed')} />
                </Row>
              </>
            )}
          </>
        )}
      </Section>

    </>
  );
}
