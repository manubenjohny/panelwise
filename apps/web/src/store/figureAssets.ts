/**
 * Turning dropped or chosen files into figure assets: pictures (PNG, JPEG, TIFF) and vector
 * diagrams (SVG from Inkscape / Illustrator / BioRender / Canvas X, PDF and Illustrator .ai files
 * with PDF inside, Windows metafiles, EPS with embedded PDF).
 *
 * Diagrams stay vector. Only elements the vector model cannot express (SVG filters, masks)
 * are drawn as pictures, at 600 dpi, and each one is listed as a warning.
 */
import {
  VECTOR_DRAWING_MIME,
  applyRasterFallbacks,
  drawingArtworkCrop,
  drawingArtworkCrops,
  parseSvgDiagram,
  readSentFigureLink,
  resolveDiagramDrawing,
  sentAssetSource,
  type LayoutPanelContent,
  type PanelImageCrop,
  type PendingRaster,
  type RasterFallbackResult,
  type SentFigureLink,
  type VectorDrawing,
  type WorkspaceAsset,
} from '@sigcurve/stat-core';
import {
  bytesToBase64,
  decodeTiff,
  encodeRgbaToPng,
  importEmfAsVectorDrawing,
  importEpsAsVectorDrawing,
  importPdfAsVectorDrawing,
  readImageInfo,
  sniffImageType,
} from '@sigcurve/stat-data';

export const PICTURE_ACCEPT = '.png,.jpg,.jpeg,.tif,.tiff,.svg,.pdf,.ai,.emf,.eps';
export const PICTURE_TYPES = 'PNG, JPEG, TIFF, SVG, PDF, AI, EMF or EPS';

export interface ImportedFigureAsset {
  kind: 'image' | 'diagram';
  /** Assets to add to the workspace (the original, plus the converted drawing for diagrams). */
  assets: WorkspaceAsset[];
  content: LayoutPanelContent;
  /** Natural aspect ratio (height / width), for sizing the new panel. */
  aspect: number;
  /** Things the user should know (parts drawn as pictures, simplified features…). */
  warnings: string[];
  /** The link an analysis program sent the figure with: sent again, it updates what is here. */
  sent?: SentFigureLink;
}

export function newAssetId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function utf8ToBase64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

/** Draw a standalone SVG fragment to a PNG data URI at 600 dpi (browser only). */
async function rasterizeFragment(p: PendingRaster, drawing: VectorDrawing): Promise<RasterFallbackResult | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  // Drawing units → mm (fall back to 1 unit = 1 px at 96 dpi).
  const mmPerUnit =
    drawing.intrinsicWidthMm && drawing.viewBox.width > 0 ? drawing.intrinsicWidthMm / drawing.viewBox.width : 25.4 / 96;
  const pxPerUnit = (mmPerUnit / 25.4) * 600;
  const w = Math.max(1, Math.min(8000, Math.round(p.bbox.width * pxPerUnit)));
  const h = Math.max(1, Math.min(8000, Math.round(p.bbox.height * pxPerUnit)));
  const url = URL.createObjectURL(new Blob([p.svgFragment], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('could not draw'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    return { placeholderId: p.placeholderId, href: canvas.toDataURL('image/png'), mimeType: 'image/png', pixelWidth: w, pixelHeight: h };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function diagramWarnings(drawing: VectorDrawing): string[] {
  const out = [...(drawing.rasterizedElements ?? []).map((r) => `Drawn as a 600 dpi picture: ${r}`)];
  for (const w of drawing.warnings ?? []) if (!out.includes(w)) out.push(w);
  return out;
}

function drawingAsset(drawing: VectorDrawing, name: string): WorkspaceAsset {
  const json = JSON.stringify(drawing);
  return {
    id: newAssetId('drawing'),
    name: `${name} (vector)`,
    mimeType: VECTOR_DRAWING_MIME,
    data: utf8ToBase64(json),
    byteLength: json.length,
  };
}

function aspectOf(drawing: VectorDrawing, crop: PanelImageCrop | null): number {
  const w = drawing.viewBox.width * (1 - (crop ? crop.left + crop.right : 0));
  const h = drawing.viewBox.height * (1 - (crop ? crop.top + crop.bottom : 0));
  return w > 0 && h > 0 ? h / w : 0.75;
}

/** Convert an SVG/PDF/EMF/EPS original into a vector drawing (SVG filters/masks drawn at 600 dpi). */
export async function convertDiagram(bytes: Uint8Array, mimeType: string): Promise<VectorDrawing> {
  if (mimeType === 'image/svg+xml') {
    const text = new TextDecoder('utf-8').decode(bytes);
    const parsed = parseSvgDiagram(text);
    let drawing = parsed.drawing;
    if (parsed.pendingRasters.length > 0) {
      const results = (await Promise.all(parsed.pendingRasters.map((p) => rasterizeFragment(p, drawing)))).filter(
        (r): r is RasterFallbackResult => r !== null,
      );
      drawing = applyRasterFallbacks(drawing, results);
    }
    return drawing;
  }
  if (mimeType === 'application/pdf') return importPdfAsVectorDrawing(bytes).drawing;
  if (mimeType === 'image/emf') return importEmfAsVectorDrawing(bytes).drawing;
  if (mimeType === 'application/postscript') return importEpsAsVectorDrawing(bytes).drawing;
  throw new Error('Not a diagram file');
}

/** Read a picture or diagram file into workspace assets and panel content. */
export async function importFigureFile(file: File): Promise<ImportedFigureAsset> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImageType(bytes) ?? (/\.svg$/i.test(file.name) ? 'svg' : null);
  const name = file.name;

  if (type === 'png' || type === 'jpeg') {
    const info = readImageInfo(bytes);
    if (!info || !(info.width > 0 && info.height > 0)) throw new Error(`"${name}" could not be read as a picture`);
    const asset: WorkspaceAsset = {
      id: newAssetId('img'),
      name,
      mimeType: type === 'png' ? 'image/png' : 'image/jpeg',
      widthPx: info.width,
      heightPx: info.height,
      data: bytesToBase64(bytes),
      byteLength: bytes.length,
    };
    return {
      kind: 'image',
      assets: [asset],
      content: { kind: 'image', assetId: asset.id, fit: 'contain' },
      aspect: info.height / info.width,
      warnings: [],
    };
  }

  if (type === 'tiff') {
    // ImageJ / OME hyperstacks with several channels become a fluorescence picture.
    const fl = await import('./fluorescence');
    if (fl.isMultiChannelTiff(bytes)) return fl.importChannelFiles([file]);
    // Microscopy TIFFs (16-bit, multi-page) are converted to an 8-bit PNG at full resolution.
    const decoded = decodeTiff(bytes);
    const png = encodeRgbaToPng(decoded.width, decoded.height, decoded.rgba);
    const notes: string[] = [];
    if (decoded.info.pages > 1) notes.push(`First of ${decoded.info.pages} pages used`);
    if (decoded.info.rescaled) {
      notes.push(`${decoded.info.bitsPerSample}-bit values ${decoded.info.rescaled.min}–${decoded.info.rescaled.max} shown as 0–255`);
    }
    const asset: WorkspaceAsset = {
      id: newAssetId('img'),
      name,
      mimeType: 'image/png',
      sourceMimeType: 'image/tiff',
      widthPx: decoded.width,
      heightPx: decoded.height,
      data: bytesToBase64(png),
      byteLength: png.length,
      note: notes.join('; ') || undefined,
    };
    return {
      kind: 'image',
      assets: [asset],
      content: { kind: 'image', assetId: asset.id, fit: 'contain' },
      aspect: decoded.height / decoded.width,
      warnings: notes,
    };
  }

  if (type === 'svg' || type === 'pdf' || type === 'emf' || type === 'eps') {
    const mimeType = { svg: 'image/svg+xml', pdf: 'application/pdf', emf: 'image/emf', eps: 'application/postscript' }[type];
    const drawing = await convertDiagram(bytes, mimeType);
    const sent = type === 'svg' ? readSentFigureLink(new TextDecoder('utf-8').decode(bytes)) : null;
    // A pasted plot has no file name of its own: the program's name for it says more.
    const shown = sent?.name && /^Pasted drawing( \d+)?\.svg$/.test(name) ? `${sent.name}.svg` : name;
    const original: WorkspaceAsset = {
      id: newAssetId('dia'),
      name: shown,
      mimeType,
      data: bytesToBase64(bytes),
      byteLength: bytes.length,
      note: sent ? `Sent from ${sent.app}` : drawing.sourceApp ? `Made with ${drawing.sourceApp}` : undefined,
      ...(sent ? { source: sentAssetSource(sent) } : {}),
    };
    const converted = drawingAsset(drawing, shown);
    // Only the artwork, not the page around it (Properties can show the whole page again).
    const crop = drawingArtworkCrop(drawing);
    return {
      kind: 'diagram',
      assets: [original, converted],
      content: { kind: 'diagram', assetId: original.id, drawingAssetId: converted.id, fit: 'contain', ...(crop ? { crop } : {}) },
      aspect: aspectOf(drawing, crop),
      warnings: diagramWarnings(drawing),
      ...(sent ? { sent } : {}),
    };
  }

  throw new Error(`"${name}" is not a ${PICTURE_TYPES} file`);
}

/** Files added together: drawings on pages of the same size are cropped alike, so matching plots stay in line. */
export function cropAlike(read: readonly ImportedFigureAsset[]): ImportedFigureAsset[] {
  const drawings = read.map((r) => (r.content.kind === 'diagram' ? resolveDiagramDrawing({ assets: r.assets }, r.content) : null));
  const crops = drawingArtworkCrops(drawings.filter((d): d is VectorDrawing => d !== null));
  let next = 0;
  return read.map((r, i) => {
    const drawing = drawings[i];
    if (!drawing || r.content.kind !== 'diagram') return r;
    const crop = crops[next++];
    return { ...r, content: { ...r.content, crop: crop ?? undefined }, aspect: aspectOf(drawing, crop) };
  });
}

/** True for files the figure composer can place as a picture or diagram. */
export function isFigureFileName(name: string): boolean {
  return /\.(png|jpe?g|tiff?|svg|pdf|ai|emf|eps)$/i.test(name);
}
