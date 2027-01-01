/**
 * Labels and marks on a picture: lane labels, size markers, side labels, arrows, asterisks,
 * free text, boxes and lines. Each one is added here (or drawn on the picture page) and then
 * dragged into place on the picture.
 */
import { useEffect, useState } from 'react';
import type {
  ImageAnnotation,
  ImageArrowAnnotation,
  ImageBoxAnnotation,
  ImageLaneLabels,
  ImageLaneRow,
  ImageLineAnnotation,
  ImagePanelContent,
  ImageSizeMarkers,
  ImageTextAnnotation,
} from '@sigcurve/stat-core';
import { Check, NumberInput, Row, Segmented, TextInput } from './panelFields';

const COLORS: Array<{ id: string; label: string }> = [
  { id: '', label: 'Black' },
  { id: '#FFFFFF', label: 'White' },
  { id: '#808080', label: 'Grey' },
  { id: '#E3211C', label: 'Red' },
  { id: '#1A9E3F', label: 'Green' },
  { id: '#1F5FD1', label: 'Blue' },
  { id: '#00AEEF', label: 'Cyan' },
  { id: '#D6249F', label: 'Magenta' },
  { id: '#F5C400', label: 'Yellow' },
];

const DIRECTIONS: Array<{ deg: number; label: string }> = [
  { deg: 180, label: '← Left' },
  { deg: 0, label: '→ Right' },
  { deg: 90, label: '↓ Down' },
  { deg: -90, label: '↑ Up' },
  { deg: 135, label: '↙ Down-left' },
  { deg: 45, label: '↘ Down-right' },
  { deg: -135, label: '↖ Up-left' },
  { deg: -45, label: '↗ Up-right' },
];

export type AddKind = 'lanes' | 'markers' | 'side' | 'arrow' | 'asterisk' | 'text' | 'box' | 'line';

const ADD_BUTTONS: Array<{ kind: AddKind; label: string; title: string }> = [
  { kind: 'lanes', label: 'Lane labels', title: 'Sample names or +/− rows over the lanes of a blot or gel' },
  { kind: 'markers', label: 'Size markers', title: 'Ladder ticks with sizes (kDa, bp) along one side' },
  { kind: 'side', label: 'Side label', title: 'Text beside the picture, e.g. the protein detected in this strip' },
  { kind: 'arrow', label: 'Arrow', title: 'Arrow pointing at a band or a cell' },
  { kind: 'asterisk', label: 'Asterisk', title: 'An asterisk marking a band or a cell' },
  { kind: 'text', label: 'Text', title: 'Text on the picture' },
  { kind: 'box', label: 'Box', title: 'Rectangle marking a region, e.g. the area of an inset' },
  { kind: 'line', label: 'Line', title: 'Straight line, e.g. over a group of lanes' },
];

export const ANNOTATION_KIND_LABEL: Record<ImageAnnotation['kind'], string> = {
  lanes: 'Lane labels',
  markers: 'Size markers',
  arrow: 'Arrow',
  text: 'Text',
  box: 'Box',
  line: 'Line',
};

/** Same direction, whatever the turn count (270° is −90°). */
const sameAngle = (a: number, b: number) => Math.abs((((a - b) % 360) + 360) % 360) < 0.01;
const directionOf = (deg: number) => DIRECTIONS.find((d) => sameAngle(d.deg, deg));

function newId(): string {
  return `an-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

/** Visible part of the picture (u, v), from its crop. */
function visible(c: ImagePanelContent) {
  const cr = c.crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
  return { u0: cr.left, u1: 1 - cr.right, v0: cr.top, v1: 1 - cr.bottom };
}

const numbering = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
const isNumbering = (labels: string[]) => labels.length > 0 && labels.every((s, i) => s === String(i + 1));

/** Lane centres spread across the visible picture, one lane width per lane. */
function spreadLanes(c: ImagePanelContent, n: number): { firstU: number; lastU: number } {
  const v = visible(c);
  const w = (v.u1 - v.u0) / Math.max(1, n);
  return { firstU: v.u0 + w / 2, lastU: v.u1 - w / 2 };
}

function spreadMarks(c: ImagePanelContent, labels: string[]): ImageSizeMarkers['marks'] {
  const v = visible(c);
  const h = v.v1 - v.v0;
  const n = labels.length;
  return labels.map((label, i) => ({ label, v: n === 1 ? v.v0 + h / 2 : v.v0 + h * (0.12 + (0.76 * i) / (n - 1)) }));
}

export function createAnnotation(kind: AddKind, c: ImagePanelContent): ImageAnnotation {
  const v = visible(c);
  const cu = (v.u0 + v.u1) / 2;
  const cv = (v.v0 + v.v1) / 2;
  const id = newId();
  switch (kind) {
    case 'lanes':
      return { kind: 'lanes', id, laneCount: 4, ...spreadLanes(c, 4), rows: [{ labels: numbering(4) }] };
    case 'markers':
      return { kind: 'markers', id, side: 'left', unit: 'kDa', marks: [] };
    case 'side':
      return { kind: 'text', id, u: v.u0, v: cv, text: 'Label', outside: 'right' };
    case 'arrow':
      return { kind: 'arrow', id, u: cu, v: cv, angleDeg: 180 };
    case 'asterisk':
      return { kind: 'text', id, u: cu, v: cv, text: '*', fontSizePt: 10 };
    case 'text':
      return { kind: 'text', id, u: cu, v: cv, text: 'Text' };
    case 'box': {
      const du = (v.u1 - v.u0) * 0.15;
      const dv = (v.v1 - v.v0) * 0.15;
      return { kind: 'box', id, u0: cu - du, v0: cv - dv, u1: cu + du, v1: cv + dv };
    }
    case 'line': {
      const du = (v.u1 - v.u0) * 0.15;
      return { kind: 'line', id, u0: cu - du, v0: cv, u1: cu + du, v1: cv };
    }
  }
}

export function annotationName(a: ImageAnnotation): string {
  if (a.kind === 'text') return a.outside ? 'Side label' : a.text.trim() === '*' ? 'Asterisk' : 'Text';
  return ANNOTATION_KIND_LABEL[a.kind];
}

function annotationSummary(a: ImageAnnotation): string {
  switch (a.kind) {
    case 'lanes':
      return `${a.laneCount} lanes`;
    case 'markers':
      return a.marks.length ? a.marks.map((m) => m.label).join(', ') + (a.unit ? ` ${a.unit}` : '') : 'no sizes yet';
    case 'arrow':
      return a.label?.trim() || (directionOf(a.angleDeg)?.label.split(' ')[0] ?? '');
    case 'text':
      return a.text.trim() === '*' && !a.outside ? '' : a.text;
    case 'box':
    case 'line':
      return a.dashed ? 'dashed' : '';
  }
}

function ColorSelect({ value, onChange, label }: { value: string | undefined; onChange: (v: string | undefined) => void; label: string }) {
  const v = (value ?? '').toUpperCase();
  const known = COLORS.some((c) => c.id === v);
  return (
    <select className="sc-select" aria-label={label} value={known ? v : 'custom'} onChange={(e) => onChange(e.target.value || undefined)}>
      {COLORS.map((c) => (
        <option key={c.id || 'ink'} value={c.id}>
          {c.label}
        </option>
      ))}
      {!known && <option value="custom">{value}</option>}
    </select>
  );
}

const hint = (text: string) => (
  <div className="sc-section-muted" style={{ fontSize: 11, lineHeight: 1.35 }}>
    {text}
  </div>
);

const splitList = (s: string) => s.split(',').map((t) => t.trim());

function LaneRowEditor({
  row,
  index,
  onChange,
  onRemove,
}: {
  row: ImageLaneRow;
  index: number;
  onChange: (r: ImageLaneRow) => void;
  onRemove?: () => void;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 0 4px 6px', borderLeft: '2px solid var(--edge)' }}>
      <div className="sc-spread">
        <span className="sc-field-label">Row {index + 1}</span>
        {onRemove && (
          <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" onClick={onRemove} aria-label={`Remove row ${index + 1}`}>
            Remove row
          </button>
        )}
      </div>
      <TextInput
        value={row.labels.join(', ')}
        ariaLabel={`Row ${index + 1} labels, separated by commas`}
        placeholder="WT, WT, KO, KO  or  -, +, -, +"
        onCommit={(s) => onChange({ ...row, labels: splitList(s) })}
      />
      <Row label="Row name">
        <TextInput value={row.title ?? ''} ariaLabel={`Row ${index + 1} name`} placeholder="None" onCommit={(t) => onChange({ ...row, title: t.trim() || undefined })} />
      </Row>
      <Row label="Angle">
        <Segmented
          label={`Row ${index + 1} text angle`}
          value={String(row.angleDeg ?? 0) as '0' | '45' | '90'}
          options={[
            { id: '0', label: '0°' },
            { id: '45', label: '45°' },
            { id: '90', label: '90°' },
          ]}
          onChange={(d) => onChange({ ...row, angleDeg: d === '0' ? undefined : Number(d) })}
        />
      </Row>
      <Check checked={row.merge === true} label="Join repeated labels with a line" onChange={(merge) => onChange({ ...row, merge: merge || undefined })} />
    </div>
  );
}

function LanesEditor({ a, c, set }: { a: ImageLaneLabels; c: ImagePanelContent; set: (a: ImageAnnotation, s: string) => void }) {
  return (
    <>
      <Row label="Lanes">
        <NumberInput
          value={a.laneCount}
          min={1}
          max={60}
          step={1}
          ariaLabel="Number of lanes"
          onCommit={(v) => {
            const n = Math.round(v ?? a.laneCount);
            if (n === a.laneCount) return;
            const rows = a.rows.map((r) => (isNumbering(r.labels) ? { ...r, labels: numbering(n) } : r));
            set({ ...a, laneCount: n, rows }, 'Changed number of lanes');
          }}
        />
      </Row>
      <Row label="Place">
        <Segmented
          label="Lane labels above or below"
          value={a.position ?? 'top'}
          options={[
            { id: 'top', label: 'Above' },
            { id: 'bottom', label: 'Below' },
          ]}
          onChange={(position) => set({ ...a, position: position === 'top' ? undefined : position }, 'Moved lane labels')}
        />
      </Row>
      {a.rows.map((r, i) => (
        <LaneRowEditor
          key={i}
          row={r}
          index={i}
          onChange={(row) => set({ ...a, rows: a.rows.map((x, k) => (k === i ? row : x)) }, 'Edited lane labels')}
          onRemove={a.rows.length > 1 ? () => set({ ...a, rows: a.rows.filter((_, k) => k !== i) }, 'Removed lane label row') : undefined}
        />
      ))}
      <div className="sc-row" style={{ gap: 4, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="sc-btn sc-btn-ghost sc-btn-sm"
          onClick={() => set({ ...a, rows: [...a.rows, { labels: Array.from({ length: a.laneCount }, (_, i) => (i % 2 ? '+' : '-')) }] }, 'Added lane label row')}
        >
          + Row
        </button>
        <button
          type="button"
          className="sc-btn sc-btn-ghost sc-btn-sm"
          title="Space the lanes evenly across the whole picture"
          onClick={() => set({ ...a, ...spreadLanes(c, a.laneCount) }, 'Spread lane labels')}
        >
          Spread over picture
        </button>
      </div>
      {hint('Separate lanes with commas; a lone - prints as a minus sign. Drag the small squares at the first and last lane on the picture to line the labels up with the lanes.')}
    </>
  );
}

function MarkersEditor({ a, c, set }: { a: ImageSizeMarkers; c: ImagePanelContent; set: (a: ImageAnnotation, s: string) => void }) {
  return (
    <>
      <Row label="Side">
        <Segmented
          label="Size marker side"
          value={a.side}
          options={[
            { id: 'left', label: 'Left' },
            { id: 'right', label: 'Right' },
          ]}
          onChange={(side) => set({ ...a, side }, 'Moved size markers')}
        />
      </Row>
      <Row label="Unit">
        <TextInput value={a.unit ?? ''} ariaLabel="Size marker unit" placeholder="None" onCommit={(u) => set({ ...a, unit: u.trim() || undefined }, 'Changed size marker unit')} />
      </Row>
      <div className="sc-field-label">Sizes, top to bottom</div>
      <TextInput
        value={a.marks.map((m) => m.label).join(', ')}
        ariaLabel="Marker sizes, top to bottom, separated by commas"
        placeholder="e.g. 250, 130, 70, 35"
        onCommit={(s) => {
          const labels = splitList(s).filter(Boolean);
          const marks =
            labels.length === a.marks.length ? a.marks.map((m, i) => ({ ...m, label: labels[i] })) : spreadMarks(c, labels);
          set({ ...a, marks }, 'Edited size markers');
        }}
      />
      {a.marks.length > 1 && (
        <button
          type="button"
          className="sc-btn sc-btn-ghost sc-btn-sm"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => set({ ...a, marks: spreadMarks(c, a.marks.map((m) => m.label)) }, 'Spread size markers')}
        >
          Space evenly
        </button>
      )}
      {hint('Then drag each tick on the picture up or down to its band in the ladder lane.')}
    </>
  );
}

function TextEditor({ a, set, usualSizePt }: { a: ImageTextAnnotation; set: (a: ImageAnnotation, s: string) => void; usualSizePt: number }) {
  return (
    <>
      <TextInput value={a.text} ariaLabel="Text" onCommit={(text) => set({ ...a, text }, 'Edited picture text')} />
      {a.outside && (
        <Row label="Side">
          <Segmented
            label="Side label side"
            value={a.outside}
            options={[
              { id: 'left', label: 'Left' },
              { id: 'right', label: 'Right' },
            ]}
            onChange={(outside) => set({ ...a, outside }, 'Moved side label')}
          />
        </Row>
      )}
      <Row label="Size (pt)">
        <NumberInput value={a.fontSizePt ?? usualSizePt} min={4} max={36} step={0.5} ariaLabel="Text size in points" onCommit={(v) => set({ ...a, fontSizePt: v === undefined || v === usualSizePt ? undefined : v }, 'Changed text size')} />
      </Row>
      <Row label="Colour">
        <ColorSelect value={a.color} label="Text colour" onChange={(color) => set({ ...a, color }, 'Changed text colour')} />
      </Row>
      {!a.outside && (
        <Row label="Rotate (°)">
          <NumberInput value={a.angleDeg ?? 0} min={-180} max={180} step={15} ariaLabel="Text rotation in degrees" onCommit={(v) => set({ ...a, angleDeg: v || undefined }, 'Rotated text')} />
        </Row>
      )}
      <div className="sc-row" style={{ gap: 12 }}>
        <Check checked={a.bold === true} label="Bold" onChange={(bold) => set({ ...a, bold: bold || undefined }, 'Changed text weight')} />
        <Check checked={a.italic === true} label="Italic" onChange={(italic) => set({ ...a, italic: italic || undefined }, 'Changed text style')} />
      </div>
      {hint(a.outside ? 'Drag it up or down on the picture to line it up with its band.' : 'Drag it on the picture to move it.')}
    </>
  );
}

function ArrowEditor({ a, set }: { a: ImageArrowAnnotation; set: (a: ImageAnnotation, s: string) => void }) {
  return (
    <>
      <Row label="Points">
        <select
          className="sc-select"
          aria-label="Arrow direction"
          value={String(directionOf(a.angleDeg)?.deg ?? a.angleDeg)}
          onChange={(e) => set({ ...a, angleDeg: Number(e.target.value) }, 'Turned arrow')}
        >
          {DIRECTIONS.map((d) => (
            <option key={d.deg} value={d.deg}>
              {d.label}
            </option>
          ))}
          {!directionOf(a.angleDeg) && <option value={a.angleDeg}>{a.angleDeg}°</option>}
        </select>
      </Row>
      <Check checked={a.headOnly === true} label="Arrowhead only (▶)" onChange={(headOnly) => set({ ...a, headOnly: headOnly || undefined }, 'Changed arrow style')} />
      {!a.headOnly && (
        <Row label="Length (mm)">
          <NumberInput value={a.lengthMm ?? 3} min={1} max={40} step={0.5} ariaLabel="Arrow length in millimetres" onCommit={(v) => set({ ...a, lengthMm: v === undefined || v === 3 ? undefined : v }, 'Changed arrow length')} />
        </Row>
      )}
      <Row label="Label">
        <TextInput value={a.label ?? ''} ariaLabel="Arrow label" placeholder="None" onCommit={(label) => set({ ...a, label: label.trim() || undefined }, 'Changed arrow label')} />
      </Row>
      <Row label="Colour">
        <ColorSelect value={a.color} label="Arrow colour" onChange={(color) => set({ ...a, color }, 'Changed arrow colour')} />
      </Row>
      {hint('Drag the arrow to move it; its tip marks the spot. Drag the dot at its tail to turn it or change its length.')}
    </>
  );
}

function BoxEditor({ a, set }: { a: ImageBoxAnnotation; set: (a: ImageAnnotation, s: string) => void }) {
  return (
    <>
      <Row label="Colour">
        <ColorSelect value={a.color} label="Box colour" onChange={(color) => set({ ...a, color }, 'Changed box colour')} />
      </Row>
      <Row label="Line (pt)">
        <NumberInput value={a.strokeWidthPt ?? 0.75} min={0.25} max={4} step={0.25} ariaLabel="Box line width in points" onCommit={(v) => set({ ...a, strokeWidthPt: v === undefined || v === 0.75 ? undefined : v }, 'Changed box line')} />
      </Row>
      <Check checked={a.dashed === true} label="Dashed" onChange={(dashed) => set({ ...a, dashed: dashed || undefined }, 'Changed box line')} />
      {hint('Drag the outline to move the box and the corner square to resize it.')}
    </>
  );
}

function LineEditor({ a, set }: { a: ImageLineAnnotation; set: (a: ImageAnnotation, s: string) => void }) {
  return (
    <>
      <Row label="Colour">
        <ColorSelect value={a.color} label="Line colour" onChange={(color) => set({ ...a, color }, 'Changed line colour')} />
      </Row>
      <Row label="Line (pt)">
        <NumberInput value={a.strokeWidthPt ?? 0.75} min={0.25} max={4} step={0.25} ariaLabel="Line width in points" onCommit={(v) => set({ ...a, strokeWidthPt: v === undefined || v === 0.75 ? undefined : v }, 'Changed line width')} />
      </Row>
      <Check checked={a.dashed === true} label="Dashed" onChange={(dashed) => set({ ...a, dashed: dashed || undefined }, 'Changed line style')} />
      {hint('Drag the line to move it and its end dots to change it. Hold Shift while drawing for a level line.')}
    </>
  );
}

export interface ImageAnnotationsEditorProps {
  content: ImagePanelContent;
  onChange: (annotations: ImageAnnotation[], summary: string) => void;
  /** Annotation shown open (e.g. the one just clicked on the figure). */
  activeId?: string | null;
  onActiveChange?: (id: string | null) => void;
  /** The text size of the figure: what a text with no size of its own is written at. Absent: 8. */
  usualSizePt?: number;
}

export function ImageAnnotationsEditor({ content, onChange, activeId, onActiveChange, usualSizePt = 8 }: ImageAnnotationsEditorProps) {
  const list = content.annotations ?? [];
  const [openId, setOpenId] = useState<string | null>(activeId ?? null);
  useEffect(() => {
    if (activeId !== undefined) setOpenId(activeId);
  }, [activeId]);
  const open = (id: string | null) => {
    setOpenId(id);
    onActiveChange?.(id);
  };
  const replace = (a: ImageAnnotation, summary: string) => onChange(list.map((x) => (x.id === a.id ? a : x)), summary);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="image-annotations">
      <div className="sc-field-label">Labels and marks</div>
      <div className="sc-row" style={{ gap: 4, flexWrap: 'wrap' }}>
        {ADD_BUTTONS.map((b) => (
          <button
            key={b.kind}
            type="button"
            className="sc-chip"
            title={b.title}
            data-testid={`image-add-${b.kind}`}
            style={{ fontSize: 11, padding: '1px 7px', minHeight: 22 }}
            onClick={() => {
              const a = createAnnotation(b.kind, content);
              onChange([...list, a], `Added ${b.label.toLowerCase()}`);
              open(a.id);
            }}
          >
            + {b.label}
          </button>
        ))}
      </div>
      {list.map((a) => {
        const isOpen = openId === a.id;
        const summary = annotationSummary(a);
        return (
          <div
            key={a.id}
            data-testid={`image-annotation-${a.id}`}
            style={{ border: '1px solid var(--edge)', borderRadius: 6, padding: '3px 6px', display: 'flex', flexDirection: 'column', gap: 5 }}
          >
            <div className="sc-spread" style={{ gap: 4 }}>
              <button
                type="button"
                className="sc-btn sc-btn-ghost sc-btn-sm"
                aria-expanded={isOpen}
                style={{ flex: 1, justifyContent: 'flex-start', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                onClick={() => open(isOpen ? null : a.id)}
              >
                <span aria-hidden="true" style={{ width: 10, display: 'inline-block' }}>
                  {isOpen ? '▾' : '▸'}
                </span>
                <span style={{ fontWeight: 600 }}>{annotationName(a)}</span>
                {summary && <span style={{ color: 'var(--mute)', marginLeft: 6 }}>{summary}</span>}
              </button>
              <button
                type="button"
                className="sc-btn sc-btn-ghost sc-btn-sm"
                aria-label={`Remove ${annotationName(a).toLowerCase()}`}
                title="Remove"
                onClick={() => {
                  onChange(
                    list.filter((x) => x.id !== a.id),
                    `Removed ${annotationName(a).toLowerCase()}`,
                  );
                  if (isOpen) open(null);
                }}
              >
                ✕
              </button>
            </div>
            {isOpen && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, paddingBottom: 4 }}>
                {a.kind === 'lanes' && <LanesEditor a={a} c={content} set={replace} />}
                {a.kind === 'markers' && <MarkersEditor a={a} c={content} set={replace} />}
                {a.kind === 'text' && <TextEditor usualSizePt={usualSizePt} a={a} set={replace} />}
                {a.kind === 'arrow' && <ArrowEditor a={a} set={replace} />}
                {a.kind === 'box' && <BoxEditor a={a} set={replace} />}
                {a.kind === 'line' && <LineEditor a={a} set={replace} />}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
