/**
 * How the lipids of a membrane look: colors of the heads, of the inner side and of the tails, their size and
 * spacing, and a second kind of lipid among them. The same fields for a membrane on the page and for the
 * membrane of a topology diagram.
 */
import { lipidTailColor, type LipidLook } from '@sigcurve/stat-core';
import { ColorField, NumField, Row, SelectField } from './fields';

export interface LipidFieldsProps {
  look: LipidLook | undefined;
  /** The color of the heads, for what follows it. */
  color: string;
  /** What the size of a head and the gap are when they are not set, mm. */
  usual: { headMm: number; gapMm: number };
  onChange: (look: LipidLook | undefined, summary: string) => void;
  testId: string;
}

/** The usual size of the heads and the gap between them for a membrane of this thickness. */
export function usualLipids(thicknessMm: number, look?: LipidLook): { headMm: number; gapMm: number } {
  const headMm = Math.max(0.5, Math.min(2.4, thicknessMm * 0.17));
  return { headMm, gapMm: (look?.headMm ?? headMm) * 0.12 };
}

export function LipidFields({ look = {}, color, usual, onChange, testId }: LipidFieldsProps) {
  const set = (by: Partial<LipidLook>, summary: string) => {
    const next = Object.fromEntries(Object.entries({ ...look, ...by }).filter(([, v]) => v !== undefined)) as LipidLook;
    onChange(Object.keys(next).length ? next : undefined, summary);
  };
  const plain = (v: string | undefined): string | undefined => (v === 'none' ? undefined : v);
  const second = look.second;
  return (
    <>
      <Row label="Inner side" title="The heads on the inner side of the membrane. Without a color: as the others">
        <ColorField value={look.innerColor} fallback={color} ariaLabel="Color of the heads on the inner side" testId={`${testId}-inner`} onCommit={(v) => set({ innerColor: plain(v) }, 'Inner side of the membrane colored')} />
      </Row>
      <Row label="Tails">
        <ColorField value={look.tailColor} fallback={lipidTailColor(color)} ariaLabel="Color of the tails of the lipids" testId={`${testId}-tails`} onCommit={(v) => set({ tailColor: plain(v) }, 'Tails of the lipids colored')} />
      </Row>
      <Row label="Head size" title="From edge to edge. Empty: by the thickness of the membrane">
        <NumField value={look.headMm} placeholder={usual.headMm.toFixed(3)} min={0.1} max={20} unit="mm" ariaLabel="Size of the heads of the lipids, mm" testId={`${testId}-head`} onCommit={(headMm) => set({ headMm }, 'Head size of the lipids changed')} onClear={() => set({ headMm: undefined }, 'Head size of the lipids as usual')} />
      </Row>
      <Row label="Spacing" title="The gap between two heads. Empty: the usual small gap">
        <NumField value={look.gapMm} placeholder={usual.gapMm.toFixed(3)} min={0} max={50} unit="mm" ariaLabel="Gap between two lipids, mm" testId={`${testId}-gap`} onCommit={(gapMm) => set({ gapMm }, 'Spacing of the lipids changed')} onClear={() => set({ gapMm: undefined }, 'Spacing of the lipids as usual')} />
      </Row>
      <Row label="Second lipid" title="Some of the lipids in another color, spread evenly, for cholesterol or PIP2 for example. 0: none">
        <NumField
          value={second?.percent ?? 0}
          decimals={1}
          tidy
          min={0}
          max={100}
          unit="%"
          ariaLabel="How many of the lipids are of the second kind, percent"
          testId={`${testId}-second`}
          onCommit={(percent) => set({ second: percent > 0 ? { color: '#d1495b', ...second, percent } : undefined }, percent > 0 ? `${percent}% of the lipids in another color` : 'All lipids in one color')}
        />
      </Row>
      {second && (
        <>
          <Row label="Its color">
            <ColorField value={second.color} hasDefault={false} ariaLabel="Color of the second lipid" testId={`${testId}-second-color`} onCommit={(v) => v && v !== 'none' && set({ second: { ...second, color: v } }, 'Second lipid colored')} />
          </Row>
          <Row label="It is on">
            <SelectField
              value={second.side ?? 'both'}
              ariaLabel="The side of the membrane the second lipid is on"
              testId={`${testId}-second-side`}
              options={[
                { id: 'both', label: 'Both sides' },
                { id: 'outer', label: 'The outer side' },
                { id: 'inner', label: 'The inner side' },
              ]}
              onChange={(v) => {
                const { side: _old, ...rest } = second;
                set({ second: v === 'both' ? rest : { ...rest, side: v } }, 'Side of the second lipid changed');
              }}
            />
          </Row>
        </>
      )}
    </>
  );
}
