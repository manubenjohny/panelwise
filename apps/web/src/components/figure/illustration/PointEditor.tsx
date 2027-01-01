/**
 * "Edit points": the points, handles and sides of the selected part over the sheet, the strip of buttons under
 * it, and the settings of the chosen point in the side panel.
 */
import type { PointerEvent as ReactPointerEvent } from 'react';
import { outlineAngle, outlineRound, type OutlineRef, type OutlineRun } from '@sigcurve/stat-core';
import { samePoint, shownPoint, type ShownOutline } from '../../../store/drawingOutline';
import type { Point2 } from '../../../store/illustrationPage';
import { NumField, Row, Section } from './fields';

/** What of an outline the mouse went down on. */
export type OutlineGrab = { kind: 'outline-point'; ref: OutlineRef } | { kind: 'outline-handle'; ref: OutlineRef; side: 'in' | 'out' } | { kind: 'outline-side'; ref: OutlineRef };

const refId = (ref: OutlineRef): string => (ref.run ? `${ref.run}-${ref.node}` : String(ref.node));

/** The points, drawn on the sheet: squares are corners, circles are smooth, small dots in the middle of a side bend it. */
export function OutlineHandles({ outline, chosen, px, pxPerMm, onGrab }: { outline: ShownOutline; chosen: OutlineRef | null; px: (p: Readonly<Point2>) => Point2; pxPerMm: number; onGrab: (grab: OutlineGrab, e: ReactPointerEvent) => void }) {
  const point = shownPoint(outline, chosen);
  const handle = (side: 'in' | 'out') => {
    const end = point?.[side];
    if (!point || !end) return null;
    const [[x1, y1], [x2, y2]] = [px(point.at), px(end)];
    return (
      <g key={side}>
        <line className="ilp-stem" x1={x1} y1={y1} x2={x2} y2={y2} />
        <circle className="ilp-handle ilp-point-handle" data-testid={`drawing-outline-handle-${side}`} cx={x2} cy={y2} r={4} onPointerDown={(e) => onGrab({ kind: 'outline-handle', ref: point.ref, side }, e)}>
          <title>{point.smooth ? 'Drag to change the direction and the strength of the bend. With Alt, this side only; with Shift, in steps of 15 degrees' : 'Drag to bend this side. With Shift, in steps of 15 degrees'}</title>
        </circle>
      </g>
    );
  };
  return (
    <g data-testid="drawing-outline">
      {outline.sides.map((s) => {
        // a rounded corner lies inside its point: the sides run on to it
        if (!s.sharp) return null;
        const [a, b, c, d] = s.sharp.map(px).map((p) => p.join(' '));
        return <path key={`sharp-${refId(s.ref)}`} className="ilp-sharp" data-testid={`drawing-outline-sharp-${refId(s.ref)}`} d={`M${a} C${b} ${c} ${d}`} />;
      })}
      {outline.sides.map((s) => {
        // a side with no room for it has none
        if (s.lengthMm * pxPerMm < 34) return null;
        const [x, y] = px(s.middle);
        return (
          <circle key={refId(s.ref)} className="ilp-handle ilp-side-knob" data-testid={`drawing-outline-side-${refId(s.ref)}`} cx={x} cy={y} r={3} onPointerDown={(e) => onGrab({ kind: 'outline-side', ref: s.ref }, e)}>
            <title>{outline.shape ? 'Drag to bend this side' : 'Drag to add a point here'}</title>
          </circle>
        );
      })}
      {handle('in')}
      {handle('out')}
      {outline.points.map((p) => {
        const [x, y] = px(p.at);
        const on = samePoint(p.ref, chosen);
        const shared = { className: `ilp-handle ilp-point${on ? ' ilp-point-on' : ''}`, 'data-testid': `drawing-outline-point-${refId(p.ref)}`, onPointerDown: (e: ReactPointerEvent) => onGrab({ kind: 'outline-point', ref: p.ref }, e) };
        const title = <title>Drag to move this point. With Shift, straight across or up and down; with Alt, a click takes it away</title>;
        return p.smooth ? (
          <circle key={refId(p.ref)} {...shared} cx={x} cy={y} r={4.5}>
            {title}
          </circle>
        ) : (
          <rect key={refId(p.ref)} {...shared} x={x - 4} y={y - 4} width={8} height={8}>
            {title}
          </rect>
        );
      })}
    </g>
  );
}

export interface PointActions {
  onAdd: () => void;
  onRemove: () => void;
  /** With `all`, every point. */
  onKind: (kind: 'corner' | 'smooth', all?: boolean) => void;
  onDone: () => void;
}
/** The strip under the sheet while points are edited. */
export function PointStrip({ name, outline, chosen, onAdd, onRemove, onKind, onDone }: PointActions & { name: string; outline: ShownOutline; chosen: OutlineRef | null }) {
  const point = shownPoint(outline, chosen);
  const first = 'Click a point first';
  const button = (id: string, text: string, title: string, disabled: boolean, onClick: () => void, pressed?: boolean) => (
    <button type="button" className={`sc-btn sc-btn-sm${pressed ? ' sc-btn-active' : ''}`} data-testid={`drawing-points-${id}`} title={title} disabled={disabled} {...(pressed === undefined ? {} : { 'aria-pressed': pressed })} onClick={onClick}>
      {text}
    </button>
  );
  return (
    <div className="ilp-points-strip" role="toolbar" aria-label={`Points of ${name}`} data-testid="drawing-points-strip">
      <span className="ilp-bar-label">Points of {name}</span>
      {button('add', 'Add point', point ? 'A new point in the middle of the side after the chosen one. A double-click on the outline adds one right there' : 'A new point in the middle of the longest side. A double-click on the outline adds one right there', false, onAdd)}
      {button('remove', 'Delete point', point ? 'Takes the chosen point away (Delete)' : first, !point, onRemove)}
      {outline.shape && (
        <span className="ilp-points-pair" role="group" aria-label="The chosen point">
          {button('corner', 'Corner', point ? 'The chosen point is a sharp corner, with straight sides' : first, !point, () => onKind('corner'), point ? !point.smooth : undefined)}
          {button('smooth', 'Smooth', point ? 'The line curves through the chosen point; its two handles set how' : first, !point, () => onKind('smooth'), point?.smooth)}
        </span>
      )}
      <button type="button" className="sc-btn sc-btn-sm sc-btn-primary" data-testid="drawing-points-done" title="Ends editing points (Esc)" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

const mm2 = (v: number): number => Math.round(v * 1000) / 1000;

/** The chosen point and what goes for all points, in the side panel. `runs`: the outline of a shape, null for a part that only has points. */
export function PointFields({
  outline,
  runs,
  chosen,
  onChoose,
  onAdd,
  onRemove,
  onKind,
  onDone,
  onPlace,
  onRound,
  onAngle,
}: PointActions & {
  outline: ShownOutline;
  runs: OutlineRun[] | null;
  chosen: OutlineRef | null;
  onChoose: (ref: OutlineRef) => void;
  /** Its distance from the left or from the top edge of the page, mm. */
  onPlace: (axis: 0 | 1, mm: number) => void;
  onRound: (mm: number, all: boolean) => void;
  onAngle: (degrees: number) => void;
}) {
  const point = shownPoint(outline, chosen);
  const at = point ? outline.points.indexOf(point) : -1;
  const count = outline.points.length;
  const step = (by: number) => onChoose(outline.points[(Math.max(at, by > 0 ? -1 : 0) + by + count) % count]!.ref);
  const node = point && runs?.[point.ref.run]?.nodes[point.ref.node];
  const run = point && runs?.[point.ref.run];
  const isEnd = !!run && !run.closed && (point.ref.node === 0 || point.ref.node === run.nodes.length - 1);
  const angle = point && runs ? outlineAngle(runs, point.ref) : null;
  const all = runs ? outlineRound(runs) : undefined;
  const set = (id: string, text: string, title: string, onClick: () => void, disabled = false, pressed?: boolean) => (
    <button type="button" className={`sc-btn sc-btn-sm${pressed ? ' sc-btn-active' : ''}`} data-testid={`drawing-point-${id}`} title={title} disabled={disabled} {...(pressed === undefined ? {} : { 'aria-pressed': pressed })} onClick={onClick}>
      {text}
    </button>
  );
  return (
    <Section title="Points" testId="drawing-points">
      <Row label={point ? `Point ${at + 1} of ${count}` : `${count} points`}>
        {set('previous', '‹', 'The point before', () => step(-1))}
        {set('next', '›', 'The next point', () => step(1))}
      </Row>
      <div className="ilp-buttons">
        {set('add', 'Add point', 'A double-click on the outline adds one right there', onAdd)}
        {set('remove', 'Delete point', point ? 'Takes the chosen point away (Delete)' : 'Click a point first', onRemove, !point)}
      </div>
      {!point && <div className="ilp-note">{outline.shape ? 'Click a point to change it. Drag the dot in the middle of a side to bend that side.' : 'Click a point to change it. Drag the dot in the middle of a side to add a point there.'}</div>}
      {point && (
        <>
          {outline.shape && !isEnd && (
            <div className="ilp-buttons">
              {set('corner', 'Corner', 'A sharp corner, with straight sides', () => onKind('corner'), false, !point.smooth)}
              {set('smooth', 'Smooth', 'The line curves through this point; its two handles set how', () => onKind('smooth'), false, point.smooth)}
            </div>
          )}
          <Row label="From left">
            <NumField value={point.at[0]} unit="mm" ariaLabel="Point from the left edge of the page, mm" testId="drawing-point-x" onCommit={(v) => onPlace(0, mm2(v))} />
          </Row>
          <Row label="From top">
            <NumField value={point.at[1]} unit="mm" ariaLabel="Point from the top edge of the page, mm" testId="drawing-point-y" onCommit={(v) => onPlace(1, mm2(v))} />
          </Row>
          {angle !== null && (
            <Row label="Angle">
              <NumField value={angle} tidy decimals={1} min={5} max={175} unit="°" ariaLabel="Angle of this corner, degrees" title="The corner moves until its two sides meet at this angle. The points beside it stay" testId="drawing-point-angle" onCommit={onAngle} />
            </Row>
          )}
          {outline.shape && !isEnd && !point.smooth && (
            <Row label="Round corner" title="How far this corner is rounded">
              <NumField value={node?.roundMm ?? 0} min={0} max={1000} unit="mm" ariaLabel="Radius of this corner, mm" testId="drawing-point-round" onCommit={(v) => onRound(v, false)} />
            </Row>
          )}
        </>
      )}
      {runs && (
        <>
          {all !== undefined && <RoundCorners value={all} onRound={(v) => onRound(v, true)} />}
          <div className="ilp-buttons">
            {set('all-smooth', 'All smooth', 'The line curves through every point', () => onKind('smooth', true))}
            {set('all-corner', 'All corners', 'Every point is a sharp corner, with straight sides', () => onKind('corner', true))}
          </div>
        </>
      )}
      <div className="ilp-buttons ilp-buttons-1">{set('done', 'Done', 'Ends editing points (Esc)', onDone)}</div>
    </Section>
  );
}

/** The radius of all corners of a shape; empty where they differ. */
export function RoundCorners({ value, onRound }: { value: number | null; onRound: (mm: number) => void }) {
  return (
    <Row label="Round all">
      <NumField value={value ?? undefined} placeholder="differ" min={0} max={1000} unit="mm" ariaLabel="Radius of all corners, mm" title="Each corner is rounded by this radius, or by as much as its two sides leave room for" testId="drawing-round" onCommit={onRound} />
    </Row>
  );
}
