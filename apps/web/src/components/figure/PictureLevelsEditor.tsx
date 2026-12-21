/**
 * Linear brightness and contrast of one picture (or one piece of a spliced picture). Only
 * linear changes are offered, applied the same way to every pixel, as journals require: no
 * gamma, no curves, no local edits. "Auto" sets black and white from the picture's own levels.
 */
import { useEffect, useState } from 'react';
import {
  brightnessContrastOf,
  describePictureLevels,
  levelsFromBrightnessContrast,
  pictureLevelsLinear,
  type PictureLevels,
  type WorkspaceAsset,
} from '@sigcurve/stat-core';

/** Black and white points that leave 0.35 % of pixels clipped at each end (like ImageJ's Auto). */
async function autoLevels(asset: WorkspaceAsset): Promise<{ black: number; white: number } | null> {
  if (typeof document === 'undefined' || !asset.data) return null;
  const img = new Image();
  img.src = `data:${asset.mimeType};base64,${asset.data}`;
  try {
    await img.decode();
  } catch {
    return null;
  }
  const scale = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return null;
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 8) continue;
    hist[Math.round((d[i] + d[i + 1] + d[i + 2]) / 3)] += 1;
    n += 1;
  }
  if (!n) return null;
  const clip = n * 0.0035;
  let lo = 0;
  for (let acc = 0; lo < 255 && acc + hist[lo] <= clip; lo++) acc += hist[lo];
  let hi = 255;
  for (let acc = 0; hi > 0 && acc + hist[hi] <= clip; hi--) acc += hist[hi];
  if (hi - lo < 4) return null;
  return { black: lo / 255, white: hi / 255 };
}

export interface PictureLevelsEditorProps {
  levels: PictureLevels | undefined;
  asset: WorkspaceAsset | undefined;
  /** `final` is false while a slider is being dragged. */
  onChange: (levels: PictureLevels | undefined, final: boolean) => void;
  testId?: string;
}

export function PictureLevelsEditor({ levels, asset, onChange, testId = 'picture-levels' }: PictureLevelsEditorProps) {
  const bc = brightnessContrastOf(levels);
  const [draft, setDraft] = useState<{ brightness: number; contrast: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(null), [levels]);
  const shown = draft ?? bc;
  const invert = levels?.invert === true;
  const changed = Boolean(pictureLevelsLinear(levels));
  const set = (b: number, c: number, final: boolean) => {
    setDraft(final ? null : { brightness: b, contrast: c });
    onChange(levelsFromBrightnessContrast(b, c, invert), final);
  };
  const slider = (label: string, key: 'brightness' | 'contrast') => {
    const value = Math.round(shown[key] * 100);
    const apply = (v: number, final: boolean) =>
      key === 'brightness' ? set(v / 100, shown.contrast, final) : set(shown.brightness, v / 100, final);
    return (
      <label style={{ display: 'grid', gridTemplateColumns: '64px 1fr 34px', alignItems: 'center', gap: 6, fontSize: 11 }}>
        <span style={{ color: 'var(--mute)' }}>{label}</span>
        <input
          type="range"
          min={-100}
          max={100}
          step={1}
          value={value}
          aria-label={label}
          data-testid={`${testId}-${key}`}
          onChange={(e) => apply(Number(e.target.value), false)}
          onPointerUp={(e) => apply(Number((e.target as HTMLInputElement).value), true)}
          onKeyUp={(e) => apply(Number((e.target as HTMLInputElement).value), true)}
          onDoubleClick={() => apply(0, true)}
          title="Double-click to reset"
        />
        <span className="sc-mono" style={{ fontSize: 10.5, textAlign: 'right' }}>
          {value > 0 ? `+${value}` : value}
        </span>
      </label>
    );
  };
  return (
    <div data-testid={testId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {slider('Brightness', 'brightness')}
      {slider('Contrast', 'contrast')}
      <div className="sc-row" style={{ gap: 6, alignItems: 'center' }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
          <input
            type="checkbox"
            checked={invert}
            data-testid={`${testId}-invert`}
            onChange={(e) => {
              const base = levels ?? { black: 0, white: 1 };
              const next = { black: base.black, white: base.white, ...(e.target.checked ? { invert: true } : {}) };
              onChange(pictureLevelsLinear(next) ? next : undefined, true);
            }}
          />
          Invert
        </label>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="sc-btn sc-btn-ghost sc-btn-sm"
          data-testid={`${testId}-auto`}
          disabled={!asset || busy}
          title="Set black and white from this picture's darkest and lightest pixels (0.35 % clipped at each end)"
          onClick={async () => {
            if (!asset) return;
            setBusy(true);
            try {
              const auto = await autoLevels(asset);
              if (auto) onChange({ ...auto, ...(invert ? { invert: true } : {}) }, true);
            } finally {
              setBusy(false);
            }
          }}
        >
          Auto
        </button>
        <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" data-testid={`${testId}-reset`} disabled={!changed} onClick={() => onChange(undefined, true)}>
          Reset
        </button>
      </div>
      <div className="sc-section-muted" style={{ fontSize: 10.5 }}>
        {changed ? `Linear: ${describePictureLevels(levels)}.` : 'Linear only: the same change for every pixel.'}
      </div>
    </div>
  );
}
