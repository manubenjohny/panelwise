/**
 * A box and a button that fetch one public file by what is typed: an accession (UniProt), an ID (the Protein
 * Data Bank), an entry (NIH BioArt Source), the name of an icon (Bioicons) or the address of a drawing
 * (SciDraw). While internet access is off it says so and offers to turn it on. It says what is sent and where.
 */
import { useContext, useState, type ReactNode } from 'react';
import { ONLINE_HOSTS, ONLINE_SITES, type OnlineRequest, type OnlineSource } from '@sigcurve/stat-core';
import { isDesktopRuntime } from '../../../store/desktopBridge';
import { fetchOnlineText, OnlineWayContext, setBrowserOnline, useBrowserOnline, WEB_PAGES_REFUSED, type OnlineFile } from '../../../store/onlineFetch';
import { useOfflineSwitch } from '../../../store/workspaceStore';

interface OnlineFetchProps {
  source: OnlineSource;
  /** What is typed, in a few words: "PDB ID". */
  label: string;
  placeholder: string;
  /** The words on the button: "Get from the PDB". */
  action: string;
  testId: string;
  /** Does the work with what was typed; `get` fetches one allowed file. Throws a plain sentence on a problem. */
  run: (typed: string, get: (request: OnlineRequest) => Promise<OnlineFile>) => Promise<void>;
  /** What is sent, where it is not "the {label}" that is typed: "which icon you pick". */
  sends?: string;
  /** What is typed stays in the box after the button did its work (a search). */
  keepTyped?: boolean;
  /** Shown under the box while internet access is on: what was found, to pick from. */
  children?: ReactNode;
}

export function OnlineFetch({ source, label, placeholder, action, testId, run, sends, keepTyped, children }: OnlineFetchProps) {
  const s = useOfflineSwitch();
  // a drawing in a window of its own goes online through the window of the project
  const way = useContext(OnlineWayContext);
  const desktop = way ? way.desktop : isDesktopRuntime();
  const browser = useBrowserOnline();
  const online = way ? way.on : desktop ? !!s && !s.strictOffline : browser;
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  if (!desktop && WEB_PAGES_REFUSED.includes(source)) {
    return (
      <p className="ilp-note" data-testid={`${testId}-desktop-only`}>
        {ONLINE_SITES[source]} does not let a web page fetch its files. In the desktop app this is one button; here, download the SVG from the site, then use Art from an SVG file.
      </p>
    );
  }
  if (!online) {
    return (
      <div className="ilp-online" data-testid={`${testId}-off`}>
        <p className="ilp-note">
          Internet access is off. When it is on, Panelwise goes online only when you press a button such as “{action}”, and sends nothing but {sends ?? `the ${label} you type`}, to {ONLINE_HOSTS[source]}.
        </p>
        <div className="ilp-buttons">
          <button type="button" className="sc-btn sc-btn-sm" data-testid={`${testId}-turn-on`} onClick={() => (way ? way.turnOn() : desktop ? void s?.toggleStrictOffline(false) : setBrowserOnline(true))}>
            Turn on internet access
          </button>
        </div>
      </div>
    );
  }
  const go = async (): Promise<void> => {
    if (busy || !typed.trim()) return;
    setBusy(true);
    setProblem('');
    try {
      await run(typed, (request) => (way ? way.fetchFile(request) : fetchOnlineText(request, true)));
      if (!keepTyped) setTyped('');
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ilp-online" data-testid={testId}>
      <div className="ilp-online-row">
        <input
          className="pw-input"
          type="text"
          spellCheck={false}
          autoComplete="off"
          aria-label={label}
          placeholder={placeholder}
          data-testid={`${testId}-typed`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void go();
          }}
        />
        <button type="button" className="sc-btn sc-btn-sm" data-testid={`${testId}-get`} disabled={busy || !typed.trim()} onClick={() => void go()}>
          {busy ? 'Fetching…' : action}
        </button>
      </div>
      {problem && (
        <p className="ilp-note ilp-online-problem" role="alert" data-testid={`${testId}-problem`}>
          {problem}
        </p>
      )}
      {children}
      <p className="ilp-note">
        Sends only {sends ?? `the ${label}`} to {ONLINE_HOSTS[source]} ({ONLINE_SITES[source]}).
      </p>
    </div>
  );
}
