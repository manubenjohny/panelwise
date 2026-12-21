/** Navigator folder listing recordings (trace sets) and their measurement tables. */
import { useState } from 'react';
import { TRACE_OUTPUT_LABEL } from '../../store/traceActions';
import { openTraceImport } from '../../store/traceUi';
import { useStudio } from '../../store/workspaceStore';
import { Icon } from '../UI';

export function TraceNavigatorFolder() {
  const s = useStudio();
  const sets = s.workspace.traceSets ?? [];
  const measurements = s.workspace.traceMeasurements ?? [];
  const [open, setOpen] = useState(true);
  const count = sets.length + measurements.length;
  if (count === 0) return null;
  const row = (id: string, label: string, badge: string | undefined, depth: number, title?: string) => {
    const active = s.section === 'traces' && s.activeId === id;
    return (
      <div key={id} className={`pn-row ${active ? 'active' : ''}`} style={{ paddingLeft: 6 + depth * 14 }} role="treeitem" aria-selected={active} title={title ?? label}>
        <span className="pn-twisty" style={{ visibility: 'hidden' }} />
        <button type="button" className="pn-row-main" data-testid={`nav-traces-${id}`} onClick={() => s.setSelection('traces', id)}>
          <span className="pn-icon pn-icon-data">
            <Icon name={depth > 1 ? 'table' : 'graph'} size={14} />
          </span>
          <span className="pn-label">{label}</span>
          {badge && <span className="pn-badge">{badge}</span>}
        </button>
      </div>
    );
  };
  return (
    <div role="group" data-testid="nav-traces">
      <div className="pn-folder">
        <button type="button" className="pn-folder-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span style={{ display: 'inline-flex', transform: open ? 'rotate(90deg)' : 'none' }}>
            <Icon name="chevron-right" size={10} />
          </span>
          <span className="pn-folder-icon">
            <Icon name="graph" size={14} />
          </span>
          <span>Recordings</span>
          <span className="pn-folder-count">{sets.length}</span>
        </button>
        <button type="button" className="pn-folder-add" title="Import recordings" aria-label="Import recordings" onClick={() => openTraceImport()}>
          <Icon name="plus" size={12} />
        </button>
      </div>
      {open && (
        <>
          {sets.map((t) => (
            <div key={t.id} role="group">
              {row(t.id, t.name, `${t.sweeps.length}`, 1, `${t.name}${t.group ? ` · ${t.group}` : ''}`)}
              {measurements
                .filter((m) => m.traceSetIds[0] === t.id)
                .map((m) => row(m.id, m.name, undefined, 2, TRACE_OUTPUT_LABEL[m.output]))}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
