/** "Images" card for the New panel dialog: picks a blot, gel, micrograph or diagram file. */

function ImageThumb() {
  // A gel: three lanes of bands, with a size ladder on the left.
  return (
    <svg viewBox="0 0 64 40" width="64" height="40" aria-hidden="true">
      <rect x="6" y="4" width="52" height="32" rx="2" fill="none" stroke="currentColor" strokeWidth="1" />
      <g fill="currentColor">
        <rect x="10" y="9" width="7" height="1.6" opacity="0.5" />
        <rect x="10" y="15" width="7" height="1.6" opacity="0.5" />
        <rect x="10" y="22" width="7" height="1.6" opacity="0.5" />
        <rect x="10" y="29" width="7" height="1.6" opacity="0.5" />
        <rect x="22" y="13" width="9" height="3" rx="0.8" />
        <rect x="35" y="13" width="9" height="3" rx="0.8" opacity="0.6" />
        <rect x="48" y="13" width="7" height="3" rx="0.8" opacity="0.25" />
        <rect x="22" y="24" width="9" height="2.4" rx="0.8" opacity="0.8" />
        <rect x="35" y="24" width="9" height="2.4" rx="0.8" opacity="0.8" />
        <rect x="48" y="24" width="7" height="2.4" rx="0.8" opacity="0.8" />
      </g>
    </svg>
  );
}

export function ImageWelcomeCard({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="pw-kind" data-testid="welcome-kind-image" onClick={onOpen}>
      <span className="pw-kind-thumb">
        <ImageThumb />
      </span>
      <span className="pw-kind-text">
        <span className="pw-kind-title">
          Images and diagrams <span className="pw-kind-table">Picture</span>
        </span>
        <span className="pw-kind-use">
          Blots, gels, micrographs (PNG, JPEG, TIFF) or vector diagrams (SVG, PDF, AI, EMF), with crop and scale bar
        </span>
      </span>
    </button>
  );
}
