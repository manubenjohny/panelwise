import { useEffect, useState, type ReactNode } from 'react';
import { PANELWISE_VERSION, type SubcolumnFormat, type TableKind } from '@sigcurve/stat-core';
import { STUDIO_FIXTURES, STUDIO_FIXTURE_CATEGORIES } from '../store/fixtures';
import { panelLetter, TABLE_KIND_LABEL } from '../store/projectTree';
import {
  getWelcomeAtStartup,
  setWelcomeAtStartup,
  useProjectUi,
  type WelcomeState,
} from '../store/projectUi';
import { useStudio, type CreateTableOptions } from '../store/workspaceStore';
import { AppLogoMark } from './UI';
import { TraceWelcomeCard } from './traces/TraceWelcomeCard';
import { ImageWelcomeCard } from './figure/ImageWelcomeCard';

const APP_VERSION = PANELWISE_VERSION;

const CREATE_KINDS: TableKind[] = [
  'xy',
  'column',
  'grouped',
  'nested',
  'multiple_variables',
  'contingency',
  'survival',
  'parts_of_whole',
];

/* What each table is for, in the user's terms: the name says what was measured, the examples
 * say when to pick it. The order follows the Analyze Data groups. */
const KIND_TITLE: Record<TableKind, string> = {
  xy: 'Y vs. X at measured points',
  column: 'Groups',
  grouped: 'Groups × conditions',
  nested: 'Replicates within subjects',
  contingency: 'Counts in categories',
  survival: 'Time to event',
  parts_of_whole: 'Parts of a whole',
  multiple_variables: 'Many variables per subject',
};

const KIND_USE: Record<TableKind, string> = {
  xy: 'I–V and activation curves, dose-response, binding: points with error bars and fits',
  column: 'One value per cell, animal or well in each group: amplitudes, rates, levels',
  grouped: 'Two factors, e.g. genotype × drug or treatment × time point',
  nested: 'Several cells per animal or wells per culture, without pseudoreplication',
  contingency: 'Number responding or not, by group; odds ratios, relative risk',
  survival: 'Survival or time to an event, with censored subjects',
  parts_of_whole: 'Fractions of a total, e.g. proportions of cell types',
  multiple_variables: 'Several measurements per subject: correlation matrix, PCA',
};

const KIND_LAYOUT: Partial<Record<TableKind, string>> = {
  column: 'One column per group, one value per row.',
  contingency: 'Rows are groups, columns are outcomes; enter counts.',
  survival: 'One row per subject: the time, and 1 for an event or 0 if censored.',
  parts_of_whole: 'One value per part.',
  multiple_variables: 'One row per subject, one column per variable.',
};

type YMode = 'single' | 'replicates' | 'summary';
type SummaryFormat = Exclude<SubcolumnFormat, 'replicates' | 'mean_ci_n'>;

// The two series of the small graph pictures: grey in the plain look, coloured by colour.css otherwise.
const TEAL = 'var(--thumb-a, #3a3a42)';
const ORANGE = 'var(--thumb-b, #a1a1aa)';

function GraphThumb({ kind }: { kind: TableKind }) {
  const axis = <path d="M14 6V62H112" stroke="#888" strokeWidth="1" strokeLinecap="round" fill="none" />;
  let body: ReactNode = null;
  switch (kind) {
    case 'xy':
      body = (
        <>
          {[
            [22, 22, ORANGE, 1],
            [40, 30, ORANGE, 1],
            [58, 36, ORANGE, 1],
            [84, 40, ORANGE, 1],
            [22, 32, TEAL, 0],
            [40, 44, TEAL, 0],
            [58, 50, TEAL, 0],
            [84, 54, TEAL, 0],
          ].map(([x, y, c, sq], i) => (
            <g key={i}>
              <line x1={x} x2={x} y1={(y as number) - 5} y2={(y as number) + 5} stroke={c as string} />
              {sq ? (
                <rect x={(x as number) - 3} y={(y as number) - 3} width="6" height="6" fill={c as string} />
              ) : (
                <circle cx={x} cy={y} r="3.2" fill={c as string} />
              )}
            </g>
          ))}
        </>
      );
      break;
    case 'column':
    case 'nested':
      body = (
        <>
          {[30, 62, 94].map((cx, g) =>
            Array.from({ length: kind === 'nested' ? 9 : 6 }, (_, i) => {
              const base = [44, 30, 20][g];
              const y = base + ((i * 7) % 11) - 5;
              const x = cx + ((i % 3) - 1) * 5;
              const col = kind === 'nested' ? [TEAL, ORANGE, '#6b6b75'][i % 3] : g === 0 ? TEAL : ORANGE;
              return <circle key={`${g}-${i}`} cx={x} cy={y} r="2.4" fill={col} opacity="0.85" />;
            }),
          )}
          {[30, 62, 94].map((cx, g) => (
            <line key={g} x1={cx - 9} x2={cx + 9} y1={[44, 30, 20][g]} y2={[44, 30, 20][g]} stroke="#222" strokeWidth="1.6" />
          ))}
        </>
      );
      break;
    case 'grouped':
      body = (
        <>
          {[0, 1, 2].map((g) => (
            <g key={g}>
              <rect x={20 + g * 32} y={62 - [26, 36, 44][g]} width="11" height={[26, 36, 44][g]} fill={TEAL} />
              <rect x={32 + g * 32} y={62 - [18, 28, 30][g]} width="11" height={[18, 28, 30][g]} fill={ORANGE} />
            </g>
          ))}
        </>
      );
      break;
    case 'contingency':
      body = (
        <>
          <rect x="28" y="20" width="22" height="42" fill={ORANGE} />
          <rect x="28" y="20" width="22" height="16" fill={TEAL} />
          <rect x="70" y="20" width="22" height="42" fill={ORANGE} />
          <rect x="70" y="20" width="22" height="30" fill={TEAL} />
        </>
      );
      break;
    case 'survival':
      body = (
        <>
          <path d="M14 10H34V18H52V26H74V34H96V40H110" stroke={ORANGE} strokeWidth="1.8" fill="none" />
          <path d="M14 10H26V24H42V36H58V46H80V52H110" stroke={TEAL} strokeWidth="1.8" fill="none" />
        </>
      );
      break;
    case 'parts_of_whole':
      return (
        <svg width="126" height="70" viewBox="0 0 126 70" aria-hidden>
          <circle cx="63" cy="35" r="27" fill={ORANGE} />
          <path d="M63 35L63 8A27 27 0 0 1 88 45Z" fill={TEAL} />
          <path d="M63 35L88 45A27 27 0 0 1 50 59Z" fill="#6b6b75" />
        </svg>
      );
    case 'multiple_variables':
      body = (
        <>
          {Array.from({ length: 14 }, (_, i) => (
            <circle key={i} cx={20 + i * 6.5} cy={56 - i * 3 + ((i * 13) % 9) - 4} r="2.4" fill={i % 2 ? ORANGE : TEAL} />
          ))}
          <line x1="18" y1="58" x2="108" y2="14" stroke="#555" strokeDasharray="3 2" />
        </>
      );
      break;
  }
  return (
    <svg width="126" height="70" viewBox="0 0 126 70" aria-hidden>
      {axis}
      {body}
    </svg>
  );
}

function Radio({
  checked,
  onChange,
  children,
  disabled,
  testId,
}: {
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <label className={`pw-radio ${disabled ? 'disabled' : ''}`} data-testid={testId}>
      <input type="radio" checked={checked} disabled={disabled} onChange={onChange} />
      <span>{children}</span>
    </label>
  );
}

export function WelcomeDialog({ state }: { state: WelcomeState }) {
  const s = useStudio();
  const ui = useProjectUi();
  const isPanel = state.mode === 'panel';

  const [tab, setTab] = useState<'create' | 'samples'>(state.tab);
  const [kind, setKind] = useState<TableKind>('xy');
  const [useSample, setUseSample] = useState(false);
  const [yMode, setYMode] = useState<YMode>('single');
  const [replicates, setReplicates] = useState(3);
  const [summary, setSummary] = useState<SummaryFormat>('mean_sd_n');
  const [projectName, setProjectName] = useState('Untitled project');
  const [targetLayoutId, setTargetLayoutId] = useState<string>(
    state.layoutId ?? s.workspace.layouts[0]?.id ?? '__new__',
  );
  const [tableName, setTableName] = useState('');
  const [sampleId, setSampleId] = useState<string>(STUDIO_FIXTURES[0]?.id ?? '');
  const [showAtStartup, setShowAtStartup] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : getWelcomeAtStartup(),
  );

  const supportsYModes = kind === 'xy' || kind === 'grouped';
  const supportsReplicates = supportsYModes || kind === 'nested';

  const targetLayout = s.workspace.layouts.find((l) => l.id === targetLayoutId);
  const nextLetter = targetLayout ? panelLetter(targetLayout.panels.length, targetLayout) : 'A';
  const defaultTableName = isPanel ? `Data ${s.workspace.tables.length + 1}` : 'Data 1';

  const buildOptions = (k: TableKind): CreateTableOptions => {
    const opts: CreateTableOptions = { prefillSampleData: useSample };
    if (k === 'xy' || k === 'grouped') {
      if (yMode === 'summary') {
        opts.subcolumnFormat = summary;
      } else {
        opts.subcolumnFormat = 'replicates';
        opts.replicateCount = yMode === 'single' ? 1 : replicates;
      }
    } else if (k === 'nested') {
      opts.replicateCount = replicates;
    }
    return opts;
  };

  const guarded = Boolean(state.guarded);
  const create = (k: TableKind = kind) => {
    if (tab === 'samples') {
      if (sampleId) ui.openSample(sampleId, guarded);
      return;
    }
    const spec = { kind: k, tableName: tableName.trim() || defaultTableName, tableOptions: buildOptions(k) };
    if (isPanel) {
      s.addPanel(targetLayoutId === '__new__' ? null : targetLayoutId, spec);
      ui.closeWelcome();
      return;
    }
    const doCreate = () => {
      s.newProject({ ...spec, projectName });
      ui.closeWelcome();
    };
    if (state.mode === 'startup' && !guarded) ui.guardUnsaved(doCreate);
    else doCreate();
  };

  const cancel = () => ui.closeWelcome();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLSelectElement) && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        create();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const sidebarItem = (label: string, active: boolean, onClick: () => void, testId: string) => (
    <button
      key={testId}
      type="button"
      className={`pw-side-item ${active ? 'active' : ''}`}
      data-testid={testId}
      aria-pressed={active}
      onClick={onClick}
    >
      {label}
    </button>
  );

  const selectedSample = STUDIO_FIXTURES.find((f) => f.id === sampleId);
  const layoutNote = KIND_LAYOUT[kind];

  return (
    <div className="pw-backdrop" role="dialog" aria-modal="true" aria-label="Welcome to Panelwise" data-testid="welcome-dialog">
      <div className="pw-window pw-window-v2">
        <div className="pw-titlebar">
          <span>
            {isPanel
              ? `New panel${targetLayout ? ` — ${targetLayout.name}` : ''}`
              : state.mode === 'project'
                ? 'New project'
                : 'Panelwise'}
          </span>
          <button type="button" className="pw-close" aria-label="Close" onClick={cancel}>
            ✕
          </button>
        </div>

        <div className="pw-body">
          <aside className="pw-side">
            <div className="pw-brand">
              <AppLogoMark size={36} />
              <div>
                <div className="pw-brand-name">Panelwise</div>
                <div className="pw-brand-version">Figures, data and statistics · {APP_VERSION}</div>
              </div>
            </div>

            {sidebarItem(isPanel ? 'New panel' : 'New project', tab === 'create', () => setTab('create'), 'welcome-new')}
            {!isPanel && (
              <>
                {sidebarItem('Open…', false, () => ui.openProject(guarded), 'welcome-open-file')}
                {sidebarItem('Import from Excel…', false, () => ui.importExcel(), 'welcome-import-excel')}
                {sidebarItem('Examples', tab === 'samples', () => setTab('samples'), 'welcome-samples')}
              </>
            )}
            <div className="pw-side-gap" />
            {sidebarItem(
              'Quick guide',
              false,
              () => {
                ui.closeWelcome();
                s.setActiveModal('help-guide');
              },
              'welcome-learn',
            )}
          </aside>

          <section className="pw-content">
            {tab === 'samples' ? (
              <>
                <h2 className="pw-headline">Examples</h2>
                <p className="pw-lede">Complete figures with their data, analyses and graphs. Open one to see how a project is put together.</p>
                <div className="pw-sample-list" role="listbox" aria-label="Examples">
                  {STUDIO_FIXTURE_CATEGORIES.map((cat) => {
                    const group = STUDIO_FIXTURES.filter((f) => f.category === cat);
                    if (group.length === 0) return null;
                    return (
                      <div key={cat} className="pw-sample-group">
                        <div className="pw-sample-cat">{cat}</div>
                        {group.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            role="option"
                            aria-selected={sampleId === f.id}
                            className={`pw-sample ${sampleId === f.id ? 'active' : ''}`}
                            data-testid={`welcome-sample-${f.id}`}
                            onClick={() => setSampleId(f.id)}
                            onDoubleClick={() => ui.openSample(f.id, guarded)}
                          >
                            {f.name}
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
                {selectedSample && <p className="pw-sample-desc">{selectedSample.description}</p>}
              </>
            ) : (
              <>
                <h2 className="pw-headline">Choose data type</h2>
                <div className="pw-kind-grid" role="radiogroup" aria-label="Type of data">
                  {CREATE_KINDS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={kind === k}
                      className={`pw-kind ${kind === k ? 'active' : ''}`}
                      data-testid={`welcome-kind-${k}`}
                      onClick={() => setKind(k)}
                      onDoubleClick={() => create(k)}
                    >
                      <span className="pw-kind-thumb">
                        <GraphThumb kind={k} />
                      </span>
                      <span className="pw-kind-text">
                        <span className="pw-kind-title">
                          {KIND_TITLE[k]} <span className="pw-kind-table">{TABLE_KIND_LABEL[k]} table</span>
                        </span>
                        <span className="pw-kind-use">{KIND_USE[k]}</span>
                      </span>
                    </button>
                  ))}
                  <TraceWelcomeCard onOpen={() => ui.closeWelcome()} />
                  <ImageWelcomeCard
                    onOpen={() => {
                      ui.closeWelcome();
                      ui.addPicture(isPanel ? targetLayoutId : null);
                    }}
                  />
                </div>

                <div className="pw-setup">
                  <div className="pw-setup-col">
                    <div className="pw-setup-head">Values</div>
                    {supportsYModes ? (
                      <div className="pw-options">
                        <Radio checked={yMode === 'single'} onChange={() => setYMode('single')} testId="welcome-y-single">
                          One value per point
                        </Radio>
                        <Radio checked={yMode === 'replicates'} onChange={() => setYMode('replicates')} testId="welcome-y-replicates">
                          <input
                            type="number"
                            className="pw-spin"
                            min={2}
                            max={6}
                            value={replicates}
                            onFocus={() => setYMode('replicates')}
                            onChange={(e) => setReplicates(Math.max(2, Math.min(6, Number(e.target.value) || 2)))}
                          />{' '}
                          replicate values per point, side by side
                        </Radio>
                        <Radio checked={yMode === 'summary'} onChange={() => setYMode('summary')} testId="welcome-y-summary">
                          Already summarised:{' '}
                          <select
                            className="pw-select"
                            value={summary}
                            onFocus={() => setYMode('summary')}
                            onChange={(e) => setSummary(e.target.value as SummaryFormat)}
                          >
                            <option value="mean_sd_n">mean, SD, n</option>
                            <option value="mean_sem_n">mean, SEM, n</option>
                          </select>
                        </Radio>
                      </div>
                    ) : supportsReplicates ? (
                      <div className="pw-options">
                        <Radio checked onChange={() => {}}>
                          <input
                            type="number"
                            className="pw-spin"
                            min={2}
                            max={6}
                            value={replicates}
                            onChange={(e) => setReplicates(Math.max(2, Math.min(6, Number(e.target.value) || 2)))}
                          />{' '}
                          subjects per group, each with its own replicate values
                        </Radio>
                      </div>
                    ) : (
                      <p className="pw-hint pw-setup-note">{layoutNote}</p>
                    )}

                    <div className="pw-setup-head">Start with</div>
                    <div className="pw-options">
                      <Radio checked={!useSample} onChange={() => setUseSample(false)} testId="welcome-blank">
                        An empty table
                      </Radio>
                      <Radio checked={useSample} onChange={() => setUseSample(true)} testId="welcome-sample-data">
                        Example data
                      </Radio>
                    </div>
                  </div>

                  <div className="pw-setup-col">
                    <div className="pw-setup-head">{isPanel ? 'Panel' : 'Project'}</div>
                    {isPanel ? (
                      <label className="pw-field">
                        <span>Add to figure</span>
                        <select
                          className="pw-select"
                          data-testid="welcome-target-figure"
                          value={targetLayoutId}
                          onChange={(e) => setTargetLayoutId(e.target.value)}
                        >
                          {s.workspace.layouts.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name} ({l.panels.length} panel{l.panels.length === 1 ? '' : 's'})
                            </option>
                          ))}
                          <option value="__new__">New figure</option>
                        </select>
                        <span className="pw-hint">as panel {targetLayoutId === '__new__' ? 'A' : nextLetter}</span>
                      </label>
                    ) : (
                      <label className="pw-field">
                        <span>Name</span>
                        <input
                          className="pw-input"
                          data-testid="welcome-project-name"
                          value={projectName}
                          onChange={(e) => setProjectName(e.target.value)}
                        />
                      </label>
                    )}
                    <label className="pw-field">
                      <span>Data table</span>
                      <input
                        className="pw-input"
                        data-testid="welcome-table-name"
                        placeholder={defaultTableName}
                        value={tableName}
                        onChange={(e) => setTableName(e.target.value)}
                      />
                    </label>
                    <p className="pw-hint pw-setup-note">
                      {isPanel
                        ? 'The new table gets its own graph, placed as the next panel.'
                        : 'A project holds its figures, their panels, and the data, analyses and graphs behind each panel, in one file. It starts with Figure 1, panel A.'}
                    </p>
                  </div>
                </div>
              </>
            )}
          </section>
        </div>

        <footer className="pw-footer">
          {state.mode === 'startup' ? (
            <label className="pw-check">
              <input
                type="checkbox"
                checked={showAtStartup}
                onChange={(e) => {
                  setShowAtStartup(e.target.checked);
                  setWelcomeAtStartup(e.target.checked);
                }}
              />
              <span>Show at startup</span>
            </label>
          ) : (
            <span />
          )}
          <div className="pw-footer-actions">
            <button type="button" className="pw-btn" onClick={cancel} data-testid="welcome-cancel">
              Cancel
            </button>
            <button type="button" className="pw-btn pw-btn-primary" onClick={() => create()} data-testid="welcome-create">
              {tab === 'samples' ? 'Open' : isPanel ? 'Add panel' : 'Create'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
