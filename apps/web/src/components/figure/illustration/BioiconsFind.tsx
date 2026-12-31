/**
 * An icon from Bioicons (bioicons.com). The site has no page of its own for an icon, so an icon is found by
 * its name: the site's list of all its icons is fetched once, searched on this computer, and the icon that is
 * picked is fetched with its maker, its license and a line to credit it with.
 */
import { useRef, useState } from 'react';
import {
  BIOICONS_LICENSES,
  bioiconsCatalogRequest,
  bioiconsFileRequest,
  bioiconsWords,
  findBioicons,
  readBioiconsCatalog,
  type AddArtworkOptions,
  type BioiconsEntry,
  type OnlineRequest,
} from '@sigcurve/stat-core';
import type { OnlineFile } from '../../../store/onlineFetch';
import { OnlineFetch } from './OnlineFetch';

/** The list of icons, kept while the program is open: it is the same for every search. */
let catalog: BioiconsEntry[] | null = null;
/** For tests: forget the list. */
export function forgetBioiconsCatalog(): void {
  catalog = null;
}

const SHOWN = 40;

export function BioiconsFind({ onArt }: { onArt: (file: File, terms: AddArtworkOptions) => Promise<void> | void }) {
  const [result, setResult] = useState<{ typed: string; found: BioiconsEntry[]; more: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const getRef = useRef<((request: OnlineRequest) => Promise<OnlineFile>) | null>(null);

  const place = async (entry: BioiconsEntry): Promise<void> => {
    const get = getRef.current;
    if (!get || busy) return;
    const key = `${entry.license}/${entry.category}/${entry.author}/${entry.name}`;
    setBusy(key);
    setProblem('');
    try {
      const found = bioiconsFileRequest(entry);
      const svg = await get(found.request);
      await onArt(new File([svg.text], found.request.fileName, { type: 'image/svg+xml' }), {
        name: found.title,
        source: `Bioicons, bioicons.com (${bioiconsWords(entry.category)}), fetched ${svg.fetchedOn}`,
        author: found.author,
        license: found.license,
        credit: found.credit,
      });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <OnlineFetch
      source="bioicons"
      label="name of the icon"
      placeholder="Name of the icon, such as neuron"
      action="Find at Bioicons"
      testId="library-bioicons-online"
      sends="which icon you pick (the search is done on this computer, in the site's list of icons)"
      keepTyped
      run={async (typed, get) => {
        getRef.current = get;
        setProblem('');
        if (!catalog) catalog = readBioiconsCatalog((await get(bioiconsCatalogRequest())).text);
        setResult({ typed: typed.trim(), ...findBioicons(catalog, typed, SHOWN) });
      }}
    >
      {result && (
        <div className="ilp-online-found" data-testid="library-bioicons-found">
          {!result.found.length ? (
            <div className="ilp-window-quiet" data-testid="library-bioicons-none">
              Bioicons lists no icon with “{result.typed}” in its name, category or maker.
            </div>
          ) : (
            result.found.map((e) => {
              const key = `${e.license}/${e.category}/${e.author}/${e.name}`;
              return (
                <div key={key} className="ilp-online-row" data-testid="library-bioicons-item">
                  <span className="ilp-online-found-name">
                    <strong>{bioiconsWords(e.name)}</strong>
                    <span className="ilp-note">
                      {bioiconsWords(e.category)} · by {bioiconsWords(e.author)} · {BIOICONS_LICENSES[e.license].name}
                    </span>
                  </span>
                  <button type="button" className="sc-btn sc-btn-sm" disabled={busy !== null} title="Fetches this icon and puts it on the drawing, with its license and its credit line" onClick={() => void place(e)}>
                    {busy === key ? 'Fetching…' : 'Place'}
                  </button>
                </div>
              );
            })
          )}
          {result.more > 0 && (
            <div className="ilp-window-quiet" data-testid="library-bioicons-more">
              {result.more.toLocaleString('en-US')} more match. Type more of the name to narrow it down.
            </div>
          )}
        </div>
      )}
      {problem && (
        <p className="ilp-note ilp-online-problem" role="alert" data-testid="library-bioicons-problem">
          {problem}
        </p>
      )}
    </OnlineFetch>
  );
}
