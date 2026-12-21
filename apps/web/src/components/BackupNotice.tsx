/**
 * Keeps earlier versions of the open project while it changes (at most one every 10 minutes,
 * one at start-up, and one of a project that another replaces), and, at start-up, says when
 * the newest changes of the last session are in Earlier versions rather than in the quick
 * autosave (a project too large for it).
 */
import { useEffect, useRef, useState } from 'react';
import { backupBeforeRisk, backupsAvailable, listBackups, rescueLatestChangesAtStartup, saveBackup } from '../store/backupStore';
import { formatBackupTime, rollingBackupDue, type BackupMeta } from '../store/backupSchedule';
import { isNotionEmbedMode, useStudio } from '../store/workspaceStore';
import { openEarlierVersions, useRestoreVersion } from './modals/EarlierVersionsDialog';

const CHECK_EVERY_MS = 30_000;

let startupWork: Promise<BackupMeta | null> | null = null;

export function BackupNotice() {
  const s = useStudio();
  const restore = useRestoreVersion();
  const wsRef = useRef(s.workspace);
  wsRef.current = s.workspace;
  const fileRef = useRef(s.projectFileName);
  fileRef.current = s.projectFileName;
  const fixtureRef = useRef(s.activeFixtureId);
  fixtureRef.current = s.activeFixtureId;
  const lastBackupAt = useRef(0);
  const changed = useRef(false);
  const prevWs = useRef(s.workspace);
  const [latest, setLatest] = useState<BackupMeta | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Start-up: rescue the last session's newest copy if it is in the latest-changes slot, then
  // keep the project as it opened.
  useEffect(() => {
    if (isNotionEmbedMode()) return;
    let active = true;
    // Once per page load, even when React mounts this twice.
    startupWork ??= (async () => {
      if (!(await backupsAvailable())) return null;
      const frozen = await rescueLatestChangesAtStartup();
      const all = await listBackups();
      lastBackupAt.current = Math.max(lastBackupAt.current, all.find((v) => v.kind !== 'autosave')?.savedAt ?? 0);
      // An untouched example is not worth keeping.
      if (fixtureRef.current === 'custom') {
        await saveBackup(wsRef.current, { kind: 'auto', reason: 'When Panelwise started', fileName: fileRef.current });
        lastBackupAt.current = Date.now();
        changed.current = false;
      }
      return frozen;
    })();
    void startupWork.then((frozen) => {
      if (active && frozen) setLatest(frozen);
    });
    return () => {
      active = false;
    };
  }, []);

  // Track changes; a different project replacing this one keeps this one first.
  useEffect(() => {
    const prev = prevWs.current;
    if (prev === s.workspace) return;
    prevWs.current = s.workspace;
    if (isNotionEmbedMode()) return;
    if (prev.id !== s.workspace.id) {
      // Usually already kept by the open / new / example action (then nothing is stored twice).
      backupBeforeRisk(prev, 'another project was opened');
      changed.current = false;
      lastBackupAt.current = Date.now();
      return;
    }
    changed.current = true;
  }, [s.workspace]);

  // Every 10 minutes while the project changes.
  useEffect(() => {
    if (isNotionEmbedMode() || typeof window === 'undefined') return;
    const id = window.setInterval(() => {
      if (!rollingBackupDue({ now: Date.now(), lastBackupAt: lastBackupAt.current, changedSinceBackup: changed.current })) return;
      changed.current = false;
      lastBackupAt.current = Date.now();
      void saveBackup(wsRef.current, { kind: 'auto', reason: 'Every 10 minutes', fileName: fileRef.current });
    }, CHECK_EVERY_MS);
    return () => window.clearInterval(id);
  }, []);

  if (!latest) return null;
  return (
    <div className="sc-guardrail-ribbon" role="status" data-testid="latest-changes-notice" style={{ fontSize: 12, gap: 10 }}>
      <span style={{ flex: '1 1 320px', minWidth: 0 }}>
        Your latest changes (kept {formatBackupTime(latest.savedAt, Date.now()).replace(/^T/, 't').replace(/^Y/, 'y')}) were too large for the quick
        autosave, so the project opened as it was before them. They are kept in Earlier versions.
        {error ? ` ${error}` : ''}
      </span>
      <button
        type="button"
        className="sc-btn sc-btn-sm"
        data-testid="latest-changes-open"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void restore(latest).then((err) => {
            setBusy(false);
            if (err) setError(err);
            else setLatest(null);
          });
        }}
      >
        Open the latest changes
      </button>
      <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" data-testid="latest-changes-versions" onClick={openEarlierVersions}>
        Earlier versions…
      </button>
      <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" data-testid="latest-changes-dismiss" onClick={() => setLatest(null)}>
        Dismiss
      </button>
    </div>
  );
}
