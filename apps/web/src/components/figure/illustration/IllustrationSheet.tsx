/**
 * The sheet of the drawing page: the drawing at the size of its page times the zoom, and over it what shows
 * the selection (boxes, handles, the ring of a snap).
 *
 * The drawing comes from the same scene the figure uses. Each picture of a molecule is a layer of its own,
 * written once for a drawing and a size and only moved afterward; the other parts are drawn anew each time.
 */
import { useMemo, type PointerEvent as ReactPointerEvent, type Ref } from 'react';
import {
  buildIllustrationPanelScene,
  linePath,
  lineThrough,
  partCorners,
  partHidden,
  renderSceneToSvg,
  type figureTypography,
  type Illustration,
  type OutlineRef,
  type PartPlace,
  type SceneNode,
  type SceneVectorNode,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { Drawing } from '../../Drawing';
import { onPhone } from '../../../store/phone';
import type { ShownOutline } from '../../../store/drawingOutline';
import { OutlineHandles, type OutlineGrab } from './PointEditor';
import { bendKnob, canTurn, findsItsWay, GROUP_HANDLES, groupHandlePoint, handlePoint, handlesStandOut, leaderEnd, partsPageBox, pieceKnob, pointsOnPage, resizeHandles, sheetLayers, turnHandle, type Corners, type HandleId, type PageBox, type Point2 } from '../../../store/illustrationPage';

/** A handle of the selected part that the mouse went down on. `piece-turn`: the knob of the chosen piece of a molecule. */
export type HandleGrab = { kind: 'resize'; handle: HandleId } | { kind: 'group-resize'; handle: HandleId } | { kind: 'bend' } | { kind: 'turn' } | { kind: 'point'; index: number } | { kind: 'leader' } | { kind: 'piece-turn' } | { kind: 'topology-size' } | { kind: 'diagram-text'; key: string } | { kind: 'diagram-domain'; id: string } | { kind: 'diagram-domain-size' };

/** What can be taken hold of inside the selected topology diagram or domain map, on the page. */
export interface SheetDiagram {
  texts: { key: string; text: string; corners: Corners }[];
  domains: { id: string; name: string; corners: Corners }[];
  /** A corner of the chosen domain: dragged, the domain gets larger or smaller. */
  knob: Point2 | null;
}

/** What is shown only while the mouse is down. Points are mm on the page. */
export interface SheetExtras {
  /** What the dragged part would attach to: a ring there, and words beside the pointer. */
  snap?: { point: Point2; text: string; pointer: Point2 } | null;
  /** The box a molecule will have, while one of its handles is dragged. */
  box?: [Point2, Point2, Point2, Point2] | null;
  /** A line or an arrow that is being drawn. */
  line?: [Point2, Point2] | null;
  /**
   * A line that is drawn point by point, or by hand: what is there of it. `smooth`: a curve through the
   * points. `dots`: the points are shown, the first one filled (a click on it closes the shape). `to`: where
   * the pointer is, to which the line would go next.
   */
  trail?: { points: Point2[]; smooth?: boolean; dots?: boolean; to?: Point2 | null } | null;
  /** A molecule that is being turned: its picture is turned on the screen until the mouse is let go. */
  turning?: { partId: string; byDeg: number; place: PartPlace } | null;
  /** A box drawn around parts to select them, and the parts it takes in so far. */
  area?: { box: PageBox; inside: readonly string[] } | null;
  /** The box of a piece of a molecule where a drag would put it. The picture is drawn again when the mouse is let go. */
  piece?: Corners | null;
}

/** The piece of the selected molecule that is chosen. */
export interface SheetPiece {
  /** The box around it on the page; null when nothing is chosen, or it has nothing drawn. */
  corners: Corners | null;
  /** Pieces are moved on the sheet: the chosen one has a knob for turning, and the molecule has no handles of its own. */
  moving: boolean;
}

export interface IllustrationSheetProps {
  workspace: Pick<SigCurveWorkspace, 'assets'>;
  illustration: Illustration;
  typography: ReturnType<typeof figureTypography>;
  /** Screen pixels for one mm of the page. */
  pxPerMm: number;
  selection: readonly string[];
  extras: SheetExtras;
  piece?: SheetPiece | null;
  /** The handle of the chosen loop or tail of a topology diagram, on the page: dragged up or down, the loop gets longer or shorter. */
  linkKnob?: Point2 | null;
  diagram?: SheetDiagram | null;
  /** Rulers in millimeters along all four sides of the page. */
  rulers?: boolean;
  /** The points of the selected part, while they are edited: they stand in place of its other handles. */
  outline?: { shown: ShownOutline; chosen: OutlineRef | null; onGrab: (grab: OutlineGrab, event: ReactPointerEvent) => void } | null;
  /** What is shown is one step of a drag. */
  draft?: boolean;
  sheetRef: Ref<HTMLDivElement>;
  onGrab: (grab: HandleGrab, event: ReactPointerEvent) => void;
}

/** The width of a ruler on the screen, px, and how far it stands off the page. */
const RULER_PX = 15;
/** How far apart the marks and the numbers of a ruler are, mm, for a zoom: a mark at every millimeter where there is room for it. */
export function rulerSteps(pxPerMm: number): { mark: number; number: number } {
  const mark = pxPerMm >= 2.2 ? 1 : pxPerMm >= 0.9 ? 5 : 10;
  const number = pxPerMm >= 1.6 ? 10 : pxPerMm >= 0.8 ? 20 : pxPerMm >= 0.35 ? 50 : 100;
  return { mark, number };
}
/** Rulers along the four sides of the page: millimeters from its left and its top edge. They are only looked at: a click goes through them. */
function SheetRulers({ widthMm, heightMm, pxPerMm }: { widthMm: number; heightMm: number; pxPerMm: number }) {
  const { mark, number } = rulerSteps(pxPerMm);
  const marks = (most: number): number[] => Array.from({ length: Math.floor(most / mark + 1e-6) + 1 }, (_, i) => i * mark);
  const long = (mm: number): number => (mm % 10 === 0 ? 8 : mm % 5 === 0 ? 5.5 : 3.5);
  const [w, h] = [widthMm * pxPerMm, heightMm * pxPerMm];
  const across = (side: 'top' | 'bottom') => (
    <svg className={`ilp-ruler ilp-ruler-${side}`} data-testid={`drawing-ruler-${side}`} width={Math.max(1, w)} height={RULER_PX} aria-hidden="true">
      {marks(widthMm).map((mm) => {
        const x = mm * pxPerMm;
        // the marks stand on the side of the ruler that faces the page
        const [y1, y2] = side === 'top' ? [RULER_PX - long(mm), RULER_PX] : [0, long(mm)];
        return (
          <g key={mm}>
            <line x1={x} y1={y1} x2={x} y2={y2} />
            {mm % number === 0 && (
              <text x={x + 2} y={side === 'top' ? 7 : RULER_PX - 0.5}>
                {mm}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
  const down = (side: 'left' | 'right') => (
    <svg className={`ilp-ruler ilp-ruler-${side}`} data-testid={`drawing-ruler-${side}`} width={RULER_PX} height={Math.max(1, h)} aria-hidden="true">
      {marks(heightMm).map((mm) => {
        const y = mm * pxPerMm;
        const [x1, x2] = side === 'left' ? [RULER_PX - long(mm), RULER_PX] : [0, long(mm)];
        const tx = side === 'left' ? 7 : RULER_PX - 1;
        return (
          <g key={mm}>
            <line x1={x1} y1={y} x2={x2} y2={y} />
            {mm % number === 0 && mm > 0 && (
              <text x={tx} y={y - 2} transform={`rotate(-90 ${tx} ${y - 2})`}>
                {mm}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
  return (
    <>
      {across('top')}
      {across('bottom')}
      {down('left')}
      {down('right')}
    </>
  );
}

/** The names inside the drawings of this page differ from those of the figure beside it: both are in one document. */
const PARTS = { xmlDeclaration: false, pretty: false, idPrefix: 'sheet-' } as const;

/** The picture of a molecule as SVG text, kept for as long as its drawing lives. */
const written = new WeakMap<object, Map<string, string>>();
function pictureMarkup(node: SceneVectorNode, font: string | undefined): string {
  let byKey = written.get(node.drawing);
  if (!byKey) written.set(node.drawing, (byKey = new Map()));
  const key = `${node.id ?? ''}|${node.width}|${node.height}|${font ?? ''}`;
  let markup = byKey.get(key);
  if (markup === undefined) {
    const { opacity: _onTheLayer, ...rest } = node;
    markup = renderSceneToSvg({ widthMm: node.width, heightMm: node.height, ...(font ? { defaultFontFamily: font } : {}), layers: [{ id: 'picture', nodes: [{ ...rest, x: 0, y: 0 }] }] }, { ...PARTS, idPrefix: `sheet-${(node.id ?? 'picture').replace(/[^\w-]/g, '')}-` });
    byKey.set(key, markup);
  }
  return markup;
}

function DrawnLayer({ widthMm, heightMm, font, nodes }: { widthMm: number; heightMm: number; font: string | undefined; nodes: SceneNode[] }) {
  const markup = useMemo(() => renderSceneToSvg({ widthMm, heightMm, ...(font ? { defaultFontFamily: font } : {}), layers: [{ id: 'parts', nodes }] }, PARTS), [widthMm, heightMm, font, nodes]);
  return <Drawing className="ilp-layer ilp-drawn" markup={markup} />;
}

/** A line that is being drawn point by point or by hand. */
function Trail({ trail, px }: { trail: NonNullable<SheetExtras['trail']>; px: (p: Readonly<Point2>) => Point2 }) {
  const all = trail.to ? [...trail.points, trail.to] : trail.points;
  const at = (p: Readonly<Point2>): string => px(p).map((v) => v.toFixed(1)).join(' ');
  let d = all.map((p, i) => `${i ? 'L' : 'M'}${at(p)}`).join('');
  if (trail.smooth && all.length > 2) {
    d = linePath(lineThrough(all, true), (p) => px(p))
      .map((c) => (c.op === 'Z' ? 'Z' : c.op === 'C' ? `C${c.x1.toFixed(1)} ${c.y1.toFixed(1)} ${c.x2.toFixed(1)} ${c.y2.toFixed(1)} ${c.x.toFixed(1)} ${c.y.toFixed(1)}` : c.op === 'Q' ? `Q${c.x1.toFixed(1)} ${c.y1.toFixed(1)} ${c.x.toFixed(1)} ${c.y.toFixed(1)}` : `${c.op}${c.x.toFixed(1)} ${c.y.toFixed(1)}`))
      .join('');
  }
  return (
    <g data-testid="drawing-trail">
      {all.length > 1 && <path className="ilp-trail" d={d} />}
      {trail.dots && trail.points.map((p, i) => <circle key={i} className={`ilp-trail-dot${i === 0 ? ' first' : ''}`} data-testid={`drawing-trail-point-${i}`} cx={px(p)[0]} cy={px(p)[1]} r={i === 0 ? 4.5 : 3} />)}
    </g>
  );
}

export function IllustrationSheet({ workspace, illustration, typography, pxPerMm, selection, extras, piece = null, linkKnob = null, diagram = null, rulers = false, outline = null, draft = false, sheetRef, onGrab }: IllustrationSheetProps) {
  const { assets } = workspace;
  const doc = useMemo(
    () => buildIllustrationPanelScene({ assets, illustrations: [illustration] }, 'page', { kind: 'illustration', illustrationId: illustration.id }, illustration.widthMm, illustration.heightMm, typography, { draft }),
    [assets, illustration, typography, draft],
  );
  const empty = illustration.parts.length === 0;
  const layers = useMemo(() => (empty ? [] : sheetLayers(doc)), [doc, empty]);
  const px = (p: Readonly<Point2>): Point2 => [p[0] * pxPerMm, p[1] * pxPerMm];
  const [width, height] = [illustration.widthMm * pxPerMm, illustration.heightMm * pxPerMm];
  const paper = typography.backgroundColor && /^#[0-9a-f]{6}$/i.test(typography.backgroundColor) ? typography.backgroundColor : '#ffffff';

  const chosen = illustration.parts.filter((p) => selection.includes(p.id) && !partHidden(illustration, p));
  const turning = extras.turning ?? null;
  // while the pieces of a molecule are moved, the handles are those of the piece
  // a locked part is shown as chosen, with nothing to take hold of
  const free = chosen.filter((p) => !p.locked);
  const single = !outline && chosen.length === 1 && free.length === 1 && !turning && !extras.box && !piece?.moving ? chosen[0] : null;
  const points = single ? pointsOnPage(single) : null;
  // several parts: one box around them, with a handle at each corner that resizes them as one
  const group = free.length > 1 && !turning && !extras.box && !piece?.moving ? partsPageBox(free) : null;
  const stem = single && canTurn(single) ? turnHandle(single, 20 / pxPerMm) : null;
  const end = single ? leaderEnd(single) : null;
  const bender = single ? bendKnob(single, 16 / pxPerMm) : null;
  const grab = (g: HandleGrab) => (e: ReactPointerEvent) => onGrab(g, e);
  const area = extras.area ?? null;
  const pieceBox = extras.piece ?? piece?.corners ?? null;
  const knob = piece?.moving && piece.corners && !extras.piece ? pieceKnob(piece.corners, 16 / pxPerMm) : null;

  return (
    <div className="ilp-sheet" ref={sheetRef} data-testid="drawing-sheet" style={{ width, height, background: paper }}>
      {rulers && <SheetRulers widthMm={illustration.widthMm} heightMm={illustration.heightMm} pxPerMm={pxPerMm} />}
      {layers.map((layer) => {
        if (layer.kind === 'drawn') return <DrawnLayer key={layer.key} widthMm={doc.widthMm} heightMm={doc.heightMm} font={doc.defaultFontFamily} nodes={layer.nodes} />;
        const n = layer.node;
        const by = turning && turning.partId === layer.partId ? turning.byDeg : 0;
        return (
          <Drawing
            key={layer.key}
            className="ilp-layer ilp-picture"
            data-part={layer.partId}
            markup={pictureMarkup(n, doc.defaultFontFamily)}
            style={{ left: n.x * pxPerMm, top: n.y * pxPerMm, width: n.width * pxPerMm, height: n.height * pxPerMm, opacity: n.opacity, transform: by ? `rotate(${by}deg)` : undefined }}
          />
        );
      })}
      {empty && (
        <div className="ilp-empty" data-testid="drawing-empty-hint">
          {onPhone() ? 'Pick a tool below, then tap the page. For a ready scene, open the library, the last tool' : 'Pick a tool on the left, then click on the page. For a ready scene, open the library, the last tool'}
        </div>
      )}
      <svg className="ilp-overlay" width={Math.max(1, width)} height={Math.max(1, height)} aria-hidden="true">
        {!outline && chosen.map((part) => {
          const corners = partCorners(part, turning && turning.partId === part.id ? turning.place : part.place).map(px);
          return <polygon key={part.id} className={`ilp-chosen${part.locked ? ' ilp-locked' : ''}`} data-testid={`drawing-selected-${part.id}`} points={corners.map((c) => `${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(' ')} />;
        })}
        {extras.box && <polygon className="ilp-chosen ilp-ghost" data-testid="drawing-resize-box" points={extras.box.map((c) => px(c).map((v) => v.toFixed(1)).join(',')).join(' ')} />}
        {area && (
          <>
            {illustration.parts
              .filter((p) => area.inside.includes(p.id) && !selection.includes(p.id) && !partHidden(illustration, p))
              .map((p) => (
                <polygon key={p.id} className="ilp-chosen" data-testid={`drawing-inside-${p.id}`} points={partCorners(p, p.place).map((c) => px(c).map((v) => v.toFixed(1)).join(',')).join(' ')} />
              ))}
            <rect className="ilp-area" data-testid="drawing-area" x={px([area.box.x0, area.box.y0])[0]} y={px([area.box.x0, area.box.y0])[1]} width={(area.box.x1 - area.box.x0) * pxPerMm} height={(area.box.y1 - area.box.y0) * pxPerMm} />
          </>
        )}
        {extras.line && <line className="ilp-rubber" x1={px(extras.line[0])[0]} y1={px(extras.line[0])[1]} x2={px(extras.line[1])[0]} y2={px(extras.line[1])[1]} />}
        {extras.trail && extras.trail.points.length > 0 && <Trail trail={extras.trail} px={px} />}
        {pieceBox && <polygon className="ilp-chosen ilp-piece" data-testid="drawing-piecebox" points={pieceBox.map((c) => px(c).map((v) => v.toFixed(1)).join(',')).join(' ')} />}
        {knob && (
          <>
            <line className="ilp-stem" x1={px(knob.foot)[0]} y1={px(knob.foot)[1]} x2={px(knob.knob)[0]} y2={px(knob.knob)[1]} />
            <circle className="ilp-handle ilp-turn" data-testid="drawing-pieceknob" cx={px(knob.knob)[0]} cy={px(knob.knob)[1]} r={4} onPointerDown={grab({ kind: 'piece-turn' })}>
              <title>Turn this piece. With Shift: in steps of 15 degrees</title>
            </circle>
          </>
        )}
        {/* the domains and texts of the selected diagram: under its handles, a text over the domain it is on */}
        {single &&
          diagram?.domains.map((d) => (
            <polygon key={d.id} className="ilp-diagram-piece" data-testid={`drawing-domain-${d.id}`} points={d.corners.map((c) => px(c).map((v) => v.toFixed(1)).join(',')).join(' ')} onPointerDown={grab({ kind: 'diagram-domain', id: d.id })}>
              <title>{`Drag to move ${d.name || 'this domain'}; the chain goes along`}</title>
            </polygon>
          ))}
        {single &&
          diagram?.texts.map((t) => (
            <polygon key={t.key} className="ilp-diagram-piece" data-testid={`drawing-text-${t.key}`} points={t.corners.map((c) => px(c).map((v) => v.toFixed(1)).join(',')).join(' ')} onPointerDown={grab({ kind: 'diagram-text', key: t.key })}>
              <title>{`Drag to move “${t.text}”; click to change how it is written`}</title>
            </polygon>
          ))}
        {single && diagram?.knob && (
          <rect className="ilp-handle ilp-grip-se" data-testid="drawing-domainknob" x={px(diagram.knob)[0] - 4} y={px(diagram.knob)[1] - 4} width={8} height={8} onPointerDown={grab({ kind: 'diagram-domain-size' })}>
            <title>Drag to make this domain larger or smaller</title>
          </rect>
        )}
        {linkKnob && !turning && !extras.box && (
          <circle className="ilp-handle ilp-link-knob" data-testid="drawing-linkknob" cx={px(linkKnob)[0]} cy={px(linkKnob)[1]} r={4} onPointerDown={grab({ kind: 'topology-size' })}>
            <title>Drag up or down: this loop or tail gets longer or shorter</title>
          </circle>
        )}
        {single && stem && (
          <>
            <line className="ilp-stem" x1={px(stem.foot)[0]} y1={px(stem.foot)[1]} x2={px(stem.knob)[0]} y2={px(stem.knob)[1]} />
            <circle className="ilp-handle ilp-turn" data-testid="drawing-handle-turn" cx={px(stem.knob)[0]} cy={px(stem.knob)[1]} r={4.5} onPointerDown={grab({ kind: 'turn' })}>
              <title>Turn. With Shift: in steps of 15 degrees</title>
            </circle>
          </>
        )}
        {single &&
          resizeHandles(single).map((h) => {
            // a part through points has its points on its box: its handles stand a little outside
            const [x, y] = px(handlePoint(single, h, single.place, handlesStandOut(single) ? 10 / pxPerMm : 0));
            return (
              <rect key={h} className={`ilp-handle ilp-grip-${h}`} data-testid={`drawing-handle-${h}`} x={x - 4} y={y - 4} width={8} height={8} onPointerDown={grab({ kind: 'resize', handle: h })}>
                <title>Drag to resize. With Shift, a corner keeps the proportions</title>
              </rect>
            );
          })}
        {group && (
          <>
            {/* the box itself can be taken hold of: the page moves the parts when it is dragged between them */}
            <rect className="ilp-chosen ilp-group-box" data-testid="drawing-group-box" x={px([group.x0, group.y0])[0]} y={px([group.x0, group.y0])[1]} width={(group.x1 - group.x0) * pxPerMm} height={(group.y1 - group.y0) * pxPerMm} />
            {GROUP_HANDLES.map((h) => {
              const [x, y] = px(groupHandlePoint(group, h));
              return (
                <rect key={h} className={`ilp-handle ilp-grip-${h}`} data-testid={`drawing-group-handle-${h}`} x={x - 4} y={y - 4} width={8} height={8} onPointerDown={grab({ kind: 'group-resize', handle: h })}>
                  <title>Drag to make the selected parts larger or smaller together</title>
                </rect>
              );
            })}
          </>
        )}
        {single &&
          points?.map((p, i) => {
            // an arrow that finds its own way is held by its two ends: the points between are worked out
            if (findsItsWay(single) && i > 0 && i < points.length - 1) return null;
            const [x, y] = px(p);
            return (
              <rect key={i} className="ilp-handle ilp-point" data-testid={`drawing-point-${i}`} x={x - 3.5} y={y - 3.5} width={7} height={7} onPointerDown={grab({ kind: 'point', index: i })}>
                <title>Drag to move this point. With Alt, a click takes it away</title>
              </rect>
            );
          })}
        {single && bender && (
          <>
            <line className="ilp-stem" x1={px(bender.foot)[0]} y1={px(bender.foot)[1]} x2={px(bender.knob)[0]} y2={px(bender.knob)[1]} />
            <circle className="ilp-handle ilp-bend" data-testid="drawing-bend" cx={px(bender.knob)[0]} cy={px(bender.knob)[1]} r={5} onPointerDown={grab({ kind: 'bend' })}>
              <title>Drag to bend the membrane</title>
            </circle>
          </>
        )}
        {single && end && (
          <circle className="ilp-handle ilp-leader" data-testid="drawing-leader-end" cx={px(end)[0]} cy={px(end)[1]} r={4} onPointerDown={grab({ kind: 'leader' })}>
            <title>Drag onto a part to point at it</title>
          </circle>
        )}
        {outline && <OutlineHandles outline={outline.shown} chosen={outline.chosen} px={px} pxPerMm={pxPerMm} onGrab={outline.onGrab} />}
        {extras.snap && <circle className="ilp-snap-ring" data-testid="drawing-snap-ring" cx={px(extras.snap.point)[0]} cy={px(extras.snap.point)[1]} r={7} />}
      </svg>
      {extras.snap && (
        <div className="ilp-snap-hint" data-testid="drawing-snap-hint" style={{ left: px(extras.snap.pointer)[0] + 14, top: px(extras.snap.pointer)[1] + 16 }}>
          {extras.snap.text}
        </div>
      )}
    </div>
  );
}
