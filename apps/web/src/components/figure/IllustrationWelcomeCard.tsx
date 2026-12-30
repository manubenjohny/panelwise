/**
 * "Illustration" card for the New panel dialog: a protein drawn from its structure file. Opens the Molecule
 * dialog on the figure page. (A small molecule from a SMILES string or a MOL file is a "Chemical structure",
 * in the figure's Add menu.)
 */

function IllustrationThumb() {
  // Two chains of a complex as flat outlined bodies, the way the molecule drawings look when coarse.
  return (
    <svg viewBox="0 0 64 40" width="64" height="40" aria-hidden="true">
      <path
        d="M14 9c5-4 12-3 15 1 2 3 0 6 2 9 2 4 1 9-3 12-5 3-12 2-15-2-2-3-1-6-2-10-1-4 0-8 3-10z"
        fill="currentColor"
        fillOpacity="0.14"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path
        d="M34 12c3-5 11-6 16-3 4 3 5 8 3 12-1 3 0 6-3 9-4 3-11 3-14-1-2-3 0-6-2-9-1-3-2-5 0-8z"
        fill="currentColor"
        fillOpacity="0.32"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IllustrationWelcomeCard({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="pw-kind" data-testid="welcome-kind-illustration" onClick={onOpen}>
      <span className="pw-kind-thumb">
        <IllustrationThumb />
      </span>
      <span className="pw-kind-text">
        <span className="pw-kind-title">
          Illustration <span className="pw-kind-table">Molecule</span>
        </span>
        <span className="pw-kind-use">A protein or a complex drawn from its structure file (PDB, mmCIF), turned and sized by you. More drawing tools come later</span>
      </span>
    </button>
  );
}
