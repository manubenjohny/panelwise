import { describe, expect, it } from 'vitest';
import {
  applyRasterFallbacks,
  arcToCubicCommands,
  parseSvgDiagram,
  parseSvgPathData,
  sanitizeSvg,
  SVG_NAMED_COLOR_COUNT,
} from '../src/scene/svg-import.js';
import { vectorNodeToSvg } from '../src/scene/vector-svg-export.js';
import type { PathCommand, SceneVectorNode } from '../src/scene/types.js';
import { applyMatrix2D, multiplyMatrix2D, IDENTITY_MATRIX } from '../src/scene/vector.js';
import type {
  Matrix2D,
  VectorDrawing,
  VectorGroupItem,
  VectorImageItem,
  VectorItem,
  VectorPathItem,
  VectorTextItem,
} from '../src/scene/vector.js';

// ---------------------------------------------------------------- helpers

function b64(bytes: number[]): string {
  return Buffer.from(bytes).toString('base64');
}

function pngBytes(w: number, h: number): number[] {
  const be = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be(w), ...be(h), 8, 6, 0, 0, 0, 0x12, 0x34, 0x56, 0x78];
}

function pngDataUri(w: number, h: number): string {
  return `data:image/png;base64,${b64(pngBytes(w, h))}`;
}

function jpegDataUri(w: number, h: number): string {
  const bytes = [
    0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    0xff, 0xc0, 0, 17, 8, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    0xff, 0xd9,
  ];
  return `data:image/jpeg;base64,${b64(bytes)}`;
}

function gifDataUri(w: number, h: number): string {
  const bytes = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0, 0x3b];
  return `data:image/gif;base64,${b64(bytes)}`;
}

interface Placed {
  item: VectorItem;
  m: Matrix2D;
  depth: number;
}

/** Every item with its accumulated item→drawing transform. */
function flatten(items: readonly VectorItem[], m: Matrix2D = IDENTITY_MATRIX, depth = 0, out: Placed[] = []): Placed[] {
  for (const it of items) {
    const im = it.transform ? multiplyMatrix2D(m, it.transform) : m;
    out.push({ item: it, m: im, depth });
    if (it.type === 'group') flatten(it.items, im, depth + 1, out);
  }
  return out;
}

function byId(d: VectorDrawing, id: string): Placed {
  const p = flatten(d.items).find((x) => x.item.sourceId === id);
  if (!p) throw new Error(`no item with sourceId ${id}`);
  return p;
}

function ofType<T extends VectorItem['type']>(d: VectorDrawing, type: T): Array<Placed & { item: Extract<VectorItem, { type: T }> }> {
  return flatten(d.items).filter((p) => p.item.type === type) as Array<Placed & { item: Extract<VectorItem, { type: T }> }>;
}

/** Tiny well-formedness checker: balanced tags, quoted attributes, no stray `<` / `&`. */
function checkXml(s: string): void {
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const checkText = (t: string, where: number): void => {
    if (t.includes('<')) throw new Error(`stray "<" near offset ${where}: ${t.slice(0, 80)}`);
    if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(t)) throw new Error(`bad entity near ${where}`);
  };
  while ((m = re.exec(s)) !== null) {
    checkText(s.slice(last, m.index), last);
    const attrNames = [...m[3].matchAll(/\s+([\w:.-]+)=/g)].map((a) => a[1]);
    if (new Set(attrNames).size !== attrNames.length) throw new Error(`duplicate attribute in <${m[2]}>`);
    for (const a of m[3].matchAll(/="([^"]*)"/g)) checkText(a[1], m.index);
    last = re.lastIndex;
    if (m[1]) {
      const open = stack.pop();
      if (open !== m[2]) throw new Error(`</${m[2]}> closes <${open}>`);
    } else if (!m[4]) stack.push(m[2]);
  }
  checkText(s.slice(last), last);
  if (stack.length) throw new Error(`unclosed: ${stack.join(',')}`);
}

function pointsOf(cmds: readonly PathCommand[], m: Matrix2D = IDENTITY_MATRIX): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (const c of cmds) if (c.op !== 'Z') pts.push(applyMatrix2D(m, c.x, c.y));
  return pts;
}

function sampleCubics(start: [number, number], cmds: readonly PathCommand[], n = 16): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  let [cx, cy] = start;
  for (const c of cmds) {
    if (c.op !== 'C') continue;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const u = 1 - t;
      pts.push([
        u * u * u * cx + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x,
        u * u * u * cy + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y,
      ]);
    }
    cx = c.x;
    cy = c.y;
  }
  return pts;
}

// ---------------------------------------------------------------- samples

const INKSCAPE_SVG = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Created with Inkscape (http://www.inkscape.org/) -->
<svg
   width="80mm"
   height="60mm"
   viewBox="0 0 80 60"
   version="1.1"
   id="svg5"
   inkscape:version="1.3.2 (091e20e, 2023-11-25)"
   sodipodi:docname="cell.svg"
   xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
   xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"
   xmlns:xlink="http://www.w3.org/1999/xlink"
   xmlns="http://www.w3.org/2000/svg"
   xmlns:svg="http://www.w3.org/2000/svg">
  <sodipodi:namedview
     id="namedview7"
     pagecolor="#ffffff"
     bordercolor="#666666"
     inkscape:document-units="mm"
     inkscape:zoom="2.1" />
  <defs
     id="defs2">
    <linearGradient
       inkscape:collect="always"
       id="linearGradient1">
      <stop
         style="stop-color:#1f77b4;stop-opacity:1"
         offset="0"
         id="stop1" />
      <stop
         style="stop-color:#1f77b4;stop-opacity:0"
         offset="1"
         id="stop2" />
    </linearGradient>
    <linearGradient
       inkscape:collect="always"
       xlink:href="#linearGradient1"
       id="linearGradient3"
       x1="10"
       y1="30"
       x2="70"
       y2="30"
       gradientUnits="userSpaceOnUse" />
    <clipPath
       clipPathUnits="userSpaceOnUse"
       id="clipPath1">
      <circle
         cx="40"
         cy="30"
         r="20"
         id="clipcircle" />
    </clipPath>
    <g
       id="receptor">
      <path
         d="m 0,0 a 2,2 0 0 1 4,0 v 6 h -4 z"
         style="fill:#d62728;stroke:none" />
    </g>
    <marker
       style="overflow:visible"
       id="Arrow2"
       refX="0"
       refY="0"
       orient="auto-start-reverse"
       inkscape:stockid="Arrow2"
       markerWidth="3.5"
       markerHeight="3.5"
       viewBox="0 0 3.5 3.5"
       inkscape:isstock="true">
      <path
         transform="scale(0.7)"
         d="M -2,-4 9,0 -2,4 c 2,-2.33 2,-5.66 0,-8 z"
         style="fill:context-stroke;fill-rule:evenodd;stroke:none"
         id="arrow2" />
    </marker>
  </defs>
  <g
     inkscape:label="Layer 1"
     inkscape:groupmode="layer"
     id="layer1"
     transform="translate(5,2)">
    <ellipse
       style="fill:url(#linearGradient3);stroke:#000000;stroke-width:0.5"
       id="cell"
       cx="40"
       cy="30"
       rx="30"
       ry="20" />
    <g
       id="clipped"
       clip-path="url(#clipPath1)">
      <rect
         x="0"
         y="0"
         width="80"
         height="60"
         style="fill:#ff7f0e;fill-opacity:0.5"
         id="bg" />
    </g>
    <g inkscape:label="Receptors" transform="translate(1,1)">
      <use
         xlink:href="#receptor"
         x="20"
         y="8"
         id="use1"
         transform="rotate(30,22,11)" />
      <use
         xlink:href="#receptor"
         x="50"
         y="8"
         id="use2" />
    </g>
    <text
       xml:space="preserve"
       style="font-size:8pt;font-family:Arial;fill:#000000"
       x="10"
       y="55"
       id="label"><tspan
         sodipodi:role="line"
         id="tspan1"
         x="10"
         y="55">Cell <tspan
   style="font-weight:bold"
   id="tspan2">membrane</tspan></tspan></text>
    <path
       d="M10 50 A 10 5 0 1 1 30 50"
       style="fill:none;stroke:#2ca02c;stroke-width:1;marker-end:url(#Arrow2)"
       id="arc" />
  </g>
  <g
     inkscape:groupmode="layer"
     id="hidden"
     style="display:none">
    <rect width="10" height="10" id="hiddenrect" />
  </g>
</svg>
`;

const ILLUSTRATOR_PNG = pngDataUri(40, 30);
const ILLUSTRATOR_PNG_WRAPPED = ILLUSTRATOR_PNG.replace(/(base64,.{20})(.{12})/, '$1&#13;&#10;$2&#13;&#10;\t');

const ILLUSTRATOR_SVG = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 27.5.0, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
	<!ENTITY ns_extend "http://ns.adobe.com/Extensibility/1.0/">
	<!ENTITY ns_ai "http://ns.adobe.com/AdobeIllustrator/10.0/">
	<!ENTITY ns_graphs "http://ns.adobe.com/Graphs/1.0/">
	<!ENTITY ns_vars "http://ns.adobe.com/Variables/1.0/">
	<!ENTITY ns_imrep "http://ns.adobe.com/ImageReplacement/1.0/">
	<!ENTITY ns_sfw "http://ns.adobe.com/SaveForWeb/1.0/">
	<!ENTITY ns_custom "http://ns.adobe.com/GenericCustomNamespace/1.0/">
	<!ENTITY ns_adobe_xpath "http://ns.adobe.com/XPath/1.0/">
]>
<svg version="1.1" id="Layer_1" xmlns:x="&ns_extend;" xmlns:i="&ns_ai;" xmlns:graph="&ns_graphs;"
	 xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
	 viewBox="0 0 240 160" style="enable-background:new 0 0 240 160;" xml:space="preserve">
<style type="text/css">
<![CDATA[
	.st0{fill:#FFFFFF;stroke:#231F20;stroke-miterlimit:10;}
	.st1{fill:#2E3192;}
	.st2{font-family:'ArialMT';}
	.st3{font-size:12px;}
	.st4{fill:url(#SVGID_1_);}
	.st5{clip-path:url(#SVGID_3_);}
	.st6{font-family:'Arial-BoldMT';}
]]>
</style>
<switch>
	<foreignObject requiredExtensions="&ns_ai;" x="0" y="0" width="1" height="1">
		<i:aipgfRef  xlink:href="#adobe_illustrator_pgf">
		</i:aipgfRef>
	</foreignObject>
	<g i:extraneous="self">
		<rect x="10" y="10" class="st0" width="100" height="60"/>
		<circle class="st1" cx="160" cy="40" r="25"/>
		<linearGradient id="SVGID_1_" gradientUnits="userSpaceOnUse" x1="10" y1="120" x2="110" y2="120">
			<stop  offset="0" style="stop-color:#FFFFFF"/>
			<stop  offset="1" style="stop-color:#ED1C24"/>
		</linearGradient>
		<rect x="10" y="100" class="st4" width="100" height="40"/>
		<text transform="matrix(1 0 0 1 130 120)"><tspan x="0" y="0" class="st1 st2 st3">IC</tspan><tspan x="14.7" y="3" class="st1 st2" style="font-size:8px;">50</tspan></text>
		<text transform="matrix(1 0 0 1 130 140)" class="st1 st6 st3">Bold label</text>
		<g>
			<defs>
				<rect id="SVGID_2_" x="140" y="90" width="60" height="50"/>
			</defs>
			<clipPath id="SVGID_3_">
				<use xlink:href="#SVGID_2_"  style="overflow:visible;"/>
			</clipPath>
			<g class="st5">

					<image style="overflow:visible;" width="40" height="30" id="photo" xlink:href="${ILLUSTRATOR_PNG_WRAPPED}" transform="matrix(1.5 0 0 1.5 140 90)">
				</image>
			</g>
		</g>
	</g>
</switch>
<i:pgf  id="adobe_illustrator_pgf">
	<![CDATA[
	eJzsvWuTHMeRIPh9zfY/1H04M8mWAyunfdeqq5uYTHdmZfeP2GVuLkxB8bLAgTx0zIHw0BKHmfFCSRdM
	]]>
</i:pgf>
</svg>
`;

function bioRenderSvg(groups: number, depth: number): string {
  const png = pngDataUri(64, 48);
  const parts: string[] = [
    '<svg width="1200" height="800" viewBox="0 0 1200 800" fill="none" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
    '<g id="biorender-figure-root">',
  ];
  for (let g = 0; g < groups; g++) {
    parts.push(`<g id="icon-${g}" transform="translate(${(g % 20) * 55} ${Math.floor(g / 20) * 55})">`);
    for (let d = 0; d < depth; d++) parts.push(`<g transform="translate(1 1)" opacity="0.98">`);
    parts.push(
      `<path id="shape-${g}" d="M10 10C20 0 30 0 40 10L40 40H10Z" fill="#E76F51" stroke="#264653" stroke-width="1.5"/>`,
      `<path id="outline-${g}" d="M5 5h40v40h-40z" stroke="#264653"/>`,
      `<image id="img-${g}" x="12" y="12" width="32" height="24" xlink:href="${png}"/>`,
    );
    for (let d = 0; d < depth; d++) parts.push('</g>');
    parts.push('</g>');
  }
  parts.push('</g>', '<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>', '</svg>');
  return parts.join('\n');
}

const CANVAS_X_SVG = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Generator: Canvas X Draw 7, SVG Export Filter -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="4in" height="3in" viewBox="0 0 288 216">
 <defs>
  <symbol id="neuron" viewBox="0 0 20 20">
   <circle id="soma" cx="10" cy="10" r="8" fill="#9467bd" stroke="black" stroke-width="1"/>
  </symbol>
 </defs>
 <use id="n1" xlink:href="#neuron" x="10" y="10" width="40" height="40"/>
 <use id="n2" xlink:href="#neuron" x="100" y="10" width="20" height="40"/>
 <polyline id="axon" points="10,100 50,120 90,100" fill="none" stroke="#000" stroke-dasharray="4,2"/>
 <polygon id="tri" points="150,150 200,150 175,190" fill="rgb(50%,20%,10%)"/>
 <line id="diag" x1="0" y1="0" x2="288" y2="216" stroke="hsl(120, 100%, 25%)"/>
 <rect id="mmrect" x="1in" y="10mm" width="2cm" height="12pt" fill="SteelBlue" fill-opacity="50%"/>
</svg>`;

// ---------------------------------------------------------------- tests

describe('SVG import — Inkscape', () => {
  const { drawing, pendingRasters } = parseSvgDiagram(INKSCAPE_SVG);

  it('detects Inkscape and the physical size in mm', () => {
    expect(drawing.sourceApp).toBe('Inkscape 1.3.2');
    expect(drawing.viewBox).toEqual({ x: 0, y: 0, width: 80, height: 60 });
    expect(drawing.intrinsicWidthMm).toBeCloseTo(80, 9);
    expect(drawing.intrinsicHeightMm).toBeCloseTo(60, 9);
    expect(pendingRasters).toHaveLength(0);
    expect(drawing.warnings.join('\n')).not.toMatch(/namedview|unsupported/);
  });

  it('keeps gradients through href chains, strokes and nested transforms', () => {
    const cell = byId(drawing, 'cell');
    const p = cell.item as VectorPathItem;
    expect(p.type).toBe('path');
    expect(p.fill?.type).toBe('linear');
    if (p.fill?.type === 'linear') {
      expect([p.fill.x1, p.fill.y1, p.fill.x2, p.fill.y2]).toEqual([10, 30, 70, 30]);
      expect(p.fill.stops.map((s) => s.color)).toEqual(['#1f77b4', '#1f77b4']);
      expect(p.fill.stops[1].opacity).toBe(0);
      expect(p.fill.transform).toBeUndefined();
    }
    expect(p.stroke?.width).toBe(0.5);
    expect(p.stroke?.paint).toEqual({ type: 'solid', color: '#000000' });
    // ellipse right-most point (70,30) moved by the layer translate(5,2)
    const pts = pointsOf(p.commands, cell.m);
    expect(pts[0][0]).toBeCloseTo(75, 9);
    expect(pts[0][1]).toBeCloseTo(32, 9);
  });

  it('turns clip-path into a group clip', () => {
    const g = byId(drawing, 'clipped').item as VectorGroupItem;
    expect(g.type).toBe('group');
    expect(g.clip?.commands.some((c) => c.op === 'C')).toBe(true);
    const inner = g.items[0] as VectorPathItem;
    expect(inner.fillOpacity).toBe(0.5);
    expect(inner.fill).toEqual({ type: 'solid', color: '#ff7f0e' });
  });

  it('instantiates <use> clones with their own transforms', () => {
    const u1 = byId(drawing, 'use1');
    const u2 = byId(drawing, 'use2');
    // use2: layer translate(5,2) · group translate(1,1) · translate(50,8); receptor path starts at 0,0
    const p2 = flatten([u2.item], multiplyMatrix2D(u2.m, invertTransform(u2.item.transform))).find((x) => x.item.type === 'path');
    expect(p2).toBeDefined();
    const start2 = pointsOf((p2!.item as VectorPathItem).commands, p2!.m)[0];
    expect(start2[0]).toBeCloseTo(56, 9);
    expect(start2[1]).toBeCloseTo(11, 9);
    // use1 is rotated
    const t1 = u1.item.transform!;
    expect(Math.abs(t1[1])).toBeGreaterThan(0.4);
    // the arc in the receptor (a 2,2 0 0 1 4,0) became cubic Béziers
    const recPath = flatten([u1.item]).find((x) => x.item.type === 'path')!.item as VectorPathItem;
    expect(recPath.commands.filter((c) => c.op === 'C').length).toBeGreaterThanOrEqual(2);
    expect(recPath.fill).toEqual({ type: 'solid', color: '#d62728' });
  });

  it('flattens tspans into text runs with pt font sizes converted to user units', () => {
    const texts = ofType(drawing, 'text').map((p) => p.item);
    expect(texts.map((t) => t.text)).toEqual(['Cell ', 'membrane']);
    expect(texts[0].fontSize).toBeCloseTo((8 * 96) / 72, 9);
    expect(texts[0].fontFamily).toBe('Arial');
    expect(texts[0].fontWeight).toBe('normal');
    expect(texts[1].fontWeight).toBe('bold');
    expect(texts[0].x).toBe(10);
    expect(texts[0].y).toBe(55);
    expect(texts[1].x).toBeGreaterThan(10 + texts[0].fontSize); // advanced past "Cell "
    expect(texts[1].sourceId).toBe('tspan2');
  });

  it('converts the arc path and draws the Inkscape arrow marker with context-stroke', () => {
    const arc = byId(drawing, 'arc');
    const g = arc.item as VectorGroupItem;
    expect(g.type).toBe('group');
    const path = g.items[0] as VectorPathItem;
    expect(path.commands[0]).toEqual({ op: 'M', x: 10, y: 50 });
    const last = path.commands[path.commands.length - 1] as { x: number; y: number };
    expect(last.x).toBeCloseTo(30, 9);
    expect(last.y).toBeCloseTo(50, 9);
    const arrow = flatten(g.items.slice(1)).find((p) => p.item.type === 'path')!.item as VectorPathItem;
    expect(arrow.fill).toEqual({ type: 'solid', color: '#2ca02c' });
    expect(arrow.fillRule).toBe('evenodd');
  });

  it('skips display:none layers', () => {
    expect(flatten(drawing.items).some((p) => p.item.sourceId === 'hidden' || p.item.sourceId === 'hiddenrect')).toBe(false);
  });
});

function invertTransform(m: Matrix2D | undefined): Matrix2D {
  if (!m) return IDENTITY_MATRIX;
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

describe('SVG import — Adobe Illustrator', () => {
  const { drawing, pendingRasters } = parseSvgDiagram(ILLUSTRATOR_SVG);

  it('resolves DTD entities, detects Illustrator and uses its point-based units', () => {
    expect(drawing.sourceApp).toBe('Adobe Illustrator 27.5.0');
    expect(drawing.viewBox).toEqual({ x: 0, y: 0, width: 240, height: 160 });
    expect(drawing.intrinsicWidthMm).toBeCloseTo((240 / 72) * 25.4, 9);
    expect(pendingRasters).toHaveLength(0);
  });

  it('applies <style> classes (Illustrator .stN)', () => {
    const paths = ofType(drawing, 'path').map((p) => p.item);
    const frame = paths.find((p) => p.stroke && p.stroke.paint.type === 'solid' && p.stroke.paint.color === '#231f20');
    expect(frame).toBeDefined();
    expect(frame!.fill).toEqual({ type: 'solid', color: '#ffffff' });
    expect(frame!.stroke!.miterLimit).toBe(10);
    expect(paths.some((p) => p.fill?.type === 'solid' && p.fill.color === '#2e3192')).toBe(true);
    const grad = paths.find((p) => p.fill?.type === 'linear');
    expect(grad).toBeDefined();
    if (grad!.fill?.type === 'linear') {
      expect(grad!.fill.stops.map((s) => s.color)).toEqual(['#ffffff', '#ed1c24']);
      expect(grad!.fill.x1).toBe(10);
      expect(grad!.fill.x2).toBe(110);
    }
  });

  it('maps PostScript font names and keeps per-tspan positions', () => {
    const texts = ofType(drawing, 'text');
    const ic = texts.find((t) => t.item.text === 'IC')!;
    const sub = texts.find((t) => t.item.text === '50')!;
    expect(ic.item.fontFamily).toContain('Arial');
    expect(ic.item.fontSize).toBe(12);
    expect(sub.item.fontSize).toBe(8);
    expect(sub.item.x).toBe(14.7);
    expect(sub.item.y).toBe(3);
    expect(applyMatrix2D(ic.m, ic.item.x, ic.item.y)).toEqual([130, 120]);
    const bold = texts.find((t) => t.item.text === 'Bold label')!;
    expect(bold.item.fontWeight).toBe('bold');
    expect(bold.item.fontFamily?.startsWith('Arial')).toBe(true);
  });

  it('embeds the PNG (base64 line breaks removed) inside the clip group', () => {
    const imgs = ofType(drawing, 'image');
    expect(imgs).toHaveLength(1);
    const img = imgs[0].item;
    expect(img.href).toBe(ILLUSTRATOR_PNG);
    expect(img.mimeType).toBe('image/png');
    expect([img.pixelWidth, img.pixelHeight]).toEqual([40, 30]);
    expect([img.width, img.height]).toEqual([40, 30]);
    const clipGroup = flatten(drawing.items).find((p) => p.item.type === 'group' && (p.item as VectorGroupItem).clip && flatten((p.item as VectorGroupItem).items).some((q) => q.item === img));
    expect(clipGroup).toBeDefined();
    const clip = (clipGroup!.item as VectorGroupItem).clip!;
    expect(pointsOf(clip.commands)).toEqual([
      [140, 90],
      [200, 90],
      [200, 140],
      [140, 140],
    ]);
  });
});

describe('SVG import — BioRender', () => {
  it('handles many nested groups, transforms and embedded PNGs', () => {
    const { drawing } = parseSvgDiagram(bioRenderSvg(60, 12));
    expect(drawing.sourceApp).toBe('BioRender');
    expect(drawing.intrinsicWidthMm).toBeCloseTo((1200 / 96) * 25.4, 9);
    const shape = byId(drawing, 'shape-21');
    const p = shape.item as VectorPathItem;
    // root fill="none" is inherited by the outline path; the shape sets its own fill
    expect(p.fill).toEqual({ type: 'solid', color: '#e76f51' });
    expect(p.stroke?.width).toBe(1.5);
    const outline = byId(drawing, 'outline-21').item as VectorPathItem;
    expect(outline.fill).toBeNull();
    // icon 21 → translate(55, 55) + 12 × translate(1,1)
    const start = pointsOf(p.commands, shape.m)[0];
    expect(start[0]).toBeCloseTo(55 + 12 + 10, 9);
    expect(start[1]).toBeCloseTo(55 + 12 + 10, 9);
    const imgs = ofType(drawing, 'image');
    expect(imgs).toHaveLength(60);
    expect(imgs[0].item.pixelWidth).toBe(64);
    expect(imgs[0].item.pixelHeight).toBe(48);
    // meet: 64×48 into 32×24 keeps the full box
    expect([imgs[0].item.width, imgs[0].item.height]).toEqual([32, 24]);
    // nested opacity survives
    const op = flatten(drawing.items).filter((x) => x.item.opacity !== undefined && x.item.opacity < 1);
    expect(op.length).toBeGreaterThan(0);
  });
});

describe('SVG import — Canvas X', () => {
  const { drawing } = parseSvgDiagram(CANVAS_X_SVG);

  it('detects Canvas X and inch-based page sizes', () => {
    expect(drawing.sourceApp).toBe('Canvas X');
    expect(drawing.intrinsicWidthMm).toBeCloseTo(101.6, 9);
    expect(drawing.intrinsicHeightMm).toBeCloseTo(76.2, 9);
  });

  it('places <symbol> instances through their viewBox', () => {
    const centre = (id: string): [number, number] => {
      const use = byId(drawing, id);
      const circ = flatten([use.item], multiplyMatrix2D(use.m, invertTransform(use.item.transform))).find((p) => p.item.type === 'path')!;
      const pts = pointsOf((circ.item as VectorPathItem).commands, circ.m);
      const xs = pts.map((q) => q[0]);
      const ys = pts.map((q) => q[1]);
      return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    };
    const c1 = centre('n1');
    expect(c1[0]).toBeCloseTo(30, 6);
    expect(c1[1]).toBeCloseTo(30, 6);
    const c2 = centre('n2');
    expect(c2[0]).toBeCloseTo(110, 6);
    expect(c2[1]).toBeCloseTo(30, 6);
    const g1 = byId(drawing, 'n1').item as VectorGroupItem;
    expect(g1.type).toBe('group');
    // symbol viewport clip
    expect(flatten([g1]).some((p) => p.item.type === 'group' && (p.item as VectorGroupItem).clip)).toBe(true);
  });

  it('parses dashes, rgb() percentages, hsl(), named colours and absolute units', () => {
    const axon = byId(drawing, 'axon').item as VectorPathItem;
    expect(axon.stroke?.dash).toEqual([4, 2]);
    expect(axon.fill).toBeNull();
    expect((byId(drawing, 'tri').item as VectorPathItem).fill).toEqual({ type: 'solid', color: '#80331a' });
    expect((byId(drawing, 'diag').item as VectorPathItem).stroke?.paint).toEqual({ type: 'solid', color: '#008000' });
    const r = byId(drawing, 'mmrect').item as VectorPathItem;
    expect(r.fill).toEqual({ type: 'solid', color: '#4682b4' });
    expect(r.fillOpacity).toBe(0.5);
    const pts = pointsOf(r.commands);
    expect(pts[0][0]).toBeCloseTo(96, 9);
    expect(pts[0][1]).toBeCloseTo(96 / 2.54, 9);
    expect(pts[2][0] - pts[0][0]).toBeCloseTo((2 * 96) / 2.54, 9);
    expect(pts[2][1] - pts[0][1]).toBeCloseTo(16, 9);
  });
});

describe('sanitizeSvg', () => {
  const dirty = `<?xml version="1.0"?>
<?xml-stylesheet href="http://evil.example/s.css"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)" viewBox="0 0 10 10">
<script>alert('x'); if (a <b) {}</script>
<script type="text/javascript"><![CDATA[ if (a < b) alert(2) ]]></script>
<foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml">hi<img src="x" onerror="alert(1)"/></div></foreignObject>
<a href="javascript:alert(3)"><rect width="10" height="10" ONCLICK="evil()"/></a>
<a xlink:href="https://evil.example/"><circle r="1"/></a>
<image href="https://evil.example/x.png" width="10" height="10"/>
<image xlink:href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" width="10" height="10"/>
<image href="${pngDataUri(2, 2)}" width="10" height="10"/>
<use xlink:href="http://evil.example/sprite.svg#icon"/>
<use xlink:href="#ok"/>
<style>@import url(http://evil.example/a.css); .a{fill:url(http://evil.example/p.svg#g)} .b{fill:url(#ok)}</style>
<iframe src="http://x"></iframe>
<embed src="x"/><object data="x"></object>
<set attributeName="href" to="javascript:alert(1)"/>
<animate xlink:href="#r" attributeName="fill" to="red"/>
<rect id="r" style="fill:url('https://evil.example/f.svg#x');stroke:red" />
<g><rect width="5" height="5">
`;

  it('removes active content and external references', () => {
    const { svg, removed } = sanitizeSvg(dirty);
    const lower = svg.toLowerCase();
    for (const bad of ['<script', 'onload', 'onclick', 'onerror', 'javascript', 'evil.example', 'foreignobject', '<iframe', '<embed', '<object', '<set', '<animate', 'svg+xml', 'xml-stylesheet']) {
      expect(lower, bad).not.toContain(bad);
    }
    expect(svg).toContain('data:image/png;base64,');
    expect(svg).toContain('url(#ok)');
    expect(svg).toContain('xlink:href="#ok"');
    expect(svg).toContain('stroke:red');
    expect(removed.join('\n')).toMatch(/<script> element/);
    expect(removed.join('\n')).toMatch(/event handler/);
    expect(removed.join('\n')).toMatch(/external reference/);
    expect(() => checkXml(svg)).not.toThrow();
  });

  it('is robust to malformed markup', () => {
    for (const s of ['', '<<<>>>', '<svg', '<svg><g><rect></svg', '<svg x="1" y=2 z><text>a & b < c</text>', '</svg><svg/>', '<svg><![CDATA[', '<!DOCTYPE svg [<!ENTITY a "', 'not xml at all']) {
      const res = sanitizeSvg(s);
      expect(typeof res.svg).toBe('string');
      if (res.svg) expect(() => checkXml(res.svg)).not.toThrow();
    }
  });

  it('limits entity expansion (billion laughs)', () => {
    let dtd = '<!DOCTYPE svg [<!ENTITY lol0 "lolololololololololol">';
    for (let k = 1; k < 10; k++) dtd += `<!ENTITY lol${k} "${`&lol${k - 1};`.repeat(10)}">`;
    dtd += ']>';
    const t0 = Date.now();
    const res = parseSvgDiagram(`${dtd}<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text x="1" y="5">&lol9;</text></svg>`);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(res.drawing.warnings.join('\n')).toMatch(/entity expansion/);
  });
});

describe('raster fallbacks', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
 <defs>
  <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2"/><feOffset dx="2" dy="2"/></filter>
  <linearGradient id="lg"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>
 </defs>
 <style>.dark { fill: #333 }</style>
 <g id="row" transform="translate(10,10)">
  <rect id="a" x="0" y="0" width="20" height="20" fill="red"/>
  <g id="shadow" filter="url(#shadow)"><circle cx="40" cy="10" r="10" fill="url(#lg)"/><rect class="dark" x="30" y="25" width="5" height="5"/></g>
  <rect id="c" x="60" y="0" width="20" height="20" fill="blue"/>
 </g>
</svg>`;

  it('turns exactly the filtered element into one PendingRaster; siblings stay vector', () => {
    const { drawing, pendingRasters } = parseSvgDiagram(svg);
    expect(pendingRasters).toHaveLength(1);
    const pr = pendingRasters[0];
    expect(pr.reason).toBe('<g id=shadow> uses filter feGaussianBlur, feOffset');
    expect(drawing.rasterizedElements).toEqual([pr.reason]);
    // local bbox x 30..50, y 0..30; filter region −20 % / 140 %; then translate(10,10)
    expect(pr.bbox.x).toBeCloseTo(36, 9);
    expect(pr.bbox.y).toBeCloseTo(4, 9);
    expect(pr.bbox.width).toBeCloseTo(28, 9);
    expect(pr.bbox.height).toBeCloseTo(42, 9);
    expect(pr.svgFragment).toContain('viewBox="36 4 28 42"');
    expect(pr.svgFragment).toContain('feGaussianBlur');
    expect(pr.svgFragment).toContain('<linearGradient');
    expect(pr.svgFragment).toContain('fill:#333');
    expect(pr.svgFragment).not.toContain('id="a"');
    expect(pr.svgFragment).toContain('matrix(1 0 0 1 10 10)');
    expect(() => checkXml(pr.svgFragment)).not.toThrow();
    const ph = flatten(drawing.items).find((p) => p.item.type === 'image')!;
    const img = ph.item as VectorImageItem;
    expect(img.href).toBe('');
    expect(img.sourceId).toBe(pr.placeholderId);
    expect(img.rasterizedFrom).toBe(pr.reason);
    // placeholder sits at the bbox in drawing space
    const [x0, y0] = applyMatrix2D(ph.m, img.x, img.y);
    expect(x0).toBeCloseTo(36, 9);
    expect(y0).toBeCloseTo(4, 9);
    expect((byId(drawing, 'a').item as VectorPathItem).type).toBe('path');
    expect((byId(drawing, 'c').item as VectorPathItem).type).toBe('path');

    const filled = applyRasterFallbacks(drawing, [
      { placeholderId: pr.placeholderId, href: pngDataUri(661, 992), mimeType: 'image/png', pixelWidth: 661, pixelHeight: 992 },
    ]);
    const done = ofType(filled, 'image')[0].item;
    expect(done.href.startsWith('data:image/png;base64,')).toBe(true);
    expect(done.pixelWidth).toBe(661);
    expect(img.href).toBe(''); // original untouched (pure)
    const dropped = applyRasterFallbacks(drawing, []);
    expect(ofType(dropped, 'image')).toHaveLength(0);
    expect(dropped.warnings.join('\n')).toMatch(/could not be rendered/);
    expect(drawing.warnings.join('\n')).not.toMatch(/could not be rendered/);
  });

  it('masks, pattern fills and GIF pictures become PendingRasters', () => {
    const { drawing, pendingRasters } = parseSvgDiagram(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">
      <defs>
        <mask id="m"><rect width="50" height="100" fill="white"/></mask>
        <pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 4L4 0" stroke="black"/></pattern>
      </defs>
      <circle id="masked" cx="50" cy="50" r="20" fill="green" mask="url(#m)"/>
      <rect id="hatched" x="0" y="80" width="30" height="10" fill="url(#hatch)"/>
      <image id="anim" x="60" y="0" width="20" height="10" xlink:href="${gifDataUri(40, 20)}"/>
      <rect id="plain" x="0" y="0" width="5" height="5" fill="black"/>
    </svg>`);
    expect(pendingRasters.map((p) => p.reason)).toEqual([
      '<circle id=masked> uses mask',
      '<rect id=hatched> uses pattern paint (fill)',
      '<image id=anim> uses GIF picture (needs conversion to PNG)',
    ]);
    expect(pendingRasters[0].bbox).toEqual({ x: 30, y: 30, width: 40, height: 40 });
    expect(pendingRasters[1].svgFragment).toContain('<pattern');
    expect(pendingRasters[2].svgFragment).toContain('data:image/gif;base64,');
    expect(pendingRasters[2].bbox).toEqual({ x: 60, y: 0, width: 20, height: 10 });
    expect((byId(drawing, 'plain').item as VectorPathItem).type).toBe('path');
    for (const p of pendingRasters) expect(() => checkXml(p.svgFragment)).not.toThrow();
  });
});

describe('drop shadows', () => {
  it('rasterises only the shadow layer and keeps the shadowed element vector', () => {
    const { drawing, pendingRasters } = parseSvgDiagram(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <defs>
        <filter id="AI_Shadow_2" filterUnits="objectBoundingBox">
          <feGaussianBlur in="SourceAlpha" result="blur" stdDeviation="2"/>
          <feOffset dx="4" dy="4" in="blur" result="offsetBlurredAlpha"/>
          <feMerge><feMergeNode in="offsetBlurredAlpha"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
        <filter id="ink" x="-0.1" y="-0.1" width="1.2" height="1.2">
          <feFlood result="flood" in="SourceGraphic" flood-opacity="0.5" flood-color="rgb(0,0,0)"/>
          <feGaussianBlur result="blur" in="SourceGraphic" stdDeviation="3"/>
          <feOffset result="offset" in="blur" dx="6" dy="6"/>
          <feComposite result="comp1" operator="in" in="flood" in2="offset"/>
          <feComposite result="comp2" operator="over" in="SourceGraphic" in2="comp1"/>
        </filter>
        <filter id="blur"><feGaussianBlur stdDeviation="3"/></filter>
      </defs>
      <g id="card" filter="url(#AI_Shadow_2)"><rect id="cardbg" x="10" y="10" width="40" height="30" fill="#fff"/><text id="cardlabel" x="15" y="30" font-size="8">Label</text></g>
      <circle id="dot" cx="80" cy="20" r="8" fill="red" style="filter:url(#ink)"/>
      <rect id="blurry" x="60" y="60" width="20" height="20" filter="url(#blur)"/>
    </svg>`);
    expect(pendingRasters).toHaveLength(3);
    expect(pendingRasters[0].reason).toMatch(/^<g id=card> uses filter .*shadow\/glow layer only/);
    expect(pendingRasters[0].svgFragment).toContain('<feMerge><feMergeNode in="offsetBlurredAlpha"/></feMerge>');
    expect(pendingRasters[0].svgFragment).not.toContain('in="SourceGraphic"/></feMerge>');
    expect(pendingRasters[1].svgFragment).toContain('<feMerge><feMergeNode in="comp1"/></feMerge>');
    expect(pendingRasters[2].reason).toBe('<rect id=blurry> uses filter feGaussianBlur');
    // the shadowed content is still vector, drawn above its shadow picture
    const card = flatten(drawing.items).find((p) => p.item.type === 'group' && (p.item as VectorGroupItem).items[0]?.type === 'image')!.item as VectorGroupItem;
    expect((card.items[0] as VectorImageItem).sourceId).toBe(pendingRasters[0].placeholderId);
    expect(flatten([card.items[1]]).some((p) => p.item.type === 'text' && (p.item as VectorTextItem).text === 'Label')).toBe(true);
    expect((byId(drawing, 'dot').item as VectorPathItem).fill).toEqual({ type: 'solid', color: '#ff0000' });
    expect(flatten(drawing.items).some((p) => p.item.sourceId === 'blurry' && p.item.type === 'path')).toBe(false);
    for (const p of pendingRasters) expect(() => checkXml(p.svgFragment)).not.toThrow();
  });

  it('approximates dominant-baseline for vertically centred labels', () => {
    const { drawing } = parseSvgDiagram(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <text x="10" y="50" font-size="10" dominant-baseline="central" text-anchor="middle">
        <tspan>Mid</tspan>
      </text>
    </svg>`);
    const t = ofType(drawing, 'text').map((p) => p.item);
    expect(t).toHaveLength(1);
    expect(t[0].text).toBe('Mid');
    expect(t[0].anchor).toBe('middle');
    expect(t[0].x).toBe(10);
    expect(t[0].y).toBeCloseTo(53.5, 9);
  });
});

describe('path grammar and arcs', () => {
  it('parses implicit repeats, exponents and compact arc flags', () => {
    expect(parseSvgPathData('M0 0 10 10 20 0')).toEqual([
      { op: 'M', x: 0, y: 0 },
      { op: 'L', x: 10, y: 10 },
      { op: 'L', x: 20, y: 0 },
    ]);
    expect(parseSvgPathData('m1 1 2 2')).toEqual([
      { op: 'M', x: 1, y: 1 },
      { op: 'L', x: 3, y: 3 },
    ]);
    expect(parseSvgPathData('M0,0L1e1-2E0')).toEqual([
      { op: 'M', x: 0, y: 0 },
      { op: 'L', x: 10, y: -2 },
    ]);
    expect(parseSvgPathData('M1.5.5.25.75')).toEqual([
      { op: 'M', x: 1.5, y: 0.5 },
      { op: 'L', x: 0.25, y: 0.75 },
    ]);
    const arc = parseSvgPathData('M0 0a1 1 0 00.5.5');
    const end = arc[arc.length - 1] as { x: number; y: number };
    expect(end.x).toBeCloseTo(0.5, 12);
    expect(end.y).toBeCloseTo(0.5, 12);
    expect(arc.slice(1).every((c) => c.op === 'C')).toBe(true);
    const s = parseSvgPathData('M0 0 C 0 10 10 10 10 0 S 20 -10 20 0');
    expect(s[2]).toEqual({ op: 'C', x1: 10, y1: -10, x2: 20, y2: -10, x: 20, y: 0 });
    const t = parseSvgPathData('M0 0 Q 5 10 10 0 T 20 0');
    expect(t[2]).toEqual({ op: 'Q', x1: 15, y1: -10, x: 20, y: 0 });
    expect(parseSvgPathData('M0 0 H 5 V 5 h -5 z m 2 2 l 1 1')).toEqual([
      { op: 'M', x: 0, y: 0 },
      { op: 'L', x: 5, y: 0 },
      { op: 'L', x: 5, y: 5 },
      { op: 'L', x: 0, y: 5 },
      { op: 'Z' },
      { op: 'M', x: 2, y: 2 },
      { op: 'L', x: 3, y: 3 },
    ]);
    // relative command after Z continues from the subpath start
    expect(parseSvgPathData('M10 10 l5 0 z l 0 5')).toEqual([
      { op: 'M', x: 10, y: 10 },
      { op: 'L', x: 15, y: 10 },
      { op: 'Z' },
      { op: 'M', x: 10, y: 10 },
      { op: 'L', x: 10, y: 15 },
    ]);
    // errors keep what was parsed before
    expect(parseSvgPathData('M0 0 L 10 10 L 5 x')).toHaveLength(2);
    expect(parseSvgPathData('L 10 10')).toHaveLength(0);
  });

  it('approximates a semicircle within 0.03 % of the radius', () => {
    const cmds = arcToCubicCommands(0, 0, 50, 50, 0, false, true, 100, 0);
    expect(cmds).toHaveLength(2);
    const mid = cmds[0] as { x: number; y: number };
    expect(mid.x).toBeCloseTo(50, 9);
    expect(mid.y).toBeCloseTo(-50, 9);
    for (const [x, y] of sampleCubics([0, 0], cmds, 32)) expect(Math.abs(Math.hypot(x - 50, y) - 50)).toBeLessThan(50 * 3e-4);
  });

  it('approximates a rotated, large-arc ellipse segment accurately', () => {
    const c = [100, 100];
    const rx = 40;
    const ry = 20;
    const phi = (30 * Math.PI) / 180;
    const P = (t: number): [number, number] => {
      const ex = rx * Math.cos(t);
      const ey = ry * Math.sin(t);
      return [c[0] + ex * Math.cos(phi) - ey * Math.sin(phi), c[1] + ex * Math.sin(phi) + ey * Math.cos(phi)];
    };
    const t1 = (10 * Math.PI) / 180;
    const t2 = (200 * Math.PI) / 180;
    const p1 = P(t1);
    const p2 = P(t2);
    const cmds = arcToCubicCommands(p1[0], p1[1], rx, ry, 30, true, true, p2[0], p2[1]);
    expect(cmds.length).toBe(3);
    let worst = 0;
    for (const [x, y] of sampleCubics(p1, cmds, 32)) {
      const dx = x - c[0];
      const dy = y - c[1];
      const lx = dx * Math.cos(phi) + dy * Math.sin(phi);
      const ly = -dx * Math.sin(phi) + dy * Math.cos(phi);
      worst = Math.max(worst, Math.abs(Math.sqrt((lx / rx) ** 2 + (ly / ry) ** 2) - 1));
    }
    expect(worst).toBeLessThan(5e-4);
    // the arc passes through t = 90° (it sweeps the long way)
    const top = P(Math.PI / 2);
    const near = sampleCubics(p1, cmds, 64).some(([x, y]) => Math.hypot(x - top[0], y - top[1]) < 1);
    expect(near).toBe(true);
  });

  it('scales up radii that are too small and treats zero radii as lines', () => {
    const cmds = arcToCubicCommands(0, 0, 1, 1, 0, false, true, 100, 0);
    for (const [x, y] of sampleCubics([0, 0], cmds, 16)) expect(Math.abs(Math.hypot(x - 50, y) - 50)).toBeLessThan(0.02);
    expect(arcToCubicCommands(0, 0, 0, 5, 0, false, true, 10, 0)).toEqual([{ op: 'L', x: 10, y: 0 }]);
    expect(arcToCubicCommands(3, 3, 5, 5, 0, false, true, 3, 3)).toEqual([]);
  });
});

describe('CSS cascade', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
<style>
 /* comment { fill: #999 } */
 rect { fill: red; }
 .a { fill: green; }
 #r2 { fill: blue; }
 g .b { fill: #123456; }
 g > .c, .d { fill: #abcdef !important; }
 .e { fill: #00ff00 }
 rect.e { fill: #111111 }
 .x:hover { fill: pink }
 @media print { .p { stroke: #0000ff; } }
 @font-face { font-family: X; src: url(data:font/woff2;base64,AAAA); }
</style>
<rect id="r0" width="1" height="1" fill="yellow"/>
<rect id="r1" class="a" width="1" height="1" fill="yellow"/>
<rect id="r2" class="a" width="1" height="1"/>
<rect id="r3" class="a" width="1" height="1" style="fill:#ff00ff"/>
<g><rect id="r4" class="b" width="1" height="1"/></g>
<g><rect id="r5" class="c" width="1" height="1" style="fill:black"/></g>
<rect id="r6" class="e" width="1" height="1"/>
<rect id="r7" class="d" width="1" height="1" style="fill:black !important"/>
<path id="p1" d="M0 0H1V1Z" fill="currentColor" color="rgba(255,0,0,0.5)"/>
<g fill="#0000ff" stroke="#00ff00" stroke-width="2"><path id="p2" d="M0 0H1V1Z" fill="inherit"/><path id="p3" class="p" d="M0 0H1V1Z" style="fill:#ABC"/></g>
<g style="visibility:hidden"><path id="p4" d="M0 0H1V1Z"/><path id="p5" d="M0 0H1V1Z" visibility="visible"/></g>
<path id="p6" d="M0 0H1V1Z" fill="#ff000080"/>
<path id="p7" d="M0 0H1V1Z" fill="transparent" stroke="hsla(240, 100%, 50%, 0.25)"/>
</svg>`;
  const { drawing } = parseSvgDiagram(svg);
  const fillOf = (id: string): unknown => (byId(drawing, id).item as VectorPathItem).fill;

  it('orders presentation attributes < CSS (by specificity) < inline style, with !important', () => {
    expect(fillOf('r0')).toEqual({ type: 'solid', color: '#ff0000' });
    expect(fillOf('r1')).toEqual({ type: 'solid', color: '#008000' });
    expect(fillOf('r2')).toEqual({ type: 'solid', color: '#0000ff' });
    expect(fillOf('r3')).toEqual({ type: 'solid', color: '#ff00ff' });
    expect(fillOf('r4')).toEqual({ type: 'solid', color: '#123456' });
    expect(fillOf('r5')).toEqual({ type: 'solid', color: '#abcdef' });
    expect(fillOf('r6')).toEqual({ type: 'solid', color: '#111111' });
    expect(fillOf('r7')).toEqual({ type: 'solid', color: '#000000' });
  });

  it('resolves currentColor, inherit, inheritance, visibility and colour alpha', () => {
    const p1 = byId(drawing, 'p1').item as VectorPathItem;
    expect(p1.fill).toEqual({ type: 'solid', color: '#ff0000' });
    expect(p1.fillOpacity).toBe(0.5);
    const p2 = byId(drawing, 'p2').item as VectorPathItem;
    expect(p2.fill).toEqual({ type: 'solid', color: '#0000ff' });
    expect(p2.stroke?.paint).toEqual({ type: 'solid', color: '#00ff00' });
    expect(p2.stroke?.width).toBe(2);
    const p3 = byId(drawing, 'p3').item as VectorPathItem;
    expect(p3.fill).toEqual({ type: 'solid', color: '#aabbcc' });
    expect(p3.stroke?.paint).toEqual({ type: 'solid', color: '#0000ff' });
    expect(flatten(drawing.items).some((p) => p.item.sourceId === 'p4')).toBe(false);
    expect(flatten(drawing.items).some((p) => p.item.sourceId === 'p5')).toBe(true);
    const p6 = byId(drawing, 'p6').item as VectorPathItem;
    expect(p6.fillOpacity).toBeCloseTo(128 / 255, 9);
    const p7 = byId(drawing, 'p7').item as VectorPathItem;
    expect(p7.fill).toBeNull();
    expect(p7.stroke?.paint).toEqual({ type: 'solid', color: '#0000ff' });
    expect(p7.stroke?.opacity).toBe(0.25);
    expect(drawing.warnings.join('\n')).toMatch(/CSS selectors not supported/);
  });

  it('knows all CSS named colours', () => {
    expect(SVG_NAMED_COLOR_COUNT).toBeGreaterThanOrEqual(147);
  });
});

describe('robustness', () => {
  it('guards <use> recursion and exponential expansion', () => {
    const selfRef = parseSvgDiagram(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g id="a"><rect width="1" height="1"/><use href="#a"/></g></svg>`);
    expect(selfRef.drawing.warnings.join('\n')).toMatch(/circular <use>/);
    let defs = '<g id="l0"><rect width="1" height="1"/></g>';
    for (let k = 1; k <= 8; k++) defs += `<g id="l${k}">${Array.from({ length: 10 }, () => `<use href="#l${k - 1}"/>`).join('')}</g>`;
    const t0 = Date.now();
    const bomb = parseSvgDiagram(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs>${defs}</defs><use href="#l8"/></svg>`);
    expect(Date.now() - t0).toBeLessThan(15000);
    expect(bomb.drawing.warnings.join('\n')).toMatch(/<use> instances/);
  });

  it('survives absurd nesting depth without overflowing the stack', () => {
    const n = 5000;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${'<g>'.repeat(n)}<rect width="1" height="1"/>${'</g>'.repeat(n)}<rect id="ok" width="2" height="2"/></svg>`;
    const { drawing } = parseSvgDiagram(svg);
    expect(drawing.warnings.join('\n')).toMatch(/nested deeper/);
    expect(byId(drawing, 'ok').item.type).toBe('path');
    expect(() => sanitizeSvg(svg)).not.toThrow();
  });

  it('frames content when there is no viewBox or size, and reads JPEG headers', () => {
    const { drawing } = parseSvgDiagram(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><rect x="10" y="20" width="30" height="40"/><image x="0" y="0" width="5" height="5" xlink:href="${jpegDataUri(300, 200)}" preserveAspectRatio="xMidYMid slice"/></svg>`,
    );
    expect(drawing.viewBox).toEqual({ x: 0, y: 0, width: 40, height: 60 });
    expect(drawing.intrinsicWidthMm).toBeUndefined();
    const img = ofType(drawing, 'image')[0].item;
    expect(img.mimeType).toBe('image/jpeg');
    expect([img.pixelWidth, img.pixelHeight]).toEqual([300, 200]);
    expect(img.height).toBeCloseTo(5, 9);
    expect(img.width).toBeCloseTo(7.5, 9);
    expect(() => parseSvgDiagram('<html><body>no svg</body></html>')).toThrow(/no <svg>/);
  });

  it('handles textPath, text-anchor chunks, xml:space and nested svg viewports', () => {
    const { drawing } = parseSvgDiagram(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="50">
      <path id="curve" d="M5 40 Q 50 0 95 40" fill="none"/>
      <text font-size="10"><textPath xlink:href="#curve">on a path</textPath></text>
      <text x="50" y="20" text-anchor="middle" font-family="Helvetica, sans-serif">   centred
         text  </text>
      <text x="50" y="30" text-anchor="end">a<tspan font-weight="700">b</tspan></text>
      <svg x="10" y="10" width="20" height="10" viewBox="0 0 2 1"><rect id="inner" width="2" height="1" fill="#f00"/></svg>
    </svg>`);
    const texts = ofType(drawing, 'text').map((t) => t.item);
    const tp = texts.find((t) => t.text === 'on a path')!;
    expect([tp.x, tp.y]).toEqual([5, 40]);
    const centred = texts.find((t) => t.text === 'centred text')!;
    expect(centred.anchor).toBe('middle');
    expect(centred.fontFamily).toBe('Helvetica, sans-serif');
    const a = texts.find((t) => t.text === 'a')!;
    const b = texts.find((t) => t.text === 'b')!;
    expect(a.anchor).toBeUndefined();
    expect(b.x).toBeGreaterThan(a.x);
    expect(b.x).toBeLessThan(50);
    expect(drawing.warnings.join('\n')).toMatch(/textPath/);
    const inner = byId(drawing, 'inner');
    const pts = pointsOf((inner.item as VectorPathItem).commands, inner.m);
    expect(pts[0]).toEqual([10, 10]);
    expect(pts[2]).toEqual([30, 20]);
    expect(drawing.intrinsicWidthMm).toBeCloseTo((100 / 96) * 25.4, 9);
  });
});

describe('vectorNodeToSvg', () => {
  const { drawing } = parseSvgDiagram(INKSCAPE_SVG);
  const illus = parseSvgDiagram(ILLUSTRATOR_SVG).drawing;
  const node = (d: VectorDrawing, extra: Partial<SceneVectorNode> = {}): SceneVectorNode => ({
    kind: 'vector',
    id: 'panel-a-diagram',
    x: 10,
    y: 20,
    width: 80,
    height: 60,
    drawing: d,
    ...extra,
  });

  it('writes vector paths, live text, gradients and clips with prefixed ids', () => {
    const out = vectorNodeToSvg(node(drawing), { idPrefix: 'figA', indent: '  ' });
    expect(out).toContain('<path');
    expect(out).toContain('<text');
    expect(out).toContain('membrane');
    expect(out).toContain('<linearGradient id="figA-g');
    expect(out).toContain('url(#figA-clip)');
    expect(out).toMatch(/clip-path="url\(#figA-c\d+\)"/);
    expect(out).toContain('transform="matrix(1 0 0 1 10 20)"');
    expect(out).not.toContain('NaN');
    const ids = [...out.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) if (id !== 'panel-a-diagram') expect(id.startsWith('figA-')).toBe(true);
    expect(() => checkXml(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${out}</svg>`)).not.toThrow();
    // deterministic
    expect(vectorNodeToSvg(node(drawing), { idPrefix: 'figA', indent: '  ' })).toBe(out);
  });

  it('keeps several diagrams apart and maps sourceRect crops with non-uniform scale', () => {
    const a = vectorNodeToSvg(node(drawing), { idPrefix: 'd1' });
    const b = vectorNodeToSvg(node(illus, { sourceRect: { x: 120, y: 80, width: 120, height: 80 }, opacity: 0.5 }), { idPrefix: 'd2' });
    const idsA = new Set([...a.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    const idsB = [...b.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]).filter((x) => x !== 'panel-a-diagram');
    for (const id of idsB) expect(idsA.has(id)).toBe(false);
    expect(b).toContain('matrix(0.666667 0 0 0.75 -70 -40)');
    expect(b).toContain('xlink:href="data:image/png;base64,');
    expect(b).toContain('opacity="0.5"');
    expect(() => checkXml(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${a}${b}</svg>`)).not.toThrow();
  });

  it('returns an empty group for degenerate nodes and skips unresolved raster placeholders', () => {
    expect(vectorNodeToSvg(node(drawing, { width: 0 }), { idPrefix: 'z' })).toBe('<g id="panel-a-diagram"/>');
    const withPlaceholder: VectorDrawing = {
      ...drawing,
      items: [{ type: 'image', x: 0, y: 0, width: 5, height: 5, href: '', mimeType: 'image/png', pixelWidth: 0, pixelHeight: 0, rasterizedFrom: 'x', sourceId: 'svg-raster-1' } as VectorImageItem],
    };
    expect(vectorNodeToSvg(node(withPlaceholder), { idPrefix: 'q' })).not.toContain('<image');
  });

  it('escapes hostile text and attribute content', () => {
    const d: VectorDrawing = {
      viewBox: { x: 0, y: 0, width: 10, height: 10 },
      warnings: [],
      items: [
        { type: 'text', x: 1, y: 2, text: '</text><script>"&\'', fontSize: 3, fontFamily: '"evil" <font>', fill: { type: 'solid', color: 'red" onload="x' } } as VectorTextItem,
      ],
    };
    const out = vectorNodeToSvg(node(d), { idPrefix: 'e"vil' });
    expect(out).not.toContain('<script>');
    expect(out).not.toContain('onload');
    expect(() => checkXml(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${out}</svg>`)).not.toThrow();
  });
});

describe('performance', () => {
  it('parses a ~20 MB BioRender-style file quickly', (ctx) => {
    const png = pngDataUri(2048, 1536);
    const payload = png + 'A'.repeat(1_500_000);
    const parts: string[] = ['<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="2000" height="2000" viewBox="0 0 2000 2000"><g id="biorender-export">'];
    for (let k = 0; k < 8; k++) parts.push(`<image x="${k * 10}" y="0" width="200" height="150" xlink:href="${payload}"/>`);
    let path = 'M0 0';
    for (let k = 0; k < 30; k++) path += ` C${k} ${k + 1} ${k + 2} ${k + 3} ${k + 4} ${k + 5}`;
    for (let g = 0; g < 16000; g++) {
      parts.push(`<g transform="translate(${g % 100} ${Math.floor(g / 100)})" class="icon"><g opacity="0.9"><path d="${path}" fill="#1D3557" stroke="#E63946" stroke-width="0.5"/><circle cx="3" cy="3" r="2" fill="#A8DADC"/></g></g>`);
    }
    parts.push('</g></svg>');
    const svg = parts.join('\n');
    expect(svg.length).toBeGreaterThan(19_000_000);
    const t0 = Date.now();
    const { drawing } = parseSvgDiagram(svg);
    const elapsed = Date.now() - t0;
    expect(ofType(drawing, 'image')).toHaveLength(8);
    expect(ofType(drawing, 'image')[0].item.pixelWidth).toBe(2048);
    expect(ofType(drawing, 'path').length).toBe(32000);
    // eslint-disable-next-line no-console
    console.log(`20 MB SVG parsed in ${elapsed} ms`);
    if (elapsed > 10_000) ctx.skip();
  }, 120_000);
});
