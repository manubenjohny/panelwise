/**
 * Insert ▸ Frame strip from a stack: choose a time-lapse, calcium-imaging movie or z-stack
 * (multi-frame TIFF), pick frames (every Nth or a list), and add them to a figure side by side at
 * one display range, with times, the scale bar on the last frame and an optional colour bar.
 */
import { useMemo, useRef, useState } from 'react';
import {
  FRAME_STRIP_LUTS,
  FRAME_STRIP_MAX_FRAMES,
  FRAME_TIME_UNITS,
  addPanelToLayout,
  describeFrameList,
  everyNthFrame,
  frameTimeLabel,
  parseFrameList,
  respacePicturePanel,
  type ImageFrameStrip,
  type LayoutPanel,
  type LayoutSpec,
} from '@sigcurve/stat-core';
import { useStudio } from '../../store/workspaceStore';
import { buildFrameStripPicture, closeFrameStripDialog, loadStackFile, useFrameStripDialog, type LoadedStack } from '../../store/frameStrip';
import { Modal } from '../UI';
import { Check, NumberInput, Row, Segmented, TextInput } from './panelFields';

const ARRANGE: Array<{ id: NonNullable<ImageFrameStrip['layout']>; label: string }> = [
  { id: 'row', label: 'Row' },
  { id: 'column', label: 'Column' },
  { id: 'grid', label: 'Grid' },
];

export function FrameStripDialogHost() {
  const st = useFrameStripDialog();
  if (!st.open) return null;
  return <FrameStripDialog key={st.nonce} layoutId={st.layoutId} />;
}

function FrameStripDialog({ layoutId }: { layoutId: string | null }) {
  const s = useStudio();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [stack, setStack] = useState<LoadedStack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [channel, setChannel] = useState(1);
  const [mode, setMode] = useState<'every' | 'list'>('every');
  const [start, setStart] = useState(1);
  const [step, setStep] = useState(1);
  const [count, setCount] = useState(5);
  const [listText, setListText] = useState('');
  const [lut, setLut] = useState<NonNullable<ImageFrameStrip['lut']>>('grey');
  const [arrange, setArrange] = useState<NonNullable<ImageFrameStrip['layout']>>('row');
  const [columns, setColumns] = useState<number | undefined>(undefined);
  const [gapMm, setGapMm] = useState(1);
  const [interval, setFrameInterval] = useState<number | undefined>(undefined);
  const [unit, setUnit] = useState<NonNullable<ImageFrameStrip['timeUnit']>>('s');
  const [times, setTimes] = useState(true);
  const [zeroFrame, setZeroFrame] = useState(1);
  const [colorBar, setColorBar] = useState(false);
  const [barLabel, setBarLabel] = useState('');

  const total = stack?.info.frames ?? 0;
  const chosen = useMemo(() => {
    if (!stack) return { frames: [] as number[], error: null as string | null };
    if (mode === 'list') return parseFrameList(listText, total);
    const end = Math.min(total, start + (Math.max(1, count) - 1) * Math.max(1, step));
    return { frames: everyNthFrame(total, step, start, end), error: null };
  }, [stack, mode, listText, total, start, step, count]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const loaded = await loadStackFile(file);
      setStack(loaded);
      const { info } = loaded;
      setChannel(1);
      // Start with about six frames spread over the stack.
      const n = Math.min(6, info.frames);
      setStart(1);
      setStep(Math.max(1, Math.floor((info.frames - 1) / Math.max(1, n - 1))));
      setCount(n);
      setListText(everyNthFrame(info.frames, Math.max(1, Math.floor((info.frames - 1) / Math.max(1, n - 1))), 1, info.frames, n).join(', '));
      setFrameInterval(info.frameInterval);
      setUnit(info.timeUnit ?? 's');
      setTimes(info.axis === 'time' || Boolean(info.frameInterval));
      setZeroFrame(1);
    } catch (e) {
      setStack(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const target = (): LayoutSpec => {
    const cur = s.workspace.layouts;
    return (layoutId ? cur.find((l) => l.id === layoutId) : undefined) ?? s.activeLayout ?? cur[0] ?? s.addFigure();
  };

  const add = () => {
    if (!stack || chosen.frames.length === 0) return;
    setBusy(true);
    try {
      const imported = buildFrameStripPicture(stack, {
        frames: chosen.frames,
        channel,
        lut,
        layout: arrange,
        columns: arrange === 'grid' ? columns : undefined,
        gapMm,
        frameInterval: interval,
        timeUnit: unit,
        timeStamps: times,
        zeroFrame,
        colorBar,
        colorBarLabel: barLabel,
      });
      const layout = target();
      const m = layout.marginMm;
      const avail = layout.widthMm - m.left - m.right;
      // A row of frames spans the page; a column or grid starts at half its width.
      const w = arrange === 'row' && chosen.frames.length >= 3 ? avail : Math.min(avail, Math.max(40, avail / 2));
      const panel: LayoutPanel = {
        id: `panel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        plotId: '',
        content: imported.content,
        xMm: m.left,
        yMm: m.top,
        widthMm: Math.round(w * 10) / 10,
        heightMm: Math.round(Math.max(10, Math.min(layout.heightMm, w * imported.aspect + 4)) * 10) / 10,
      };
      const n = chosen.frames.length;
      s.commitWorkspace(
        (prev) => {
          const assets = [...(prev.assets ?? []), ...imported.assets];
          return {
            ...prev,
            assets,
            layouts: prev.layouts.map((l) => (l.id === layout.id ? respacePicturePanel(addPanelToLayout(l, panel).layout, panel.id, { assets }) : l)),
          };
        },
        { action: 'edit_layout', targetId: layout.id, summary: `Added frame strip (${n} frame${n === 1 ? '' : 's'} of "${stack.name}")` },
      );
      s.setSelection('layouts', layout.id);
      s.setSelectedElement({ kind: 'panel', id: panel.id });
      const note = imported.warnings.length ? `: ${imported.warnings.join('; ')}` : '';
      s.notify(`Added ${n} frame${n === 1 ? '' : 's'} of "${stack.name}"${note}`);
      closeFrameStripDialog();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const info = stack?.info;
  const axisName = info?.axis === 'z' ? 'z-slices' : info?.axis === 'time' ? 'time points' : 'frames';
  const timePreview =
    times && interval && interval > 0
      ? chosen.frames
          .slice(0, 6)
          .map((f) => frameTimeLabel({ frameInterval: interval, timeUnit: unit, zeroFrame }, f))
          .join(', ') + (chosen.frames.length > 6 ? ', …' : '')
      : null;

  return (
    <Modal
      id="frame-strip"
      title="Frame strip from a stack"
      subtitle="Chosen frames of a time-lapse, calcium-imaging movie or z-stack, side by side at one display range"
      close={closeFrameStripDialog}
      footer={
        <>
          <span style={{ flex: 1, fontSize: 11.5, color: 'var(--mute)' }}>
            {stack ? `${chosen.frames.length} frame${chosen.frames.length === 1 ? '' : 's'} chosen` : busy ? 'Reading…' : 'No stack chosen'}
          </span>
          <button type="button" className="sc-btn sc-btn-ghost" onClick={closeFrameStripDialog}>
            Cancel
          </button>
          <button
            type="button"
            className="sc-btn sc-btn-primary"
            data-testid="frame-strip-add"
            disabled={!stack || chosen.frames.length === 0 || busy}
            onClick={add}
          >
            Add to figure
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 380 }} data-testid="frame-strip-dialog">
        <div className="sc-row" style={{ gap: 8 }}>
          <button type="button" className="sc-btn sc-btn-sm" data-testid="frame-strip-choose" disabled={busy} onClick={() => inputRef.current?.click()}>
            {stack ? 'Choose another stack…' : 'Choose a stack (TIFF)…'}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".tif,.tiff"
            data-testid="frame-strip-file"
            style={{ display: 'none' }}
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {stack && (
            <span className="sc-mono" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={stack.name}>
              {stack.name}
            </span>
          )}
        </div>
        {error && (
          <div role="alert" data-testid="frame-strip-error" style={{ fontSize: 12, color: '#a12a2a' }}>
            {error}
          </div>
        )}
        {info && (
          <>
            <div className="sc-section-muted" style={{ fontSize: 11.5 }} data-testid="frame-strip-info">
              {info.frames} {axisName} · {info.width}×{info.height} px · {info.wide ? '32-bit' : `${info.bitDepth}-bit`}
              {info.channels > 1 ? ` · ${info.channels} channels` : ''}
              {info.frameInterval ? ` · ${Number(info.frameInterval.toPrecision(6))} ${info.timeUnit ?? 's'} between frames (from the file)` : ''}
              {info.umPerPixel ? ` · ${Number(info.umPerPixel.toPrecision(4))} µm per pixel` : ''}
              {info.notes.length ? ` · ${info.notes.join('; ')}` : ''}
            </div>
            {info.channels > 1 && (
              <Row label="Channel">
                <select className="sc-select" aria-label="Channel" data-testid="frame-strip-channel" value={channel} onChange={(e) => setChannel(Number(e.target.value))}>
                  {info.channelNames.map((n, i) => (
                    <option key={i} value={i + 1}>
                      {n}
                    </option>
                  ))}
                </select>
              </Row>
            )}
            <Row label="Frames">
              <Segmented
                label="How frames are chosen"
                value={mode}
                options={[
                  { id: 'every', label: 'Every Nth' },
                  { id: 'list', label: 'List' },
                ]}
                onChange={setMode}
              />
            </Row>
            {mode === 'every' ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5, color: 'var(--mute)' }}>
                  <span>From frame</span>
                  <NumberInput value={start} min={1} max={total} step={1} ariaLabel="First frame" testId="frame-strip-start" onCommit={(v) => setStart(Math.round(v ?? 1))} />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5, color: 'var(--mute)' }}>
                  <span>Every</span>
                  <NumberInput value={step} min={1} max={total} step={1} ariaLabel="Take every Nth frame" testId="frame-strip-step" onCommit={(v) => setStep(Math.max(1, Math.round(v ?? 1)))} />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5, color: 'var(--mute)' }}>
                  <span>Frames</span>
                  <NumberInput value={count} min={1} max={FRAME_STRIP_MAX_FRAMES} step={1} ariaLabel="Number of frames" testId="frame-strip-count" onCommit={(v) => setCount(Math.max(1, Math.round(v ?? 1)))} />
                </label>
              </div>
            ) : (
              <TextInput value={listText} placeholder="e.g. 1, 10, 20 or 1-100/10" ariaLabel="Frames to show" testId="frame-strip-list" drawn={false} onCommit={setListText} />
            )}
            <div className="sc-section-muted" style={{ fontSize: 11 }} data-testid="frame-strip-chosen">
              {chosen.frames.length ? `Frames ${describeFrameList(chosen.frames)}` : 'No frames chosen'}
              {chosen.error ? ` · ${chosen.error}` : ''}
            </div>
            <Row label="Colours">
              <select className="sc-select" aria-label="Frame colours" data-testid="frame-strip-dialog-lut" value={lut} onChange={(e) => setLut(e.target.value as NonNullable<ImageFrameStrip['lut']>)}>
                {FRAME_STRIP_LUTS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Arrange">
              <Segmented label="Frame arrangement" value={arrange} options={ARRANGE} onChange={setArrange} />
            </Row>
            {arrange === 'grid' && (
              <Row label="Columns">
                <NumberInput value={columns} min={1} max={FRAME_STRIP_MAX_FRAMES} step={1} placeholder="auto" ariaLabel="Columns" onCommit={(v) => setColumns(v ? Math.round(v) : undefined)} />
              </Row>
            )}
            <Row label="Gap (mm)">
              <NumberInput value={gapMm} min={0} max={20} step={0.25} ariaLabel="Gap between frames in mm" testId="frame-strip-dialog-gap" onCommit={(v) => setGapMm(v ?? 1)} />
            </Row>
            <Check checked={times} label="Time on each frame" testId="frame-strip-dialog-times" onChange={setTimes} />
            {times && (
              <>
                <Row label="Frame interval">
                  {/* Number and unit share the value column (no wider than the other fields). */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 4, alignItems: 'center' }}>
                    <NumberInput value={interval} min={0} placeholder="e.g. 0.5" ariaLabel="Time between frames" testId="frame-strip-dialog-interval" onCommit={(v) => setFrameInterval(v && v > 0 ? v : undefined)} />
                    <select className="sc-select" aria-label="Time unit" value={unit} onChange={(e) => setUnit(e.target.value as NonNullable<ImageFrameStrip['timeUnit']>)}>
                      {FRAME_TIME_UNITS.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </Row>
                <Row label="Time 0 at frame">
                  <NumberInput value={zeroFrame} step={1} ariaLabel="Frame shown as time 0" onCommit={(v) => setZeroFrame(Math.round(v ?? 1))} />
                </Row>
                <div className="sc-section-muted" style={{ fontSize: 11 }}>
                  {timePreview ? `Times: ${timePreview}` : 'Enter the time between frames to write the times.'}
                </div>
              </>
            )}
            <Check checked={colorBar} label="Colour bar for the display range" testId="frame-strip-dialog-colorbar" onChange={setColorBar} />
            {colorBar && (
              <Row label="Bar title">
                <TextInput value={barLabel} placeholder="e.g. F (a.u.)" ariaLabel="Colour bar title" onCommit={setBarLabel} />
              </Row>
            )}
            <div className="sc-section-muted" style={{ fontSize: 10.5 }}>
              The frames are kept with their raw values. All frames share one linear display range (ImageJ-style Auto, changeable on the panel's card); the
              scale bar goes on the last frame.
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
