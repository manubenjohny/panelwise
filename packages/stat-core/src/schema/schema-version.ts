/**
 * The version written into a project. It says which programs can open it.
 *
 * A project is 1.0.0, which every release reads, for as long as nothing in it is newer. With an illustration it is
 * 1.1.0. Releases up to 1.3.1 accept 1.0.0 only: they refuse such a project. Under 1.0.0 they would leave
 * the illustrations out without a word and take away the panels that show them.
 */

import { ILLUSTRATION_SCHEMA_VERSION, SIGCURVE_SCHEMA_VERSION, type SigCurveSchemaVersion } from './types.js';

interface Versioned {
  schemaVersion: SigCurveSchemaVersion;
  illustrations?: readonly unknown[];
  layouts?: readonly { panels?: readonly { content?: { kind: string } }[] }[];
}

/** The oldest version that holds everything in this project. */
export function projectSchemaVersion(ws: Omit<Versioned, 'schemaVersion'>): SigCurveSchemaVersion {
  const drawn = !!ws.illustrations?.length || !!ws.layouts?.some((l) => l.panels?.some((p) => p.content?.kind === 'illustration'));
  return drawn ? ILLUSTRATION_SCHEMA_VERSION : SIGCURVE_SCHEMA_VERSION;
}

/** The project under the version it needs, without an empty list of illustrations. The same object when nothing changes. */
export function withSchemaVersion<W extends Versioned>(ws: W): W {
  const schemaVersion = projectSchemaVersion(ws);
  const empty = ws.illustrations !== undefined && ws.illustrations.length === 0;
  if (schemaVersion === ws.schemaVersion && !empty) return ws;
  const next = { ...ws, schemaVersion };
  if (empty) delete next.illustrations;
  return next;
}

/** What to tell the user when a project comes from a newer program, or null when it does not. */
export function newerProjectMessage(raw: unknown): string | null {
  const version = raw && typeof raw === 'object' ? (raw as { schemaVersion?: unknown }).schemaVersion : undefined;
  const parts = typeof version === 'string' ? /^(\d+)\.(\d+)(?:\.|$)/.exec(version) : null;
  if (!parts) return null;
  const [major, minor] = ILLUSTRATION_SCHEMA_VERSION.split('.').map(Number);
  const newer = Number(parts[1]) > major || (Number(parts[1]) === major && Number(parts[2]) > minor);
  return newer ? 'This project was saved by a newer version of Panelwise. Update Panelwise to open it.' : null;
}
