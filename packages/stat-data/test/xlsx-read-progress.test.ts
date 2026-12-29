import { describe, expect, it } from 'vitest';
import { readXlsxWorkbook, writeXlsxWorkbook, type XlsxCellValue, type XlsxReadProgress } from '../src/index.js';

function plate(rows: number, offset = 0): XlsxCellValue[][] {
  const out: XlsxCellValue[][] = [['Dose', 'Response', 'Note']];
  for (let i = 0; i < rows; i++) out.push([i + offset, (i * 7) % 101, i % 50 === 0 ? 'checked' : null]);
  return out;
}

describe('reading a workbook with progress', () => {
  const bytes = writeXlsxWorkbook({
    sheets: [
      { name: 'Plate 1', rows: plate(9000) },
      { name: 'Plate 2', rows: plate(30, 100) },
      { name: 'Plate 3', rows: plate(13000, 200) },
    ],
  });

  it('reads the same workbook with and without it', () => {
    const seen: XlsxReadProgress[] = [];
    const withProgress = readXlsxWorkbook(bytes, { onProgress: (p) => seen.push(p) });
    expect(withProgress).toEqual(readXlsxWorkbook(bytes));
    expect(seen.length).toBeGreaterThan(0);
  });

  it('says the file is unpacked, then how far each sheet has got, never going back', () => {
    const seen: XlsxReadProgress[] = [];
    readXlsxWorkbook(bytes, { onProgress: (p) => seen.push({ ...p }) });

    expect(seen[0]).toEqual({ stage: 'unpacked', sheetCount: 3, fraction: 0 });
    const sheets = seen.slice(1);
    expect(sheets.every((p) => p.stage === 'sheet' && p.sheetCount === 3)).toBe(true);
    expect([...new Set(sheets.map((p) => `${p.sheetIndex}:${p.sheetName}`))]).toEqual(['0:Plate 1', '1:Plate 2', '2:Plate 3']);

    const fractions = seen.map((p) => p.fraction);
    for (let i = 1; i < fractions.length; i++) expect(fractions[i]).toBeGreaterThanOrEqual(fractions[i - 1]);
    expect(Math.min(...fractions)).toBe(0);
    expect(fractions[fractions.length - 1]).toBe(1);

    // A sheet of thousands of rows reports along the way, not only at its start and end.
    const inFirst = sheets.filter((p) => p.sheetIndex === 0).map((p) => p.fraction);
    expect(inFirst.length).toBeGreaterThanOrEqual(4);
    const inLast = sheets.filter((p) => p.sheetIndex === 2).map((p) => p.fraction);
    expect(inLast.filter((f) => f > inLast[0] && f < 1).length).toBeGreaterThanOrEqual(2);
  });

  it('counts only the sheets that are read', () => {
    const seen: XlsxReadProgress[] = [];
    const wb = readXlsxWorkbook(bytes, { sheetFilter: (name) => name !== 'Plate 1', onProgress: (p) => seen.push({ ...p }) });
    expect(wb.sheets.map((s) => s.name)).toEqual(['Plate 2', 'Plate 3']);
    expect(seen[0]).toEqual({ stage: 'unpacked', sheetCount: 2, fraction: 0 });
    expect([...new Set(seen.slice(1).map((p) => `${p.sheetIndex}:${p.sheetName}`))]).toEqual(['0:Plate 2', '1:Plate 3']);
    expect(seen[seen.length - 1].fraction).toBe(1);
  });

  it('stops the read when the callback throws', () => {
    let calls = 0;
    expect(() =>
      readXlsxWorkbook(bytes, {
        onProgress: () => {
          if (++calls === 3) throw new Error('stopped');
        },
      }),
    ).toThrow('stopped');
    expect(calls).toBe(3);
  });
});
