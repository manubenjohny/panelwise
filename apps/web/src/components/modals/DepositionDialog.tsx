/**
 * Deposition package dialog (File → Deposition package (.zip)…): details for the data
 * repository (title, authors, description, keywords, licence, related paper), saved with the
 * project (`workspace.deposition`), and the download of the package.
 */

import { exportReady } from '../../store/exportReady';
import { useMemo, useState } from 'react';
import type { DepositionAuthor, DepositionMetadata } from '@sigcurve/stat-core/schema';
import {
  buildDepositionPackage,
  DEFAULT_DEPOSITION_LICENSE,
  DEPOSITION_LICENSES,
  normalizeDoi,
  normalizeOrcid,
} from '@sigcurve/stat-data';
import { triggerFileDownload } from '../../store/importers';
import { useStudio } from '../../store/workspaceStore';
import { Icon, Modal } from '../UI';

const LABEL_STYLE = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 } as const;
const HINT_STYLE = { fontSize: 11, color: 'var(--mute)', lineHeight: '15px' } as const;
const ERROR_STYLE = { fontSize: 11, color: 'var(--error)', lineHeight: '15px' } as const;

function cleanMetadata(m: DepositionMetadata, keywordText: string): DepositionMetadata {
  const authors = (m.authors ?? [])
    .map((a) => ({
      name: a.name.trim(),
      ...(a.affiliation?.trim() ? { affiliation: a.affiliation.trim() } : {}),
      ...(a.orcid?.trim() ? { orcid: normalizeOrcid(a.orcid) ?? a.orcid.trim() } : {}),
    }))
    .filter((a) => a.name);
  const keywords = keywordText
    .split(/[,;\n]/)
    .map((k) => k.trim())
    .filter(Boolean);
  const out: DepositionMetadata = { license: m.license || DEFAULT_DEPOSITION_LICENSE };
  if (m.title?.trim()) out.title = m.title.trim();
  if (authors.length) out.authors = authors;
  if (m.description?.trim()) out.description = m.description.trim();
  if (keywords.length) out.keywords = keywords;
  if (m.relatedDoi?.trim()) out.relatedDoi = normalizeDoi(m.relatedDoi) ?? m.relatedDoi.trim();
  return out;
}

export function DepositionDialog({ close }: { close: () => void }) {
  const s = useStudio();
  const ws = s.workspace;
  const initial = ws.deposition ?? {};
  const [meta, setMeta] = useState<DepositionMetadata>({
    ...initial,
    authors: initial.authors?.length ? initial.authors : [{ name: '' }],
    license: initial.license || DEFAULT_DEPOSITION_LICENSE,
  });
  const [keywordText, setKeywordText] = useState((initial.keywords ?? []).join(', '));
  const [includeTiff, setIncludeTiff] = useState(true);
  const [includeScripts, setIncludeScripts] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const authors = meta.authors ?? [];
  const setAuthor = (i: number, patch: Partial<DepositionAuthor>) =>
    setMeta((m) => ({ ...m, authors: (m.authors ?? []).map((a, j) => (j === i ? { ...a, ...patch } : a)) }));

  const doiBad = Boolean(meta.relatedDoi?.trim()) && !normalizeDoi(meta.relatedDoi);
  const orcidBad = authors.map((a) => Boolean(a.orcid?.trim()) && !normalizeOrcid(a.orcid));

  const contents = useMemo(() => {
    let pictures = 0;
    let structures = 0;
    for (const l of ws.layouts) {
      for (const p of l.panels) {
        if (p.content?.kind === 'image' || p.content?.kind === 'diagram') pictures += 1;
        if (p.content?.kind === 'molecule') structures += 1;
        structures += p.insets?.length ?? 0;
      }
    }
    const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
    return [
      n(ws.layouts.length, 'figure'),
      n(ws.tables.length, 'data table'),
      n(ws.traceSets?.length ?? 0, 'recording'),
      n(pictures, 'picture'),
      n(structures, 'structure'),
    ].join(', ');
  }, [ws]);

  const save = (): DepositionMetadata => {
    const clean = cleanMetadata(meta, keywordText);
    s.commitWorkspace((prev) => ({ ...prev, deposition: clean }), {
      action: 'deposition',
      summary: 'Edit deposition details',
    });
    return clean;
  };

  const download = () => {
    if (!exportReady(s)) return;
    const clean = save();
    setBusy('Making the package…');
    // Let the dialog paint before the (slow) figure rendering.
    window.setTimeout(() => {
      try {
        const current = { ...s.workspace, deposition: clean, computedSnapshot: s.snapshot };
        const pkg = buildDepositionPackage(current, { skipTiff: !includeTiff, skipScripts: !includeScripts });
        triggerFileDownload(pkg.filename, pkg.bytes, 'application/zip');
        s.notify(
          pkg.warnings.length
            ? `Deposition package saved (${pkg.files.length} files). Not included: ${pkg.warnings.slice(0, 2).join(' ')}${pkg.warnings.length > 2 ? ` And ${pkg.warnings.length - 2} more, listed in its README.` : ''}`
            : `Deposition package saved (${pkg.files.length} files)`,
        );
        close();
      } catch (err) {
        s.notify(`Could not make the package: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setBusy(null);
      }
    }, 30);
  };

  const dialog = (
    <Modal
      id="deposition-dialog"
      title="Deposition package"
      subtitle="Figures, source data, raw data and the project in one .zip for a data repository"
      wide
      close={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <span style={{ ...HINT_STYLE, marginRight: 'auto' }} data-testid="deposition-busy">
            {busy ?? ''}
          </span>
          <button type="button" className="sc-btn" onClick={close} disabled={Boolean(busy)} data-testid="deposition-cancel">
            Cancel
          </button>
          <button
            type="button"
            className="sc-btn"
            disabled={Boolean(busy)}
            data-testid="deposition-save"
            onClick={() => {
              save();
              s.notify('Deposition details saved with the project');
              close();
            }}
          >
            Save details
          </button>
          <button
            type="button"
            className="sc-btn sc-btn-primary"
            disabled={Boolean(busy)}
            data-testid="deposition-download"
            onClick={download}
          >
            <Icon name="download" size={13} />
            <span>Download .zip</span>
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label style={LABEL_STYLE}>
          <strong style={{ color: 'var(--ink)' }}>Title</strong>
          <input
            className="sc-input"
            data-testid="deposition-title"
            placeholder={ws.name}
            value={meta.title ?? ''}
            onChange={(e) => setMeta((m) => ({ ...m, title: e.target.value }))}
          />
        </label>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
          <strong style={{ color: 'var(--ink)' }}>Authors</strong>
          {authors.map((a, i) => (
            <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid="deposition-author">
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1.4fr) minmax(0, 1fr) 28px', gap: 6 }}>
                <input
                  className="sc-input"
                  aria-label={`Author ${i + 1} name`}
                  data-testid="deposition-author-name"
                  placeholder="Name"
                  value={a.name}
                  onChange={(e) => setAuthor(i, { name: e.target.value })}
                />
                <input
                  className="sc-input"
                  aria-label={`Author ${i + 1} affiliation`}
                  data-testid="deposition-author-affiliation"
                  placeholder="Affiliation"
                  value={a.affiliation ?? ''}
                  onChange={(e) => setAuthor(i, { affiliation: e.target.value })}
                />
                <input
                  className="sc-input"
                  aria-label={`Author ${i + 1} ORCID iD`}
                  data-testid="deposition-author-orcid"
                  placeholder="ORCID iD"
                  value={a.orcid ?? ''}
                  onChange={(e) => setAuthor(i, { orcid: e.target.value })}
                />
                <button
                  type="button"
                  className="sc-btn sc-btn-ghost sc-btn-icon"
                  aria-label={`Remove author ${i + 1}`}
                  title="Remove author"
                  disabled={authors.length === 1 && !a.name && !a.affiliation && !a.orcid}
                  onClick={() =>
                    setMeta((m) => {
                      const rest = (m.authors ?? []).filter((_, j) => j !== i);
                      return { ...m, authors: rest.length ? rest : [{ name: '' }] };
                    })
                  }
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
              {orcidBad[i] ? <span style={ERROR_STYLE}>Not a valid ORCID iD (16 digits, e.g. 0000-0002-1825-0097).</span> : null}
            </div>
          ))}
          <div>
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid="deposition-add-author"
              onClick={() => setMeta((m) => ({ ...m, authors: [...(m.authors ?? []), { name: '' }] }))}
            >
              <Icon name="plus" size={12} />
              <span>Add author</span>
            </button>
          </div>
        </div>

        <label style={LABEL_STYLE}>
          <strong style={{ color: 'var(--ink)' }}>Description</strong>
          <textarea
            className="sc-textarea"
            data-testid="deposition-description"
            rows={4}
            placeholder="What the data are, how they were collected, and what each figure shows."
            value={meta.description ?? ''}
            onChange={(e) => setMeta((m) => ({ ...m, description: e.target.value }))}
          />
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
          <label style={LABEL_STYLE}>
            <strong style={{ color: 'var(--ink)' }}>Keywords</strong>
            <input
              className="sc-input"
              data-testid="deposition-keywords"
              placeholder="e.g. hippocampus, patch clamp, calcium imaging"
              value={keywordText}
              onChange={(e) => setKeywordText(e.target.value)}
            />
            <span style={HINT_STYLE}>Separate with commas.</span>
          </label>
          <label style={LABEL_STYLE}>
            <strong style={{ color: 'var(--ink)' }}>Licence</strong>
            <select
              className="sc-select"
              data-testid="deposition-license"
              value={meta.license ?? DEFAULT_DEPOSITION_LICENSE}
              onChange={(e) => setMeta((m) => ({ ...m, license: e.target.value }))}
            >
              {DEPOSITION_LICENSES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label style={LABEL_STYLE}>
          <strong style={{ color: 'var(--ink)' }}>Related paper DOI (optional)</strong>
          <input
            className="sc-input"
            data-testid="deposition-doi"
            placeholder="10.1234/abcd.5678"
            value={meta.relatedDoi ?? ''}
            onChange={(e) => setMeta((m) => ({ ...m, relatedDoi: e.target.value }))}
          />
          {doiBad ? <span style={ERROR_STYLE}>Not a DOI (it starts with 10. and has a slash).</span> : null}
        </label>

        <label className="sc-row" style={{ gap: 6, fontSize: 12 }}>
          <input
            type="checkbox"
            data-testid="deposition-include-tiff"
            checked={includeTiff}
            onChange={(e) => setIncludeTiff(e.target.checked)}
          />
          <span>Include each figure as a 600 dpi TIFF (as well as PDF)</span>
        </label>

        <label className="sc-row" style={{ gap: 6, fontSize: 12 }}>
          <input
            type="checkbox"
            data-testid="deposition-include-scripts"
            checked={includeScripts}
            onChange={(e) => setIncludeScripts(e.target.checked)}
          />
          <span>Include an R and a Python script for each graph panel (they redraw it and run the analyses it shows, if any)</span>
        </label>

        <div
          data-testid="deposition-contents"
          style={{ padding: '8px 10px', borderRadius: 'var(--radius)', background: 'var(--subtle-bg)', fontSize: 12, lineHeight: '17px' }}
        >
          <div>
            <strong style={{ color: 'var(--ink)' }}>In the package:</strong> {contents}; the project file; README, metadata.json
            and .zenodo.json; and manifest.json, which says for each panel where its numbers come from (data files, values
            shown and excluded, fit or test).
          </div>
          <div style={{ color: 'var(--mute)', marginTop: 4 }} data-testid="deposition-nwb-note">
            Ready for general data repositories. DANDI needs recordings as NWB files, which this package does not make.
          </div>
        </div>
      </div>
    </Modal>
  );

  // Rendered in place, inside .app, so the theme's colour variables apply to the panel.
  return dialog;
}
