/**
 * How the texts of a topology diagram or a domain map are written: size, font, bold, italic, underline, color
 * and angle, for all of them or for the one that is chosen; and the way back for a text that was moved.
 */
import { changeTextLook, DIAGRAM_TEXT_PT, placeDiagramText, textLookOf, type WithDiagramText } from '@sigcurve/stat-core';
import { FontField } from '../FigureTextMenu';
import { Check, ColorField, NumField, Row } from './fields';

/** What "Default" shows: the ink of the figure. */
const INK = '#1d1d1f';
export interface DiagramTextFieldsProps<T extends WithDiagramText> {
  params: T;
  /** The text; null: all texts of the diagram. */
  textKey: string | null;
  /** What it is called in the history. */
  name: string;
  set: (params: T, summary: string) => void;
  testId: string;
}

export function DiagramTextFields<T extends WithDiagramText>({ params, textKey, name, set, testId }: DiagramTextFieldsProps<T>) {
  const own = (textKey === null ? params.textLook : params.textLooks?.[textKey]) ?? {};
  const look = textKey === null ? own : textLookOf(params, textKey);
  const usual = textKey === null ? DIAGRAM_TEXT_PT : (params.textLook?.sizePt ?? DIAGRAM_TEXT_PT);
  const change = (by: Parameters<typeof changeTextLook>[2], what: string) => set(changeTextLook(params, textKey, by), `${what} of ${name} changed`);
  const moved = textKey === null ? Object.keys(params.textAt ?? {}).length > 0 : params.textAt?.[textKey] !== undefined;
  return (
    <div data-testid={testId}>
      <Row label="Font" title={textKey === null ? 'As the figure: the font that is set for the whole figure' : 'As the figure: the font of the other texts of this diagram'}>
        <FontField value={own.fontFamily} ariaLabel={`Font of ${name}`} testId={`${testId}-font`} onChange={(fontFamily) => change({ fontFamily }, 'Font')} />
      </Row>
      <Row label="Text size">
        <NumField value={look.sizePt ?? DIAGRAM_TEXT_PT} tidy decimals={2} min={1} max={200} unit="pt" ariaLabel={`Text size of ${name}, points`} testId={`${testId}-size`} onCommit={(v) => change({ sizePt: v === usual ? undefined : v }, 'Text size')} />
      </Row>
      <div className="ilp-checks">
        <Check checked={look.bold === true} label="Bold" testId={`${testId}-bold`} onChange={(bold) => change({ bold }, 'Look')} />
        <Check checked={look.italic === true} label="Italic" testId={`${testId}-italic`} onChange={(italic) => change({ italic }, 'Look')} />
        <Check checked={look.underline === true} label="Underlined" testId={`${testId}-underline`} onChange={(underline) => change({ underline }, 'Look')} />
      </div>
      <Row label="Text color">
        <ColorField value={own.color} fallback={(textKey === null ? undefined : params.textLook?.color) ?? INK} ariaLabel={`Text color of ${name}`} testId={`${testId}-color`} onCommit={(color) => change({ color }, 'Text color')} />
      </Row>
      {textKey !== null && (
        <Row label="Angle" title="Turned clockwise, in degrees. Empty: as the diagram writes it">
          <NumField value={own.turnDeg} tidy decimals={1} min={-360} max={360} unit="°" placeholder="usual" ariaLabel={`Angle of ${name}, degrees`} testId={`${testId}-angle`} onCommit={(turnDeg) => change({ turnDeg }, 'Angle')} onClear={() => change({ turnDeg: undefined }, 'Angle')} />
        </Row>
      )}
      {moved && (
        <div className="ilp-buttons ilp-buttons-1">
          <button type="button" className="sc-btn sc-btn-sm" data-testid={`${testId}-home`} onClick={() => set(placeDiagramText(params, textKey, null), textKey === null ? 'All texts back at their usual places' : `${name} back at its usual place`)}>
            {textKey === null ? 'All texts back to their places' : 'Text back to its usual place'}
          </button>
        </div>
      )}
    </div>
  );
}
