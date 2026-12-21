/**
 * File ▸ Earlier Versions…: the versions of the project kept in this browser, newest first,
 * with Restore (the open project is kept first) and Save as file.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  backupProjectFileText,
  backupsAvailable,
  listBackups,
  loadBackupWorkspace,
  onBackupsChanged,
  saveBackup,
} from '../../store/backupStore';
import { describeBackupCounts, formatBackupTime, type BackupMeta } from '../../store/backupSchedule';
import { triggerFileDownload } from '../../store/importers';
import { useStudio } from '../../store/workspaceStore';
import { Modal } from '../UI';

// ---------------------------------------------------------------------------
// Open / close (outside the studio context, like the recording import dialog)
// ---------------------------------------------------------------------------

let openState = { open: false, nonce: 0 };
const openListeners = new Set<() => void>();
function emitOpen(next: typeof openState) {
  openState = next;
  for (const l of openListeners) l();
}

/** File ▸ Earlier Versions… */
export function openEarlierVersions(): void {
  emitOpen({ open: true, nonce: openState.nonce + 1 });
}

export function closeEarlierVersions(): void {
  emitOpen({ ...openState, open: false });
}

function useOpenState() {
  return useSyncExternalStore(
    (cb) => {
      openListeners.add(cb);
      return () => openListeners.delete(cb);
    },
    () => openState,
    () => openState,
  );
}

export function EarlierVersionsHost() {
  const st = useOpenState();
  if (!st.open) return null;
  return <EarlierVersionsDialog key={st.nonce} close={closeEarlierVersions} />;
}

// ---------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------

/** Restore a version: keep the open project first, then open the version. Resolves to an error message or null. */
export function useRestoreVersion(): (v: BackupMeta) => Promise<string | null> {
  const s = useStudio();
  const sRef = useRef(s);
  sRef.current = s;
  return useCallback(async (v: BackupMeta) => {
    const cur = sRef.current;
    const kept = await saveBackup(cur.workspace, { kind: 'before', reason: 'Before: restoring an earlier version', fileName: cur.projectFileName });
    const loaded = await loadBackupWorkspace(v.id);
    if (!loaded.ok) return loaded.error;
    const when = formatBackupTime(v.savedAt, Date.now());
    sRef.current.replaceWorkspace(loaded.workspace);
    const notes: string[] = [`Restored the version from ${when}.`];
    if (kept) notes.push('The project you had open is kept in Earlier versions; Undo also brings it back.');
    else notes.push('Undo brings back the project you had open.');
    if (loaded.missingPictures > 0) notes.push(`${loaded.missingPictures} picture${loaded.missingPictures === 1 ? ' was' : 's were'} no longer stored and could not be restored.`);
    if (loaded.missingEvents > 0) notes.push(`The events of ${loaded.missingEvents} flow cytometry file${loaded.missingEvents === 1 ? ' were' : 's were'} no longer stored; import the FCS file${loaded.missingEvents === 1 ? '' : 's'} again.`);
    if (loaded.repairs.length > 0) notes.push('Some settings could not be read and were reset.');
    sRef.current.notify(notes.join(' '));
    return null;
  }, []);
}

function safeFileName(v: BackupMeta): string {
  const d = new Date(v.savedAt);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const base = (v.projectName || 'project').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'project';
  return `${base} ${stamp}.panelwise.json`;
}

function formatSize(chars: number): string {
  if (chars < 1024 * 1024) return `${Math.max(1, Math.round(chars / 1024))} KB`;
  return `${(chars / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------

function EarlierVersionsDialog({ close }: { close: () => void }) {
  const s = useStudio();
  const restore = useRestoreVersion();
  const [versions, setVersions] = useState<BackupMeta[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(() => {
    void listBackups().then((list) => {
      setVersions(list);
      setNow(Date.now());
    });
  }, []);

  useEffect(() => {
    void backupsAvailable().then(setAvailable);
    refresh();
    return onBackupsChanged(refresh);
  }, [refresh]);

  const keepNow = async () => {
    setBusy('now');
    setError(null);
    const meta = await saveBackup(s.workspace, { kind: 'before', reason: 'Kept by hand', fileName: s.projectFileName });
    setBusy(null);
    if (!meta) setError('Nothing to keep: the project is empty, or versions cannot be kept here.');
    refresh();
  };

  const doRestore = async (v: BackupMeta) => {
    setBusy(v.id);
    setError(null);
    const err = await restore(v);
    setBusy(null);
    if (err) {
      setError(err);
      return;
    }
    close();
  };

  const saveAsFile = async (v: BackupMeta) => {
    setBusy(`file:${v.id}`);
    setError(null);
    const text = await backupProjectFileText(v.id);
    setBusy(null);
    if (!text) {
      setError('This version could not be read from storage.');
      return;
    }
    triggerFileDownload(safeFileName(v), text, 'application/json');
  };

  return (
    <Modal
      id="earlier-versions-dialog"
      title="Earlier versions"
      subtitle="Kept on this computer: every 10 minutes while the project changes, the last one of each day for 14 days, and right before opening a file, a new project or an example."
      wide
      close={close}
      footer={
        <div className="sc-row" style={{ gap: 8, width: '100%', alignItems: 'center' }}>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--mute)' }}>
            These copies stay on this computer only. To keep a copy you control, save the project to a file.
          </span>
          <button type="button" className="sc-btn sc-btn-sm" data-testid="earlier-versions-save-now" disabled={busy !== null || !available} onClick={() => void keepNow()}>
            Keep a version now
          </button>
          <button type="button" className="sc-btn sc-btn-primary sc-btn-sm" data-testid="earlier-versions-close" onClick={close}>
            Close
          </button>
        </div>
      }
    >
      {!available && (
        <p style={{ fontSize: 13 }} data-testid="earlier-versions-unavailable">
          Earlier versions cannot be kept here (for example in a private browser window). Save the project to a file instead.
        </p>
      )}
      {error && (
        <p role="alert" style={{ fontSize: 12, color: 'var(--danger, #b42318)' }} data-testid="earlier-versions-error">
          {error}
        </p>
      )}
      {available && versions && versions.length === 0 && (
        <p style={{ fontSize: 13, color: 'var(--mute)' }} data-testid="earlier-versions-empty">
          No earlier versions yet. One is kept every 10 minutes while the project changes, and right before a file or another project is opened.
        </p>
      )}
      {available && versions && versions.length > 0 && (
        <div data-testid="earlier-versions-list" style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '58vh', overflow: 'auto' }}>
          {versions.map((v) => (
            <div
              key={v.id}
              data-testid="earlier-version-row"
              data-version-id={v.id}
              style={{ border: '1px solid var(--line, #e4e4e7)', borderRadius: 6, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 4 }}
            >
              <div className="sc-row" style={{ gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 13, minWidth: 150 }}>{formatBackupTime(v.savedAt, now)}</strong>
                <span style={{ fontSize: 13, flex: '1 1 200px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={v.fileName ?? undefined}>
                  {v.projectName}
                  {v.fileName ? <span style={{ color: 'var(--mute)' }}> · {v.fileName}</span> : null}
                </span>
                <span className="sc-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="sc-btn sc-btn-sm"
                    data-testid="earlier-version-restore"
                    disabled={busy !== null}
                    onClick={() => setConfirmId(confirmId === v.id ? null : v.id)}
                  >
                    Restore…
                  </button>
                  <button
                    type="button"
                    className="sc-btn sc-btn-ghost sc-btn-sm"
                    data-testid="earlier-version-save-file"
                    disabled={busy !== null}
                    title="Download this version as a .panelwise.json project file, pictures included"
                    onClick={() => void saveAsFile(v)}
                  >
                    Save as file…
                  </button>
                </span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--mute)' }}>
                {describeBackupCounts(v.counts)} · {formatSize(v.bytes)} · {v.reason}
                {v.raw ? ' · stored exactly as found' : ''}
              </div>
              {confirmId === v.id && (
                <div className="sc-row" data-testid="earlier-version-confirm-row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', paddingTop: 4 }}>
                  <span style={{ fontSize: 12, flex: '1 1 260px' }}>
                    Open this version in place of the project you have open? The open project is kept here first, so you can come back to it.
                  </span>
                  <button type="button" className="sc-btn sc-btn-primary sc-btn-sm" data-testid="earlier-version-confirm" disabled={busy !== null} onClick={() => void doRestore(v)}>
                    {busy === v.id ? 'Restoring…' : 'Restore'}
                  </button>
                  <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" onClick={() => setConfirmId(null)}>
                    Cancel
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
