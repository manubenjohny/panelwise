/**
 * Import continuous recordings: ABF (Axon), MATLAB figures (.fig), Suite2p (F.npy, Fneu.npy, iscell.npy), Fiji Multi
 * Measure tables, and CSV / TSV / Excel with one column per sweep or ROI.
 */
import '../../styles/traces.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildTracePlotScene,
  createTracePlotSpec,
  formatHz,
  traceSampleRateHz,
  traceSetDuration,
  TRACE_TIME_UNIT_LABEL,
  type TraceSet,
  type TraceTimeUnit,
} from '@sigcurve/stat-core';
import {
  abfToTraceSet,
  describeMatlabFig,
  detectTraceGrid,
  figToTraceSets,
  fijiMeasurementColumns,
  imagingProcessingSteps,
  isAbfFile,
  isNpyFile,
  looksLikeFijiMultiMeasure,
  parseAbf,
  parseCsvGrid,
  parseFijiMultiMeasureCsv,
  parseMatlabFig,
  readXlsxWorkbook,
  suite2pToTraceSet,
  traceSetFromGrid,
  xlsxSheetToGrid,
  type AbfFile,
  type DffImportOptions,
  type MatlabFigure,
  type XlsxWorkbook,
} from '@sigcurve/stat-data';
import { useTraceActions } from '../../store/traceActions';
import { closeTraceImport, useTraceImportState } from '../../store/traceUi';
import { Modal } from '../UI';
import { Choice, Field, NumField, SceneSvg, formatValue } from './traceControls';

type Loaded =
  | { kind: 'abf'; items: Array<{ name: string; abf: AbfFile }> }
  | { kind: 'fig'; items: Array<{ name: string; fig: MatlabFigure }> }
  | { kind: 'suite2p'; F: Uint8Array; Fneu?: Uint8Array; iscell?: Uint8Array; names: string[] }
  | { kind: 'fiji'; name: string; text: string; headers: string[] }
  | { kind: 'grid'; name: string; headers: string[]; rows: Array<Array<string | number | boolean | null>>; workbook?: XlsxWorkbook; sheet?: number };

function baseName(n: string): string {
  return n.replace(/\.[^.]+$/, '');
}

async function loadFiles(files: File[]): Promise<Loaded> {
  const read = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
  const figs = read.filter((r) => /\.fig$/i.test(r.name));
  if (figs.length > 0) {
    return { kind: 'fig', items: figs.map((r) => ({ name: r.name, fig: parseMatlabFig(r.bytes, r.name) })) };
  }
  const abfs = read.filter((r) => /\.abf$/i.test(r.name) || isAbfFile(r.bytes));
  if (abfs.length > 0) {
    return { kind: 'abf', items: abfs.map((r) => ({ name: r.name, abf: parseAbf(r.bytes) })) };
  }
  const npys = read.filter((r) => /\.npy$/i.test(r.name) || isNpyFile(r.bytes));
  if (npys.length > 0) {
    const find = (re: RegExp) => npys.find((r) => re.test(r.name.split(/[\\/]/).pop() ?? r.name));
    const F = find(/^F\.npy$/i) ?? npys.find((r) => !/fneu|iscell|spks/i.test(r.name));
    if (!F) throw new Error('Choose F.npy (and optionally Fneu.npy and iscell.npy) from the Suite2p "plane" folder.');
    return {
      kind: 'suite2p',
      F: F.bytes,
      Fneu: find(/^Fneu\.npy$/i)?.bytes,
      iscell: find(/^iscell\.npy$/i)?.bytes,
      names: npys.map((r) => r.name),
    };
  }
  const first = read[0];
  if (!first) throw new Error('No file chosen');
  if (/\.(xlsx|xlsm)$/i.test(first.name)) {
    const workbook = readXlsxWorkbook(first.bytes);
    const sheet = workbook.sheets.findIndex((sh) => sh.rows.length > 1);
    const grid = xlsxSheetToGrid(workbook.sheets[Math.max(0, sheet)]!);
    return { kind: 'grid', name: first.name, headers: grid.headers, rows: grid.rows as Array<Array<string | number | boolean | null>>, workbook, sheet: Math.max(0, sheet) };
  }
  if (/\.xls$/i.test(first.name)) throw new Error('Old .xls workbooks cannot be read. Save the file as .xlsx first.');
  const text = new TextDecoder().decode(first.bytes);
  if (looksLikeFijiMultiMeasure(text)) {
    const g = parseCsvGrid(text, { hasHeader: true });
    return { kind: 'fiji', name: first.name, text, headers: g.headers };
  }
  const g = parseCsvGrid(text);
  return { kind: 'grid', name: first.name, headers: g.headers, rows: g.rows };
}

type DffChoice = 'none' | 'baseline_mean' | 'percentile';

export function TraceImportModalHost() {
  const st = useTraceImportState();
  if (!st.open) return null;
  return <TraceImportModal key={st.nonce} initialFiles={st.files} />;
}

function TraceImportModal({ initialFiles }: { initialFiles: File[] }) {
  const a = useTraceActions();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // shared options
  const [name, setName] = useState('');
  const [group, setGroup] = useState('');
  const [cellId, setCellId] = useState('');
  const [modality, setModality] = useState<'ephys' | 'imaging'>('ephys');
  // grid options
  const [timeCol, setTimeCol] = useState<string>('auto');
  const [sampleInterval, setSampleInterval] = useState<number>(0.1);
  const [timeUnit, setTimeUnit] = useState<TraceTimeUnit>('ms');
  const [channelName, setChannelName] = useState('');
  const [unit, setUnit] = useState('');
  const [sheet, setSheet] = useState(0);
  // imaging options
  const [frameRate, setFrameRate] = useState<number>(30);
  const [onlyCells, setOnlyCells] = useState(true);
  const [useNeuropil, setUseNeuropil] = useState(true);
  const [neuropil, setNeuropil] = useState(0.7);
  const [measurement, setMeasurement] = useState('Mean');
  const [dff, setDff] = useState<DffChoice>('none');
  const [f0Start, setF0Start] = useState(0);
  const [f0End, setF0End] = useState(10);
  const [pct, setPct] = useState(8);
  const [pctWindow, setPctWindow] = useState(60);
  const [asPercent, setAsPercent] = useState(false);

  useEffect(() => {
    if (files.length === 0) {
      setLoaded(null);
      return;
    }
    let cancelled = false;
    setBusy(true);
    setLoadError(null);
    loadFiles(files)
      .then((l) => {
        if (cancelled) return;
        setLoaded(l);
        const first = files[0]!.name;
        setName(l.kind === 'suite2p' ? 'Suite2p ROIs' : (l.kind === 'abf' || l.kind === 'fig') && l.items.length > 1 ? '' : baseName(first));
        if (l.kind === 'suite2p' || l.kind === 'fiji') {
          setModality('imaging');
          setTimeUnit('s');
          setDff('percentile');
        } else if (l.kind === 'abf') {
          setModality('ephys');
        } else if (l.kind === 'fig') {
          setModality('ephys');
          setTimeUnit(describeMatlabFig(l.items[0]!.fig).timeUnit ?? 'ms');
        }
        if (l.kind === 'grid') {
          const det = detectTraceGrid(l.headers, l.rows);
          if (det.timeUnit) setTimeUnit(det.timeUnit);
          if (det.timeStep) setSampleInterval(det.timeStep);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
    };
  }, [files]);

  const gridData = useMemo(() => {
    if (!loaded || loaded.kind !== 'grid') return null;
    if (loaded.workbook) {
      const sh = loaded.workbook.sheets[sheet] ?? loaded.workbook.sheets[0]!;
      const g = xlsxSheetToGrid(sh);
      return { headers: g.headers, rows: g.rows as Array<Array<string | number | boolean | null>> };
    }
    return { headers: loaded.headers, rows: loaded.rows };
  }, [loaded, sheet]);
  const detection = useMemo(() => (gridData ? detectTraceGrid(gridData.headers, gridData.rows) : null), [gridData]);

  const dffOptions: DffImportOptions | null =
    dff === 'none'
      ? null
      : dff === 'percentile'
        ? { f0: 'percentile', percentile: pct, window: pctWindow, asPercent }
        : { f0: 'baseline_mean', start: f0Start, end: f0End, asPercent };

  const result = useMemo<{ sets: TraceSet[]; error: string | null; notes?: string[] }>(() => {
    if (!loaded) return { sets: [], error: null };
    try {
      const g = group.trim() || undefined;
      const c = cellId.trim() || undefined;
      switch (loaded.kind) {
        case 'abf':
          return {
            sets: loaded.items.map((it) =>
              abfToTraceSet(it.abf, {
                name: loaded.items.length === 1 ? name.trim() || baseName(it.name) : `${name.trim() ? `${name.trim()} ` : ''}${baseName(it.name)}`,
                fileName: it.name,
                group: g,
                cellId: loaded.items.length === 1 ? c ?? baseName(it.name) : baseName(it.name),
              }),
            ),
            error: null,
          };
        case 'fig': {
          const many = loaded.items.length > 1;
          const out = loaded.items.map((it) =>
            figToTraceSets(it.fig, {
              name: many ? `${name.trim() ? `${name.trim()} ` : ''}${baseName(it.name)}` : name.trim() || baseName(it.name),
              fileName: it.name,
              group: g,
              cellId: many ? baseName(it.name) : c,
              modality,
              timeUnit,
              channelName: channelName.trim() || undefined,
              unit: unit.trim() || undefined,
            }),
          );
          return { sets: out.flatMap((o) => o.sets), error: null, notes: out.flatMap((o) => o.notes) };
        }
        case 'suite2p':
          return {
            sets: [
              suite2pToTraceSet({
                name: name.trim() || 'Suite2p ROIs',
                frameRateHz: frameRate,
                F: loaded.F,
                Fneu: loaded.Fneu,
                iscell: loaded.iscell,
                onlyCells: loaded.iscell ? onlyCells : undefined,
                neuropilFactor: loaded.Fneu && useNeuropil ? neuropil : 0,
                dff: dffOptions,
                group: g,
                cellId: c,
              }),
            ],
            error: null,
          };
        case 'fiji':
          return {
            sets: [
              parseFijiMultiMeasureCsv(loaded.text, {
                name: name.trim() || baseName(loaded.name),
                fileName: loaded.name,
                frameInterval: sampleInterval,
                timeUnit,
                measurement,
                group: g,
                cellId: c,
                processing: imagingProcessingSteps(undefined, dffOptions),
              }),
            ],
            error: null,
          };
        case 'grid': {
          if (!gridData) return { sets: [], error: null };
          const tc = timeCol === 'auto' ? undefined : timeCol === 'none' ? null : Number(timeCol);
          const set = traceSetFromGrid(gridData.headers, gridData.rows, {
            name: name.trim() || baseName(loaded.name),
            fileName: loaded.name,
            modality,
            timeColumn: tc,
            samplingInterval: sampleInterval,
            timeUnit,
            channelName: channelName.trim() || undefined,
            unit: unit.trim() || undefined,
            group: g,
            cellId: c,
            processing: modality === 'imaging' ? imagingProcessingSteps(undefined, dffOptions) : undefined,
          });
          return { sets: [set], error: null };
        }
      }
    } catch (err) {
      return { sets: [], error: err instanceof Error ? err.message : String(err) };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, gridData, name, group, cellId, modality, timeCol, sampleInterval, timeUnit, channelName, unit, frameRate, onlyCells, useNeuropil, neuropil, measurement, dff, f0Start, f0End, pct, pctWindow, asPercent]);

  const preview = useMemo(() => {
    const set = result.sets[0];
    if (!set) return null;
    try {
      const spec = createTracePlotSpec(set, { id: 'import-preview', widthMm: 120, heightMm: 42 });
      return buildTracePlotScene({ set, spec: { ...spec, trace: { ...spec.trace!, display: set.sweeps.length > 40 ? 'stacked' : spec.trace!.display } }, binsPerMm: 4 });
    } catch {
      return null;
    }
  }, [result.sets]);

  const close = () => closeTraceImport();
  const doImport = () => {
    if (result.sets.length === 0) return;
    a.addTraceSets(result.sets);
    closeTraceImport();
  };

  const isImaging = loaded?.kind === 'suite2p' || loaded?.kind === 'fiji' || ((loaded?.kind === 'grid' || loaded?.kind === 'fig') && modality === 'imaging');
  const tu = TRACE_TIME_UNIT_LABEL[loaded?.kind === 'suite2p' ? 's' : timeUnit];

  return (
    <Modal
      id="trace-import"
      title="Import recordings"
      subtitle="Sweeps and traces sampled at a fixed rate: ABF, MATLAB .fig, Suite2p, Fiji Multi Measure, CSV, TSV or Excel"
      wide
      close={close}
      footer={
        <>
          <span className="tr-muted tr-foot-note">
            {result.sets.length > 0
              ? `${result.sets.length} recording${result.sets.length === 1 ? '' : 's'} ready`
              : busy
                ? 'Reading…'
                : ''}
          </span>
          <button type="button" className="sc-btn" onClick={close}>
            Cancel
          </button>
          <button type="button" className="sc-btn sc-btn-primary" data-testid="trace-import-confirm" disabled={result.sets.length === 0} onClick={doImport}>
            Import
          </button>
        </>
      }
    >
      <div
        className="tr-import"
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer.files.length > 0) setFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <div className="tr-import-files">
          <button type="button" className="sc-btn" onClick={() => inputRef.current?.click()} data-testid="trace-import-choose">
            Choose files…
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            accept=".abf,.fig,.npy,.csv,.tsv,.txt,.xlsx,.xlsm"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) setFiles(Array.from(e.target.files));
              e.target.value = '';
            }}
          />
          <span className="tr-muted">
            {files.length === 0
              ? 'or drop files here. For Suite2p choose F.npy, Fneu.npy and iscell.npy together; several ABF or MATLAB .fig files make several recordings.'
              : files.map((f) => f.name).join(', ')}
          </span>
        </div>

        {loadError && <div className="tr-warn">{loadError}</div>}

        {loaded && (
          <div className="tr-import-grid">
            <div className="tr-import-opts">
              <div className="tr-panel-title">
                {loaded.kind === 'abf'
                  ? `Axon binary file${loaded.items.length > 1 ? 's' : ''}`
                  : loaded.kind === 'fig'
                    ? `MATLAB figure${loaded.items.length > 1 ? 's' : ''}: ${loaded.items.map((it) => { const d = describeMatlabFig(it.fig); return `${d.axes} axes, ${d.lines} lines`; }).join('; ')}`
                  : loaded.kind === 'suite2p'
                    ? 'Suite2p output'
                    : loaded.kind === 'fiji'
                      ? 'Fiji Multi Measure table'
                      : 'Table with one column per sweep or ROI'}
              </div>
              <Field label={(loaded.kind === 'abf' || loaded.kind === 'fig') && loaded.items.length > 1 ? 'Name prefix' : 'Name'}>
                <input className="sc-input tr-text" aria-label="Recording name" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Group">
                <input className="sc-input tr-text" aria-label="Group" placeholder="e.g. WT or KO" value={group} onChange={(e) => setGroup(e.target.value)} />
              </Field>
              {!((loaded.kind === 'abf' || loaded.kind === 'fig') && loaded.items.length > 1) && (
                <Field label="Cell / animal">
                  <input className="sc-input tr-text" aria-label="Cell id" value={cellId} onChange={(e) => setCellId(e.target.value)} />
                </Field>
              )}

              {loaded.kind === 'grid' && gridData && detection && (
                <>
                  {loaded.workbook && loaded.workbook.sheets.length > 1 && (
                    <Field label="Sheet">
                      <Choice
                        ariaLabel="Sheet"
                        value={String(sheet)}
                        options={loaded.workbook.sheets.map((sh, i) => ({ value: String(i), label: sh.name }))}
                        onChange={(v) => setSheet(Number(v))}
                      />
                    </Field>
                  )}
                  <Field label="Kind">
                    <Choice
                      ariaLabel="Kind of recording"
                      value={modality}
                      options={[
                        { value: 'ephys', label: 'Electrophysiology' },
                        { value: 'imaging', label: 'Imaging / fluorescence' },
                      ]}
                      onChange={setModality}
                    />
                  </Field>
                  <Field label="Time">
                    <Choice
                      ariaLabel="Time column"
                      value={timeCol}
                      options={[
                        {
                          value: 'auto',
                          label:
                            detection.timeColumn !== null
                              ? `Column "${gridData.headers[detection.timeColumn] || detection.timeColumn + 1}"`
                              : 'No time column: enter the interval',
                        },
                        { value: 'none', label: 'No time column' },
                        ...gridData.headers.map((h, i) => ({ value: String(i), label: `Column ${i + 1}${h ? `: ${h}` : ''}` })),
                      ]}
                      onChange={setTimeCol}
                    />
                  </Field>
                  {(timeCol === 'none' || (timeCol === 'auto' && detection.timeColumn === null)) && (
                    <Field label="Interval">
                      <NumField ariaLabel="Sampling interval" value={sampleInterval} min={1e-9} onCommit={(v) => v && setSampleInterval(v)} />
                    </Field>
                  )}
                  <Field label="Time unit">
                    <Choice
                      ariaLabel="Time unit"
                      value={timeUnit}
                      options={[
                        { value: 'us', label: 'µs' },
                        { value: 'ms', label: 'ms' },
                        { value: 's', label: 's' },
                      ]}
                      onChange={setTimeUnit}
                    />
                  </Field>
                  <Field label="Signal">
                    <input className="sc-input tr-text" aria-label="Signal name" placeholder={modality === 'imaging' ? 'F' : 'Im'} value={channelName} onChange={(e) => setChannelName(e.target.value)} />
                    <input className="sc-input tr-num" style={{ width: 56 }} aria-label="Signal unit" placeholder={modality === 'imaging' ? 'a.u.' : 'pA'} value={unit} onChange={(e) => setUnit(e.target.value)} />
                  </Field>
                  {detection.irregular && <div className="tr-warn">The time column is not evenly spaced; samples are taken as evenly spaced at its median step.</div>}
                </>
              )}

              {loaded.kind === 'fiji' && (
                <>
                  <Field label="Values">
                    <Choice
                      ariaLabel="Measurement column"
                      value={measurement}
                      options={['Mean', 'IntDen', 'RawIntDen', 'Median', 'Max', 'Min']
                        .filter((m) => fijiMeasurementColumns(loaded.headers, m).length > 0)
                        .map((m) => ({ value: m, label: `${m} (${fijiMeasurementColumns(loaded.headers, m).length} ROIs)` }))}
                      onChange={setMeasurement}
                    />
                  </Field>
                  <Field label="Frame interval">
                    <NumField ariaLabel="Frame interval" value={sampleInterval} min={1e-9} onCommit={(v) => v && setSampleInterval(v)} />
                    <Choice
                      ariaLabel="Time unit"
                      value={timeUnit}
                      options={[
                        { value: 'ms', label: 'ms' },
                        { value: 's', label: 's' },
                      ]}
                      onChange={setTimeUnit}
                    />
                  </Field>
                </>
              )}

              {loaded.kind === 'fig' && (() => {
                const d = describeMatlabFig(loaded.items[0]!.fig);
                return (
                  <>
                    <Field label="Kind">
                      <Choice
                        ariaLabel="Kind of recording"
                        value={modality}
                        options={[
                          { value: 'ephys', label: 'Electrophysiology' },
                          { value: 'imaging', label: 'Imaging / fluorescence' },
                        ]}
                        onChange={setModality}
                      />
                    </Field>
                    <Field label="x values in">
                      <Choice
                        ariaLabel="Time unit"
                        value={timeUnit}
                        options={[
                          { value: 'us', label: 'µs' },
                          { value: 'ms', label: 'ms' },
                          { value: 's', label: 's' },
                        ]}
                        onChange={setTimeUnit}
                      />
                    </Field>
                    <Field label="Signal">
                      <input className="sc-input tr-text" aria-label="Signal name" placeholder={d.channelName ?? (modality === 'imaging' ? 'F' : 'Im')} value={channelName} onChange={(e) => setChannelName(e.target.value)} />
                      <input className="sc-input tr-num" style={{ width: 56 }} aria-label="Signal unit" placeholder={d.unit ?? (modality === 'imaging' ? 'a.u.' : 'pA')} value={unit} onChange={(e) => setUnit(e.target.value)} />
                    </Field>
                    {!d.timeUnit && <div className="tr-muted">The figure has no time label: check the unit of the x values.</div>}
                    {(result.notes ?? []).map((n) => (
                      <div key={n} className="tr-muted">
                        {n}
                      </div>
                    ))}
                  </>
                );
              })()}

              {loaded.kind === 'suite2p' && (
                <>
                  <Field label="Frame rate" unit="Hz">
                    <NumField ariaLabel="Frame rate" value={frameRate} min={1e-6} onCommit={(v) => v && setFrameRate(v)} />
                  </Field>
                  {loaded.iscell ? (
                    <label className="tr-check">
                      <input type="checkbox" checked={onlyCells} onChange={(e) => setOnlyCells(e.target.checked)} /> Only ROIs classified as cells (iscell)
                    </label>
                  ) : (
                    <div className="tr-muted">No iscell.npy: every ROI is imported.</div>
                  )}
                  {loaded.Fneu ? (
                    <Field label="Neuropil">
                      <label className="tr-check">
                        <input type="checkbox" checked={useNeuropil} onChange={(e) => setUseNeuropil(e.target.checked)} /> F − factor × Fneu
                      </label>
                      <NumField ariaLabel="Neuropil factor" value={neuropil} min={0} max={2} width={52} onCommit={(v) => v !== null && setNeuropil(v)} />
                    </Field>
                  ) : (
                    <div className="tr-muted">No Fneu.npy: no neuropil correction.</div>
                  )}
                </>
              )}

              {isImaging && (
                <>
                  <Field label="ΔF/F₀">
                    <Choice
                      ariaLabel="F0 method"
                      value={dff}
                      options={[
                        { value: 'none', label: 'Keep raw F' },
                        { value: 'percentile', label: 'F₀ = running low percentile' },
                        { value: 'baseline_mean', label: 'F₀ = mean of a baseline window' },
                      ]}
                      onChange={setDff}
                    />
                  </Field>
                  {dff === 'percentile' && (
                    <Field label="Percentile, window" unit={tu}>
                      <NumField ariaLabel="Percentile" value={pct} min={0} max={100} width={44} onCommit={(v) => v !== null && setPct(v)} />
                      <NumField ariaLabel="Running window" value={pctWindow} min={0} width={56} onCommit={(v) => v !== null && setPctWindow(v)} />
                    </Field>
                  )}
                  {dff === 'baseline_mean' && (
                    <Field label="Baseline window" unit={tu}>
                      <NumField ariaLabel="Baseline start" value={f0Start} width={52} onCommit={(v) => v !== null && setF0Start(v)} />
                      <span className="tr-dash">–</span>
                      <NumField ariaLabel="Baseline end" value={f0End} width={52} onCommit={(v) => v !== null && setF0End(v)} />
                    </Field>
                  )}
                  {dff !== 'none' && (
                    <label className="tr-check">
                      <input type="checkbox" checked={asPercent} onChange={(e) => setAsPercent(e.target.checked)} /> Express as percent
                    </label>
                  )}
                  <div className="tr-muted">These become editable steps in the recording's processing list.</div>
                </>
              )}
            </div>

            <div className="tr-import-preview">
              {result.error && <div className="tr-warn">{result.error}</div>}
              {result.sets.length > 0 && (
                <>
                  {preview && <SceneSvg doc={preview} className="tr-preview-scene" />}
                  <table className="tr-grid tr-import-summary">
                    <thead>
                      <tr>
                        <th>Recording</th>
                        <th>Rate</th>
                        <th>{result.sets[0]!.modality === 'imaging' ? 'ROIs' : 'Sweeps'}</th>
                        <th>Length</th>
                        <th>Channels</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.sets.map((set) => (
                        <tr key={set.id}>
                          <th>{set.name}</th>
                          <td>{formatHz(traceSampleRateHz(set))}</td>
                          <td>{set.sweeps.length}</td>
                          <td>
                            {formatValue(traceSetDuration(set))} {TRACE_TIME_UNIT_LABEL[set.timeUnit]}
                          </td>
                          <td className="txt">
                            {set.channels.map((c) => `${c.name}${c.unit ? ` (${c.unit})` : ''}${c.role === 'command' ? ' command' : ''}`).join(', ')}
                            {set.protocol ? ' · protocol' : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
