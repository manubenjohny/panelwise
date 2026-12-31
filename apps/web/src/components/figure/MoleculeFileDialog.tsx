/**
 * New panel ▸ Illustration: a molecule from a structure file. Open a PDB or mmCIF file of a protein or a
 * complex, turn it by hand, choose how each chain is drawn, and put the picture in the figure as a panel.
 * Opened again from the panel ("Edit molecule") it shows the settings the picture was made from; the picture
 * is drawn again only when one of them changed.
 *
 * This is not the chemical structure dialog (`StructureDialog.tsx`), which draws small molecules from a SMILES
 * string or a MOL file.
 *
 * Reading and drawing run in a worker (`workers/moleculeClient.ts`). While a large molecule is turned, its chains
 * are shown as plain lines and the picture is drawn when the pointer is let go.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  base64ToBytes,
  canonicalText,
  defaultMoleculeParams,
  DEFAULT_LINE_WEIGHTS,
  describePart,
  MOLECULE_COLORS,
  moleculeInputsHash,
  moleculeStructure,
  NO_TURN,
  orientView,
  privateStructureNote,
  projectPoint,
  storedDrawing,
  turnPoint,
  turnView,
  LIGAND_COLOR,
  ligandNames,
  type MembraneSlab,
  type MoleculeDrawing,
  type MoleculeFile,
  type MoleculeFoldLayer,
  type MoleculeGroup,
  type MoleculePartParams,
  type SigCurveWorkspace,
  type StructureModel,
  type StructureSource,
  type StructureView,
  type Turn,
  pdbRequest,
} from '@sigcurve/stat-core';
import { OnlineFetch } from './illustration/OnlineFetch';
import { MOLECULE_FILE_ACCEPT } from '@sigcurve/stat-data';
import {
  chainName,
  chainRows,
  changeAllGroups,
  changeGroup,
  describeNewMolecule,
  DETAIL_SLIDER,
  DETAIL_STOPS,
  detailAt,
  detailPosition,
  detailShare,
  detailText,
  detailWord,
  drawnPlace,
  FOLD_LAYERS,
  groupChainsText,
  handView,
  hiddenChains,
  hideGroup,
  ionCount,
  CUT_SHAPE_NAMES,
  CUT_SHAPES,
  CUT_WAIST,
  cutHasWaist,
  cutFacts,
  startCut,
  withCut,
  MEMBRANE_HALF,
  membraneIsWeak,
  membraneView,
  mergeGroups,
  mm3,
  moleculeNameFromFile,
  paramsForStructure,
  picturePlace,
  readerNotes,
  scale4,
  screenBox,
  sharedByGroups,
  showChain,
  shownStructure,
  SIZE_LIMITS,
  sizeForScale,
  sizeForWidth,
  sizeKeeping,
  sizeKept,
  sketchPaths,
  sketchSource,
  splitGroup,
  STANDARD_VIEWS,
  standardViewOf,
  turnedByHand,
  type MoleculeEdit,
  type NewMolecule,
  type PicturePlace,
} from '../../store/moleculePanel';
import { MoleculeClient } from '../../workers/moleculeClient';
import { drawingSvg } from '../../workers/moleculeWorkerHandler';
import '../../styles/molecule-dialog.css';

export interface MoleculeFileDialogProps {
  /** The molecule being changed; absent when making one. */
  editing?: { workspace: SigCurveWorkspace; illustrationId: string; partId: string };
  /** A file to start from (dropped on the figure). */
  seed?: File;
  /** The words on the button that makes a new molecule. Default: "Add panel". */
  addLabel?: string;
  onCancel: () => void;
  onCreate: (made: NewMolecule) => void;
  onApply: (edit: MoleculeEdit) => void;
}

/** A structure that is ready to be drawn, and where it came from. */
interface Loaded {
  model: StructureModel;
  source: StructureSource;
  /** The file as it was read here: a new molecule, another model, or a file linked again. */
  read?: MoleculeFile;
  /** The file's own bytes, when they are at hand: to read another model, or to link the file. */
  bytes?: Uint8Array;
}

/** The picture in the preview, with what it was drawn from. */
interface Shown {
  svg: string;
  place: PicturePlace;
  hash: string;
  viewKey: string;
  notes: string[];
  drawn?: MoleculeDrawing;
}

const MM_TO_PX = 96 / 25.4;
/** A molecule that draws faster than this is drawn while it is turned; a slower one is shown as lines. */
const QUICK_MS = 90;
const STEP = Math.PI / 12;
const sentence = (text: string): string => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
const count = (n: number, one: string, many: string): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const fileSize = (bytes: number): string => (bytes < 1e5 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const viewKeyOf = (view: StructureView): string => canonicalText(view);

/** An assembly that is just the chains of the file, each once and unmoved: no choice to offer. */
function isTheFileItself(model: StructureModel, assembly: StructureModel['assemblies'][number]): boolean {
  const plain = (m: { turn: Turn; shift: number[] }): boolean => m.shift.every((v) => Math.abs(v) < 1e-9) && m.turn.every((row, i) => row.every((v, j) => Math.abs(v - (i === j ? 1 : 0)) < 1e-9));
  const named = new Set(assembly.parts.flatMap((p) => p.chains));
  const all = new Set(model.chains.map((c) => (assembly.parts[0]?.by === 'label' ? c.labelId : c.id)));
  return assembly.parts.every((p) => p.moves.length === 1 && plain(p.moves[0])) && [...all].every((id) => named.has(id));
}

function NumberField({ value, text, onCommit, min, max, label, testId, disabled }: { value: number; text: string; onCommit: (v: number) => void; min: number; max: number; label: string; testId: string; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft.trim().replace(',', '.'));
    setDraft(null);
    if (draft.trim() !== '' && Number.isFinite(v) && v !== value) onCommit(Math.max(min, Math.min(max, v)));
  };
  return (
    <input
      className="pw-input mfd-number"
      inputMode="decimal"
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      value={draft ?? text}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}

function DetailSlider({ detail, mixed, onChange, label, testId }: { detail: number; mixed?: boolean; onChange: (detail: number) => void; label: string; testId: string }) {
  return (
    <>
      <input
        type="range"
        className="mfd-slider"
        min={0}
        max={DETAIL_SLIDER.max}
        step={DETAIL_SLIDER.step}
        aria-label={label}
        aria-valuetext={mixed ? 'Different in each group' : `${detailText(detail)}, ${detailWord(detail)}`}
        title="The size of the smallest feature that is kept"
        data-testid={testId}
        value={detailPosition(detail)}
        onChange={(e) => onChange(detailAt(Number(e.target.value)))}
      />
      <span className="mfd-detail-value" data-testid={`${testId}-value`}>
        {mixed ? 'Mixed' : detailText(detail)}
      </span>
    </>
  );
}

function ColorChip({ color, label, onChange, testId }: { color: string; label: string; onChange: (color: string) => void; testId: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) setOpen(false);
    };
    window.addEventListener('mousedown', away);
    return () => window.removeEventListener('mousedown', away);
  }, [open]);
  return (
    <span className="mfd-color" ref={ref}>
      <button type="button" className="mfd-color-chip" style={{ background: color }} aria-label={`${label}: ${color}`} aria-expanded={open} data-testid={testId} onClick={() => setOpen((o) => !o)} />
      {open && (
        <span className="mfd-swatches" role="group" aria-label={`${label}: colors`}>
          {MOLECULE_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`mfd-swatch${color.toLowerCase() === c ? ' on' : ''}`}
              style={{ background: c }}
              aria-label={c}
              aria-pressed={color.toLowerCase() === c}
              onClick={() => {
                onChange(c);
                setOpen(false);
              }}
            />
          ))}
          <label className="mfd-swatch-other" title="Another color">
            Other
            <input type="color" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#5f83b8'} aria-label={`${label}: another color`} onChange={(e) => onChange(e.target.value)} />
          </label>
        </span>
      )}
    </span>
  );
}

export function MoleculeFileDialog({ editing: given, seed, addLabel = 'Add panel', onCancel, onCreate, onApply }: MoleculeFileDialogProps) {
  // The dialog is modal: the project it was opened on is the one it works with until it closes.
  const [editing] = useState(given);
  const part = useMemo(() => {
    const found = editing?.workspace.illustrations?.find((d) => d.id === editing.illustrationId)?.parts.find((p) => p.id === editing.partId);
    return found?.type === 'molecule' ? found : undefined;
  }, [editing]);
  /** What a molecule that is in the project starts from. Its structure is null when it is not in the project. */
  const stored = useMemo(() => {
    if (!editing || !part) return null;
    const assets = editing.workspace.assets ?? [];
    let model: StructureModel | null = null;
    try {
      model = moleculeStructure(editing.workspace, part);
    } catch {
      model = null;
    }
    const drawing = storedDrawing(assets.find((a) => a.id === part.drawing.assetId));
    const place = drawnPlace(part.drawing);
    const picture: Shown | null = drawing && place ? { svg: drawingSvg(drawing), place, hash: part.drawing.inputsHash, viewKey: viewKeyOf(part.params.view), notes: part.drawing.notes ?? [] } : null;
    const original = assets.find((a) => a.id === part.source.fileAssetId)?.data;
    /** The structures of its conformations, each once, by the id of its asset. */
    const others = [...new Set((part.params.conformations ?? []).map((c) => c.structureAssetId))]
      .filter((key) => key !== part.params.structureAssetId)
      .flatMap((key) => {
        const data = assets.find((a) => a.id === key)?.data;
        return data ? [{ key, data }] : [];
      });
    return { model, picture, structureData: assets.find((a) => a.id === part.params.structureAssetId)?.data, original, others };
  }, [editing, part]);

  const clientRef = useRef<MoleculeClient | null>(null);
  const client = (): MoleculeClient => (clientRef.current ??= new MoleculeClient());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clientRef.current?.dispose();
      clientRef.current = null;
    };
  }, []);

  const [loaded, setLoaded] = useState<Loaded | null>(() => (part && stored?.model ? { model: stored.model, source: part.source, bytes: stored.original ? base64ToBytes(stored.original) : undefined } : null));
  /** The settings; their view is worked out from `start` and `hand`. */
  const [settings, setSettings] = useState<MoleculePartParams | null>(() => (part && stored?.model ? part.params : null));
  const [start, setStart] = useState<StructureView | null>(() => part?.params.view ?? null);
  const [hand, setHand] = useState<Turn>(NO_TURN);
  const [name, setName] = useState(part?.name ?? '');
  const [upright, setUpright] = useState(false);
  const [slab, setSlab] = useState<MembraneSlab | null>(null);
  const [picture, setPicture] = useState<Shown | null>(stored?.picture ?? null);
  const [lastMs, setLastMs] = useState<number | null>(null);
  const [busy, setBusy] = useState<'reading' | 'membrane' | null>(null);
  const [reading, setReading] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [drawError, setDrawError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [zoom, setZoom] = useState<'fit' | 'actual'>('fit');
  const [picked, setPicked] = useState<string[]>([]);
  const [pictureOnly, setPictureOnly] = useState(part?.source.pictureOnly === true);
  const [finishing, setFinishing] = useState(false);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 600, h: 460 });

  /** In the project without its structure: the same file has to be opened before anything can be changed. */
  const needsFile = Boolean(editing && part && !loaded);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStage((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // A molecule of the project: its structure goes to the worker once, so that a changed setting can be drawn.
  useEffect(() => {
    if (part && stored?.structureData) void client().load(part.params.structureAssetId, stored.structureData).catch(() => {});
    // and the structure of each conformation: a molecule that has them is not drawn without them
    for (const other of stored?.others ?? []) void client().load(other.key, other.data).catch(() => {});
    // once, when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const params = useMemo(() => (settings && start ? { ...settings, view: handView(start, hand) } : null), [settings, start, hand]);
  const shown = useMemo(() => {
    if (!loaded) return null;
    try {
      return shownStructure(loaded.model, settings?.assembly);
    } catch {
      return loaded.model;
    }
  }, [loaded, settings?.assembly]);
  const sketch = useMemo(() => (shown && settings ? sketchSource(shown, settings) : null), [shown, settings]);
  const box = useMemo(() => (sketch && params ? screenBox(sketch, params.view) : null), [sketch, params]);
  const place = useMemo(() => (box && params ? picturePlace(box, params.size) : null), [box, params]);
  const hash = useMemo(() => (params ? moleculeInputsHash(params) : ''), [params]);
  const viewKey = params ? viewKeyOf(params.view) : '';
  const quick = lastMs !== null ? lastMs < QUICK_MS : (loaded?.model.residues.length ?? 0) <= 400;
  const current = Boolean(picture && picture.hash === hash);

  // ---- drawing, away from this thread; the newest settings win
  useEffect(() => {
    if (!params || !loaded || current || (dragging && !quick)) return;
    const timer = window.setTimeout(
      () => {
        client()
          .draw(params.structureAssetId, params)
          .then(
            (made) => {
              if (!made || !alive.current) return;
              setDrawError(null);
              setLastMs(made.ms);
              const at = drawnPlace(made.drawn.facts);
              if (at) setPicture({ svg: made.svg, place: at, hash: made.drawn.inputsHash, viewKey: viewKeyOf(made.params.view), notes: made.drawn.facts.notes, drawn: made.drawn });
            },
            (err: unknown) => alive.current && setDrawError(err instanceof Error ? err.message : String(err)),
          );
      },
      dragging ? 0 : 60,
    );
    return () => window.clearTimeout(timer);
    // `hash` stands for the settings
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, current, dragging, quick, loaded]);

  // ---- files
  const begin = (read: MoleculeFile, bytes: Uint8Array) => {
    const fresh = defaultMoleculeParams(read);
    // begins at the default width; from then on the molecule keeps its scale when it is turned
    const first = picturePlace(screenBox(sketchSource(read.model, fresh), fresh.view), fresh.size);
    setLoaded({ model: read.model, source: read.source, read, bytes });
    setSettings({ ...fresh, size: sizeKeeping('scale', first) });
    setStart(fresh.view);
    setHand(NO_TURN);
    setName(moleculeNameFromFile(read.source.fileName));
    setPicture(null);
    setLastMs(null);
    setSlab(null);
    setUpright(false);
    setPicked([]);
    setDrawError(null);
  };
  const openFile = async (file: File) => {
    setBusy('reading');
    setReading(file.name);
    setError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const read = await client().read(file.name, bytes, needsFile ? part?.params.model : undefined);
      if (!alive.current) return;
      if (needsFile && part) {
        // the same file, to the last byte, as the one the picture was made from
        if (read.source.fileHash !== part.source.fileHash) {
          setError(`${file.name} is not the file this molecule was made from (${part.source.fileName}, ${fileSize(part.source.fileBytes)}), or it was changed since. Nothing was changed.`);
          return;
        }
        setLoaded({ model: read.model, source: part.source, read, bytes });
        setSettings({ ...part.params, structureAssetId: read.structure.id });
        setStart(part.params.view);
      } else begin(read, bytes);
    } catch (err) {
      if (alive.current) setError(`${file.name} could not be read. ${sentence(err instanceof Error ? err.message : String(err))}`);
    } finally {
      if (alive.current) setBusy(null);
    }
  };
  const openRef = useRef(openFile);
  openRef.current = openFile;
  useEffect(() => {
    if (seed) void openRef.current(seed);
  }, [seed]);

  const readModel = async (model: number) => {
    if (!loaded?.bytes || !settings) return;
    setBusy('reading');
    setReading(loaded.source.fileName);
    setError(null);
    try {
      const read = await client().read(loaded.source.fileName, loaded.bytes, model);
      if (!alive.current) return;
      setLoaded({ ...loaded, model: read.model, read });
      setSettings(paramsForStructure(read, settings, settings.assembly));
    } catch (err) {
      if (alive.current) setError(`Model ${model} could not be read. ${sentence(err instanceof Error ? err.message : String(err))}`);
    } finally {
      if (alive.current) setBusy(null);
    }
  };
  const chooseAssembly = (id: string | undefined) => {
    if (!loaded || !settings) return;
    try {
      const next = paramsForStructure({ model: loaded.model, structure: { id: settings.structureAssetId } as MoleculeFile['structure'] }, settings, id);
      const view = orientView(shownStructure(loaded.model, id));
      const first = picturePlace(screenBox(sketchSource(shownStructure(loaded.model, id), next), view), { widthMm: 40 });
      setSettings({ ...next, size: sizeKeeping(sizeKept(settings.size), first) });
      setStart(view);
      setHand(NO_TURN);
      setSlab(null);
      setUpright(false);
      setPicked([]);
      setError(null);
    } catch (err) {
      setError(sentence(err instanceof Error ? err.message : String(err)));
    }
  };

  // ---- turning
  const drag = useRef<{ x: number; y: number; dx: number; dy: number; frame: number } | null>(null);
  const turn = useCallback((by: { right?: number; down?: number; inPage?: number }) => setHand((h) => turnedByHand(h, by, upright)), [upright]);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!params || needsFile || e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // a pointer that cannot be captured still turns the molecule while it is over the picture
    }
    drag.current = { x: e.clientX, y: e.clientY, dx: 0, dy: 0, frame: 0 };
    setDragging(true);
    e.preventDefault();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    d.dx += e.clientX - d.x;
    d.dy += e.clientY - d.y;
    [d.x, d.y] = [e.clientX, e.clientY];
    if (d.frame) return;
    d.frame = window.requestAnimationFrame(() => {
      d.frame = 0;
      // right across the picture is half a turn
      const k = Math.PI / Math.max(200, stage.w);
      turn({ right: d.dx * k, down: d.dy * k });
      d.dx = d.dy = 0;
    });
  };
  const endDrag = () => {
    if (!drag.current) return;
    if (drag.current.frame) window.cancelAnimationFrame(drag.current.frame);
    drag.current = null;
    setDragging(false);
  };

  const stand = async () => {
    if (!loaded || !settings || !shown) return;
    setBusy('membrane');
    setError(null);
    try {
      const found = await client().membrane(settings.structureAssetId, settings.assembly);
      if (!alive.current) return;
      setSlab(found);
      setStart(membraneView(shown, found));
      setHand(NO_TURN);
      setUpright(true);
    } catch (err) {
      if (alive.current) setError(`The membrane could not be looked for. ${sentence(err instanceof Error ? err.message : String(err))}`);
    } finally {
      if (alive.current) setBusy(null);
    }
  };
  const reset = () => {
    if (!shown) return;
    setStart(orientView(shown));
    setHand(NO_TURN);
    setSlab(null);
    setUpright(false);
  };

  // ---- the preview: the middle of the view stays on the middle of the box, at one size from every side
  const pxPerAngstrom = box && place ? (zoom === 'actual' ? MM_TO_PX * place.scale : Math.max(1, Math.min(stage.w, stage.h) - 28) / (2 * (box.reach + 3))) : 1;
  const sameView = Boolean(picture && picture.viewKey === viewKey);
  const showPicture = Boolean(picture) && (needsFile || sameView || quick);
  const pictureBox = useMemo(() => {
    if (!picture) return null;
    const k = needsFile ? Math.min((stage.w - 28) / picture.place.widthMm, (stage.h - 28) / picture.place.heightMm, 4 * MM_TO_PX) : pxPerAngstrom / picture.place.scale;
    const [cx, cy] = needsFile ? [stage.w / 2 - (picture.place.widthMm / 2 - picture.place.left) * k, stage.h / 2 - (picture.place.heightMm / 2 - picture.place.top) * k] : [stage.w / 2, stage.h / 2];
    return { left: cx - picture.place.left * k, top: cy - picture.place.top * k, width: picture.place.widthMm * k, height: picture.place.heightMm * k };
  }, [picture, pxPerAngstrom, stage, needsFile]);
  const pictureHtml = useMemo(() => picture?.svg.replace(/<svg([^>]*?) width="[^"]*" height="[^"]*"/, '<svg$1 width="100%" height="100%"') ?? '', [picture]);
  const lines = useMemo(() => (sketch && params && !showPicture ? sketchPaths(sketch, params.view) : []), [sketch, params, showPicture]);
  /** The band of the membrane that was found, while the molecule stands in it. */
  const band = useMemo(() => {
    if (!slab || !params) return null;
    const across = turnPoint(params.view.turn, slab.normal);
    if (Math.abs(across[1]) < 0.999) return null;
    const v = projectPoint(params.view, slab.center)[1];
    return { top: stage.h / 2 + (v - MEMBRANE_HALF) * pxPerAngstrom, height: 2 * MEMBRANE_HALF * pxPerAngstrom };
  }, [slab, params, stage.h, pxPerAngstrom]);
  const shownPercent = place ? Math.round((pxPerAngstrom / place.scale / MM_TO_PX) * 100) : null;

  // ---- what the user chose
  const change = (next: MoleculePartParams) => setSettings(next);
  const groups = settings?.groups ?? [];
  const hidden = shown && settings ? hiddenChains(shown, settings) : [];
  const sharedDetail = settings ? sharedByGroups(settings, 'detail') : null;
  const sharedFold = settings ? sharedByGroups(settings, 'foldLayer') : null;
  const ions = shown ? ionCount(shown) : 0;
  const ligands = useMemo(() => (shown ? ligandNames(shown) : []), [shown]);
  const hasNucleic = shown ? shown.chains.some((c) => c.kind === 'nucleic') : false;
  const cutInfo = useMemo(() => (shown && params ? cutFacts(shown, params.view, params.cut) : null), [shown, params]);
  const assemblies = loaded ? loaded.model.assemblies.filter((a) => !isTheFileItself(loaded.model, a)) : [];
  const source = loaded?.source ?? part?.source;
  const origin = useMemo(() => {
    if (!source) return null;
    if (editing && part && !params) return describePart(editing.workspace, part);
    return params ? describeNewMolecule(source, params) : null;
  }, [source, editing, part, params]);
  const privateNote = source ? privateStructureNote(source, !editing || pictureOnly || needsFile) : '';
  const notes = loaded ? readerNotes(loaded.model) : [];
  const active = standardViewOf(hand);

  // ---- done
  const unchanged = Boolean(editing && part && params && canonicalText(params) === canonicalText(part.params) && name.trim() === part.name && pictureOnly === (part.source.pictureOnly === true) && !loaded?.read);
  const finish = useCallback(() => {
    if (!params || !loaded) return;
    const drawn = picture?.hash === hash ? picture.drawn : undefined;
    if (editing && part) {
      const sameModel = params.model === part.params.model;
      const relink = part.source.fileAssetId === undefined || !stored?.model;
      onApply({
        params,
        name,
        drawn,
        pictureOnly,
        ...(loaded.read && (!sameModel || relink) ? { read: loaded.read } : {}),
        ...(loaded.read && loaded.bytes && relink ? { link: { name: loaded.source.fileName, bytes: loaded.bytes } } : {}),
      });
    } else if (loaded.read) onCreate({ file: loaded.read, params, name, drawn, pictureOnly });
  }, [params, loaded, picture, hash, editing, part, stored, name, pictureOnly, onApply, onCreate]);
  // The button was pressed while the last change was still being drawn: done as soon as the picture is there.
  useEffect(() => {
    if (finishing && (current || drawError)) {
      setFinishing(false);
      if (current) finish();
    }
  }, [finishing, current, drawError, finish]);
  const done = () => {
    if (!params || !loaded) return;
    // a picture that needs no drawing (nothing it depends on changed) is done at once
    if (current || (editing && part && hash === part.drawing.inputsHash)) finish();
    else setFinishing(true);
  };

  const status = !params
    ? ''
    : drawError
      ? ''
      : dragging && !quick
        ? 'Let go to draw it at this angle.'
        : !current
          ? 'Drawing…'
          : lastMs !== null
            ? `Drawn in ${lastMs < 995 ? `${Math.max(1, Math.round(lastMs))} ms` : `${(lastMs / 1000).toFixed(1)} s`}.`
            : editing
              ? 'The picture as it is in the figure.'
              : '';
  const title = editing ? `Edit molecule${part?.name ? `: ${part.name}` : ''}` : 'Molecule from a structure file';

  return (
    <div
      className="pw-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="molecule-file-dialog"
      onKeyDown={(e) => {
        // Undo, redo and the sheet shortcuts belong to the project behind this window, which must not change under it.
        if ((e.ctrlKey || e.metaKey) && /^[zy1-5]$/i.test(e.key)) e.nativeEvent.stopPropagation();
      }}
    >
      <div className="pw-window mfd-window">
        <div className="pw-titlebar">
          <span>{title}</span>
          <button type="button" className="pw-close" aria-label="Close" onClick={onCancel}>
            ×
          </button>
        </div>

        <div className="mfd-body">
          <div className="mfd-stage-col">
            <div
              ref={stageRef}
              className={`mfd-stage${dragging ? ' turning' : ''}${params && !needsFile ? ' can-turn' : ''}${over ? ' over' : ''}`}
              data-testid="molecule-preview"
              data-state={!params ? 'empty' : showPicture ? (current ? 'drawn' : 'behind') : 'lines'}
              tabIndex={params && !needsFile ? 0 : -1}
              role={params && !needsFile ? 'application' : undefined}
              aria-label={params && !needsFile ? 'The molecule. Drag to turn it, or use the arrow keys.' : undefined}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onKeyDown={(e) => {
                const by = { ArrowLeft: { right: -STEP }, ArrowRight: { right: STEP }, ArrowUp: { down: -STEP }, ArrowDown: { down: STEP } }[e.key];
                if (!by || !params || needsFile) return;
                turn(by);
                e.preventDefault();
              }}
              onDragOver={(e) => {
                if (editing || !Array.from(e.dataTransfer.items ?? []).some((it) => it.kind === 'file')) return;
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                setOver(false);
                const file = e.dataTransfer.files?.[0];
                if (editing || !file) return;
                e.preventDefault();
                void openFile(file);
              }}
            >
              {band && showPicture && (
                <div className="mfd-band" style={{ top: band.top, height: band.height }} data-testid="molecule-membrane-band">
                  <span>Membrane, as found</span>
                </div>
              )}
              {showPicture && pictureBox && <div className="mfd-picture" style={pictureBox} dangerouslySetInnerHTML={{ __html: pictureHtml }} />}
              {!showPicture && lines.length > 0 && (
                <svg className="mfd-lines" width={stage.w} height={stage.h} aria-hidden="true">
                  <g transform={`translate(${stage.w / 2} ${stage.h / 2}) scale(${pxPerAngstrom})`}>
                    {lines.map((l, i) => (
                      <path key={i} d={l.d} stroke={l.color} />
                    ))}
                  </g>
                </svg>
              )}
              {band && showPicture && <div className="mfd-band lines" style={{ top: band.top, height: band.height }} />}
              {!params && !needsFile && (
                <div className="mfd-empty">
                  {busy === 'reading' ? (
                    <span>Reading {reading}…</span>
                  ) : (
                    <>
                      <strong>Open a structure file of a protein or a complex</strong>
                      <span>PDB or mmCIF (.pdb, .ent, .cif, .mmcif), also gzipped (.gz). A file you open is read on this computer; nothing is sent anywhere.</span>
                      <button type="button" className="pw-btn pw-btn-primary" data-testid="molecule-open-file" onClick={() => fileRef.current?.click()}>
                        Open a file…
                      </button>
                      <span className="mfd-quiet">or drop it here</span>
                      <OnlineFetch
                        source="pdb"
                        label="PDB ID"
                        placeholder="PDB ID, four characters"
                        action="Get from the PDB"
                        testId="molecule-pdb-online"
                        run={async (typed, get) => {
                          const got = await get(pdbRequest(typed));
                          await openFile(new File([got.text], got.request.fileName, { type: 'chemical/x-cif' }));
                        }}
                      />
                    </>
                  )}
                </div>
              )}
              {busy === 'reading' && params && <div className="mfd-wait">Reading {reading}…</div>}
            </div>

            <div className="mfd-toolbar" aria-label="View">
              <div className="mfd-seg" role="group" aria-label="Standard views">
                {STANDARD_VIEWS.map((v) => (
                  <button key={v.id} type="button" className={active === v.id ? 'on' : ''} aria-pressed={active === v.id} title={v.title} disabled={!params || needsFile} data-testid={`molecule-view-${v.id}`} onClick={() => setHand(v.turn)}>
                    {v.label}
                  </button>
                ))}
              </div>
              <div className="mfd-seg" role="group" aria-label="Turn in the page">
                <button type="button" aria-label="Turn 15° counterclockwise" title="Turn 15° counterclockwise" disabled={!params || needsFile || upright} data-testid="molecule-turn-ccw" onClick={() => turn({ inPage: STEP })}>
                  ⟲
                </button>
                <button type="button" aria-label="Turn 15° clockwise" title="Turn 15° clockwise" disabled={!params || needsFile || upright} data-testid="molecule-turn-cw" onClick={() => turn({ inPage: -STEP })}>
                  ⟳
                </button>
              </div>
              <button
                type="button"
                className="pw-btn mfd-btn"
                disabled={!params || needsFile || busy !== null}
                title="For a membrane protein: looks for the band of oily residues and stands the molecule upright in it"
                data-testid="molecule-stand"
                onClick={() => void stand()}
              >
                {busy === 'membrane' ? 'Looking…' : 'Stand in the membrane'}
              </button>
              <button type="button" className="pw-btn mfd-btn" disabled={!params || needsFile} title="Back to the molecule's own directions: its longest side across" data-testid="molecule-reset" onClick={reset}>
                Reset
              </button>
              <span className="mfd-spacer" />
              <div className="mfd-seg" role="group" aria-label="Size of the preview">
                <button type="button" className={zoom === 'fit' ? 'on' : ''} aria-pressed={zoom === 'fit'} title="As large as fits" data-testid="molecule-zoom-fit" onClick={() => setZoom('fit')}>
                  Fit
                </button>
                <button type="button" className={zoom === 'actual' ? 'on' : ''} aria-pressed={zoom === 'actual'} title="At its size on the page" data-testid="molecule-zoom-actual" onClick={() => setZoom('actual')}>
                  Size on the page
                </button>
              </div>
            </div>

            {slab && (
              <div className="mfd-membrane" data-testid="molecule-membrane-note">
                {membraneIsWeak(slab) ? (
                  <span className="mfd-warn">No band of oily residues stands out in this structure, so it may not be a membrane protein. The view shows the best guess; Reset goes back.</span>
                ) : (
                  <span>
                    Stood in the band with the most oily residues ({count(slab.residues, 'residue', 'residues')}). This is a guess from where the residues lie and can be wrong, and it cannot tell the outside from the inside.
                  </span>
                )}
                <span className="mfd-membrane-actions">
                  <button type="button" className="pw-btn mfd-btn" data-testid="molecule-upside-down" onClick={() => setStart((s) => (s ? turnView(s, turnedByHand(NO_TURN, { inPage: Math.PI })) : s))}>
                    Turn upside down
                  </button>
                  <label className="pw-check">
                    <input type="checkbox" checked={upright} data-testid="molecule-upright" onChange={(e) => setUpright(e.target.checked)} />
                    Keep it upright while turning
                  </label>
                </span>
              </div>
            )}

            <div className="mfd-under">
              <span className="mfd-quiet" data-testid="molecule-status">
                {params && !needsFile ? `${upright ? 'Drag left or right to turn it in the membrane.' : 'Drag the picture to turn it.'} ${status}` : needsFile ? 'The picture as it is in the figure.' : ''}
              </span>
              {place && shownPercent !== null && (
                <span className="mfd-quiet" data-testid="molecule-shown-at">
                  Shown at {shownPercent}% of its size on the page
                </span>
              )}
            </div>
            {drawError && (
              <div className="mfd-error" role="alert" data-testid="molecule-draw-error">
                This cannot be drawn. {sentence(drawError)}
              </div>
            )}
            {picture && sameView && picture.notes.length > 0 && (
              <ul className="mfd-notes" data-testid="molecule-drawing-notes">
                {picture.notes.map((n) => (
                  <li key={n}>{sentence(n)}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="mfd-side">
            <section>
              <h3 className="mfd-head">File</h3>
              {source ? (
                <div className="mfd-file" data-testid="molecule-file">
                  <div className="mfd-file-name">
                    <strong title={source.fileName}>{source.fileName}</strong>
                    {!editing && (
                      <button type="button" className="pw-btn mfd-btn" disabled={busy !== null} data-testid="molecule-open-another" onClick={() => fileRef.current?.click()}>
                        Open another file…
                      </button>
                    )}
                  </div>
                  <div>
                    {source.entryId ? `ID ${source.entryId}` : 'The file gives no ID'}
                    {source.title ? ` · ${source.title}` : ''}
                  </div>
                  <div data-testid="molecule-read">
                    {count(source.read.chains, 'chain', 'chains')} · {count(source.read.residues, 'residue', 'residues')} · {count(source.read.atoms, 'atom', 'atoms')}
                  </div>
                  {notes.map((n) => (
                    <div key={n} className="mfd-quiet">
                      {n}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mfd-quiet">No file opened yet.</div>
              )}
              {needsFile && part && (
                <div className="mfd-link" data-testid="molecule-needs-file">
                  <p>
                    {part.source.pictureOnly ? 'This molecule is kept as a picture only: its structure is not in the project.' : 'The structure of this molecule is not in the project.'} To change it, open the file it was made from, {part.source.fileName} (
                    {fileSize(part.source.fileBytes)}). The file is checked before anything is changed.
                  </p>
                  <button type="button" className="pw-btn pw-btn-primary" disabled={busy !== null} data-testid="molecule-link-file" onClick={() => fileRef.current?.click()}>
                    {busy === 'reading' ? `Reading ${reading}…` : `Open ${part.source.fileName}…`}
                  </button>
                </div>
              )}
              {error && (
                <div className="mfd-error" role="alert" data-testid="molecule-error">
                  {error}
                </div>
              )}
              <input
                ref={fileRef}
                type="file"
                accept={MOLECULE_FILE_ACCEPT}
                style={{ display: 'none' }}
                data-testid="molecule-file-input"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void openFile(f);
                }}
              />
              {loaded && settings && (loaded.model.modelNumbers.length > 1 || assemblies.length > 0) && (
                <div className="mfd-rows">
                  {loaded.model.modelNumbers.length > 1 && (
                    <label className="mfd-row">
                      <span>Model</span>
                      <select
                        className="pw-select mfd-select"
                        data-testid="molecule-model"
                        value={settings.model}
                        disabled={busy !== null || !loaded.bytes}
                        title={loaded.bytes ? undefined : 'The file is not in the project, so another model cannot be read from it'}
                        onChange={(e) => void readModel(Number(e.target.value))}
                      >
                        {loaded.model.modelNumbers.map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                      <span className="mfd-quiet">of {loaded.model.modelNumbers.length} in the file</span>
                    </label>
                  )}
                  {assemblies.length > 0 && (
                    <label className="mfd-row">
                      <span>Show</span>
                      <select className="pw-select mfd-select wide" data-testid="molecule-assembly" value={settings.assembly ?? ''} onChange={(e) => chooseAssembly(e.target.value || undefined)}>
                        <option value="">The chains as they are in the file</option>
                        {assemblies.map((a) => (
                          <option key={a.id} value={a.id}>
                            Biological assembly {a.id}
                            {a.details ? ` (${a.details})` : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              )}
            </section>

            {loaded && settings && params && (
              <>
                <section>
                  <label className="mfd-row">
                    <span className="mfd-head">Name</span>
                    <input className="pw-input mfd-name" data-testid="molecule-name" value={name} placeholder={moleculeNameFromFile(loaded.source.fileName)} onChange={(e) => setName(e.target.value)} />
                  </label>
                </section>

                <section>
                  <h3 className="mfd-head">Groups</h3>
                  <p className="mfd-quiet mfd-groups-hint">
                    {groups.length > 1 ? 'Each chain is a group with its own color, Detail and fold layer. ' : ''}Detail is the size of the smallest feature that is kept, 1 to 40 Å.
                  </p>
                  <div className="mfd-all" data-testid="molecule-all-groups">
                    <div className="mfd-detail-line" aria-hidden="true">
                      <span />
                      <span className="mfd-stops">
                        {DETAIL_STOPS.map((s, i) => (
                          <span key={s.label} className={i === 0 ? 'first' : i === DETAIL_STOPS.length - 1 ? 'last' : ''} style={{ left: `calc(8px + (100% - 16px) * ${detailShare(s.detail).toFixed(4)})` }}>
                            {s.label}
                          </span>
                        ))}
                      </span>
                      <span />
                    </div>
                    {groups.length > 1 && (
                      <>
                        <div className="mfd-detail-line">
                          <span>All groups</span>
                          <DetailSlider detail={sharedDetail ?? groups[0]?.detail ?? 6} mixed={sharedDetail === null} label="Detail of all groups" testId="molecule-detail-all" onChange={(detail) => change(changeAllGroups(settings, { detail }))} />
                        </div>
                        <label className="mfd-detail-line">
                          <span>Fold layer</span>
                          <select
                            className="pw-select mfd-select"
                            aria-label="Fold layer of all groups"
                            data-testid="molecule-fold-all"
                            value={sharedFold ?? ''}
                            onChange={(e) => e.target.value && change(changeAllGroups(settings, { foldLayer: e.target.value as MoleculeFoldLayer }))}
                          >
                            {sharedFold === null && <option value="">Different in each group</option>}
                            {FOLD_LAYERS.map((f) => (
                              <option key={f.id} value={f.id} title={f.title}>
                                {f.label}
                              </option>
                            ))}
                          </select>
                          <span />
                        </label>
                      </>
                    )}
                  </div>
                  <div className="mfd-groups" data-testid="molecule-groups">
                    {groups.map((g: MoleculeGroup) => {
                      const holds = groupChainsText(g);
                      const called = g.name?.trim() || holds;
                      return (
                        <div className="mfd-group" key={g.id} data-testid={`molecule-group-${g.id}`}>
                          <div className="mfd-group-top">
                            {groups.length > 1 && (
                              <input type="checkbox" aria-label={`Tick ${called} to merge it with other groups`} title="Tick two or more groups to merge them" checked={picked.includes(g.id)} data-testid={`molecule-pick-${g.id}`} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, g.id] : p.filter((id) => id !== g.id)))} />
                            )}
                            <ColorChip color={g.color} label={`Color of ${called}`} testId={`molecule-color-${g.id}`} onChange={(color) => change(changeGroup(settings, g.id, { color }))} />
                            <span className="mfd-group-name">
                              <input className="pw-input" aria-label={`Name of ${holds}`} placeholder={holds} value={g.name ?? ''} data-testid={`molecule-group-name-${g.id}`} onChange={(e) => change(changeGroup(settings, g.id, { name: e.target.value }))} />
                              {g.name?.trim() && <span className="mfd-quiet">{holds}</span>}
                            </span>
                            <label className="mfd-group-fold">
                              <span>Fold layer</span>
                              <select className="pw-select mfd-select" aria-label={`Fold layer of ${called}`} data-testid={`molecule-fold-${g.id}`} value={g.foldLayer} onChange={(e) => change(changeGroup(settings, g.id, { foldLayer: e.target.value as MoleculeFoldLayer }))}>
                                {FOLD_LAYERS.map((f) => (
                                  <option key={f.id} value={f.id} title={f.title}>
                                    {f.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                            {(groups.length > 1 || g.parts.length > 1) && (
                              <span className="mfd-group-actions">
                                {g.parts.length > 1 && (
                                  <button type="button" className="mfd-link-btn" title="One group for each chain again" data-testid={`molecule-split-${g.id}`} onClick={() => change(splitGroup(settings, g.id))}>
                                    Split
                                  </button>
                                )}
                                {groups.length > 1 && (
                                  <button
                                    type="button"
                                    className="mfd-link-btn"
                                    title="Leave it out of the picture"
                                    data-testid={`molecule-hide-${g.id}`}
                                    onClick={() => {
                                      change(hideGroup(settings, g.id));
                                      setPicked((p) => p.filter((id) => id !== g.id));
                                    }}
                                  >
                                    Hide
                                  </button>
                                )}
                              </span>
                            )}
                          </div>
                          <div className="mfd-detail-line">
                            <span>Detail</span>
                            <DetailSlider detail={g.detail} label={`Detail of ${called}`} testId={`molecule-detail-${g.id}`} onChange={(detail) => change(changeGroup(settings, g.id, { detail }))} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {groups.length > 1 && (
                    <div className="mfd-group-foot">
                      <button
                        type="button"
                        className="pw-btn mfd-btn"
                        disabled={picked.length < 2}
                        title="Tick two or more groups to draw them as one body with one color"
                        data-testid="molecule-merge"
                        onClick={() => {
                          change(mergeGroups(settings, picked));
                          setPicked([]);
                        }}
                      >
                        Merge the ticked groups
                      </button>
                      <span className="mfd-quiet">Merged chains are drawn as one body.</span>
                    </div>
                  )}
                  {hidden.length > 0 && (
                    <div className="mfd-hidden" data-testid="molecule-hidden">
                      <span className="mfd-quiet">Not drawn:</span>
                      {hidden.map((c) => (
                        <span key={c.id} className="mfd-hidden-chain">
                          {chainName(c.id)} ({count(c.residues, 'residue', 'residues')})
                          <button type="button" className="mfd-link-btn" data-testid={`molecule-show-${c.id}`} onClick={() => change(showChain(settings, c.id))}>
                            Show
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </section>

                <section>
                  <h3 className="mfd-head">Cut-away</h3>
                  <label className="pw-check" title="For a pore with its ions, or a binding pocket. The rest of the molecule stays whole.">
                    <input type="checkbox" checked={!!settings.cut} data-testid="molecule-cut" onChange={(e) => change(withCut(settings, e.target.checked && shown && params ? startCut(shown, params) : null))} />
                    Open a window in the molecule, to show the inside
                  </label>
                  {settings.cut &&
                    (() => {
                      const cut = settings.cut;
                      const set = (next: Partial<typeof cut>): void => change(withCut(settings, { ...cut, ...next }));
                      const sides = { left: cut.left ?? 0, right: cut.right ?? 1, top: cut.top ?? 0, bottom: cut.bottom ?? 1 };
                      // a side never passes the one across from it
                      const side = (key: keyof typeof sides, value: number): void => {
                        const v = key === 'left' ? Math.min(value, sides.right - 0.02) : key === 'right' ? Math.max(value, sides.left + 0.02) : key === 'top' ? Math.min(value, sides.bottom - 0.02) : Math.max(value, sides.top + 0.02);
                        set({ ...sides, [key]: v });
                      };
                      const slider = (key: string, name: string, label: string, value: number, onValue: (v: number) => void, text = `${Math.round(value * 100)} %`, min = 0) => (
                        <label key={key} className="mfd-row">
                          <span>{name}</span>
                          <input type="range" className="mfd-slider" min={min} max={100} step={1} aria-label={label} title={label} data-testid={`molecule-cut-${key}`} value={Math.round(value * 100)} onChange={(e) => onValue(Number(e.target.value) / 100)} />
                          <span className="mfd-detail-value" data-testid={`molecule-cut-${key}-value`}>
                            {text}
                          </span>
                        </label>
                      );
                      const drawnChains = shown ? chainRows(shown).filter((c) => !hidden.some((h) => h.id === c.id)) : [];
                      const shape = cut.shape ?? 'box';
                      return (
                        <div className="mfd-cut">
                          {drawnChains.length > 1 && (
                            <label className="mfd-row">
                              <span>Chain</span>
                              <select className="pw-select mfd-select wide" aria-label="The chain the window is cut in" data-testid="molecule-cut-chain" value={cut.chains?.length === 1 ? `chain:${cut.chains[0]}` : 'all'} onChange={(e) => set({ chains: e.target.value === 'all' ? [] : [e.target.value.slice(6)] })}>
                                {drawnChains.map((c) => (
                                  <option key={c.id} value={`chain:${c.id}`}>
                                    {chainName(c.id)} only
                                  </option>
                                ))}
                                <option value="all">All chains</option>
                              </select>
                            </label>
                          )}
                          <div className="mfd-row">
                            <span>Shape</span>
                            <div className="mfd-seg" role="radiogroup" aria-label="The shape of the window">
                              {CUT_SHAPES.map((k) => (
                                <button key={k} type="button" role="radio" className={shape === k ? 'on' : ''} aria-checked={shape === k} data-testid={`molecule-cut-shape-${k}`} onClick={() => set({ shape: k })}>
                                  {CUT_SHAPE_NAMES[k]}
                                </button>
                              ))}
                            </div>
                          </div>
                          {shape !== 'box' && (
                            <div className="mfd-row">
                              <span>Use</span>
                              <div className="mfd-seg" role="radiogroup" aria-label="How much of the shape is used">
                                {([undefined, 'top', 'bottom'] as const).map((k) => (
                                  <button key={k ?? 'whole'} type="button" role="radio" className={cut.half === k ? 'on' : ''} aria-checked={cut.half === k} title={k ? `Only the ${k} half of the shape, over the whole window` : 'The whole shape'} data-testid={`molecule-cut-half-${k ?? 'whole'}`} onClick={() => set({ half: k })}>
                                    {k === 'top' ? 'Its top half' : k === 'bottom' ? 'Its bottom half' : 'The whole shape'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                          {slider('depth', 'Depth', 'How deep the window goes, from the front of the molecule. At 100 % it goes through.', cut.depth, (depth) => set({ depth }), cut.depth >= 1 ? 'Through' : undefined, 1)}
                          <div className="mfd-row">
                            <span />
                            {cutInfo?.throughIons != null && (
                              <button type="button" className="pw-btn mfd-btn" title="As deep as the ions lie: the wall behind them stays" data-testid="molecule-cut-ions" onClick={() => set({ depth: cutInfo.throughIons! })}>
                                To the ions
                              </button>
                            )}
                            <button type="button" className="pw-btn mfd-btn" title="A hole through the chain: nothing of it is left inside the window" data-testid="molecule-cut-through" onClick={() => set({ depth: 1 })}>
                              Through
                            </button>
                          </div>
                          {slider('left', 'Left side', 'The left side of the window, from the left of the molecule', sides.left, (v) => side('left', v))}
                          {slider('right', 'Right side', 'The right side of the window, from the left of the molecule', sides.right, (v) => side('right', v))}
                          {slider('top', 'Top', 'The top of the window, down from the top of the molecule', sides.top, (v) => side('top', v))}
                          {slider('bottom', 'Bottom', 'The bottom of the window, down from the top of the molecule', sides.bottom, (v) => side('bottom', v))}
                          {cutHasWaist(shape) && slider('waist', 'Waist', 'How wide the shape is at its narrow places, as a share of the window', cut.waist ?? CUT_WAIST, (waist) => set({ waist }), undefined, 5)}
                          <div className="mfd-quiet" data-testid="molecule-cut-note">
                            {cut.depth >= 1
                              ? 'Inside the window the chain is taken out altogether.'
                              : `Inside the window, what is nearer to you than the cut is taken out${cutInfo ? ` (${(cut.depth * cutInfo.deepAngstrom).toFixed(0)} of ${cutInfo.deepAngstrom.toFixed(0)} Å)` : ''}, and the wall behind it is drawn in a darker tone.`}{' '}
                            Ions are never cut. The sides are measured across the whole molecule as you see it, so turn it first. A cut reads best with the fold layer set to None.
                          </div>
                        </div>
                      );
                    })()}
                </section>

                <section>
                  <h3 className="mfd-head">Size</h3>
                  {place && box && (
                    <div className="mfd-size">
                      <label className="mfd-row">
                        <span>Width</span>
                        <NumberField value={place.widthMm} text={mm3(place.widthMm)} min={SIZE_LIMITS.widthMm.min} max={SIZE_LIMITS.widthMm.max} label="Width of the picture in mm" testId="molecule-width" onCommit={(v) => change({ ...settings, size: sizeForWidth(settings.size, v, box) })} />
                        <span>mm</span>
                      </label>
                      <label className="mfd-row">
                        <span>Scale</span>
                        <NumberField value={place.scale} text={scale4(place.scale)} min={SIZE_LIMITS.mmPerAngstrom.min} max={SIZE_LIMITS.mmPerAngstrom.max} label="Scale in mm per ångström" testId="molecule-scale" onCommit={(v) => change({ ...settings, size: sizeForScale(settings.size, v, box) })} />
                        <span>mm per Å</span>
                      </label>
                      <div className="mfd-row">
                        <span>When turned, keep</span>
                        <div className="mfd-seg" role="radiogroup" aria-label="What is kept when the molecule is turned">
                          {(['scale', 'width'] as const).map((k) => (
                            <button key={k} type="button" role="radio" className={sizeKept(settings.size) === k ? 'on' : ''} aria-checked={sizeKept(settings.size) === k} data-testid={`molecule-keep-${k}`} onClick={() => change({ ...settings, size: sizeKeeping(k, place) })}>
                              {k === 'scale' ? 'the scale' : 'the width'}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="mfd-quiet" data-testid="molecule-size">
                        The picture is {mm3(place.widthMm)} × {mm3(place.heightMm)} mm. {sizeKept(settings.size) === 'scale' ? 'Molecules drawn at one scale show their true sizes beside each other.' : 'The molecule gets larger or smaller as it is turned, to fill this width.'}
                      </div>
                    </div>
                  )}
                  <label className="pw-check mfd-ions">
                    <input type="checkbox" checked={settings.ions && ions > 0} disabled={ions === 0} data-testid="molecule-ions" onChange={(e) => change({ ...settings, ions: e.target.checked })} />
                    {ions > 0 ? `Draw the ions (${ions})` : 'Draw the ions (this file has none)'}
                  </label>
                  {ligands.length > 0 && (
                    <div className="mfd-ligands" data-testid="molecule-ligands">
                      <label className="mfd-ligands-row">
                        <span title={ligands.map((l) => `${l.name}${l.count > 1 ? ` ×${l.count}` : ''}`).join(', ')}>
                          Ligands ({ligands.length === 1 ? ligands[0]!.name : `${ligands.length} kinds`})
                        </span>
                        <select
                          className="pw-select mfd-select"
                          aria-label="How the ligands are drawn"
                          data-testid="molecule-ligands-show"
                          value={settings.ligands?.show ?? 'none'}
                          onChange={(e) => {
                            const { ligands: before, ...rest } = settings;
                            const show = e.target.value;
                            change(show === 'sticks' || show === 'shape' ? { ...rest, ligands: { ...before, show } } : rest);
                          }}
                        >
                          <option value="none">Not drawn</option>
                          <option value="sticks">As sticks</option>
                          <option value="shape">As shapes</option>
                        </select>
                        {settings.ligands && <ColorChip color={settings.ligands.color ?? LIGAND_COLOR} label="Color of the ligands" testId="molecule-ligands-color" onChange={(color) => change({ ...settings, ligands: { ...settings.ligands!, color } })} />}
                      </label>
                      {settings.ligands && ligands.length > 1 && (
                        <div className="mfd-ligand-names" role="group" aria-label="Which ligands are drawn">
                          {ligands.map((l) => {
                            const on = !settings.ligands!.names || settings.ligands!.names.includes(l.name);
                            return (
                              <label key={l.name} className="pw-check" title={`${l.count} in the file, ${l.atoms} atoms`}>
                                <input
                                  type="checkbox"
                                  checked={on}
                                  data-testid={`molecule-ligand-${l.name}`}
                                  onChange={(e) => {
                                    const all = ligands.map((x) => x.name);
                                    const now = (settings.ligands!.names ?? all).filter((n) => n !== l.name);
                                    const names = e.target.checked ? all.filter((n) => n === l.name || now.includes(n)) : now;
                                    const { names: _old, ...look } = settings.ligands!;
                                    // all of them: the list is not kept, so a ligand of another model is drawn too
                                    change({ ...settings, ligands: names.length === all.length ? look : { ...look, names } });
                                  }}
                                />
                                {l.name}
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                  {hasNucleic && (
                    <label className="pw-check mfd-ions" title="A cord along each backbone and a rung for each base, inside a pale body">
                      <input
                        type="checkbox"
                        checked={settings.nucleic === 'ladder'}
                        data-testid="molecule-nucleic"
                        onChange={(e) => {
                          const { nucleic: _old, ...rest } = settings;
                          change(e.target.checked ? { ...rest, nucleic: 'ladder' } : rest);
                        }}
                      />
                      Draw DNA and RNA with backbone and bases
                    </label>
                  )}
                </section>
              </>
            )}

            {(origin || privateNote) && (
              <section className="mfd-about">
                {loaded && (
                  <p className="mfd-quiet" data-testid="molecule-lines">
                    Lines are {DEFAULT_LINE_WEIGHTS.outline}, {DEFAULT_LINE_WEIGHTS.between} and {DEFAULT_LINE_WEIGHTS.inner} pt (outline, between groups, inside). They are set in points and keep their weight at every size.
                  </p>
                )}
                {origin && (
                  <p className="mfd-quiet" data-testid="molecule-source">
                    {sentence(origin.credit)} {sentence(origin.license)}
                  </p>
                )}
                {origin && (origin.reference || origin.emdbId) && (
                  <p className="mfd-quiet" data-testid="molecule-reference">
                    {origin.reference ? `Reference in the file: ${sentence(origin.reference)}` : ''}
                    {origin.entryDoi ? ` Entry doi:${origin.entryDoi}.` : ''}
                    {origin.emdbId ? ` Map: EMDB ${origin.emdbId}.` : ''}
                  </p>
                )}
                {privateNote && (pictureOnly || needsFile ? null : <p data-testid="molecule-private-note">{privateNote}</p>)}
                {source && !needsFile && (
                  <label className="pw-check mfd-picture-only">
                    <input type="checkbox" checked={pictureOnly} data-testid="molecule-picture-only" onChange={(e) => setPictureOnly(e.target.checked)} />
                    <span>
                      Keep the picture only
                      <span className="mfd-quiet">
                        The structure and its file stay out of the project, so nobody who gets the project can read the coordinates. To change the molecule later, you open {source.fileName} again.
                      </span>
                    </span>
                  </label>
                )}
              </section>
            )}
          </div>
        </div>

        <div className="pw-footer">
          <span className="mfd-foot-note" data-testid="molecule-footer">
            {place && !needsFile ? `${mm3(place.widthMm)} × ${mm3(place.heightMm)} mm at ${scale4(place.scale)} mm per Å` : 'Drawn on this computer from the structure; nothing is looked up online.'}
          </span>
          <div className="pw-footer-actions">
            <button type="button" className="pw-btn" data-testid="molecule-cancel" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="pw-btn pw-btn-primary" data-testid="molecule-done" disabled={!params || !loaded || needsFile || finishing || busy === 'reading' || Boolean(drawError) || unchanged} onClick={done}>
              {finishing ? 'Drawing…' : editing ? 'Update' : addLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
