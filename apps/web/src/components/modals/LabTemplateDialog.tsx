/**
 * File ▸ Lab Template…: save one small file with a graph style and the saved Excel import
 * settings, or open such a file from a colleague and use it. A template holds no data.
 */

import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { PlotSpec } from '@sigcurve/stat-core';
import { useStudio } from '../../store/workspaceStore';
import { triggerFileDownload } from '../../store/importers';
import {
  buildLabTemplate,
  describeGraphStyle,
  graphStyleForTemplate,
  labTemplateFileName,
  labTemplateJson,
  loadSavedExcelImports,
  mergeExcelImports,
  parseLabTemplateJson,
  storeSavedExcelImports,
  type LabTemplate,
} from '../../store/labTemplate';
import { Modal } from '../UI';

const HEAD_STYLE = { fontSize: 12, fontWeight: 600, color: 'var(--ink)', padding: '2px 0 6px' } as const;
const QUIET_STYLE = { fontSize: 11.5, color: 'var(--mute)', lineHeight: '15px' } as const;
const ROW_STYLE = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--ink)', padding: '3px 0' } as const;
const SECTION_STYLE = { padding: '10px 0 12px' } as const;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function LabTemplateDialog({ close }: { close: () => void }) {
  const s = useStudio();
  const plots = s.workspace.plots;

  // ---- Save ----
  const [name, setName] = useState('Lab template');
  const [styleOn, setStyleOn] = useState(plots.length > 0);
  const [plotId, setPlotId] = useState(() => s.activePlot?.id ?? plots[0]?.id ?? '');
  const savedImports = useMemo(() => loadSavedExcelImports(), []);
  const [importsOn, setImportsOn] = useState<ReadonlySet<string>>(() => new Set(savedImports.map((r) => r.name)));
  const styleToSave = useMemo<Partial<PlotSpec> | null>(
    () => (styleOn && plotId ? graphStyleForTemplate(s.plotStyleOf(plotId)) : null),
    // The style of the graph as it is now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [styleOn, plotId, s.workspace.plots],
  );
  const importsToSave = savedImports.filter((r) => importsOn.has(r.name));
  const nothingToSave = !styleToSave && importsToSave.length === 0;
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const save = () => {
    const template = buildLabTemplate({ name, graphStyle: styleToSave, excelImports: importsToSave });
    const fileName = labTemplateFileName(template);
    triggerFileDownload(fileName, labTemplateJson(template), 'application/json');
    setSavedNote(`Saved as ${fileName}.`);
  };

  // ---- Use ----
  const fileInput = useRef<HTMLInputElement>(null);
  const [opened, setOpened] = useState<{ template: LabTemplate; warnings: string[]; fileName: string } | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [useImports, setUseImports] = useState(true);
  const [useStyle, setUseStyle] = useState(true);
  const [done, setDone] = useState<{ text: string; style: Partial<PlotSpec> | null } | null>(null);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDone(null);
    try {
      const read = parseLabTemplateJson(await file.text());
      if (!read.ok) {
        setOpened(null);
        setOpenError(read.error);
        return;
      }
      setOpenError(null);
      setOpened({ template: read.template, warnings: read.warnings, fileName: file.name });
      setUseImports(Boolean(read.template.excelImports?.length));
      setUseStyle(Boolean(read.template.graphStyle));
    } catch {
      setOpened(null);
      setOpenError('This file could not be read.');
    }
  };

  const use = () => {
    if (!opened) return;
    const parts: string[] = [];
    const incoming = opened.template.excelImports ?? [];
    if (useImports && incoming.length > 0) {
      const merged = mergeExcelImports(loadSavedExcelImports(), incoming);
      if (storeSavedExcelImports(merged.list)) {
        const replaced = merged.replaced > 0 ? ` (${merged.replaced} of the same name replaced)` : '';
        parts.push(`${plural(incoming.length, 'Excel import setting')} added${replaced}; they are in the Excel import window.`);
      } else {
        parts.push('The Excel import settings could not be kept on this computer.');
      }
    }
    const style = useStyle ? (opened.template.graphStyle ?? null) : null;
    if (style) {
      s.setCopiedPlotStyle(style);
      parts.push('The graph style is ready: Paste style gives it to a graph.');
    }
    setDone({ text: parts.join(' ') || 'Nothing was chosen.', style });
  };

  const openedStyleWords = describeGraphStyle(opened?.template.graphStyle);
  const openedImports = opened?.template.excelImports ?? [];
  // "Apply to all" works on the copied style once the store holds the template's.
  const styleReady = Boolean(done?.style) && s.copiedPlotStyle === done?.style;

  return (
    <Modal
      id="lab-template-dialog"
      title="Lab template"
      subtitle="One small file with a graph style and Excel import settings, to pass around the lab. It holds no data."
      close={close}
      footer={
        <button type="button" className="sc-btn sc-btn-primary" onClick={close}>
          Close
        </button>
      }
    >
      <div style={SECTION_STYLE}>
        <div style={HEAD_STYLE}>Save a template</div>
        <label style={ROW_STYLE}>
          <span style={{ width: 96, flex: 'none' }}>Name</span>
          <input
            className="sc-input"
            style={{ flex: 1, minWidth: 0 }}
            data-testid="lab-template-name"
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label style={ROW_STYLE}>
          <input
            type="checkbox"
            data-testid="lab-template-style-on"
            checked={styleOn && plots.length > 0}
            disabled={plots.length === 0}
            onChange={(e) => setStyleOn(e.target.checked)}
          />
          <span style={{ flex: 'none' }}>Graph style of</span>
          <select
            className="sc-select"
            style={{ flex: 1, minWidth: 0 }}
            data-testid="lab-template-graph"
            value={plotId}
            disabled={!styleOn || plots.length === 0}
            onChange={(e) => setPlotId(e.target.value)}
          >
            {plots.length === 0 && <option value="">no graph in this project</option>}
            {plots.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {styleToSave && (
          <div style={{ ...QUIET_STYLE, paddingLeft: 24 }} data-testid="lab-template-style-words">
            {describeGraphStyle(styleToSave).join(', ') || 'its looks'}. Axis titles and the names of data sets are not saved.
          </div>
        )}
        <div style={{ ...ROW_STYLE, alignItems: 'flex-start', paddingTop: 8 }}>
          <span style={{ width: 96, flex: 'none' }}>Excel imports</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            {savedImports.length === 0 ? (
              <span style={QUIET_STYLE}>None saved on this computer yet. They are saved in the Excel import window.</span>
            ) : (
              savedImports.map((r) => (
                <label key={r.name} style={{ ...ROW_STYLE, padding: '1px 0' }}>
                  <input
                    type="checkbox"
                    data-testid="lab-template-import-on"
                    checked={importsOn.has(r.name)}
                    onChange={(e) => {
                      const next = new Set(importsOn);
                      if (e.target.checked) next.add(r.name);
                      else next.delete(r.name);
                      setImportsOn(next);
                    }}
                  />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                </label>
              ))
            )}
          </div>
        </div>
        <div style={{ ...ROW_STYLE, paddingTop: 8 }}>
          <button type="button" className="sc-btn" data-testid="lab-template-save" disabled={nothingToSave} onClick={save}>
            Save template file…
          </button>
          {savedNote && (
            <span style={QUIET_STYLE} data-testid="lab-template-saved">
              {savedNote}
            </span>
          )}
        </div>
      </div>

      <div style={{ ...SECTION_STYLE, borderTop: '1px solid var(--line)' }}>
        <div style={HEAD_STYLE}>Use a template</div>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          data-testid="lab-template-file"
          style={{ display: 'none' }}
          onChange={(e) => void onFile(e)}
        />
        <div style={ROW_STYLE}>
          <button type="button" className="sc-btn" data-testid="lab-template-open" onClick={() => fileInput.current?.click()}>
            Open a template file…
          </button>
          {opened && <span style={QUIET_STYLE}>{opened.fileName}</span>}
        </div>
        {openError && (
          <div style={{ fontSize: 12, color: 'var(--error)', padding: '4px 0' }} data-testid="lab-template-error">
            {openError}
          </div>
        )}
        {opened && (
          <div data-testid="lab-template-opened" style={{ paddingTop: 4 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)' }}>{opened.template.name}</div>
            {opened.template.note && <div style={QUIET_STYLE}>{opened.template.note}</div>}
            {opened.warnings.map((w) => (
              <div key={w} style={{ ...QUIET_STYLE, color: 'var(--amber)' }} data-testid="lab-template-warning">
                {w}
              </div>
            ))}
            {opened.template.graphStyle && (
              <label style={ROW_STYLE}>
                <input type="checkbox" data-testid="lab-template-use-style" checked={useStyle} onChange={(e) => setUseStyle(e.target.checked)} />
                <span>
                  Graph style <span style={QUIET_STYLE}>({openedStyleWords.join(', ') || 'looks'})</span>
                </span>
              </label>
            )}
            {openedImports.length > 0 && (
              <label style={{ ...ROW_STYLE, alignItems: 'flex-start' }}>
                <input
                  type="checkbox"
                  style={{ marginTop: 2 }}
                  data-testid="lab-template-use-imports"
                  checked={useImports}
                  onChange={(e) => setUseImports(e.target.checked)}
                />
                <span>
                  {plural(openedImports.length, 'Excel import setting')}{' '}
                  <span style={QUIET_STYLE}>
                    ({openedImports
                      .slice(0, 6)
                      .map((r) => r.name)
                      .join(', ')}
                    {openedImports.length > 6 ? ', …' : ''}); one of the same name here is replaced
                  </span>
                </span>
              </label>
            )}
            <div style={{ ...ROW_STYLE, paddingTop: 6 }}>
              <button type="button" className="sc-btn sc-btn-primary" data-testid="lab-template-use" disabled={!useStyle && !useImports} onClick={use}>
                Use this template
              </button>
              {styleReady && plots.length > 0 && (
                <button type="button" className="sc-btn" data-testid="lab-template-apply-all" onClick={() => s.applyCopiedPlotStyle('all')}>
                  Give the style to all {plural(plots.length, 'graph')}
                </button>
              )}
            </div>
            {done && (
              <div style={{ ...QUIET_STYLE, paddingTop: 2 }} data-testid="lab-template-done">
                {done.text}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
