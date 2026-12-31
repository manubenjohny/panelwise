/**
 * My library: a folder of item files on this computer. The window lists what the folder holds with a small
 * picture of each item, finds items by name, places one on the drawing, and saves the selected parts (or the
 * whole drawing) as a new item with its source, license and credit line.
 *
 * A project never needs the library: placing an item copies it into the project.
 *
 * The starter set is listed here too: ready items and scenes drawn with Panelwise's own shapes. It needs no
 * folder and nothing is fetched for it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ARTWORK_LICENSES, bioArtEntryRequest, bioArtFileRequest, sciDrawEntryRequest, sciDrawFileRequest, type AddArtworkOptions, findIllustration, findLibraryItems, libraryItemFromParts, licenseWarning, starterItem, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { LIBRARY_ITEM_EXTENSION, type LibraryItemFile } from '@sigcurve/stat-data';
import {
  canKeepLibraryFolder,
  chooseLibraryFolder,
  listLibrary,
  previewAddress,
  readFromLibrary,
  readLibraryItemFile,
  rememberedLibraryFolder,
  saveLibraryItemAs,
  saveToLibrary,
  type LibraryFolder,
  type LibraryListing,
} from '../../../store/illustrationLibrary';
import { mm3 } from '../../../store/moleculePanel';
import { BioiconsFind } from './BioiconsFind';
import { OnlineFetch } from './OnlineFetch';
import { StarterList } from './StarterList';

export interface LibraryDialogProps {
  /** The project as the page shows it: an item is saved as the shown state shows the drawing. */
  workspace: SigCurveWorkspace;
  illustrationId: string;
  selection: readonly string[];
  onCancel: () => void;
  /** An item as it was read, to be placed on the drawing. */
  /** `starter`: the item is one of the starter set, and whether it is a scene. */
  onPlace: (file: LibraryItemFile, starter?: { id: string; scene: boolean }) => void;
  /** Art fetched from a collection, with what the collection says of it, onto the drawing. Absent: not offered. */
  onArt?: (file: File, terms: AddArtworkOptions) => Promise<void> | void;
  /** A folder to work with in place of the one the user chooses (for tests). */
  folder?: LibraryFolder;
}

const told = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const OTHER = 'other';

export function LibraryDialog({ workspace, illustrationId, selection, onCancel, onPlace, onArt, folder: given }: LibraryDialogProps) {
  const [folder, setFolder] = useState<LibraryFolder | null>(given ?? null);
  const [again, setAgain] = useState<{ name: string; allow: () => Promise<boolean>; folder: LibraryFolder } | null>(null);
  const [list, setList] = useState<LibraryListing[] | null>(null);
  const [query, setQuery] = useState('');
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  /** The starter set is listed in place of the folder. */
  const [starter, setStarter] = useState(false);
  const [form, setForm] = useState({ name: '', keywords: '', note: '', source: '', license: '', licenseText: '', credit: '' });
  const fileRef = useRef<HTMLInputElement>(null);
  const keeps = canKeepLibraryFolder() || !!given;
  const drawing = findIllustration(workspace, illustrationId);
  const chosen = selection.filter((id) => drawing?.parts.some((p) => p.id === id));
  const what = chosen.length ? `the ${chosen.length} selected ${chosen.length === 1 ? 'part' : 'parts'}` : 'the whole drawing';

  const load = async (from: LibraryFolder) => {
    setBusy(true);
    try {
      setList(await listLibrary(from));
    } catch (err) {
      setList([]);
      setProblem(`The folder could not be read: ${told(err)}`);
    }
    setBusy(false);
  };
  useEffect(() => {
    let live = true;
    if (given) return void load(given);
    void rememberedLibraryFolder().then((r) => {
      if (!live || !r) return;
      if (r.needsAsk) return setAgain({ name: r.folder.name, allow: r.allow, folder: r.folder });
      setFolder(r.folder);
      void load(r.folder);
    });
    return () => {
      live = false;
    };
    // the folder given for a test does not change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choose = async () => {
    setProblem('');
    try {
      const picked = await chooseLibraryFolder();
      if (!picked) return;
      setAgain(null);
      setFolder(picked);
      await load(picked);
    } catch (err) {
      setProblem(told(err));
    }
  };
  const openAgain = async () => {
    if (!again) return;
    setProblem('');
    if (!(await again.allow())) return setProblem(`The folder ${again.name} was not opened. Choose it again`);
    setFolder(again.folder);
    setAgain(null);
    await load(again.folder);
  };
  const place = async (fileName: string) => {
    if (!folder) return;
    setProblem('');
    try {
      onPlace(await readFromLibrary(folder, fileName));
    } catch (err) {
      setProblem(told(err));
    }
  };
  const placeFile = async (file: File) => {
    setProblem('');
    try {
      onPlace(await readLibraryItemFile(file));
    } catch (err) {
      setProblem(told(err));
    }
  };
  const license = form.license === OTHER ? form.licenseText : form.license;
  const warning = licenseWarning(license);
  const save = async () => {
    setProblem('');
    setSaved('');
    let file: LibraryItemFile;
    try {
      const made = libraryItemFromParts(workspace, illustrationId, chosen.length ? chosen : undefined, {
        name: form.name,
        keywords: form.keywords.split(/[,;]/),
        note: form.note,
        source: form.source,
        license,
        credit: form.credit,
        now: new Date().toISOString(),
      });
      file = { item: made.item, assets: made.assets };
    } catch (err) {
      return setProblem(told(err));
    }
    setBusy(true);
    try {
      if (folder) {
        const fileName = await saveToLibrary(folder, file);
        setSaved(`Saved ${file.item.name} to the library as ${fileName}.`);
        await load(folder);
      } else if (await saveLibraryItemAs(file)) setSaved(`Saved ${file.item.name} as a file.`);
      setSaving(false);
    } catch (err) {
      setProblem(told(err));
    }
    setBusy(false);
  };

  const shown = useMemo(() => {
    const readable = (list ?? []).filter((l): l is LibraryListing & { entry: NonNullable<LibraryListing['entry']> } => !!l.entry);
    const found = new Set(findLibraryItems(readable.map((l) => ({ ...l.entry, fileName: l.fileName })), query).map((e) => e.fileName));
    return (list ?? []).filter((l) => (l.entry ? found.has(l.fileName) : !query.trim()));
  }, [list, query]);
  const field = (key: keyof typeof form, label: string, testId: string, placeholder?: string, title?: string) => (
    <label className="ilp-window-line" title={title}>
      <span className="ilp-window-label ilp-library-label">{label}</span>
      <input className="pw-input" value={form[key]} placeholder={placeholder} data-testid={testId} onChange={(e) => {
          const value = e.target.value;
          setForm((f) => ({ ...f, [key]: value }));
        }}
      />
    </label>
  );

  return (
    <div
      className="pw-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="My library"
      data-testid="library-dialog"
      onKeyDown={(e) => {
        // Undo, redo and the sheet shortcuts belong to the project behind this window, which must not change under it.
        if ((e.ctrlKey || e.metaKey) && /^[zy1-5]$/i.test(e.key)) e.nativeEvent.stopPropagation();
        if (e.key === 'Escape') onCancel();
      }}
    >
      <div className="pw-window ilp-window ilp-library">
        <div className="pw-titlebar">
          <span>My library</span>
          <button type="button" className="pw-close" aria-label="Close" title="Close" data-testid="library-close" onClick={onCancel}>
            ×
          </button>
        </div>
        <div className="ilp-window-body">
          <div className="ilp-window-line">
            {keeps && !given && (
              <button type="button" className="pw-btn" data-testid="library-choose" title="A folder on this computer that holds your items. It is remembered" onClick={() => void choose()}>
                {folder ? 'Choose another folder…' : 'Choose the library folder…'}
              </button>
            )}
            {again && (
              <button type="button" className="pw-btn" data-testid="library-again" title="The folder used last time. The browser asks you to allow it again" onClick={() => void openAgain()}>
                Open {again.name} again
              </button>
            )}
            <button
              type="button"
              className="pw-btn"
              aria-pressed={starter}
              data-testid="library-starter"
              title="Ready items and scenes of general biology, drawn with Panelwise's own shapes. They need no folder"
              onClick={() => {
                setQuery('');
                setStarter(!starter);
              }}
            >
              {starter ? 'Back to my library' : 'Starter set'}
            </button>
            <button type="button" className="pw-btn" data-testid="library-from-file" title={`An item saved as a file (${LIBRARY_ITEM_EXTENSION}), from you or from a colleague`} onClick={() => fileRef.current?.click()}>
              Place an item from a file…
            </button>
            <input
              ref={fileRef}
              type="file"
              accept={LIBRARY_ITEM_EXTENSION}
              style={{ display: 'none' }}
              data-testid="library-file-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void placeFile(f);
              }}
            />
          </div>
          {onArt && !starter && (
            <div className="ilp-window-quiet" data-testid="library-bioart">
              Art from NIH BioArt Source (bioart.niaid.nih.gov): find the entry on the site, then paste its address or type its number here. It comes with its license and its credit line.
              <OnlineFetch
                source="bioart"
                label="entry address or number"
                placeholder="Address or number of the entry"
                action="Get from BioArt"
                testId="library-bioart-online"
                run={async (typed, get) => {
                  const entry = bioArtEntryRequest(typed);
                  const page = await get(entry);
                  const found = bioArtFileRequest(page.text, entry.entry);
                  const svg = await get(found.request);
                  await onArt(new File([svg.text], found.request.fileName, { type: 'image/svg+xml' }), {
                    name: found.title,
                    source: `NIH BioArt Source, bioart.niaid.nih.gov/bioart/${entry.entry}, fetched ${svg.fetchedOn}`,
                    author: found.author,
                    license: found.license,
                    credit: found.credit,
                  });
                }}
              />
            </div>
          )}
          {onArt && !starter && (
            <div className="ilp-window-quiet" data-testid="library-scidraw">
              Art from SciDraw (scidraw.io): find the drawing on the site, then paste the address of its page here. It comes with its license (CC BY 4.0, or CC0), its makers and a credit line with its DOI.
              <OnlineFetch
                source="scidraw"
                label="address of the drawing"
                placeholder="scidraw.io/drawing/…"
                action="Get from SciDraw"
                testId="library-scidraw-online"
                run={async (typed, get) => {
                  const entry = sciDrawEntryRequest(typed);
                  const page = await get(entry);
                  const found = sciDrawFileRequest(page.text, entry.slug);
                  const svg = await get(found.request);
                  await onArt(new File([svg.text], found.request.fileName, { type: 'image/svg+xml' }), {
                    name: found.title,
                    source: `SciDraw, scidraw.io/drawing/${entry.slug}${found.doi ? `, doi:${found.doi}` : ''}, fetched ${svg.fetchedOn}`,
                    author: found.author,
                    license: found.license,
                    credit: found.credit,
                  });
                }}
              />
            </div>
          )}
          {onArt && !starter && (
            <div className="ilp-window-quiet" data-testid="library-bioicons">
              Icons from Bioicons (bioicons.com): type a name and pick the icon from the list. Each comes with its own license (CC0, CC BY, CC BY-SA, MIT or BSD), its maker and a credit line. Under CC BY, say in the credit what you changed.
              <BioiconsFind onArt={onArt} />
            </div>
          )}
          <div className="ilp-window-quiet" data-testid="library-folder" hidden={starter}>
            {folder
              ? `Folder: ${folder.name}. Each item is one file in it; rename or delete items there. Nothing is sent anywhere.`
              : keeps
                ? 'A library is a folder of item files on this computer. Choose one, or make a new empty folder for it. Nothing is sent anywhere.'
                : 'This program cannot keep a folder open here, so an item is saved as one file and placed from one file. Nothing is sent anywhere.'}
          </div>
          {starter && (
            <>
              <div className="ilp-window-quiet" data-testid="library-starter-note">
                The starter set: general biology drawn with Panelwise's own shapes. A placed item is a copy, and every part of it can be changed. A scene comes whole, with its states, onto a drawing that holds no parts yet; onto a drawing that already holds parts it comes as its first state. The page stays as it is: what is larger than the page is made to fit on it.
              </div>
              <input className="pw-input" type="search" placeholder="Find by name, keyword or what it holds" aria-label="Find in the starter set" data-testid="library-starter-find" value={query} onChange={(e) => setQuery(e.target.value)} />
              <StarterList query={query} action="Place" actionTitle="Puts a copy on the drawing, in the middle of the page" onChoose={(entry) => onPlace({ item: starterItem(entry.id), assets: [] }, { id: entry.id, scene: entry.kind === 'scene' })} />
            </>
          )}
          {folder && !starter && (
            <>
              <input className="pw-input" type="search" placeholder="Find by name, keyword or what it holds" aria-label="Find an item" data-testid="library-find" value={query} onChange={(e) => setQuery(e.target.value)} />
              <div className="ilp-library-list" data-testid="library-list">
                {list === null || busy ? (
                  <div className="ilp-window-quiet">Reading the folder…</div>
                ) : !list.length ? (
                  <div className="ilp-window-quiet" data-testid="library-empty">
                    This folder holds no items yet. Save the selected parts, or the whole drawing, as the first one.
                  </div>
                ) : !shown.length ? (
                  <div className="ilp-window-quiet" data-testid="library-none">
                    No item matches “{query.trim()}”.
                  </div>
                ) : (
                  shown.map((l) => {
                    const e = l.entry;
                    const limits = e ? licenseWarning(e.license) : '';
                    return (
                      <div key={l.fileName} className="ilp-library-item" data-testid="library-item" data-file={l.fileName}>
                        <div className="ilp-library-picture">{l.preview ? <img alt="" src={previewAddress(l.preview)} /> : null}</div>
                        <div className="ilp-library-text">
                          <div className="ilp-library-name">{e?.name ?? l.fileName}</div>
                          {e ? (
                            <div className="ilp-window-quiet">
                              {e.holds} · {mm3(e.widthMm)} × {mm3(e.heightMm)} mm{e.keywords.length ? ` · ${e.keywords.join(', ')}` : ''}
                            </div>
                          ) : (
                            <div className="ilp-window-problem">{l.problem}</div>
                          )}
                          {e?.note && <div className="ilp-window-quiet">{e.note}</div>}
                          {(e?.license || e?.credit || e?.source) && (
                            <div className={limits ? 'ilp-window-problem' : 'ilp-window-quiet'} title={limits || undefined} data-testid="library-terms">
                              {[e.license, e.credit, e.source].filter(Boolean).join(' · ')}
                              {limits ? ' · check the license' : ''}
                            </div>
                          )}
                        </div>
                        {e && (
                          <button type="button" className="pw-btn" data-testid="library-place" title="Puts a copy on the drawing, in the middle of the page. The project then holds everything the item needs" onClick={() => void place(l.fileName)}>
                            Place
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
          {saving && (
            <div className="ilp-window-group ilp-library-form" data-testid="library-save-form">
              <div className="ilp-window-result">Save {what} as an item</div>
              {field('name', 'Name', 'library-save-name')}
              {field('keywords', 'Keywords', 'library-save-keywords', 'channel, pore', 'Words to find it by, with commas between them')}
              {field('note', 'Note', 'library-save-note')}
              {field('source', 'Source', 'library-save-source', 'Own work, a collection, a paper', 'Where it is from')}
              <label className="ilp-window-line">
                <span className="ilp-window-label ilp-library-label">License</span>
                <select className="pw-input" data-testid="library-save-license" value={form.license} onChange={(e) => {
                    const value = e.target.value;
                    setForm((f) => ({ ...f, license: value }));
                  }}
                >
                  <option value="">Not stated</option>
                  {ARTWORK_LICENSES.map((l) => (
                    <option key={l.license} value={l.license}>
                      {l.license}
                    </option>
                  ))}
                  <option value={OTHER}>Another license…</option>
                </select>
              </label>
              {form.license === OTHER && field('licenseText', 'License text', 'library-save-license-text', 'As the source states it')}
              {field('credit', 'Credit line', 'library-save-credit', 'For the figure legend', 'Goes into the legend draft of every figure the item is placed in')}
              {warning && (
                <div className="ilp-window-problem" role="alert" data-testid="library-save-warning">
                  {warning}
                </div>
              )}
              <div className="ilp-window-quiet">Parts that came with terms of their own (art from a file, or another item) keep them.</div>
            </div>
          )}
          {problem && (
            <div className="ilp-window-problem" role="alert" data-testid="library-problem">
              {problem}
            </div>
          )}
          {saved && (
            <div className="ilp-window-result" data-testid="library-told">
              {saved}
            </div>
          )}
        </div>
        <div className="pw-footer">
          <span />
          <div className="pw-footer-actions">
            <button type="button" className="pw-btn" data-testid="library-cancel" onClick={onCancel}>
              Close
            </button>
            {saving ? (
              <>
                <button type="button" className="pw-btn" data-testid="library-save-back" onClick={() => setSaving(false)}>
                  Back
                </button>
                <button type="button" className="pw-btn pw-btn-primary" data-testid="library-save" disabled={busy || !form.name.trim()} title={folder ? 'Writes the item into the library folder' : 'Asks where to save the item file'} onClick={() => void save()}>
                  {folder ? 'Save to the library' : 'Save as a file…'}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="pw-btn pw-btn-primary"
                data-testid="library-save-open"
                disabled={!drawing?.parts.length}
                title="An item holds parts with everything they need, to be placed in other projects"
                onClick={() => {
                  setSaved('');
                  setForm((f) => ({ ...f, name: f.name || (chosen.length === 1 ? (drawing?.parts.find((p) => p.id === chosen[0])?.name ?? '') : (drawing?.name ?? '')) }));
                  setSaving(true);
                }}
              >
                Save {what} as an item…
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
