/**
 * The card of a schematic in the New panel dialog. It opens an empty drawing page on the figure page. The
 * toolbar of that page adds everything a schematic can hold, in one drawing: molecule cartoons from structure
 * files, the topology or the domain map of a protein, organelles and membranes, ready scenes and items of the
 * library, art from a file, shapes, arrows and labels. (A small molecule from a SMILES string or a MOL file is
 * a "Chemical structure", in the figure's Add menu; a rendered structure from a structure viewer comes in as
 * a picture.)
 */

export function SchematicWelcomeCard({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="pw-kind" data-testid="welcome-kind-schematic" onClick={onOpen}>
      <span className="pw-kind-thumb">
        <svg viewBox="0 0 64 40" width="64" height="40" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 15h18M36 15h24M4 21h18M36 21h24" strokeOpacity="0.5" />
          <rect x="22" y="9" width="6" height="18" rx="3" fill="currentColor" fillOpacity="0.3" />
          <rect x="30" y="9" width="6" height="18" rx="3" fill="currentColor" fillOpacity="0.3" />
          <circle cx="29" cy="4.5" r="1.6" fill="currentColor" fillOpacity="0.5" />
          <path d="M29 29v6M29 35l-2.2-2.4M29 35l2.2-2.4" />
          <rect x="43" y="27" width="15" height="8" rx="2" fill="currentColor" fillOpacity="0.14" />
          <path d="M36 33h6M42 33l-2.4-2M42 33l-2.4 2" />
        </svg>
      </span>
      <span className="pw-kind-text">
        <span className="pw-kind-title">
          Schematic <span className="pw-kind-table">Drawing</span>
        </span>
        <span className="pw-kind-use">An empty drawing page for a mechanism, a cell or a molecule. Its toolbar adds molecule cartoons from structure files, the topology or the domain map of a protein, organelles, ready scenes, art, shapes, arrows and labels, all in one drawing</span>
      </span>
    </button>
  );
}
