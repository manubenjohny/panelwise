import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  countActiveExclusions,
  provenanceChangeCount,
  provenanceRunStart,
  type SubcolumnFormat,
  type TableKind,
} from '@sigcurve/stat-core';
import { useStudio } from '../../store/workspaceStore';
import { Modal } from '../UI';

/** Analyze Data: Prism-style analysis tree, data-set picker and per-analysis parameters dialogs. */
export { AnalyzeDataDialog as AnalyzeDialog } from './analysis/AnalyzeDataDialog';

interface TableArchetypeMeta {
  kind: TableKind;
  title: string;
  subtitle: string;
  tooltip: string;
  renderIcon: (active: boolean) => ReactNode;
}

const TABLE_ARCHETYPES: TableArchetypeMeta[] = [
  {
    kind: 'xy',
    title: 'XY',
    subtitle: 'XY · Dose-response / ELISA',
    tooltip: 'Numeric X vs replicate Y curves for IC50, ELISA, kinetics, and PK decay',
    renderIcon: (active) => {
      const c = active ? 'var(--accent)' : 'var(--fit)';
      const m = active ? 'var(--accent)' : 'var(--mute)';
      return (
        <svg width="32" height="22" viewBox="0 0 32 22" fill="none" aria-hidden>
          <path d="M4 3V18H29" stroke={m} strokeWidth="1.2" opacity="0.55" />
          <path d="M6 16C11 16 13 6 18 6C21.5 6 24 6 27 6" stroke={c} strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="10" cy="14.5" r="1.5" fill={c} />
          <circle cx="15.5" cy="9.2" r="1.5" fill={c} />
          <circle cx="22.5" cy="6" r="1.5" fill={c} />
        </svg>
      );
    },
  },
  {
    kind: 'column',
    title: 'Column',
    subtitle: 'Column · 1-way groups / t-test',
    tooltip: 'Independent or paired group columns for t-tests, before–after plots, and 1-way ANOVA',
    renderIcon: (active) => {
      const c = active ? 'var(--accent)' : 'var(--fit)';
      const m = active ? 'var(--accent)' : 'var(--mute)';
      return (
        <svg width="32" height="22" viewBox="0 0 32 22" fill="none" aria-hidden>
          <path d="M4 18H28" stroke={m} strokeWidth="1.2" opacity="0.55" />
          <line x1="9" y1="8" x2="9" y2="16" stroke={m} strokeWidth="1.2" />
          <line x1="6.5" y1="12" x2="11.5" y2="12" stroke={c} strokeWidth="2" strokeLinecap="round" />
          <circle cx="9" cy="9.5" r="1.4" fill={c} />
          <line x1="16" y1="5" x2="16" y2="13" stroke={m} strokeWidth="1.2" />
          <line x1="13.5" y1="9" x2="18.5" y2="9" stroke={c} strokeWidth="2" strokeLinecap="round" />
          <circle cx="16" cy="6.5" r="1.4" fill={c} />
          <line x1="23" y1="7" x2="23" y2="15" stroke={m} strokeWidth="1.2" />
          <line x1="20.5" y1="11" x2="25.5" y2="11" stroke={c} strokeWidth="2" strokeLinecap="round" />
          <circle cx="23" cy="13.2" r="1.4" fill={c} />
        </svg>
      );
    },
  },
  {
    kind: 'grouped',
    title: 'Grouped',
    subtitle: 'Grouped · 2-way row × col',
    tooltip: 'Two-factor matrix for 2-way ANOVA, REML mixed-effects, and grouped comparisons',
    renderIcon: (active) => {
      const c = active ? 'var(--accent)' : 'var(--fit)';
      const m = active ? 'var(--accent)' : 'var(--mute)';
      return (
        <svg width="32" height="22" viewBox="0 0 32 22" fill="none" aria-hidden>
          <path d="M4 18H28" stroke={m} strokeWidth="1.2" opacity="0.55" />
          <rect x="6" y="10" width="4" height="8" rx="1" fill={c} opacity="0.85" />
          <rect x="11" y="6" width="4" height="12" rx="1" fill={m} opacity="0.45" />
          <rect x="18" y="8" width="4" height="10" rx="1" fill={c} opacity="0.85" />
          <rect x="23" y="4" width="4" height="14" rx="1" fill={m} opacity="0.45" />
        </svg>
      );
    },
  },
  {
    kind: 'nested',
    title: 'Nested / SuperPlot',
    subtitle: 'Nested · SuperPlot / Donors',
    tooltip: 'Biological donors with technical replicates for nested ANOVA and SuperPlots',
    renderIcon: (active) => {
      const c = active ? 'var(--accent)' : 'var(--fit)';
      const m = active ? 'var(--accent)' : 'var(--mute)';
      return (
        <svg width="32" height="22" viewBox="0 0 32 22" fill="none" aria-hidden>
          <circle cx="8" cy="13.5" r="1.3" fill={m} opacity="0.45" />
          <circle cx="11.5" cy="12" r="1.3" fill={m} opacity="0.45" />
          <circle cx="9.8" cy="15.5" r="1.3" fill={m} opacity="0.45" />
          <circle cx="9.8" cy="13.3" r="2.6" fill="var(--elev)" stroke={c} strokeWidth="1.6" />
          <circle cx="20.5" cy="7.5" r="1.3" fill={m} opacity="0.45" />
          <circle cx="24" cy="9" r="1.3" fill={m} opacity="0.45" />
          <circle cx="22.2" cy="5.5" r="1.3" fill={m} opacity="0.45" />
          <circle cx="22.2" cy="7.5" r="2.6" fill="var(--elev)" stroke={c} strokeWidth="1.6" />
        </svg>
      );
    },
  },
  {
    kind: 'survival',
    title: 'Survival',
    subtitle: 'Survival · Kaplan–Meier / HR',
    tooltip: 'Time-to-event and censoring codes (1=event, 0=censored) for survival curves',
    renderIcon: (active) => {
      const c = active ? 'var(--accent)' : 'var(--fit)';
      const m = active ? 'var(--accent)' : 'var(--mute)';
      return (
        <svg width="32" height="22" viewBox="0 0 32 22" fill="none" aria-hidden>
          <path d="M4 3V18H28" stroke={m} strokeWidth="1.2" opacity="0.55" />
          <path d="M4 5H11V9H17V13H23V16H27" stroke={c} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <line x1="14" y1="7.5" x2="14" y2="10.5" stroke={m} strokeWidth="1.4" />
          <line x1="20" y1="11.5" x2="20" y2="14.5" stroke={m} strokeWidth="1.4" />
        </svg>
      );
    },
  },
  {
    kind: 'contingency',
    title: 'Contingency',
    subtitle: 'Contingency · 2×2 Fisher / OR',
    tooltip: 'Row × column count table for Fisher exact test, Chi-square, and odds ratios',
    renderIcon: (active) => {
      const c = active ? 'var(--accent)' : 'var(--fit)';
      const m = active ? 'var(--accent)' : 'var(--mute)';
      return (
        <svg width="32" height="22" viewBox="0 0 32 22" fill="none" aria-hidden>
          <rect x="5" y="3.5" width="9.5" height="6.5" rx="1.2" fill={c} opacity="0.22" stroke={c} strokeWidth="1.3" />
          <rect x="17.5" y="3.5" width="9.5" height="6.5" rx="1.2" stroke={m} strokeWidth="1.3" />
          <rect x="5" y="12" width="9.5" height="6.5" rx="1.2" stroke={m} strokeWidth="1.3" />
          <rect x="17.5" y="12" width="9.5" height="6.5" rx="1.2" fill={c} opacity="0.22" stroke={c} strokeWidth="1.3" />
        </svg>
      );
    },
  },
  {
    kind: 'parts_of_whole',
    title: 'Parts of Whole',
    subtitle: 'Parts · Donut / proportions',
    tooltip: 'Categorical counts or fractions for donut charts and stacked proportion bars',
    renderIcon: (active) => {
      const c = active ? 'var(--accent)' : 'var(--fit)';
      const m = active ? 'var(--accent)' : 'var(--mute)';
      return (
        <svg width="32" height="22" viewBox="0 0 32 22" fill="none" aria-hidden>
          <circle cx="16" cy="11" r="7.5" stroke={m} strokeWidth="3.2" opacity="0.32" />
          <path d="M16 3.5A7.5 7.5 0 0 1 23.1 13.4" stroke={c} strokeWidth="3.2" strokeLinecap="round" />
        </svg>
      );
    },
  },
  {
    kind: 'multiple_variables',
    title: 'Multi-Variable',
    subtitle: 'Multi-Var · Tidy PCA / corr',
    tooltip: 'Tidy rows-as-samples table for standardized PCA and correlation matrices',
    renderIcon: (active) => {
      const c = active ? 'var(--accent)' : 'var(--fit)';
      const m = active ? 'var(--accent)' : 'var(--mute)';
      return (
        <svg width="32" height="22" viewBox="0 0 32 22" fill="none" aria-hidden>
          <rect x="4.5" y="3.5" width="23" height="15" rx="2" stroke={m} strokeWidth="1.2" opacity="0.6" />
          <line x1="4.5" y1="8.5" x2="27.5" y2="8.5" stroke={m} strokeWidth="1.1" opacity="0.45" />
          <line x1="12" y1="3.5" x2="12" y2="18.5" stroke={m} strokeWidth="1.1" opacity="0.45" />
          <line x1="20" y1="3.5" x2="20" y2="18.5" stroke={m} strokeWidth="1.1" opacity="0.45" />
          <circle cx="8.2" cy="13.5" r="1.4" fill={c} />
          <circle cx="16" cy="11.5" r="1.4" fill={c} />
          <circle cx="23.8" cy="15" r="1.4" fill={c} />
        </svg>
      );
    },
  },
];

export function NewTableModal({ close }: { close: () => void }) {
  const s = useStudio();
  const [kind, setKind] = useState<TableKind>('column');
  const [name, setName] = useState('');
  const [prefillSampleData, setPrefillSampleData] = useState(false);
  const [replicateCount, setReplicateCount] = useState(3);
  const [subcolumnFormat, setSubcolumnFormat] =
    useState<Exclude<SubcolumnFormat, 'mean_ci_n'>>('replicates');

  const supportsSubcolumnFormat = kind === 'xy' || kind === 'grouped';
  const supportsReplicates =
    (supportsSubcolumnFormat && subcolumnFormat === 'replicates') || kind === 'nested';

  const handleCreate = useCallback(
    (targetKind: TableKind = kind) => {
      s.createTable(targetKind, name, {
        prefillSampleData,
        replicateCount,
        subcolumnFormat,
      });
      close();
    },
    [s, kind, name, prefillSampleData, replicateCount, subcolumnFormat, close],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return;
      }
      if (e.key === 'Enter') {
        const tag = (e.target as HTMLElement | null)?.tagName ?? '';
        if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          handleCreate(kind);
        } else if (tag !== 'BUTTON' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault();
          handleCreate(kind);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [close, handleCreate, kind]);

  return (
    <Modal
      id="new-table-modal"
      title="New Data Table"
      close={close}
      footer={
        <>
          <button
            type="button"
            className="sc-btn"
            title="Cancel creating a new table (Esc)"
            onClick={close}
          >
            Cancel
          </button>
          <button
            type="button"
            className="sc-btn sc-btn-primary"
            data-testid="new-table-create-btn"
            title="Create the selected data table (Enter)"
            onClick={() => handleCreate(kind)}
          >
            Create {TABLE_ARCHETYPES.find((a) => a.kind === kind)?.title} Table
          </button>
        </>
      }
    >
      <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
        <strong style={{ color: 'var(--ink)' }}>Table Name</strong>
        <input
          className="sc-input"
          placeholder="Optional title (auto-named if blank)"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleCreate(kind);
            }
          }}
        />
      </label>

      {/* 2 × 4 Visual Card Grid for all 8 Prism Table Archetypes */}
      <div className="sc-card-grid cols-4" data-testid="new-table-grid">
        {TABLE_ARCHETYPES.map((arch) => {
          const active = kind === arch.kind;
          return (
            <button
              key={arch.kind}
              type="button"
              className={`sc-choice-card ${active ? 'active' : ''}`}
              aria-pressed={active}
              data-testid={`table-archetype-${arch.kind}`}
              title={arch.tooltip}
              onClick={() => setKind(arch.kind)}
              onDoubleClick={() => handleCreate(arch.kind)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && active) {
                  e.preventDefault();
                  handleCreate(arch.kind);
                }
              }}
            >
              <span className="sc-choice-card-icon" style={{ width: 38, height: 28 }}>
                {arch.renderIcon(active)}
              </span>
              <span className="sc-choice-card-title">{arch.title}</span>
              <span className="sc-choice-card-sub">{arch.subtitle}</span>
            </button>
          );
        })}
      </div>

      {/* Prism Table Entry Options: Subcolumn Format, Replicates 1..6 & Blank vs Sample Toggle */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          padding: '10px 12px',
          borderRadius: 6,
          background: 'var(--panel)',
          border: '1px solid var(--edge)',
          fontSize: 12,
        }}
      >
        {supportsSubcolumnFormat && (
          <div className="sc-spread" style={{ gap: 10, flexWrap: 'wrap' }}>
            <strong style={{ color: 'var(--ink)' }}>Y Subcolumns</strong>
            <select
              className="sc-select"
              aria-label="Y subcolumn entry format"
              data-testid="new-table-subcol-format"
              value={subcolumnFormat}
              onChange={(e) =>
                setSubcolumnFormat(e.target.value as Exclude<SubcolumnFormat, 'mean_ci_n'>)
              }
            >
              <option value="replicates">Replicates (side-by-side)</option>
              <option value="mean_sd_n">Mean ± SD, N</option>
              <option value="mean_sem_n">Mean ± SEM, N</option>
            </select>
          </div>
        )}

        {supportsReplicates && (
          <div className="sc-spread" style={{ gap: 10, flexWrap: 'wrap' }}>
            <strong style={{ color: 'var(--ink)' }}>
              {kind === 'nested' ? 'Biological Replicates / Donors' : 'Replicate Subcolumns'}
            </strong>
            <select
              className="sc-select"
              aria-label="Replicate count"
              data-testid="new-table-replicates-select"
              value={replicateCount}
              onChange={(e) => setReplicateCount(Number(e.target.value))}
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n} {kind === 'nested' ? (n === 1 ? 'donor' : 'donors') : n === 1 ? 'replicate' : 'replicates'}
                </option>
              ))}
            </select>
          </div>
        )}

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            cursor: 'pointer',
            color: 'var(--text)',
          }}
        >
          <input
            type="checkbox"
            data-testid="new-table-prefill-checkbox"
            checked={prefillSampleData}
            onChange={(e) => setPrefillSampleData(e.target.checked)}
          />
          <span>Pre-fill sample data</span>
          <span style={{ color: 'var(--mute)', fontSize: 11 }}>
            (unchecked creates blank cells ready to paste)
          </span>
        </label>
      </div>
    </Modal>
  );
}

export function AuditLogModal({ close }: { close: () => void }) {
  const s = useStudio();
  const totalEx = s.workspace.tables.reduce((acc, t) => acc + countActiveExclusions(t), 0);

  return (
    <Modal id="audit-log-modal" title="Audit Trail & Diagnostics" wide close={close}>
      {/* Compact KPI Header Strip */}
      <div className="sc-row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <span className={`sc-badge ${s.snapshot.diagnostics.length === 0 ? 'sc-badge-success' : 'sc-badge-warn'}`}>
          {s.snapshot.diagnostics.length} guardrail finding(s)
        </span>
        <span className="sc-badge">{s.workspace.provenance.length} audit entries</span>
        <span className="sc-badge sc-badge-fit">{totalEx} active exclusion(s)</span>
      </div>

      <div className="sc-card">
        <div className="sc-card-head">
          <span className="sc-card-title">Methodological Guardrails</span>
        </div>
        <div className="sc-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {s.snapshot.diagnostics.length === 0 ? (
            <span style={{ fontSize: 12, color: 'var(--mute)' }}>All methodological checks passed.</span>
          ) : (
            s.snapshot.diagnostics.map((d) => (
              <div
                key={d.id}
                className="sc-spread"
                style={{ padding: '8px 10px', border: '1px solid var(--edge)', borderRadius: 5 }}
              >
                <div style={{ minWidth: 0 }}>
                  <strong style={{ fontSize: 12, color: 'var(--ink)' }}>{d.title}</strong>
                  <div style={{ fontSize: 11, color: 'var(--mute)' }}>{d.message}</div>
                </div>
                {d.quickFix && (
                  <button
                    type="button"
                    className="sc-btn sc-btn-sm sc-btn-primary"
                    onClick={() => s.applyGuardrailFix(d)}
                  >
                    {d.quickFix.label}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="sc-card">
        <div className="sc-card-head">
          <span className="sc-card-title">Provenance History</span>
        </div>
        <div style={{ maxHeight: '35dvh', overflowY: 'auto' }}>
          <table className="sc-stat-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {[...s.workspace.provenance].reverse().map((p) => (
                <tr key={p.id}>
                  <td className="sc-mono" style={{ fontSize: 11 }}>{p.timestamp.slice(0, 19).replace('T', ' ')}</td>
                  <td><span className="sc-badge">{p.actor}</span></td>
                  <td className="sc-mono" style={{ fontSize: 11 }}>{p.action}</td>
                  <td>
                    {p.summary}
                    {provenanceChangeCount(p) > 1 && (
                      <span className="sc-section-muted" data-testid="audit-run">
                        {' '}· {provenanceChangeCount(p)} changes since {provenanceRunStart(p).slice(0, 19).replace('T', ' ')}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
