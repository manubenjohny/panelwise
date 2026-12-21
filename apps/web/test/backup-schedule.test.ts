import { describe, expect, it } from 'vitest';
import { createEmptyWorkspace, createCytometrySet } from '@sigcurve/stat-core';
import {
  DEFAULT_BACKUP_POLICY,
  backupFingerprint,
  describeBackupCounts,
  formatBackupTime,
  looseBackupSummary,
  rollingBackupDue,
  versionsToKeep,
  workspaceBackupCounts,
  workspaceHasBackupContent,
  type BackupKind,
  type BackupMeta,
  type BackupPolicy,
} from '../src/store/backupSchedule';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Days counted in UTC, so the tests do not depend on the machine's time zone. */
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const NOW = Date.UTC(2026, 11, 20, 18, 0, 0);
const policy: BackupPolicy = { ...DEFAULT_BACKUP_POLICY, dayOf: utcDay };

function v(id: string, savedAt: number, kind: BackupKind = 'auto', bytes = 1000): BackupMeta {
  return {
    id,
    savedAt,
    kind,
    reason: kind,
    projectName: 'P',
    counts: { figures: 1, panels: 2, tables: 1, recordings: 0, cytometry: 0 },
    bytes,
    fingerprint: id,
    assetIds: [],
  };
}

describe('versionsToKeep', () => {
  it('keeps everything while there are few versions', () => {
    const versions = [v('a', NOW - 30 * MIN), v('b', NOW - 20 * MIN), v('c', NOW - 10 * MIN, 'before')];
    expect([...versionsToKeep(versions, NOW, policy)].sort()).toEqual(['a', 'b', 'c']);
  });

  it('keeps the latest twelve every-10-minutes versions of a long day, plus the day itself', () => {
    // 30 versions, one every 10 minutes, all today.
    const versions = Array.from({ length: 30 }, (_, i) => v(`t${i}`, NOW - (30 - i) * 10 * MIN));
    const keep = versionsToKeep(versions, NOW, policy);
    expect(keep.size).toBe(12);
    for (let i = 18; i < 30; i++) expect(keep.has(`t${i}`)).toBe(true);
    expect(keep.has('t0')).toBe(false);
  });

  it('keeps the last version of each of the last 14 days and drops older days', () => {
    const versions: BackupMeta[] = [];
    for (let d = 0; d < 20; d++) {
      // Three versions a day, at 09:00, 12:00 and 17:00 UTC.
      const day = Date.UTC(2026, 11, 20 - d);
      versions.push(v(`d${d}-a`, day + 9 * HOUR), v(`d${d}-b`, day + 12 * HOUR), v(`d${d}-c`, day + 17 * HOUR));
    }
    const keep = versionsToKeep(versions, NOW, { ...policy, recentAutos: 0 });
    // Newest is always kept; then the last of each day younger than 14 days.
    for (let d = 0; d < 14; d++) expect(keep.has(`d${d}-c`)).toBe(true);
    for (let d = 15; d < 20; d++) expect(keep.has(`d${d}-c`)).toBe(false);
    expect(keep.has('d3-a')).toBe(false);
    expect(keep.has('d3-b')).toBe(false);
  });

  it('keeps "before" versions for 14 days, at most ten of them', () => {
    const versions = [
      ...Array.from({ length: 15 }, (_, i) => v(`b${i}`, NOW - (i + 1) * HOUR, 'before')),
      v('old-before', NOW - 20 * DAY, 'before'),
      v('newest', NOW - MIN),
    ];
    const keep = versionsToKeep(versions, NOW, { ...policy, dailyDays: 0, recentAutos: 1 });
    expect(keep.has('newest')).toBe(true);
    for (let i = 0; i < 10; i++) expect(keep.has(`b${i}`)).toBe(true);
    for (let i = 10; i < 15; i++) expect(keep.has(`b${i}`)).toBe(false);
    expect(keep.has('old-before')).toBe(false);
  });

  it('never keeps more than 40 versions, dropping the oldest first', () => {
    const versions = [
      ...Array.from({ length: 30 }, (_, i) => v(`a${i}`, NOW - i * 20 * MIN)),
      ...Array.from({ length: 30 }, (_, i) => v(`b${i}`, NOW - 5 * MIN - i * DAY * 0.4, 'before')),
    ];
    const keep = versionsToKeep(versions, NOW, { ...policy, recentAutos: 40, beforeKeep: 40 });
    expect(keep.size).toBe(40);
    const kept = versions.filter((x) => keep.has(x.id)).map((x) => x.savedAt);
    const dropped = versions.filter((x) => !keep.has(x.id)).map((x) => x.savedAt);
    expect(Math.min(...kept)).toBeGreaterThanOrEqual(Math.max(...dropped));
  });

  it('respects the size budget but always keeps the newest version and the latest-changes slot', () => {
    const versions = [
      v('slot', NOW - 2 * DAY, 'autosave', 400),
      v('newest', NOW - MIN, 'auto', 400),
      v('mid', NOW - HOUR, 'auto', 400),
      v('old', NOW - 2 * HOUR, 'before', 400),
    ];
    const keep = versionsToKeep(versions, NOW, { ...policy, maxBytes: 900 });
    expect(keep.has('slot')).toBe(true);
    expect(keep.has('newest')).toBe(true);
    expect(keep.has('mid')).toBe(false);
    expect(keep.has('old')).toBe(false);
    // Even a budget smaller than the pinned versions keeps them.
    expect(versionsToKeep(versions, NOW, { ...policy, maxBytes: 10 }).size).toBe(2);
  });

  it('handles an empty list', () => {
    expect(versionsToKeep([], NOW, policy).size).toBe(0);
  });
});

describe('rollingBackupDue', () => {
  it('waits 10 minutes and only when something changed', () => {
    expect(rollingBackupDue({ now: NOW, lastBackupAt: NOW - 9 * MIN, changedSinceBackup: true })).toBe(false);
    expect(rollingBackupDue({ now: NOW, lastBackupAt: NOW - 10 * MIN, changedSinceBackup: true })).toBe(true);
    expect(rollingBackupDue({ now: NOW, lastBackupAt: NOW - 60 * MIN, changedSinceBackup: false })).toBe(false);
  });
});

describe('version descriptions', () => {
  it('counts figures, panels, tables, recordings and flow cytometry files', () => {
    const ws = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
    expect(workspaceHasBackupContent(ws)).toBe(false);
    const cols = [Float32Array.from([1, 2, 3])];
    ws.cytometrySets = [createCytometrySet({ name: 's', fileName: 's.fcs', channels: [{ name: 'FSC-A' }], columns: cols, eventCount: 3 })];
    expect(workspaceHasBackupContent(ws)).toBe(true);
    const counts = workspaceBackupCounts(ws);
    expect(counts.cytometry).toBe(1);
    expect(describeBackupCounts({ figures: 1, panels: 4, tables: 2, recordings: 0, cytometry: 1 })).toBe(
      '1 figure · 4 panels · 2 tables · 0 recordings · 1 flow cytometry file',
    );
  });

  it('formats times relative to today', () => {
    const now = new Date(2026, 11, 20, 18, 0).getTime();
    expect(formatBackupTime(new Date(2026, 11, 20, 9, 5).getTime(), now)).toBe('Today 09:05');
    expect(formatBackupTime(new Date(2026, 11, 19, 23, 59).getTime(), now)).toBe('Yesterday 23:59');
    expect(formatBackupTime(new Date(2026, 11, 2, 16, 40).getTime(), now)).toBe('2 Dec 2026, 16:40');
  });

  it('fingerprints equal text equally and different text differently', () => {
    expect(backupFingerprint('{"a":1}')).toBe(backupFingerprint('{"a":1}'));
    expect(backupFingerprint('{"a":1}')).not.toBe(backupFingerprint('{"a":2}'));
  });

  it('summarises project text that may not open as a project', () => {
    const text = JSON.stringify({ format: 'x', workspace: { name: 'Lab', tables: [{}, {}], layouts: [{ panels: [{}, {}, {}] }], assets: [{ id: 'img1' }] } });
    const s = looseBackupSummary(text);
    expect(s.projectName).toBe('Lab');
    expect(s.counts).toMatchObject({ figures: 1, panels: 3, tables: 2 });
    expect(s.assetIds).toEqual(['img1']);
    expect(looseBackupSummary('not json').projectName).toBe('Project');
  });
});
