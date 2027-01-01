/**
 * The one way Panelwise goes online for a public file: an entry from UniProt, a structure from the Protein
 * Data Bank, a piece of art from NIH BioArt Source, an icon from Bioicons, a drawing from SciDraw. Only when
 * the user presses a button for it, only while internet access is on, and only for the few addresses
 * `allowedOnlineUrl` allows. A request carries the accession, ID, entry number, icon or drawing and nothing
 * else.
 *
 * In the desktop app the request is made by the app itself (the page inside it may not reach the internet),
 * behind the same switch as its other connections. In a browser the page fetches directly, which UniProt, the
 * Protein Data Bank and Bioicons permit and BioArt and SciDraw do not; a site that refuses a web page is named as such.
 */
import { createContext, useSyncExternalStore } from 'react';
import { ONLINE_HOSTS, ONLINE_SITES, allowedOnlineUrl, type OnlineRequest, type OnlineSource } from '@sigcurve/stat-core';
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

/**
 * The way online of a window that does not go online itself: a drawing in a window of its own asks the window of
 * the project, which has the switch and makes the request. Null in the window of the project.
 */
export interface OnlineWay {
  desktop: boolean;
  on: boolean;
  turnOn: () => void;
  fetchFile: (request: OnlineRequest) => Promise<OnlineFile>;
}
export const OnlineWayContext = createContext<OnlineWay | null>(null);

/** No file of these kinds comes near this size; a larger answer is refused. */
export const ONLINE_LIMIT_CHARS = 64 * 1024 * 1024;

/**
 * The sites that answer a program but not a web page (they send no permission for other sites' pages to read
 * their files; for SciDraw seen in a live trial on 2026-12-31). The desktop app fetches from them; in a browser
 * the file is downloaded by hand.
 */
export const WEB_PAGES_REFUSED: readonly OnlineSource[] = ['bioart', 'scidraw'];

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

const TOO_LARGE = 'The file is larger than Panelwise takes from the internet. Download it yourself and open it from the disk';

/** The text of an answer, read piece by piece and given up as soon as it is larger than what is taken. */
async function textWithin(answer: Response): Promise<string> {
  if (Number(answer.headers?.get('content-length') ?? 0) > ONLINE_LIMIT_CHARS) {
    void answer.body?.cancel().catch(() => undefined);
    throw new Error(TOO_LARGE);
  }
  if (!answer.body?.getReader) return answer.text();
  const reader = answer.body.getReader();
  const decoder = new TextDecoder();
  const pieces: string[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > ONLINE_LIMIT_CHARS) {
      void reader.cancel().catch(() => undefined);
      throw new Error(TOO_LARGE);
    }
    pieces.push(decoder.decode(value, { stream: true }));
  }
  pieces.push(decoder.decode());
  return pieces.join('');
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
    if (WEB_PAGES_REFUSED.includes(source)) throw new Error(`${site} does not let a web page fetch its files. Use the desktop app, or download the SVG from the site and use Art from an SVG file`);
    let answer: Response;
    try {
      answer = await fetch(request.url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    } catch {
      throw new Error(`${site} could not be reached. Check the internet connection and try again`);
    }
    // An answer that came from another site after a redirect, or not over https, is not taken. A page cannot look at
    // a redirect before it is followed; the desktop app does, and stops there.
    if (answer.url && new URL(answer.url).origin !== `https://${ONLINE_HOSTS[source]}`) throw new Error(`${site} sent the request on to another site, which Panelwise does not follow`);
    if (!answer.ok) throw new Error(refusal(request, answer.status));
    try {
      text = await textWithin(answer);
    } catch (e) {
      if (e instanceof Error && e.message === TOO_LARGE) throw e;
      throw new Error(`${site} stopped before the whole file was there. Try again`);
    }
  }
  if (text.length > ONLINE_LIMIT_CHARS) throw new Error(TOO_LARGE);
  if (!text.trim()) throw new Error(`${site} sent an empty file`);
  return { request, text, fetchedOn: dayOf(today) };
}
