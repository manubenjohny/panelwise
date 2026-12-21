import { describe, expect, it } from 'vitest';
import { createCytometryPlotSpec, createDefaultLayoutSpec, createEmptyWorkspace, cytometryColumns, cytometryGateStats, safeParseWorkspace } from '@sigcurve/stat-core';
import { buildFigureSourceData, fcsToCytometrySet, isFcsBytes, parseFcs, parseFcsText, readFcsCytometrySet } from '../src/index.js';

/** A small FCS file written by hand: header, TEXT (with data offsets), DATA, optional ANALYSIS. */
function buildFcs(opts: {
  version?: string;
  keywords: Record<string, string>;
  data: Uint8Array;
  delimiter?: string;
  analysis?: Uint8Array;
  /** Write zeros in the header data offsets (as for files above 99,999,999 bytes). */
  offsetsInTextOnly?: boolean;
}): Uint8Array {
  const delim = opts.delimiter ?? '/';
  const esc = (s: string) => s.split(delim).join(delim + delim);
  const pad12 = (n: number) => String(n).padStart(12, '0');
  const textStart = 64;
  const makeText = (beginData: number, endData: number, beginA: number, endA: number) => {
    const kw: Record<string, string> = {
      ...opts.keywords,
      $BEGINDATA: pad12(beginData),
      $ENDDATA: pad12(endData),
      $BEGINANALYSIS: pad12(beginA),
      $ENDANALYSIS: pad12(endA),
      $BEGINSTEXT: pad12(0),
      $ENDSTEXT: pad12(0),
      $NEXTDATA: '0',
    };
    return delim + Object.entries(kw).map(([k, v]) => `${esc(k)}${delim}${esc(v)}${delim}`).join('');
  };
  const textLen = new TextEncoder().encode(makeText(0, 0, 0, 0)).length;
  const textEnd = textStart + textLen - 1;
  const dataStart = textEnd + 1 + 8;
  const dataEnd = dataStart + opts.data.length - 1;
  const aStart = opts.analysis ? dataEnd + 1 : 0;
  const aEnd = opts.analysis ? aStart + opts.analysis.length - 1 : 0;
  const text = new TextEncoder().encode(makeText(dataStart, dataEnd, aStart, aEnd));
  expect(text.length).toBe(textLen);
  const total = (opts.analysis ? aEnd : dataEnd) + 1;
  const out = new Uint8Array(total);
  const w8 = (n: number) => String(n).padStart(8, ' ');
  const header =
    (opts.version ?? 'FCS3.1').padEnd(6, ' ') +
    '    ' +
    w8(textStart) +
    w8(textEnd) +
    w8(opts.offsetsInTextOnly ? 0 : dataStart) +
    w8(opts.offsetsInTextOnly ? 0 : dataEnd) +
    w8(aStart) +
    w8(aEnd);
  for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i);
  for (let i = header.length; i < textStart; i++) out[i] = 0x20;
  out.set(text, textStart);
  out.set(opts.data, dataStart);
  if (opts.analysis) out.set(opts.analysis, aStart);
  return out;
}

function params(names: Array<[string, string?, number?]>, bits: number): Record<string, string> {
  const kw: Record<string, string> = { $PAR: String(names.length) };
  names.forEach(([n, s, r], i) => {
    kw[`$P${i + 1}N`] = n;
    if (s) kw[`$P${i + 1}S`] = s;
    kw[`$P${i + 1}B`] = String(bits);
    kw[`$P${i + 1}R`] = String(r ?? 262144);
    kw[`$P${i + 1}E`] = '0,0';
  });
  return kw;
}

function floatData(rows: number[][], little: boolean, double = false): Uint8Array {
  const width = double ? 8 : 4;
  const buf = new Uint8Array(rows.length * rows[0]!.length * width);
  const dv = new DataView(buf.buffer);
  let o = 0;
  for (const r of rows) {
    for (const v of r) {
      if (double) dv.setFloat64(o, v, little);
      else dv.setFloat32(o, v, little);
      o += width;
    }
  }
  return buf;
}

const EVENTS = [
  [1000, 500, 12.5],
  [2000, 800, -40],
  [3000, 1200, 5000],
  [4000, 900, 25000],
  [5000, 100, 100],
];

describe('FCS reader', () => {
  it('reads FCS 3.1 float, little-endian, with marker names', () => {
    const bytes = buildFcs({
      keywords: { ...params([['FSC-A'], ['SSC-A'], ['BV421-A', 'CD4']], 32), $TOT: '5', $MODE: 'L', $DATATYPE: 'F', $BYTEORD: '1,2,3,4', $CYT: 'Test cytometer', $FIL: 'tube/1.fcs' },
      data: floatData(EVENTS, true),
    });
    expect(isFcsBytes(bytes)).toBe(true);
    const fcs = parseFcs(bytes);
    expect(fcs.version).toBe('FCS3.1');
    expect(fcs.dataType).toBe('F');
    expect(fcs.totalEvents).toBe(5);
    expect(fcs.parameters.map((p) => p.name)).toEqual(['FSC-A', 'SSC-A', 'BV421-A']);
    expect(fcs.parameters[2]!.label).toBe('CD4');
    expect(fcs.parameters[0]!.range).toBe(262144);
    expect(Array.from(fcs.columns[0]!)).toEqual([1000, 2000, 3000, 4000, 5000]);
    expect(Array.from(fcs.columns[2]!)).toEqual([12.5, -40, 5000, 25000, 100]);
    // A doubled delimiter is the delimiter itself.
    expect(fcs.keywords.$FIL).toBe('tube/1.fcs');
    expect(fcs.warnings).toEqual([]);
  });

  it('reads FCS 3.0 doubles in big-endian order and ignores the ANALYSIS segment', () => {
    const bytes = buildFcs({
      version: 'FCS3.0',
      keywords: { ...params([['FSC-A'], ['SSC-A'], ['PE-A', 'CD8']], 64), $TOT: '5', $MODE: 'L', $DATATYPE: 'D', $BYTEORD: '4,3,2,1' },
      data: floatData(EVENTS, false, true),
      analysis: new TextEncoder().encode('/GATE1/whatever/'),
    });
    const fcs = parseFcs(bytes);
    expect(fcs.littleEndian).toBe(false);
    expect(Array.from(fcs.columns[1]!)).toEqual([500, 800, 1200, 900, 100]);
    expect(Array.from(fcs.columns[2]!)).toEqual([12.5, -40, 5000, 25000, 100]);
  });

  it('takes data offsets from $BEGINDATA / $ENDDATA when the header has zeros (offsets above 99,999,999)', () => {
    const bytes = buildFcs({
      keywords: { ...params([['FSC-A'], ['SSC-A'], ['APC-A']], 32), $TOT: '5', $DATATYPE: 'F', $BYTEORD: '1,2,3,4' },
      data: floatData(EVENTS, true),
      offsetsInTextOnly: true,
    });
    const fcs = parseFcs(bytes);
    expect(Array.from(fcs.columns[0]!)).toEqual([1000, 2000, 3000, 4000, 5000]);
  });

  it('reads 16-bit integers (big-endian), masks bits above the range and converts log amplification', () => {
    const kw: Record<string, string> = {
      $PAR: '2',
      $TOT: '3',
      $DATATYPE: 'I',
      $BYTEORD: '2,1',
      $MODE: 'L',
      $P1N: 'FSC-H',
      $P1B: '16',
      $P1R: '1024',
      $P1E: '0,0',
      $P2N: 'FL1-H',
      $P2B: '16',
      $P2R: '1024',
      $P2E: '4,1',
    };
    const data = new Uint8Array(3 * 2 * 2);
    const dv = new DataView(data.buffer);
    // FSC: 100, 1023, and 1024 + 5 (a flag bit above the 10-bit range → 5). FL1: 0, 256, 1023.
    [[100, 0], [1023, 256], [1029, 1023]].forEach(([a, b], e) => {
      dv.setUint16(e * 4, a!, false);
      dv.setUint16(e * 4 + 2, b!, false);
    });
    const fcs = parseFcs(buildFcs({ version: 'FCS2.0', keywords: kw, data }));
    expect(Array.from(fcs.columns[0]!)).toEqual([100, 1023, 5]);
    const fl1 = Array.from(fcs.columns[1]!);
    expect(fl1[0]).toBeCloseTo(1, 5);
    expect(fl1[1]).toBeCloseTo(10, 4);
    expect(fl1[2]).toBeCloseTo(10 ** (4 * 1023 / 1024), 1);
  });

  it('reads 8- and 32-bit integers, little-endian', () => {
    const kw: Record<string, string> = {
      $PAR: '2',
      $TOT: '2',
      $DATATYPE: 'I',
      $BYTEORD: '1,2,3,4',
      $P1N: 'Time',
      $P1B: '32',
      $P1R: '4294967296',
      $P2N: 'Flag',
      $P2B: '8',
      $P2R: '256',
    };
    const data = new Uint8Array(2 * 5);
    const dv = new DataView(data.buffer);
    dv.setUint32(0, 70000, true);
    dv.setUint8(4, 7);
    dv.setUint32(5, 3_000_000_000, true);
    dv.setUint8(9, 255);
    const fcs = parseFcs(buildFcs({ keywords: kw, data }));
    expect(Array.from(fcs.columns[0]!)).toEqual([70000, 3_000_000_000]);
    expect(Array.from(fcs.columns[1]!)).toEqual([7, 255]);
  });

  it('parses TEXT with any delimiter and doubled delimiters', () => {
    expect(parseFcsText('|$P1N|FSC||A|$tot|12|')).toEqual({ $P1N: 'FSC|A', $TOT: '12' });
  });

  it('refuses files that are not FCS, histograms and ASCII data', () => {
    expect(() => parseFcs(new TextEncoder().encode('hello, this is not a cytometry file at all, sorry about that.'))).toThrow(/not an FCS file/);
    const base = { ...params([['A'], ['B'], ['C']], 32), $TOT: '5', $DATATYPE: 'F' };
    expect(() => parseFcs(buildFcs({ keywords: { ...base, $MODE: 'C' }, data: floatData(EVENTS, true) }))).toThrow(/list-mode/);
    expect(() => parseFcs(buildFcs({ keywords: { ...base, $DATATYPE: 'A' }, data: floatData(EVENTS, true) }))).toThrow(/ASCII/);
  });

  it('warns when the data holds fewer events than $TOT says', () => {
    const fcs = parseFcs(buildFcs({ keywords: { ...params([['A'], ['B'], ['C']], 32), $TOT: '9', $DATATYPE: 'F' }, data: floatData(EVENTS, true) }));
    expect(fcs.totalEvents).toBe(5);
    expect(fcs.warnings.join(' ')).toMatch(/holds 9 events/);
  });

  it('keeps a deterministic random subsample in acquisition order', () => {
    const many = Array.from({ length: 50 }, (_, i) => [i, 2 * i, 3 * i]);
    const bytes = buildFcs({ keywords: { ...params([['FSC-A'], ['SSC-A'], ['PE-A']], 32), $TOT: '50', $DATATYPE: 'F' }, data: floatData(many, true) });
    const a = parseFcs(bytes, { maxEvents: 10 });
    const b = parseFcs(bytes, { maxEvents: 10 });
    expect(a.eventCount).toBe(10);
    expect(a.totalEvents).toBe(50);
    expect(Array.from(a.columns[0]!)).toEqual(Array.from(b.columns[0]!));
    const fsc = Array.from(a.columns[0]!);
    expect([...fsc].sort((x, y) => x - y)).toEqual(fsc);
    expect(new Set(fsc).size).toBe(10);
    // The rows stay together.
    expect(Array.from(a.columns[1]!)).toEqual(fsc.map((v) => 2 * v));

    const { set } = readFcsCytometrySet(bytes, 'sample 1.fcs', { maxEvents: 10 });
    expect(set.name).toBe('sample 1');
    expect(set.eventCount).toBe(50);
    expect(set.keptEvents).toBe(10);
    expect(Array.from(cytometryColumns(set)[0]!)).toEqual(fsc);
  });

  it('becomes a project cytometry set and graph that survive the schema, with gate counts and source data', () => {
    const bytes = buildFcs({
      keywords: { ...params([['FSC-A'], ['SSC-A'], ['BV421-A', 'CD4']], 32), $TOT: '5', $DATATYPE: 'F', $CYT: 'Test cytometer', $SPILLOVER: '1,BV421-A,1' },
      data: floatData(EVENTS, true),
    });
    const set = fcsToCytometrySet(parseFcs(bytes), 'tube.fcs', { id: 'cyto-1' });
    expect(set.channels[2]).toEqual({ name: 'BV421-A', label: 'CD4', range: 262144 });
    expect(set.metadata?.Instrument).toBe('Test cytometer');
    expect(set.metadata?.Compensation).toMatch(/not applied/);
    const plot = createCytometryPlotSpec(set, { id: 'plot-c' });
    expect(plot.cytometry?.x?.channel).toBe('FSC-A');
    expect(plot.cytometry?.y?.channel).toBe('SSC-A');
    plot.cytometry!.gates = [{ id: 'g1', name: 'Cells', kind: 'rectangle', points: [[1500, 0], [4500, 1000]] }];
    expect(cytometryGateStats(set, plot.cytometry).map((s) => [s.count, s.total])).toEqual([[2, 5]]);

    const ws = {
      ...createEmptyWorkspace({ id: 'ws-c', name: 'Flow' }),
      cytometrySets: [set],
      plots: [plot],
      layouts: [
        {
          ...createDefaultLayoutSpec({ id: 'fig-1', name: 'Figure 1', journalPreset: 'double', widthMm: 174, heightMm: 60 }),
          panels: [{ id: 'p1', plotId: 'plot-c', xMm: 4, yMm: 4, widthMm: 55, heightMm: 50 }],
        },
      ],
    };
    const parsed = safeParseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.cytometrySets?.[0]?.data).toBe(set.data);
    expect(parsed.data.plots[0]!.cytometry?.gates?.[0]?.points).toEqual([[1500, 0], [4500, 1000]]);

    const src = buildFigureSourceData(parsed.data, 'fig-1');
    const sheet = src.workbook.sheets[1]!;
    const flat = sheet.rows.map((r) => r.join('|')).join('\n');
    expect(flat).toContain('Flow cytometry density plot');
    expect(flat).toContain('tube.fcs');
    expect(flat).toMatch(/Cells\|Rectangle\|x 1,500 to 4,500; y 0 to 1,000\|2\|5\|40/);
    expect(flat).toContain('Channel summary');
    expect(flat).toMatch(/BV421-A\|CD4\|262144\|5\|-40\|100\|/);
  });
});
