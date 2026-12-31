/**
 * The cards of a schematic. The New panel dialog has one: "Schematic". It opens the Schematic window on the
 * figure page, which offers the ways to begin with the cards below: a ready scene, an empty drawing, a molecule
 * cartoon from a structure file, the topology of a membrane protein, a domain map. All of them open on the
 * same drawing page. (A small molecule from a SMILES string or a MOL file is a "Chemical structure", in the
 * figure's Add menu; a rendered structure from a structure viewer comes in as a picture.)
 */

interface CardProps {
  onOpen: () => void;
  /** Absent: the name the card has in the New panel dialog. */
  testId?: string;
}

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
        <span className="pw-kind-use">A drawing of a mechanism, a cell or a molecule: a ready scene, a cartoon from a structure file, the topology or the domain map of a protein, or an empty page for shapes, arrows and labels</span>
      </span>
    </button>
  );
}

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

export function IllustrationWelcomeCard({ onOpen, testId = 'welcome-kind-illustration' }: CardProps) {
  return (
    <button type="button" className="pw-kind" data-testid={testId} onClick={onOpen}>
      <span className="pw-kind-thumb">
        <IllustrationThumb />
      </span>
      <span className="pw-kind-text">
        <span className="pw-kind-title">
          Molecule cartoon <span className="pw-kind-table">Structure file</span>
        </span>
        <span className="pw-kind-use">A protein or a complex drawn as a cartoon from its structure file (PDB, mmCIF), turned and sized by you. A rendered structure from a structure viewer comes in as a picture instead</span>
      </span>
    </button>
  );
}

export function TopologyWelcomeCard({ onOpen, testId = 'welcome-kind-topology' }: CardProps) {
  return (
    <button type="button" className="pw-kind" data-testid={testId} onClick={onOpen}>
      <span className="pw-kind-thumb">
        <svg viewBox="0 0 64 40" width="64" height="40" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 14h56M4 26h56" strokeOpacity="0.35" />
          {[12, 22, 32, 42, 52].map((x) => (
            <rect key={x} x={x - 3} y="11" width="6" height="18" rx="1.2" fill="currentColor" fillOpacity="0.22" />
          ))}
          <path d="M12 11c0-7 10-7 10 0M32 11c0-7 10-7 10 0M22 29c0 7 10 7 10 0M42 29c0 7 10 7 10 0M12 29c0 5-3 7-6 7M52 11c0-5 3-7 6-7" />
        </svg>
      </span>
      <span className="pw-kind-text">
        <span className="pw-kind-title">
          Topology <span className="pw-kind-table">Membrane protein</span>
        </span>
        <span className="pw-kind-use">Helices, loops and tails in a membrane, set up with a few numbers. No structure file is needed; a UniProt file can fill it in</span>
      </span>
    </button>
  );
}

export function SceneWelcomeCard({ onOpen, testId = 'welcome-kind-scene' }: CardProps) {
  return (
    <button type="button" className="pw-kind" data-testid={testId} onClick={onOpen}>
      <span className="pw-kind-thumb">
        <svg viewBox="0 0 64 40" width="64" height="40" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 17h21M39 17h21M4 23h21M39 23h21" strokeOpacity="0.5" />
          <rect x="25" y="11" width="6" height="18" rx="3" fill="currentColor" fillOpacity="0.3" />
          <rect x="33" y="11" width="6" height="18" rx="3" fill="currentColor" fillOpacity="0.3" />
          <circle cx="12" cy="8" r="1.6" fill="currentColor" fillOpacity="0.5" />
          <circle cx="22" cy="6" r="1.6" fill="currentColor" fillOpacity="0.5" />
          <circle cx="42" cy="7" r="1.6" fill="currentColor" fillOpacity="0.5" />
          <circle cx="53" cy="9" r="1.6" fill="currentColor" fillOpacity="0.5" />
          <circle cx="32" cy="33" r="1.6" fill="currentColor" fillOpacity="0.5" />
        </svg>
      </span>
      <span className="pw-kind-text">
        <span className="pw-kind-title">
          Ready scene <span className="pw-kind-table">Starter set</span>
        </span>
        <span className="pw-kind-use">A whole drawing to begin from, made of parts you can change: a channel closed and open, from gene to protein, a cell, a signal to the nucleus</span>
      </span>
    </button>
  );
}

export function DomainMapWelcomeCard({ onOpen, testId = 'welcome-kind-domains' }: CardProps) {
  return (
    <button type="button" className="pw-kind" data-testid={testId} onClick={onOpen}>
      <span className="pw-kind-thumb">
        <svg viewBox="0 0 64 40" width="64" height="40" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 22h6M25 22h7M51 22h8" strokeOpacity="0.5" />
          <rect x="11" y="16" width="14" height="12" rx="2" fill="currentColor" fillOpacity="0.14" />
          <rect x="32" y="16" width="19" height="12" rx="2" fill="currentColor" fillOpacity="0.3" />
          <path d="M18 16v-6M42 16v-6" />
          <circle cx="18" cy="8" r="2" fill="currentColor" fillOpacity="0.5" />
          <circle cx="42" cy="8" r="2" />
        </svg>
      </span>
      <span className="pw-kind-text">
        <span className="pw-kind-title">
          Domain map <span className="pw-kind-table">Protein</span>
        </span>
        <span className="pw-kind-use">A protein as a bar with its domains at their residue numbers, and marks for sites. No structure file is needed; a UniProt file can fill it in</span>
      </span>
    </button>
  );
}

export function DrawingWelcomeCard({ onOpen, testId = 'welcome-kind-drawing' }: CardProps) {
  return (
    <button type="button" className="pw-kind" data-testid={testId} onClick={onOpen}>
      <span className="pw-kind-thumb">
        <svg viewBox="0 0 64 40" width="64" height="40" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
          <rect x="6" y="8" width="20" height="13" rx="2" fill="currentColor" fillOpacity="0.14" />
          <ellipse cx="46" cy="26" rx="11" ry="7" fill="currentColor" fillOpacity="0.3" />
          <path d="M27 15c7 0 9 4 10 7M37 22l-3.4-.6M37 22l.9-3.3" />
        </svg>
      </span>
      <span className="pw-kind-text">
        <span className="pw-kind-title">
          Empty drawing <span className="pw-kind-table">Shapes</span>
        </span>
        <span className="pw-kind-use">An empty page: shapes, arrows, labels, a membrane, ions, organelles, items of the starter set, and molecules from structure files</span>
      </span>
    </button>
  );
}
