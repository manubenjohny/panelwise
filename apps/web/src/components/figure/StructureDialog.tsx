/**
 * Insert ▸ Chemical Structure: type or paste a SMILES string, or open a MOL / SDF file, see
 * the structure drawn in the figure's style, and put it in the figure as its own panel.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MainModule } from '@rdkit/rdkit';
import {
  buildMoleculePanelScene,
  moleculeNaturalSizeMm,
  renderSceneToSvg,
  type MoleculePanelContent,
  type TypographySpec,
} from '@sigcurve/stat-core';
import { readStructure, rereadStructure, type ReadStructureResult } from '../../store/chemistry';
import { loadRdkit } from '../../store/rdkitLoader';

export interface StructureDialogProps {
  typography: TypographySpec;
  /** The structure being changed; absent when adding one. */
  initial?: MoleculePanelContent;
  /** A file to start from (dropped on the figure). */
  seed?: { text: string; fileName?: string };
  /** Where a new structure can go: panels it can sit on ('' = a panel of its own). */
  places?: Array<{ id: string; label: string }>;
  place?: string;
  onPlace?: (id: string) => void;
  onCancel: () => void;
  onDone: (content: MoleculePanelContent) => void;
}

const PREVIEW_W = 440;
const PREVIEW_H = 250;
const MM_TO_PX = 96 / 25.4;

/** "C9H8O4" with its numbers set low. */
export function FormulaText({ formula }: { formula: string }) {
  const parts = formula.match(/[A-Z][a-z]?|\d+|[+-]/g) ?? [formula];
  return (
    <span>
      {parts.map((p, i) => (/^\d+$/.test(p) && i > 0 && /[A-Za-z]$/.test(parts[i - 1]) ? <sub key={i}>{p}</sub> : /^[+-]$/.test(p) ? <sup key={i}>{p === '-' ? '−' : '+'}</sup> : <span key={i}>{p}</span>))}
    </span>
  );
}

export function StructureDialog({ typography, initial, seed, places, place, onPlace, onCancel, onDone }: StructureDialogProps) {
  const [rdkit, setRdkit] = useState<MainModule | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState(initial?.input ?? seed?.text ?? '');
  const [fileName, setFileName] = useState<string | undefined>(initial?.fileName ?? seed?.fileName);
  const [caption, setCaption] = useState(initial?.caption ?? '');
  const [captionBold, setCaptionBold] = useState(initial?.captionBold === true);
  const captionTouched = useRef(Boolean(initial?.caption));
  const [debounced, setDebounced] = useState(text);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    loadRdkit().then(
      (r) => alive && setRdkit(r),
      (e: unknown) => alive && setLoadError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(text), 250);
    return () => window.clearTimeout(t);
  }, [text]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const read = useMemo((): { result: ReadStructureResult | null; error: string | null } => {
    if (!rdkit || !debounced.trim()) return { result: null, error: null };
    try {
      const result = initial ? rereadStructure(rdkit, initial, debounced, { fileName }) : readStructure(rdkit, debounced, { fileName });
      return { result, error: null };
    } catch (e) {
      return { result: null, error: e instanceof Error ? e.message : String(e) };
    }
  }, [rdkit, debounced, fileName, initial]);

  // A name that came with the input fills the name field until the user types one.
  const suggested = read.result?.suggestedName;
  useEffect(() => {
    if (suggested && !captionTouched.current) setCaption(suggested);
  }, [suggested]);

  const content = useMemo((): MoleculePanelContent | null => {
    if (!read.result) return null;
    const { caption: _c, captionBold: _b, ...rest } = read.result.content;
    void _c;
    void _b;
    return { ...rest, ...(caption.trim() ? { caption: caption.trim() } : {}), ...(captionBold ? { captionBold: true } : {}) };
  }, [read.result, caption, captionBold]);

  const preview = useMemo(() => {
    if (!content) return null;
    const size = moleculeNaturalSizeMm(content, typography);
    const doc = buildMoleculePanelScene('structure-preview', content, size.widthMm, size.heightMm, typography);
    const svg = renderSceneToSvg(doc);
    // Shown at twice its printed size, smaller if it would not fit.
    const k = Math.min(2, PREVIEW_W / (size.widthMm * MM_TO_PX), PREVIEW_H / (size.heightMm * MM_TO_PX));
    return { svg, w: size.widthMm * MM_TO_PX * k, h: size.heightMm * MM_TO_PX * k, size };
  }, [content, typography]);

  const openFile = async (file: File) => {
    const body = await file.text();
    setFileName(file.name);
    setText(body);
    setDebounced(body);
  };

  const ids = content?.identifiers;
  const done = () => content && onDone(content);

  return (
    <div className="pw-backdrop" role="dialog" aria-modal="true" aria-label="Chemical structure" data-testid="structure-dialog">
      <div className="pw-window" style={{ width: 'min(560px, 96vw)', height: 'auto', maxHeight: '94vh' }}>
        <div className="pw-titlebar">
          <span>{initial ? 'Change chemical structure' : 'Chemical structure'}</span>
          <button type="button" className="pw-close" aria-label="Close" onClick={onCancel}>
            ×
          </button>
        </div>
        <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto' }}>
          <label htmlFor="structure-input" style={{ fontSize: 12.5, color: '#44444c' }}>
            SMILES, or the text of a MOL file
          </label>
          <textarea
            id="structure-input"
            data-testid="structure-input"
            className="pw-input"
            spellCheck={false}
            autoFocus
            value={text}
            placeholder="e.g. NCCc1ccc(O)c(O)c1 dopamine"
            onChange={(e) => {
              setText(e.target.value);
              setFileName(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !text.includes('\n') && content) {
                e.preventDefault();
                done();
              }
            }}
            style={{ height: text.includes('\n') ? 110 : 52, padding: 6, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, resize: 'vertical', minWidth: 0 }}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: '#62626b' }}>
            <button type="button" className="pw-btn" style={{ minWidth: 0, height: 26, whiteSpace: 'nowrap' }} data-testid="structure-open-file" onClick={() => fileRef.current?.click()}>
              Open MOL / SDF file…
            </button>
            <span>
              {fileName ? (
                <>
                  From <strong>{fileName}</strong>; its drawing is kept.
                </>
              ) : (
                'ChemDraw, ChemSketch, Ketcher and PubChem all give SMILES or MOL files.'
              )}
            </span>
            <input
              ref={fileRef}
              type="file"
              accept=".mol,.sdf,.sd,.mdl,.smi,.smiles,.txt"
              style={{ display: 'none' }}
              data-testid="structure-file-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void openFile(f);
              }}
            />
          </div>

          <div
            data-testid="structure-preview"
            style={{
              height: PREVIEW_H + 16,
              border: '1px solid #e3e3e8',
              borderRadius: 4,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#fff',
              color: '#62626b',
              fontSize: 12,
              padding: 8,
              textAlign: 'center',
            }}
          >
            {loadError ? (
              <span style={{ color: '#a01d1d' }}>Could not start RDKit: {loadError}</span>
            ) : !rdkit ? (
              'Loading RDKit…'
            ) : read.error ? (
              <span style={{ color: '#a01d1d' }} data-testid="structure-error">
                {read.error}
              </span>
            ) : preview ? (
              <div style={{ width: preview.w, height: preview.h }} dangerouslySetInnerHTML={{ __html: preview.svg.replace(/<svg([^>]*?) width="[^"]*" height="[^"]*"/, '<svg$1 width="100%" height="100%"') }} />
            ) : (
              'The structure appears here.'
            )}
          </div>

          {ids && (
            <div data-testid="structure-identifiers" style={{ fontSize: 11.5, color: '#44444c', display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 10, rowGap: 2 }}>
              {ids.formula && (
                <>
                  <span>Formula</span>
                  <FormulaText formula={ids.formula} />
                </>
              )}
              {ids.molecularWeight !== undefined && (
                <>
                  <span>Mol. weight</span>
                  <span>
                    {ids.molecularWeight.toFixed(2)} g/mol{ids.exactMass !== undefined ? ` · monoisotopic ${ids.exactMass.toFixed(4)} Da` : ''}
                  </span>
                </>
              )}
              {ids.inchiKey && (
                <>
                  <span>InChIKey</span>
                  <span style={{ fontFamily: 'ui-monospace, Consolas, monospace', userSelect: 'all' }}>{ids.inchiKey}</span>
                </>
              )}
            </div>
          )}
          {read.result?.warnings.map((w) => (
            <div key={w} style={{ fontSize: 11.5, color: '#8a5a00' }}>
              {w}
            </div>
          ))}

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
            <label htmlFor="structure-caption" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
              Name under it
            </label>
            <input
              id="structure-caption"
              className="pw-input"
              data-formatted-text
              data-testid="structure-caption"
              style={{ minWidth: 0, flex: 1 }}
              value={caption}
              placeholder="None (e.g. dopamine, or a compound number)"
              onChange={(e) => {
                captionTouched.current = true;
                setCaption(e.target.value);
              }}
            />
            <label className="pw-check">
              <input type="checkbox" checked={captionBold} onChange={(e) => setCaptionBold(e.target.checked)} />
              Bold
            </label>
          </div>
          {places && onPlace && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <label htmlFor="structure-place" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                Put it
              </label>
              <select
                id="structure-place"
                className="pw-select"
                data-testid="structure-place"
                style={{ minWidth: 0, flex: 1 }}
                value={place ?? ''}
                onChange={(e) => onPlace(e.target.value)}
              >
                <option value="">In a panel of its own</option>
                {places.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <div className="pw-footer">
          <span style={{ fontSize: 11.5, color: '#62626b' }}>
            {preview
              ? `${preview.size.widthMm.toFixed(0)} × ${preview.size.heightMm.toFixed(0)} mm with ${typography.annotationSizePt} pt labels. Drawn with RDKit on this computer.`
              : 'Drawn with RDKit on this computer; nothing is looked up online.'}
          </span>
          <div className="pw-footer-actions">
            <button type="button" className="pw-btn" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="pw-btn pw-btn-primary" data-testid="structure-done" disabled={!content} onClick={done}>
              {initial ? 'Update' : 'Insert'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
