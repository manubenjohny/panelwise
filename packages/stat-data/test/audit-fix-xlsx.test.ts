/**
 * Excel reading, two defects:
 * - a formula cell with no stored result (a workbook written by a script, never saved by Excel)
 *   was read as blank without a word;
 * - a workbook whose inner files are named in another letter case (`xl/SharedStrings.xml`)
 *   lost every text cell.
 */
import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  formulasWithoutResultNote,
  importXlsxToWorkspace,
  readXlsxSheetNames,
  readXlsxWorkbook,
  writeXlsxWorkbook,
  type XlsxSheet,
} from '../src/codecs/xlsx.js';
import {
  createDefaultExcelRecipe,
  extractSheetWithRecipe,
  runExcelImportRecipe,
  type ExcelImportRecipe,
} from '../src/codecs/excelRecipe.js';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** A one-sheet workbook whose sheet holds exactly the given `<row>` elements. */
function workbookOf(rowsXml: string, sheetName = 'Assay'): Uint8Array {
  return zipSync({
    '[Content_Types].xml': strToU8(
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    'xl/workbook.xml': strToU8(
      `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(`${XML}<worksheet xmlns="${MAIN}"><sheetData>${rowsXml}</sheetData></worksheet>`),
  });
}

const text = (ref: string, value: string) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
const num = (ref: string, value: number) => `<c r="${ref}"><v>${value}</v></c>`;
const row = (n: number, ...cells: string[]) => `<row r="${n}">${cells.join('')}</row>`;
const TITLES = row(1, text('A1', 'Dose'), text('B1', 'Response'));

const ADVICE = 'Open the workbook in Excel, save it, and import again.';
const auto = createDefaultExcelRecipe('');
const pick = (...columns: string[]): ExcelImportRecipe => ({
  ...auto,
  fields: columns.map((c, i) => ({ id: `f${i}`, role: 'y' as const, findBy: 'position' as const, match: 'is' as const, text: c })),
});

describe('Excel formula cells with no stored result', () => {
  // B3 has a formula and no <v>; B4 has a formula and an empty <v> (as openpyxl writes it).
  const scripted = workbookOf(
    TITLES +
      row(2, num('A2', 1), num('B2', 10)) +
      row(3, num('A3', 2), '<c r="B3"><f>A3*10</f></c>') +
      row(4, num('A4', 3), '<c r="B4"><f>A4*10</f><v></v></c>') +
      row(5, num('A5', 4), num('B5', 40)),
  );
  const NOTE = `2 formula cells in "Assay" have no stored result and were read as blank (B3, B4). ${ADVICE}`;

  it('are counted and located by the reader, and still read as blank', () => {
    const sheet = readXlsxWorkbook(scripted).sheets[0]!;
    expect(sheet.rows.map((r) => r[1])).toEqual(['Response', 10, null, null, 40]);
    expect(sheet.formulasWithoutResult).toEqual({
      count: 2,
      cells: [
        { row: 2, col: 1 },
        { row: 3, col: 1 },
      ],
    });
  });

  it('give a warning that names the cells, the sheet and what to do', () => {
    const sheet = readXlsxWorkbook(scripted).sheets[0]!;
    const extraction = extractSheetWithRecipe(sheet, auto);
    expect(extraction.ok).toBe(true);
    expect(extraction.warnings).toEqual([NOTE]);
    expect(extraction.formulaWarning).toBe(NOTE);

    // The same sentence reaches the notes of the whole import, once, without a second sheet name.
    const result = runExcelImportRecipe(readXlsxWorkbook(scripted), auto, { idPrefix: 't' });
    expect(result.tables).toHaveLength(1);
    expect(result.warnings.filter((w) => w.includes('formula cell'))).toEqual([NOTE]);
  });

  it('say "1 formula cell ... has" for a single cell', () => {
    const one = workbookOf(TITLES + row(2, num('A2', 1), num('B2', 10)) + row(3, num('A3', 2), '<c r="B3"><f>A3*10</f></c>'));
    const extraction = extractSheetWithRecipe(readXlsxWorkbook(one).sheets[0]!, auto);
    expect(extraction.warnings).toEqual([`1 formula cell in "Assay" has no stored result and was read as blank (B3). ${ADVICE}`]);
  });

  it('warn only when the formula cells are in the columns the recipe reads', () => {
    // The formula is in column C; the rules read A and B, or A and C.
    const wb = readXlsxWorkbook(
      workbookOf(
        row(1, text('A1', 'Dose'), text('B1', 'Response'), text('C1', 'Total')) +
          row(2, num('A2', 1), num('B2', 10), '<c r="C2"><f>A2+B2</f></c>') +
          row(3, num('A3', 2), num('B3', 20), num('C3', 22)),
      ),
    );
    expect(extractSheetWithRecipe(wb.sheets[0]!, pick('A', 'B')).warnings).toEqual([]);
    expect(extractSheetWithRecipe(wb.sheets[0]!, pick('A', 'C')).warnings).toEqual([
      `1 formula cell in "Assay" has no stored result and was read as blank (C2). ${ADVICE}`,
    ]);
  });

  it('explain a sheet that holds no data because all of it is formulas', () => {
    const allFormulas = workbookOf(
      row(1, text('A1', 'Total')) + row(2, '<c r="A2"><f>SUM(1,2)</f></c>') + row(3, '<c r="A3"><f>SUM(3,4)</f></c>'),
      'Sums',
    );
    const result = runExcelImportRecipe(readXlsxWorkbook(allFormulas), auto, { idPrefix: 't' });
    expect(result.tables).toHaveLength(0);
    expect(result.sheets[0]!.ok).toBe(false);
    const note = `2 formula cells in "Sums" have no stored result and were read as blank (A2, A3). ${ADVICE}`;
    expect(result.sheets[0]!.warnings).toContain(note);
    expect(result.warnings).toEqual(['Sums: skipped, no data found', note]);
  });

  it('are reported by the plain workbook import in its change log', () => {
    const ws = importXlsxToWorkspace(scripted, { now: '2026-01-05T10:00:00.000Z' });
    const entry = ws.provenance.find((p) => p.action === 'import_xlsx')!;
    expect(entry.summary).toBe(`Imported 1 sheet(s) from OOXML .xlsx (strings preserved verbatim). ${NOTE}`);
    expect(entry.details).toEqual({ warnings: [NOTE] });
  });

  it('name the first cells only, and count cells past the listed ones', () => {
    const many = workbookOf(
      TITLES + Array.from({ length: 8 }, (_, i) => row(i + 2, num(`A${i + 2}`, i), `<c r="B${i + 2}"><f>A${i + 2}*2</f></c>`)).join(''),
    );
    const sheet = readXlsxWorkbook(many).sheets[0]!;
    expect(formulasWithoutResultNote(sheet)).toBe(
      `8 formula cells in "Assay" have no stored result and were read as blank (B2, B3, B4, B5, B6, …). ${ADVICE}`,
    );
    // A sheet with more such cells than are listed: the rest count wherever they are.
    const capped: XlsxSheet = { name: 'Big', rows: [], formulasWithoutResult: { count: 12, cells: [{ row: 0, col: 0 }, { row: 1, col: 0 }] } };
    expect(formulasWithoutResultNote(capped, () => false)).toBe(
      `10 formula cells in "Big" have no stored result and were read as blank. ${ADVICE}`,
    );
    expect(formulasWithoutResultNote({ name: 'Plain', rows: [] })).toBeNull();
  });
});

describe('Excel cells that must not give the formula warning', () => {
  it('a formula with a stored result imports its number, with no warning', () => {
    const wb = readXlsxWorkbook(
      workbookOf(
        TITLES +
          row(2, num('A2', 1), '<c r="B2"><f>A2*10</f><v>10</v></c>') +
          // A shared formula (self-closing <f/>) with its result, and a zero result.
          row(3, num('A3', 2), '<c r="B3"><f t="shared" si="0"/><v>20</v></c>') +
          row(4, num('A4', 3), '<c r="B4"><f>A4*0</f><v>0</v></c>'),
      ),
    );
    const sheet = wb.sheets[0]!;
    expect(sheet.rows.map((r) => r[1])).toEqual(['Response', 10, 20, 0]);
    expect(sheet.formulasWithoutResult).toBeUndefined();
    const result = runExcelImportRecipe(wb, auto, { idPrefix: 't' });
    expect(result.warnings).toEqual([]);
    expect(result.sheets[0]!.formulaWarning).toBeUndefined();
    const ws = importXlsxToWorkspace(
      workbookOf(TITLES + row(2, num('A2', 1), '<c r="B2"><f>A2*10</f><v>10</v></c>')),
      { now: '2026-01-05T10:00:00.000Z' },
    );
    const entry = ws.provenance.find((p) => p.action === 'import_xlsx')!;
    expect(entry.summary).toBe('Imported 1 sheet(s) from OOXML .xlsx (strings preserved verbatim)');
    expect(entry.details).toBeUndefined();
  });

  it('a text formula whose stored result is the empty text is a result, not a missing one', () => {
    const wb = readXlsxWorkbook(
      workbookOf(TITLES + row(2, num('A2', 1), num('B2', 10)) + row(3, num('A3', 2), '<c r="B3" t="str"><f>IF(A3&gt;5,"high","")</f><v></v></c>')),
    );
    expect(wb.sheets[0]!.formulasWithoutResult).toBeUndefined();
    expect(extractSheetWithRecipe(wb.sheets[0]!, auto).warnings).toEqual([]);
  });

  it('an empty cell gives no warning', () => {
    const wb = readXlsxWorkbook(
      workbookOf(TITLES + row(2, num('A2', 1), num('B2', 10)) + row(3, num('A3', 2), '<c r="B3"/>') + row(4, num('A4', 3), '<c r="B4"></c>')),
    );
    expect(wb.sheets[0]!.rows.map((r) => r[1])).toEqual(['Response', 10, null, null]);
    expect(wb.sheets[0]!.formulasWithoutResult).toBeUndefined();
    expect(extractSheetWithRecipe(wb.sheets[0]!, auto).warnings).toEqual([]);
  });

  it('an Excel error cell still gives the warning it gave before', () => {
    const wb = readXlsxWorkbook(
      workbookOf(
        TITLES +
          row(2, num('A2', 1), num('B2', 10)) +
          row(3, num('A3', 2), '<c r="B3" t="e"><f>A3/0</f><v>#DIV/0!</v></c>') +
          row(4, num('A4', 3), num('B4', 30)),
      ),
    );
    expect(wb.sheets[0]!.rows[2]).toEqual([2, '#DIV/0!']);
    expect(wb.sheets[0]!.formulasWithoutResult).toBeUndefined();
    expect(extractSheetWithRecipe(wb.sheets[0]!, auto).warnings).toEqual(['1 text cell in "Response" read as blank']);
  });
});

describe('Excel workbooks whose inner files are named in another letter case', () => {
  const rows = [
    ['Gene', 'Count'],
    ['SEPT7', 5],
    ['MARCH1', 7],
  ];
  const standard = writeXlsxWorkbook({ sheets: [{ name: 'Genes', rows }] });

  /** The same workbook with some inner files renamed, and optionally one of them rewritten. */
  function renamed(names: Record<string, string>, rewrite: Record<string, (xml: string) => string> = {}): Uint8Array {
    const out: Record<string, Uint8Array> = {};
    for (const [name, bytes] of Object.entries(unzipSync(standard))) {
      const edit = rewrite[name];
      out[names[name] ?? name] = edit ? strToU8(edit(strFromU8(bytes))) : bytes;
    }
    return zipSync(out);
  }

  it('reads text cells when the shared strings are in xl/SharedStrings.xml', () => {
    const wb = readXlsxWorkbook(renamed({ 'xl/sharedStrings.xml': 'xl/SharedStrings.xml' }));
    expect(wb.sheets).toEqual([{ name: 'Genes', rows }]);
  });

  it('reads a workbook whose every inner file differs in case from its relationships', () => {
    const bytes = renamed({
      'xl/workbook.xml': 'xl/Workbook.xml',
      'xl/_rels/workbook.xml.rels': 'xl/_rels/Workbook.xml.rels',
      'xl/worksheets/sheet1.xml': 'xl/Worksheets/Sheet1.xml',
      'xl/sharedStrings.xml': 'XL/SHAREDSTRINGS.XML',
    });
    expect(readXlsxSheetNames(bytes)).toEqual(['Genes']);
    expect(readXlsxWorkbook(bytes).sheets).toEqual([{ name: 'Genes', rows }]);
  });

  it('uses the shared-strings file the workbook relationships name', () => {
    const bytes = renamed(
      { 'xl/sharedStrings.xml': 'xl/text/table.xml' },
      { 'xl/_rels/workbook.xml.rels': (xml) => xml.replace('Target="sharedStrings.xml"', 'Target="text/table.xml"') },
    );
    expect(Object.keys(unzipSync(bytes))).not.toContain('xl/sharedStrings.xml');
    expect(readXlsxWorkbook(bytes).sheets).toEqual([{ name: 'Genes', rows }]);
  });

  it('still reads a standard workbook', () => {
    expect(readXlsxWorkbook(standard).sheets).toEqual([{ name: 'Genes', rows }]);
  });
});
