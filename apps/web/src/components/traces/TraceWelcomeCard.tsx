/** "Continuous recordings" card for the welcome dialog: opens the recording importer. */
import { openTraceImport } from '../../store/traceUi';

function TraceThumb() {
  // Three sweeps of a current family with an L-shaped scale bar.
  return (
    <svg viewBox="0 0 64 40" width="64" height="40" aria-hidden="true">
      <g fill="none" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 26 H14 L15 8 C19 16 26 22 44 25 H56" stroke="currentColor" />
        <path d="M4 26 H14 L15 14 C19 19 26 23 44 25.5 H56" stroke="currentColor" opacity="0.55" />
        <path d="M4 26 H14 L15 20 C19 23 26 25 44 26 H56" stroke="currentColor" opacity="0.3" />
        <path d="M48 36 H58 V30" stroke="currentColor" />
      </g>
    </svg>
  );
}

export function TraceWelcomeCard({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      className="pw-kind"
      data-testid="welcome-kind-traces"
      onClick={() => {
        onOpen();
        openTraceImport();
      }}
    >
      <span className="pw-kind-thumb">
        <TraceThumb />
      </span>
      <span className="pw-kind-text">
        <span className="pw-kind-title">
          Continuous recordings <span className="pw-kind-table">Traces</span>
        </span>
        <span className="pw-kind-use">Ephys sweeps and ΔF/F traces: drawn as lines with scale bars; measure peaks, τ and area</span>
      </span>
    </button>
  );
}
