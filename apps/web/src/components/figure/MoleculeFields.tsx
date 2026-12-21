/**
 * Properties of a chemical structure panel: the structure itself (opens the dialog), its name,
 * turning and flipping, how atoms are written, and the bond length it is drawn at, so every
 * structure in a figure can share one scale.
 */
import {
  describeMolecule,
  figurePanelContentRect,
  figureTypography,
  moleculeBondLengthMm,
  moleculeNaturalSizeMm,
  moleculeStyle,
  moleculeTargetBondLengthMm,
  sizeMoleculePanelsToBondLength,
  type LayoutPanel,
  type LayoutPanelContent,
  type LayoutSpec,
  type MoleculePanelContent,
} from '@sigcurve/stat-core';
import { Check, NumberInput, Row, TextInput } from './panelFields';
import { FormulaText } from './StructureDialog';

export interface MoleculeFieldsProps {
  layout: LayoutSpec;
  panel: LayoutPanel;
  content: MoleculePanelContent;
  onContent: (content: LayoutPanelContent, summary: string) => void;
  onEdit?: () => void;
  onLayout?: (fn: (l: LayoutSpec) => LayoutSpec, summary: string) => void;
  /** A structure placed on another panel (`panel` is that panel): no panel of its own to size. */
  inset?: boolean;
}

/** Angle in (−180, 180]. */
function normaliseTurn(deg: number): number {
  let d = ((Math.round(deg) % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

export function MoleculeFields({ layout, panel, content: c, onContent, onEdit, onLayout: onLayoutProp, inset = false }: MoleculeFieldsProps) {
  const onLayout = inset ? undefined : onLayoutProp;
  const typo = figureTypography(layout);
  const bondOf = (p: LayoutPanel): number | null => {
    if (p.content?.kind !== 'molecule') return null;
    const r = figurePanelContentRect(layout, p);
    return moleculeBondLengthMm(p.content, r.w, r.h, typo);
  };
  const target = moleculeTargetBondLengthMm(c, typo);
  const L = inset ? target : (bondOf(panel) ?? 0);
  const standard = moleculeStyle(typo).bondLength;
  const others = inset ? [] : layout.panels.filter((p) => p.id !== panel.id && !p.unplaced && p.content?.kind === 'molecule');
  const allSame = others.every((p) => Math.abs((bondOf(p) ?? L) - L) < 0.05);
  const rect = figurePanelContentRect(layout, panel);
  const nat = moleculeNaturalSizeMm(c, typo);
  const squeezed = !inset && L < target - 0.05;
  const roomy = !inset && !squeezed && (rect.w - nat.widthMm > 3 || rect.h - nat.heightMm > 3);
  const setBond = (mm: number, summary: string, ids: string[] = [panel.id]) => {
    if (inset) {
      const { bondLengthMm: _old, ...rest } = c;
      void _old;
      onContent(Math.abs(mm - standard) < 0.005 ? rest : { ...rest, bondLengthMm: Math.round(mm * 100) / 100 }, summary);
      return;
    }
    onLayout?.((l) => sizeMoleculePanelsToBondLength(l, ids, mm), summary);
  };
  const turn = (deg: number) => onContent({ ...c, rotateDeg: normaliseTurn((c.rotateDeg ?? 0) + deg) || undefined }, 'Turned structure');
  const ids = c.identifiers;

  return (
    <>
      {onEdit && (
        <button type="button" className="sc-btn sc-btn-sm" data-testid="structure-edit" onClick={onEdit} title="Change the SMILES or MOL file">
          Change structure…
        </button>
      )}
      <Row label="Name">
        <TextInput
          value={c.caption ?? ''}
          ariaLabel="Name under the structure"
          placeholder="None"
          testId="structure-caption-field"
          onCommit={(v) => onContent({ ...c, caption: v.trim() || undefined }, 'Changed structure name')}
        />
      </Row>
      {c.caption?.trim() && (
        <Check checked={c.captionBold === true} label="Bold name (compound number)" onChange={(b) => onContent({ ...c, captionBold: b || undefined }, 'Changed structure name')} />
      )}
      <Row label="Turn (°)">
        <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto', gap: 4, alignItems: 'center', minWidth: 0 }}>
          <button type="button" className="sc-btn sc-btn-sm" aria-label="Turn 15° anticlockwise" data-testid="structure-turn-left" onClick={() => turn(-15)}>
            ⟲
          </button>
          <NumberInput
            value={c.rotateDeg ?? 0}
            step={15}
            ariaLabel="Turn in degrees"
            testId="structure-turn"
            onCommit={(v) => onContent({ ...c, rotateDeg: normaliseTurn(v ?? 0) || undefined }, 'Turned structure')}
          />
          <button type="button" className="sc-btn sc-btn-sm" aria-label="Turn 15° clockwise" data-testid="structure-turn-right" onClick={() => turn(15)}>
            ⟳
          </button>
        </div>
      </Row>
      <Check
        checked={c.flipped === true}
        testId="structure-flip"
        label="Flipped over (same compound)"
        onChange={(flipped) => onContent({ ...c, flipped: flipped || undefined }, 'Flipped structure')}
      />
      <Check
        checked={c.carbonLabels === 'all'}
        label="Write out every carbon"
        onChange={(all) => onContent({ ...c, carbonLabels: all ? 'all' : undefined }, 'Changed carbon labels')}
      />
      <Check
        checked={c.atomColors === true}
        testId="structure-colours"
        label="Colour N, O, S, P, halogens"
        onChange={(on) => onContent({ ...c, atomColors: on || undefined }, 'Changed atom colours')}
      />
      <Row label="Bonds (mm)">
        <NumberInput
          value={Math.round(target * 100) / 100}
          min={1.5}
          max={20}
          step={0.1}
          ariaLabel="Bond length in millimetres"
          testId="structure-bond-length"
          onCommit={(v) => v && setBond(v, `Structure bonds ${v} mm`)}
        />
      </Row>
      <div data-testid="structure-scale" style={{ fontSize: 11, color: squeezed ? '#8a5a00' : 'var(--mute)' }}>
        {squeezed
          ? `Drawn at ${L.toFixed(2)} mm: the panel is too small for ${target.toFixed(2)} mm bonds.`
          : `Standard: ${standard.toFixed(2)} mm with ${typo.annotationSizePt} pt labels (ACS proportions).`}
        {others.length > 0 && (allSame ? ' Same scale as the other structures.' : ' Other structures here are drawn at another scale.')}
      </div>
      {inset && Math.abs(target - standard) > 0.005 && (
        <button type="button" className="sc-btn sc-btn-sm" data-testid="structure-standard-size" onClick={() => setBond(standard, 'Structure at standard size')}>
          Standard bond length
        </button>
      )}
      {onLayout && (squeezed || roomy || Math.abs(target - standard) > 0.005 || (others.length > 0 && !allSame)) && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {(squeezed || roomy) && (
            <button type="button" className="sc-btn sc-btn-sm" data-testid="structure-fit-panel" title="Size the panel to just hold the structure" onClick={() => setBond(target, 'Fitted panel to structure')}>
              Fit panel to structure
            </button>
          )}
          {Math.abs(target - standard) > 0.005 && (
            <button type="button" className="sc-btn sc-btn-sm" data-testid="structure-standard-size" onClick={() => setBond(standard, 'Structure at standard size')}>
              Standard bond length
            </button>
          )}
          {others.length > 0 && !allSame && (
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid="structure-same-scale"
              title={`Draw every structure in this figure with ${L.toFixed(2)} mm bonds and fit their panels`}
              onClick={() => setBond(L, `All structures at ${L.toFixed(2)} mm bonds`, [panel.id, ...others.map((p) => p.id)])}
            >
              Same scale for all {others.length + 1}
            </button>
          )}
        </div>
      )}
      {ids && (
        <div data-testid="structure-identifiers-card" style={{ fontSize: 11, color: 'var(--text)', display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 8, rowGap: 1 }}>
          {ids.formula && (
            <>
              <span style={{ color: 'var(--mute)' }}>Formula</span>
              <FormulaText formula={ids.formula} />
            </>
          )}
          {ids.molecularWeight !== undefined && (
            <>
              <span style={{ color: 'var(--mute)' }}>MW</span>
              <span>{ids.molecularWeight.toFixed(2)} g/mol</span>
            </>
          )}
          {ids.inchiKey && (
            <>
              <span style={{ color: 'var(--mute)' }}>InChIKey</span>
              <span style={{ fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 10, userSelect: 'all', wordBreak: 'break-all' }}>{ids.inchiKey}</span>
            </>
          )}
        </div>
      )}
      <div className="sc-section-muted" style={{ fontSize: 11 }}>
        {describeMolecule(c)} The source data lists its SMILES, InChI and formula.
      </div>
    </>
  );
}
