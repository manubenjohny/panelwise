/**
 * Adds a conformation to a molecule from another structure file: the same protein in another state. The file
 * is read on this computer, laid onto the first structure by the part that does not move, and the window
 * tells how well it fits before anything is stored.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { moleculeStructure, previewConformation, readMoleculeFile, suggestChainNames, type AddConformationOptions, type MoleculeFile, type MoleculeRange, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { MOLECULE_FILE_ACCEPT, moleculeFileInput } from '@sigcurve/stat-data';
import { chainRows, moleculeNameFromFile, shownStructure } from '../../../store/moleculePanel';
import { fitText } from '../../../store/illustrationPage';

export interface ConformationDialogProps {
  /** The project as the page shows it, and the molecule that gets the conformation. */
  workspace: SigCurveWorkspace;
  illustrationId: string;
  partId: string;
  onCancel: () => void;
  /** The file as it was read, and how it is laid onto the first structure. */
  onAdd: (file: MoleculeFile, options: AddConformationOptions) => void;
}

type MatchOn = 'all' | 'chain' | 'stretch';
const told = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const whole = (text: string): number | null => {
  const n = Number(text.trim());
  return text.trim() !== '' && Number.isInteger(n) ? n : null;
};

export function ConformationDialog({ workspace: given, illustrationId, partId, onCancel, onAdd }: ConformationDialogProps) {
  // The window is modal: the project it was opened on is the one it works with until it closes.
  const [workspace] = useState(given);
  const part = useMemo(() => {
    const found = workspace.illustrations?.find((d) => d.id === illustrationId)?.parts.find((p) => p.id === partId);
    return found?.type === 'molecule' ? found : undefined;
  }, [workspace, illustrationId, partId]);
  const first = useMemo(() => {
    if (!part) return null;
    try {
      return shownStructure(moleculeStructure(workspace, part), part.params.assembly);
    } catch {
      return null;
    }
  }, [workspace, part]);
  const firstChains = useMemo(() => (first ? chainRows(first).map((c) => c.id) : []), [first]);

  const [file, setFile] = useState<MoleculeFile | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [matchOn, setMatchOn] = useState<MatchOn>('all');
  const [chainId, setChainId] = useState('');
  const [stretch, setStretch] = useState({ first: '', last: '' });
  // what was typed, also before the screen has caught up with it
  const typed = useRef({ name: '' });
  const fileRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const openFile = async (chosen: File): Promise<void> => {
    setReading(chosen.name);
    setProblem(null);
    try {
      const bytes = new Uint8Array(await chosen.arrayBuffer());
      // the window shows "Reading" before the file is read
      await new Promise((go) => setTimeout(go, 0));
      const read = readMoleculeFile(moleculeFileInput(chosen.name, bytes));
      if (!alive.current) return;
      typed.current.name = moleculeNameFromFile(chosen.name);
      setName(typed.current.name);
      setFile(read);
    } catch (err) {
      if (alive.current) setProblem(told(err));
    } finally {
      if (alive.current) setReading(null);
    }
  };

  const chain = firstChains.includes(chainId) ? chainId : (firstChains[0] ?? '');
  /** The chains of the file that go by another name in the first structure: their own name → the name there. */
  const chains = useMemo(() => {
    if (!first || !file) return {};
    try {
      return Object.fromEntries(Object.entries(suggestChainNames(first, file.model)).filter(([own, there]) => own !== there));
    } catch {
      return {};
    }
  }, [first, file]);
  /** What to match on, or the sentence that says what is still missing. */
  const on = useMemo((): { ranges: MoleculeRange[] } | { missing: string } => {
    if (matchOn === 'all') return { ranges: [] };
    if (!chain) return { missing: 'The first structure has no chain to match on.' };
    if (matchOn === 'chain') return { ranges: [{ chainId: chain }] };
    const [a, b] = [whole(stretch.first), whole(stretch.last)];
    if (a === null || b === null) return { missing: 'Give the first and the last residue number of the stretch.' };
    if (b < a) return { missing: 'The last residue number has to be the first one or above it.' };
    return { ranges: [{ chainId: chain, first: { number: a }, last: { number: b } }] };
  }, [matchOn, chain, stretch]);
  const options = useMemo((): AddConformationOptions | null => ('ranges' in on ? { on: on.ranges, ...(Object.keys(chains).length ? { chains } : {}) } : null), [on, chains]);
  const result = useMemo((): { text: string; more?: string; ok: boolean } | null => {
    if (!file) return null;
    if (!part || !first) return { text: 'The structure of this molecule is not in the project. Open its file again in Molecule settings first.', ok: false };
    if (!options) return { text: 'missing' in on ? on.missing : '', ok: false };
    try {
      const fit = previewConformation(workspace, illustrationId, partId, file, options);
      const names = fit.differentNames > fit.pairs / 4 ? `${fit.differentNames} of the matched residues have another name in the two files. Check that these are the same chains and numbers.` : undefined;
      return { text: fitText(fit), ...(names ? { more: names } : {}), ok: true };
    } catch (err) {
      return { text: told(err), ok: false };
    }
  }, [file, part, first, options, on, workspace, illustrationId, partId]);

  const add = (): void => {
    if (!file || !options || !result?.ok) return;
    onAdd(file, { ...options, name: typed.current.name.trim() || moleculeNameFromFile(file.source.fileName) });
  };
  const title = `Conformation from a file${part?.name ? `: ${part.name}` : ''}`;
  const radio = (id: MatchOn, label: string, hint: string) => (
    <label className="ilp-check" title={hint}>
      <input
        type="radio"
        name="conformation-match"
        checked={matchOn === id}
        data-testid={`drawing-conformation-match-${id}`}
        onChange={() => setMatchOn(id)}
      />
      <span>{label}</span>
    </label>
  );
  const chainSelect = (
    <select
      className="pw-select ilp-window-select"
      aria-label="Chain to match on"
      title="A chain of the first structure"
      data-testid="drawing-conformation-match-chainid"
      value={chain}
      onChange={(e) => setChainId(e.target.value)}
    >
      {firstChains.map((c) => (
        <option key={c} value={c}>
          Chain {c}
        </option>
      ))}
    </select>
  );

  return (
    <div
      className="pw-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="drawing-conformation-dialog"
      onKeyDown={(e) => {
        // Undo, redo and the sheet shortcuts belong to the project behind this window, which must not change under it.
        if ((e.ctrlKey || e.metaKey) && /^[zy1-5]$/i.test(e.key)) e.nativeEvent.stopPropagation();
      }}
    >
      <div className="pw-window ilp-window">
        <div className="pw-titlebar">
          <span>{title}</span>
          <button type="button" className="pw-close" aria-label="Close" title="Close without adding anything" data-testid="drawing-conformation-close" onClick={onCancel}>
            ×
          </button>
        </div>
        <div className="ilp-window-body">
          <div className="ilp-window-line">
            <button type="button" className="pw-btn" data-testid="drawing-conformation-open" title="Another structure of the same molecule: PDB or mmCIF, also gzipped. It is read on this computer" disabled={reading !== null} onClick={() => fileRef.current?.click()}>
              {file ? 'Choose another file…' : 'Choose a file…'}
            </button>
            <span className="ilp-window-quiet" data-testid="drawing-conformation-filename">
              {reading !== null ? `Reading ${reading}…` : file ? file.source.fileName : 'PDB or mmCIF (.pdb, .ent, .cif, .mmcif), also gzipped (.gz). Nothing is sent anywhere.'}
            </span>
            <input
              ref={fileRef}
              type="file"
              accept={MOLECULE_FILE_ACCEPT}
              style={{ display: 'none' }}
              data-testid="drawing-conformation-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void openFile(f);
              }}
            />
          </div>
          {problem && (
            <div className="ilp-window-problem" role="alert" data-testid="drawing-conformation-error">
              {problem}
            </div>
          )}
          {file && (
            <>
              <label className="ilp-window-line">
                <span className="ilp-window-label">Name</span>
                <input
                  className="pw-input"
                  type="text"
                  aria-label="Name of the conformation"
                  title="What this conformation is called in menus and in the Source part"
                  data-testid="drawing-conformation-newname"
                  value={name}
                  onChange={(e) => {
                    typed.current.name = e.target.value;
                    setName(e.target.value);
                  }}
                />
              </label>
              <div className="ilp-window-group" role="radiogroup" aria-label="Match on">
                <span className="ilp-window-label">Match on</span>
                {radio('all', 'Everything both have', 'Lays the two structures onto each other by every residue both have')}
                <div className="ilp-window-line">
                  {radio('chain', 'A chain', 'Lays the two structures onto each other by one chain of the first structure')}
                  {matchOn === 'chain' && chainSelect}
                </div>
                <div className="ilp-window-line">
                  {radio('stretch', 'A stretch', 'Lays the two structures onto each other by some residues of one chain')}
                  {matchOn === 'stretch' && (
                    <>
                      {chainSelect}
                      <input
                        className="pw-input ilp-window-number"
                        type="text"
                        inputMode="numeric"
                        aria-label="First residue of the stretch"
                        title="The first residue number of the stretch, as the first structure numbers it"
                        placeholder="first"
                        data-testid="drawing-conformation-match-first"
                        value={stretch.first}
                        onChange={(e) => setStretch((s) => ({ ...s, first: e.target.value }))}
                      />
                      <span>to</span>
                      <input
                        className="pw-input ilp-window-number"
                        type="text"
                        inputMode="numeric"
                        aria-label="Last residue of the stretch"
                        title="The last residue number of the stretch, as the first structure numbers it"
                        placeholder="last"
                        data-testid="drawing-conformation-match-last"
                        value={stretch.last}
                        onChange={(e) => setStretch((s) => ({ ...s, last: e.target.value }))}
                      />
                    </>
                  )}
                </div>
                <span className="ilp-window-quiet">Match on the part that does not move.</span>
              </div>
              {Object.keys(chains).length > 0 && (
                <div className="ilp-window-quiet" data-testid="drawing-conformation-chains">
                  {Object.entries(chains)
                    .map(([own, there]) => `Chain ${own} is read as chain ${there}`)
                    .join('. ')}
                </div>
              )}
              {result && (
                <div className={result.ok ? 'ilp-window-result' : 'ilp-window-problem'} role={result.ok ? 'status' : 'alert'} data-testid="drawing-conformation-result">
                  {result.text}
                  {result.more ? ` ${result.more}` : ''}
                </div>
              )}
            </>
          )}
        </div>
        <div className="pw-footer">
          <span className="ilp-window-quiet">The first structure stays as it is.</span>
          <div className="pw-footer-actions">
            <button type="button" className="pw-btn" data-testid="drawing-conformation-cancel" title="Close without adding anything" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="pw-btn pw-btn-primary" data-testid="drawing-conformation-add" title="Adds this structure as a conformation of the molecule. It is not shown yet: choose it in the list" disabled={!file || !result?.ok} onClick={add}>
              Add
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
