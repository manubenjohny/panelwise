/** Quiet status-bar note while a project with content has never been saved to a file. */
import { useProjectUi } from '../store/projectUi';
import { workspaceHasBackupContent } from '../store/backupSchedule';
import { isNotionEmbedMode, useStudio } from '../store/workspaceStore';

export function SaveReminder() {
  const s = useStudio();
  const ui = useProjectUi();
  if (s.projectFileName || isNotionEmbedMode() || !workspaceHasBackupContent(s.workspace)) return null;
  return (
    <span
      className="sc-row"
      data-testid="status-not-saved"
      style={{ gap: 4, fontSize: 11, color: 'var(--mute)', whiteSpace: 'nowrap' }}
      title="This project is kept on this computer only (with earlier versions under File ▸ Earlier Versions…). Save it to a file to keep a copy you control."
    >
      <span>Not saved to a file ·</span>
      <button
        type="button"
        className="sc-btn sc-btn-ghost sc-btn-sm"
        data-testid="status-not-saved-save"
        style={{ height: 18, minHeight: 18, padding: '0 4px', fontSize: 11 }}
        onClick={() => void ui.saveProject(true)}
      >
        Save…
      </button>
    </span>
  );
}
