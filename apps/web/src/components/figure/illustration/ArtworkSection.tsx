/**
 * Art from a file in the side panel of the drawing page: its size, what the user states about it (source,
 * maker, license, credit line), what its license does not allow, and Convert to shapes. Also the line that
 * says where a part placed from the library, or converted from art, came from.
 */
import { useState } from 'react';
import {
  ARTWORK_LICENSES,
  artworkSize,
  artworkToShapes,
  changeArtworkTerms,
  changeDrawnPart,
  licenseWarning,
  type ArtworkPart,
  type ArtworkTerms,
  type Illustration,
  type IllustrationPart,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { mm3 } from '../../../store/moleculePanel';
import { NumField, Row, Section, TextField } from './fields';

type Change = (op: (ws: SigCurveWorkspace) => SigCurveWorkspace, summary: string) => boolean;
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const OTHER = 'other';

export function ArtworkFields({ illustration, part, apply, onSelect, onTell }: { illustration: Illustration; part: ArtworkPart; apply: Change; onSelect: (ids: string[]) => void; onTell?: (text: string) => void }) {
  const id = illustration.id;
  const p = part.params;
  const size = artworkSize(part);
  const listed = ARTWORK_LICENSES.some((l) => l.license === p.license);
  const [typing, setTyping] = useState(false);
  const other = typing || (!!p.license && !listed);
  const terms = (t: ArtworkTerms, what: string): boolean => apply((ws) => changeArtworkTerms(ws, id, part.id, t), `Changed the ${what} of ${part.name}`);
  const warning = licenseWarning(p.license);
  const means = ARTWORK_LICENSES.find((l) => l.license === p.license)?.means;
  const toShapes = () => {
    let made: string[] = [];
    let notes: string[] = [];
    const done = apply((ws) => {
      const r = artworkToShapes(ws, id, part.id);
      made = r.partIds;
      notes = r.notes;
      return r.workspace;
    }, `Converted ${part.name} to shapes`);
    if (!done) return;
    onSelect(made);
    onTell?.([`${part.name} is now ${made.length} ${made.length === 1 ? 'part' : 'parts'}, all selected.`, ...notes].join(' '));
  };
  return (
    <Section title="Art from a file" testId="drawing-kind-artwork">
      <div className="ilp-note" data-testid="drawing-artwork-file">
        {part.art.fileName} · {mm3(size.widthMm)} × {mm3(size.heightMm)} mm
      </div>
      <Row label="Width" title="Its height follows: art keeps its shape">
        <NumField value={p.widthMm} min={0.5} max={2000} unit="mm" ariaLabel="Width of the art, mm" testId="drawing-artwork-width" onCommit={(v) => apply((ws) => changeDrawnPart(ws, id, part.id, { params: { widthMm: round3(v) } }), `Resized ${part.name}`)} />
      </Row>
      <Row label="Source" title="Where the art is from: a collection, a paper, a web address">
        <TextField value={p.source ?? ''} placeholder="Collection, paper or address" ariaLabel="Source of the art" testId="drawing-artwork-source" onCommit={(v) => terms({ source: v }, 'source')} />
      </Row>
      <Row label="Made by">
        <TextField value={p.author ?? ''} ariaLabel="Who made the art" testId="drawing-artwork-author" onCommit={(v) => terms({ author: v }, 'maker')} />
      </Row>
      <Row label="License" title="The terms the art may be used under, as its source states them">
        <select
          className="sc-select"
          aria-label="License of the art"
          data-testid="drawing-artwork-license"
          value={other ? OTHER : (p.license ?? '')}
          onChange={(e) => {
            const v = e.target.value;
            setTyping(v === OTHER);
            if (v !== OTHER) terms({ license: v }, 'license');
          }}
        >
          <option value="">Not stated</option>
          {ARTWORK_LICENSES.map((l) => (
            <option key={l.license} value={l.license}>
              {l.license}
            </option>
          ))}
          <option value={OTHER}>Another license…</option>
        </select>
      </Row>
      {other && (
        <Row label="License text">
          <TextField value={listed ? '' : (p.license ?? '')} placeholder="As the source states it" ariaLabel="License of the art, as text" testId="drawing-artwork-license-text" onCommit={(v) => terms({ license: v }, 'license') && setTyping(false)} />
        </Row>
      )}
      <Row label="Credit line" title="Goes into the legend draft as it is. Empty: the name of the art, who made it and its license">
        <TextField value={p.credit ?? ''} placeholder="For the figure legend" ariaLabel="Credit line of the art" testId="drawing-artwork-credit" onCommit={(v) => terms({ credit: v }, 'credit line')} />
      </Row>
      {means && !warning && (
        <div className="ilp-note" data-testid="drawing-artwork-means">
          {means}.
        </div>
      )}
      {warning && (
        <div className="ilp-note ilp-problem" role="alert" data-testid="drawing-artwork-warning">
          {warning}
        </div>
      )}
      {!p.license && (
        <div className="ilp-note" data-testid="drawing-artwork-unstated">
          No license is stated. Art from a collection or a paper has terms of use: state them here, and Check Project will stop reminding you.
        </div>
      )}
      {!!part.art.notes?.length && (
        <div className="ilp-note" data-testid="drawing-artwork-notes">
          When the file was read: {part.art.notes.join('; ')}.
        </div>
      )}
      <button
        type="button"
        className="sc-btn sc-btn-sm"
        data-testid="drawing-artwork-shapes"
        title="Takes the art apart: each outline becomes a shape with its own colors, each text a label. What is stated here stays on record with the pieces. Undo brings the art back"
        onClick={toShapes}
      >
        Convert to shapes
      </button>
    </Section>
  );
}

/** Where a part came from, when it was placed from the library or converted from art: one quiet line, and what its license does not allow. */
export function OriginNote({ part, illustration, onSelect }: { part: IllustrationPart; illustration: Illustration; onSelect: (ids: string[]) => void }) {
  const ref = part.libraryRef;
  if (!ref) return null;
  // the parts that came from the same item or the same art, to be moved or scaled together
  const together = illustration.parts.filter((p) => p.libraryRef?.id === ref.id).map((p) => p.id);
  const warning = licenseWarning(ref.license);
  const from = ref.fileName ? `Converted from the art ${ref.name} (file ${ref.fileName})` : `Placed from the library item ${ref.name}`;
  const terms = [ref.source ? `Source: ${ref.source}` : '', ref.author ? `Made by: ${ref.author}` : '', ref.license ? `License: ${ref.license}` : '', ref.credit ? `Credit: ${ref.credit}` : ''].filter(Boolean);
  return (
    <>
      <div className="ilp-note" data-testid="drawing-origin">
        {from}.{terms.length ? ` ${terms.join('. ')}.` : ''}
      </div>
      {together.length > 1 && (
        <div className="ilp-buttons ilp-buttons-1">
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-origin-select" title="Selects every part that came from it, to move, align or delete them together" onClick={() => onSelect(together)}>
            Select all {together.length} parts from it
          </button>
        </div>
      )}
      {warning && (
        <div className="ilp-note ilp-problem" role="alert" data-testid="drawing-origin-warning">
          {warning}
        </div>
      )}
    </>
  );
}
