/** Title above a panel: its own text, on a shaded bar of any colour. */
import {
  figureTypography,
  readableTextColor,
  setPanelTitle,
  type LayoutPanel,
  type LayoutSpec,
  type PanelTitle,
} from '@sigcurve/stat-core';
import { Check, NumberInput, Row, Segmented, TextInput } from './panelFields';
import { FontField } from './FigureTextMenu';

/** Changes without a summary are joined into one undo step (dragging in a colour picker). */
type OnLayout = (fn: (l: LayoutSpec) => LayoutSpec, summary?: string) => void;

const DEFAULT_SHADE = '#E3E3E6';
const HEX = /^#[0-9a-f]{6}$/i;
const titled = (p: LayoutPanel) => Boolean(p.title?.text.trim());

function ColorInput({ value, label, testId, onChange }: { value: string; label: string; testId: string; onChange: (hex: string) => void }) {
  return (
    <input
      type="color"
      aria-label={label}
      title={label}
      data-testid={testId}
      value={HEX.test(value) ? value.toLowerCase() : '#000000'}
      onChange={(e) => onChange(e.target.value.toUpperCase())}
      style={{ width: 34, height: 22, padding: 0, border: '1px solid var(--edge)', borderRadius: 4, background: 'transparent', cursor: 'pointer' }}
    />
  );
}

export function PanelTitleFields({ layout, panel, onLayout }: { layout: LayoutSpec; panel: LayoutPanel; onLayout: OnLayout }) {
  const t = panel.title;
  const others = layout.panels.filter((p) => p.id !== panel.id && titled(p));
  const set = (next: PanelTitle | undefined, summary?: string) => onLayout((l) => setPanelTitle(l, panel.id, next), summary);
  const patch = (change: Partial<PanelTitle>, summary?: string) => {
    if (!t) return;
    const next = { ...t, ...change };
    for (const k of Object.keys(next) as Array<keyof PanelTitle>) if (next[k] === undefined) delete next[k];
    set(next, summary);
  };
  const setText = (text: string) => {
    if (!text.trim()) return set(undefined, 'Removed panel title');
    // A new title looks like the ones already in the figure.
    const { text: _text, ...style } = t ?? others[others.length - 1]?.title ?? { text: '', fill: DEFAULT_SHADE };
    void _text;
    set({ ...style, text: text.trim() }, t ? 'Changed panel title' : 'Added panel title');
  };
  const ink = t?.color ?? (t?.fill ? readableTextColor(t.fill) : '#111114');
  return (
    <>
      <Row label="Title">
        <TextInput value={t?.text ?? ''} ariaLabel="Panel title" placeholder="None" testId="panel-title-text" onCommit={setText} />
      </Row>
      {t && (
        <>
          <Row label="Shading">
            <div className="sc-row" style={{ gap: 8 }}>
              <ColorInput value={t.fill ?? DEFAULT_SHADE} label="Title shading colour" testId="panel-title-fill" onChange={(fill) => patch({ fill })} />
              <Check
                checked={!t.fill}
                label="None"
                testId="panel-title-no-fill"
                onChange={(none) => patch({ fill: none ? undefined : DEFAULT_SHADE }, none ? 'Removed title shading' : 'Added title shading')}
              />
            </div>
          </Row>
          <Row label="Text colour">
            <div className="sc-row" style={{ gap: 8 }}>
              <ColorInput value={ink} label="Title text colour" testId="panel-title-color" onChange={(color) => patch({ color })} />
              <Check
                checked={!t.color}
                label="Automatic"
                testId="panel-title-auto-color"
                onChange={(auto) => patch({ color: auto ? undefined : ink }, 'Changed title text colour')}
              />
            </div>
          </Row>
          <Row label="Font">
            <FontField
              value={t.fontFamily}
              figureFont={figureTypography(layout).fontFamily}
              ariaLabel="Title font"
              testId="panel-title-font"
              onChange={(fontFamily) => patch({ fontFamily }, 'Changed title font')}
            />
          </Row>
          <Row label="Size (pt)">
            <NumberInput
              value={t.fontSizePt ?? figureTypography(layout).annotationSizePt}
              min={4}
              max={36}
              step={0.5}
              ariaLabel="Title size in points"
              testId="panel-title-size"
              onCommit={(v) => patch({ fontSizePt: v === figureTypography(layout).annotationSizePt ? undefined : v }, 'Changed title size')}
            />
          </Row>
          <Row label="Align">
            <Segmented
              label="Title alignment"
              value={t.align ?? 'center'}
              options={[
                { id: 'left', label: 'Left' },
                { id: 'center', label: 'Centre' },
                { id: 'right', label: 'Right' },
              ]}
              onChange={(align) => patch({ align }, 'Aligned panel title')}
            />
          </Row>
          <div className="sc-row" style={{ gap: 12 }}>
            <Check checked={t.bold !== false} label="Bold" onChange={(bold) => patch({ bold: bold ? undefined : false }, 'Changed title weight')} />
            <Check checked={t.italic === true} label="Italic" onChange={(italic) => patch({ italic: italic || undefined }, 'Changed title style')} />
          </div>
          {others.length > 0 && (
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid="panel-title-apply-all"
              title="Give every panel title in this figure this shading, colour, size and alignment"
              onClick={() => {
                const { text: _text, ...style } = t;
                void _text;
                onLayout(
                  (l) => others.reduce((acc, p) => setPanelTitle(acc, p.id, { ...style, text: p.title!.text }), l),
                  'Used one style for all panel titles',
                );
              }}
            >
              Use this style for all titles
            </button>
          )}
        </>
      )}
    </>
  );
}
