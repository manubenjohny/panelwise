/**
 * Export a graph or figure as a picture: a resolution (typed, or one of the usual ones), the
 * size in pixels it gives, and a button for each picture type. The resolution and the JPEG
 * quality are shared by every such control and remembered.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  MAX_PICTURE_DPI,
  MIN_PICTURE_DPI,
  PICTURE_DPI_CHOICES,
  PICTURE_TYPES,
  PICTURE_TYPE_HINT,
  PICTURE_TYPE_LABEL,
  clampJpegQuality,
  clampPictureDpi,
  pictureExportProblem,
  pictureFormat,
  pictureSizePx,
  setPictureExportPrefs,
  usePictureExportPrefs,
  type PictureExportFormat,
} from '../store/pictureExport';
import { Modal } from './UI';

/** A whole-number field that takes what is typed once it is left (or Enter is pressed). */
function NumberBox({
  value,
  min,
  max,
  onCommit,
  testId,
  label,
  width,
}: {
  value: number;
  min: number;
  max: number;
  onCommit: (n: number) => void;
  testId: string;
  label: string;
  width: number;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text);
    if (text.trim() === '' || !Number.isFinite(n)) {
      setText(String(value));
      return;
    }
    onCommit(n);
    setText(String(Math.max(min, Math.min(max, Math.round(n)))));
  };
  return (
    <input
      className="sc-input"
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={1}
      value={text}
      aria-label={label}
      data-testid={testId}
      style={{ width, textAlign: 'right' }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function PictureExport({
  widthMm,
  heightMm,
  onExport,
  disabled,
  testId = 'picture-export',
}: {
  /** Size of what is exported, to show its size in pixels. */
  widthMm: number;
  heightMm: number;
  onExport: (format: PictureExportFormat) => void;
  disabled?: boolean;
  testId?: string;
}) {
  const prefs = usePictureExportPrefs();
  const size = pictureSizePx(widthMm, heightMm, prefs.dpi);
  const known = widthMm > 0 && heightMm > 0;
  const megapixels = (size.width * size.height) / 1e6;
  return (
    <div className="sc-picture-export" data-testid={testId}>
      <div className="sc-picture-export-row">
        <span className="sc-field-label" title="Dots per inch. Journals usually ask for 300 for photographs, 600 for figures with text, 1200 for line art">
          Resolution
        </span>
        <NumberBox
          value={prefs.dpi}
          min={MIN_PICTURE_DPI}
          max={MAX_PICTURE_DPI}
          onCommit={(n) => setPictureExportPrefs({ dpi: clampPictureDpi(n) })}
          testId={`${testId}-dpi`}
          label="Resolution in dots per inch"
          width={64}
        />
        <span className="sc-mono sc-picture-export-unit">dpi</span>
      </div>
      <div className="sc-picture-export-choices" role="group" aria-label="Usual resolutions">
        {PICTURE_DPI_CHOICES.map((dpi) => (
          <button
            key={dpi}
            type="button"
            className="sc-chip"
            aria-pressed={prefs.dpi === dpi}
            data-testid={`${testId}-dpi-${dpi}`}
            onClick={() => setPictureExportPrefs({ dpi })}
          >
            {dpi}
          </button>
        ))}
      </div>
      {known && (
        <div className="sc-picture-export-size sc-mono" data-testid={`${testId}-size`}>
          {size.width.toLocaleString('en-US')} × {size.height.toLocaleString('en-US')} px
          {megapixels >= 1 ? ` · ${megapixels >= 10 ? Math.round(megapixels) : megapixels.toFixed(1)} megapixels` : ''}
        </div>
      )}
      <div className="sc-picture-export-buttons">
        {PICTURE_TYPES.map((type) => {
          const problem = known ? pictureExportProblem(widthMm, heightMm, prefs.dpi, type) : null;
          return (
            <button
              key={type}
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid={`${testId}-${type}`}
              disabled={disabled || problem !== null}
              title={problem ?? `${PICTURE_TYPE_LABEL[type]} at ${prefs.dpi} dpi. ${PICTURE_TYPE_HINT[type]}`}
              onClick={() => onExport(pictureFormat(type, prefs.dpi))}
            >
              {PICTURE_TYPE_LABEL[type]}
            </button>
          );
        })}
      </div>
      {known && pictureExportProblem(widthMm, heightMm, prefs.dpi) && (
        <div className="sc-picture-export-problem" data-testid={`${testId}-problem`}>
          {pictureExportProblem(widthMm, heightMm, prefs.dpi)}
        </div>
      )}
      <div className="sc-picture-export-row sc-picture-export-quality">
        <span className="sc-field-label" title="How closely a JPEG keeps the picture: 100 is closest and largest. PNG and TIFF are always exact">
          JPEG quality
        </span>
        <NumberBox
          value={prefs.jpegQuality}
          min={1}
          max={100}
          onCommit={(n) => setPictureExportPrefs({ jpegQuality: clampJpegQuality(n) })}
          testId={`${testId}-quality`}
          label="JPEG quality, 1 to 100"
          width={64}
        />
        <span className="sc-mono sc-picture-export-unit">%</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The same control as a dialog, for the menus
// ---------------------------------------------------------------------------

export type PictureExportTarget = 'graph' | 'figure';

let dialogState: { target: PictureExportTarget | null; nonce: number } = { target: null, nonce: 0 };
const dialogListeners = new Set<() => void>();
function emitDialog(next: typeof dialogState): void {
  dialogState = next;
  for (const l of dialogListeners) l();
}

/** File ▸ Export Graph / Figure ▸ Picture at Another Resolution… */
export function openPictureExport(target: PictureExportTarget): void {
  emitDialog({ target, nonce: dialogState.nonce + 1 });
}

export function closePictureExport(): void {
  emitDialog({ ...dialogState, target: null });
}

export function usePictureExportTarget(): { target: PictureExportTarget | null; nonce: number } {
  return useSyncExternalStore(
    (cb) => {
      dialogListeners.add(cb);
      return () => dialogListeners.delete(cb);
    },
    () => dialogState,
    () => dialogState,
  );
}

export function PictureExportDialog({
  target,
  name,
  widthMm,
  heightMm,
  onExport,
  close,
}: {
  target: PictureExportTarget;
  name: string;
  widthMm: number;
  heightMm: number;
  onExport: (format: PictureExportFormat) => void;
  close: () => void;
}) {
  return (
    <Modal
      id="picture-export-dialog"
      title={target === 'figure' ? 'Export the figure as a picture' : 'Export the graph as a picture'}
      subtitle={`${name} · ${Math.round(widthMm * 1000) / 1000} × ${Math.round(heightMm * 1000) / 1000} mm`}
      close={close}
      footer={
        <button type="button" className="sc-btn" onClick={close} data-testid="picture-export-close">
          Close
        </button>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12.5, lineHeight: 1.45, minWidth: 300 }}>
        <PictureExport
          widthMm={widthMm}
          heightMm={heightMm}
          testId="picture-export-dialog-control"
          onExport={(format) => {
            onExport(format);
            close();
          }}
        />
        <div style={{ color: 'var(--mute)' }}>
          PNG and TIFF keep every pixel exactly. JPEG is slightly lossy: use it where a JPEG is asked for, and lower its quality for a smaller file. A PDF stays sharp at any size.
        </div>
      </div>
    </Modal>
  );
}
