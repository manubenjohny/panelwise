import { useState } from 'react';
import { useStudio } from '../store/workspaceStore';
import { fillRawProjectData } from '../store/assetStore';
import { triggerFileDownload } from '../store/importers';

/** The saved project exactly as it was (written by the start-up check when it had to reset something). */
const AS_SAVED_KEY = 'sigcurve:workspace:v1:as-saved';

/** Rebuild the copy as saved into a complete project file, pictures included. */
async function projectAsSavedText(): Promise<string | null> {
  const text = typeof window === 'undefined' ? null : window.localStorage.getItem(AS_SAVED_KEY);
  if (!text) return null;
  try {
    const raw = JSON.parse(text) as { workspace?: unknown; assets?: { id: string; data?: string }[] };
    // Pictures and flow cytometry events are kept apart from the autosaved text.
    await fillRawProjectData(raw.workspace && typeof raw.workspace === 'object' ? raw.workspace : raw);
    return JSON.stringify(raw);
  } catch {
    return text;
  }
}

/** Says, until dismissed, what could not be reopened exactly as saved, and offers the original. */
export function StartupNotice() {
  const s = useStudio();
  const [saving, setSaving] = useState(false);
  if (!s.startupNotice) return null;
  const hasCopy = typeof window !== 'undefined' && Boolean(window.localStorage.getItem(AS_SAVED_KEY));
  return (
    <div className="sc-guardrail-ribbon" role="status" data-testid="startup-notice" style={{ fontSize: 12, gap: 10 }}>
      <span style={{ flex: '1 1 320px', minWidth: 0 }}>{s.startupNotice}</span>
      {hasCopy && (
        <button
          type="button"
          className="sc-btn sc-btn-sm"
          data-testid="startup-notice-save-copy"
          disabled={saving}
          title="Save the project exactly as it was saved, pictures included, as a .panelwise.json file"
          onClick={() => {
            setSaving(true);
            void projectAsSavedText()
              .then((text) => {
                if (text) triggerFileDownload('project as saved.panelwise.json', text, 'application/json');
              })
              .finally(() => setSaving(false));
          }}
        >
          Save the copy as saved…
        </button>
      )}
      <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" data-testid="startup-notice-dismiss" onClick={s.dismissStartupNotice}>
        Dismiss
      </button>
    </div>
  );
}
