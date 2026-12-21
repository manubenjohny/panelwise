/**
 * Asked before an XY or grouped table with data changes between replicates and Mean / SD (or SEM)
 * / N: a format switch changes what each column means, not the numbers, so the user sees one row
 * as it reads now and after, and chooses to relabel, to make a new table of calculated summaries
 * (replicates to summary only; the original stays as it is), or to cancel.
 */
import type { SubcolumnFormat } from '@sigcurve/stat-core';
import { formatChangePreview, type SummaryTable } from '../../store/formatChange';
import { Modal } from '../UI';

const LABEL: Record<SubcolumnFormat, string> = {
  replicates: 'replicates',
  mean_sd_n: 'mean, SD and N',
  mean_sem_n: 'mean, SEM and N',
  mean_ci_n: 'mean, CI and N',
};

const ROW_STYLE = { display: 'grid', gridTemplateColumns: '110px 1fr', gap: '4px 10px', fontSize: 12 } as const;

export function FormatChangeDialog({
  table,
  next,
  relabel,
  derive,
  close,
}: {
  table: SummaryTable;
  next: SubcolumnFormat;
  relabel: () => void;
  /** Present when the switch is replicates → mean/SD or SEM/N. */
  derive?: () => void;
  close: () => void;
}) {
  const from = table.subcolumnFormat;
  const preview = formatChangePreview(table, next);
  const toSummary = from === 'replicates';
  return (
    <Modal
      id="format-change-dialog"
      title={`Change this table to ${LABEL[next]}?`}
      subtitle="The numbers in the table stay as they are; only what each column means changes."
      close={close}
      footer={
        <>
          <button type="button" className="sc-btn" onClick={close} data-testid="format-change-cancel" style={{ marginRight: 'auto' }}>
            Cancel
          </button>
          <button type="button" className={derive ? 'sc-btn' : 'sc-btn sc-btn-primary'} onClick={relabel} data-testid="format-change-relabel">
            Relabel the columns
          </button>
          {derive && (
            <button type="button" className="sc-btn sc-btn-primary" onClick={derive} data-testid="format-change-derive">
              New table of {LABEL[next]}
            </button>
          )}
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12.5, lineHeight: 1.45 }}>
        {preview && (
          <div style={ROW_STYLE} data-testid="format-change-preview">
            <span style={{ color: 'var(--mute)' }}>{preview.row}, now</span>
            <span>
              {LABEL[from]} {preview.values.join(', ')}
            </span>
            <span style={{ color: 'var(--mute)' }}>Relabelled</span>
            <span>{preview.readAs}</span>
            {preview.calculated && (
              <>
                <span style={{ color: 'var(--mute)' }}>New table</span>
                <span>{preview.calculated}</span>
              </>
            )}
          </div>
        )}
        <div style={{ color: 'var(--mute)' }}>
          {toSummary
            ? `Relabel only if these numbers already are ${LABEL[next]}. If they are individual replicates, make a new table: it calculates ${LABEL[next]} for each row (leaving out excluded values) and keeps this table and its graphs as they are.`
            : next === 'replicates'
              ? 'Relabel only if these numbers are individual replicates. The entered mean, error and N cannot be turned back into replicates.'
              : 'Relabel only if the second column really holds this kind of error. To show a different error bar from the same summary, keep the table and choose SD, SEM or 95% CI on the graph: it is calculated from the entered error and N.'}
        </div>
      </div>
    </Modal>
  );
}
