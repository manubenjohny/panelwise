import { useState } from 'react';
// The two files at the top of the repository, word for word: the program carries its own license
// and the notices of the open-source parts inside it, wherever a copy of it goes.
import licenseText from '../../../../../LICENSE?raw';
import noticesText from '../../../../../THIRD_PARTY_NOTICES.md?raw';
import { Modal, SegmentedControl } from '../UI';

type Part = 'panelwise' | 'parts';

/**
 * Help ▸ Licenses: the Panelwise license and the notices of the open-source parts it contains,
 * and, under both, the plain statement that Panelwise is nobody else's product: other programs
 * are named in it only to say which files it reads and writes.
 */
export function LicensesDialog({ close }: { close: () => void }) {
  const [part, setPart] = useState<Part>('panelwise');
  return (
    <Modal
      id="licenses-modal"
      title="Licenses"
      subtitle="Panelwise is open-source software under the MIT License."
      wide
      close={close}
      footer={
        <button type="button" className="sc-btn sc-btn-primary" onClick={close}>
          Done
        </button>
      }
    >
      <SegmentedControl<Part>
        ariaLabel="Which license text"
        testId="licenses-parts"
        size="sm"
        value={part}
        onChange={setPart}
        options={[
          { value: 'panelwise', label: 'Panelwise', testId: 'licenses-part-panelwise' },
          { value: 'parts', label: 'Open-source parts inside', testId: 'licenses-part-parts' },
        ]}
      />
      <pre className="sc-license-text" data-testid="licenses-text" tabIndex={0}>
        {part === 'panelwise' ? licenseText : noticesText}
      </pre>
      <p className="sc-license-note" data-testid="licenses-independent">
        Panelwise is an independent open-source project. It is not affiliated with, endorsed by or sponsored by the
        maker of any other program. GraphPad Prism, Adobe Illustrator, Inkscape, BioRender, MATLAB, Microsoft Excel
        and other product names are trademarks of their owners, and appear only to say which files Panelwise can
        read or write.
      </p>
    </Modal>
  );
}
