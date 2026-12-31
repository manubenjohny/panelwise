/**
 * The one way Panelwise goes online for a public file: an entry from UniProt, a structure from the Protein
 * Data Bank, a piece of art from NIH BioArt Source, an icon from Bioicons, a drawing from SciDraw. Only when
 * the user presses a button for it, only while internet access is on, and only for the few addresses
 * `allowedOnlineUrl` allows. A request carries the accession, ID, entry number, icon or drawing and nothing
 * else.
 *
 * In the desktop app the request is made by the app itself (the page inside it may not reach the internet),
 * behind the same switch as its other connections. In a browser the page fetches directly, which UniProt, the
 * Protein Data Bank and Bioicons permit and BioArt does not; a site that refuses a web page is named as such.
 */
import { useSyncExternalStore } from 'react';
import { ONLINE_HOSTS, ONLINE_SITES, allowedOnlineUrl, type OnlineRequest } from '@sigcurve/stat-core';
import { invokeDesktop, isDesktopRuntime } from './desktopBridge';

/** In a browser there is no desktop switch: internet access is on for the session once the user says so. */
let browserOnline = false;
const listeners = new Set<() => void>();
export function setBrowserOnline(on: boolean): void {
  browserOnline = on;
  for (const tell of listeners) tell();
}
export function useBrowserOnline(): boolean {
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => {
        listeners.delete(tell);
      };
    },
    () => browserOnline,
    () => browserOnline,
  );
}

/** No file of these kinds comes near this size; a larger answer is refused. */
export const ONLINE_LIMIT_CHARS = 64 * 1024 * 1024;

export interface OnlineFile {
  request: OnlineRequest;
  text: string;
  /** The day it was fetched, yyyy-mm-dd by the clock of this computer. */
  fetchedOn: string;
}

const two = (n: number): string => String(n).padStart(2, '0');
const dayOf = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

function refusal(request: OnlineRequest, status: number): string {
  const site = ONLINE_SITES[request.source];
  const thing = { uniprot: 'accession', pdb: 'ID', bioart: 'entry', bioicons: 'name', scidraw: 'address' }[request.source];
  if (status === 400 || status === 404) return `${site[0]!.toUpperCase()}${site.slice(1)} has nothing under this ${thing}. Check it and try again`;
  return `${site[0]!.toUpperCase()}${site.slice(1)} answered with an error (${status}). Try again later`;
}

/**
 * Fetches one allowed file as text. `online`: whether the user has turned internet access on. Throws a plain
 * sentence when the address is not allowed, access is off, the site cannot be reached or it has no such file.
 */
export async function fetchOnlineText(request: OnlineRequest, online: boolean, today: Date = new Date()): Promise<OnlineFile> {
  const source = allowedOnlineUrl(request.url);
  if (!source || source !== request.source) throw new Error('This is not an address Panelwise fetches from');
  const site = ONLINE_SITES[source];
  if (!online) throw new Error(`Internet access is off. Turn it on to fetch from ${site}`);
  let text: string;
  if (isDesktopRuntime()) {
    let answer: { status: number; ok: boolean; text: string };
    try {
      answer = await invokeDesktop<{ status: number; ok: boolean; text: string }>('public_file_request', { req: { url: request.url } });
    } catch (e) {
      throw new Error(`${site} could not be reached: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!answer.ok) throw new Error(refusal(request, answer.status));
    text = answer.text;
  } else {
    if (source === 'bioart') throw new Error('NIH BioArt Source does not let a web page fetch its files. Use the desktop app, or download the SVG from the site and use Art from an SVG file');
    let answer: Response;
    try {
      answer = await fetch(request.url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    } catch {
      // (A browser gives one error for "no connection" and for "this site does not answer web pages".)
      if (source === 'scidraw' || source === 'bioicons') {
        throw new Error(`${site} could not be reached from this page. Check the internet connection; if it is fine, the site does not let a web page fetch its files: use the desktop app, or download the file from the site and use Art from an SVG file`);
      }
      throw new Error(`${site} could not be reached. Check the internet connection and try again`);
    }
    // an answer that came from another site after a redirect is not taken
    if (answer.url && new URL(answer.url).hostname !== ONLINE_HOSTS[source]) throw new Error(`${site} sent the request on to another site, which Panelwise does not follow`);
    if (!answer.ok) throw new Error(refusal(request, answer.status));
    text = await answer.text();
  }
  if (text.length > ONLINE_LIMIT_CHARS) throw new Error('The file is larger than Panelwise takes from the internet. Download it yourself and open it from the disk');
  if (!text.trim()) throw new Error(`${site} sent an empty file`);
  return { request, text, fetchedOn: dayOf(today) };
}
