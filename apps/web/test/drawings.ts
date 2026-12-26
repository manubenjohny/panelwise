/**
 * Made-up copied drawings for tests: a 60 × 45 mm page with a 40 × 30 mm axes box in a colour
 * of its own, in the forms drawing programs put on the clipboard.
 */

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** As Illustrator and Prism copy it. */
export function plotPdf(color: string): Uint8Array {
  const pt = (mm: number) => ((mm / 25.4) * 72).toFixed(3);
  const content = `${channels(color).map((v) => (v / 255).toFixed(4)).join(' ')} RG 0.5 w ${pt(10)} ${pt(10)} ${pt(40)} ${pt(30)} re S`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pt(60)} ${pt(45)}] /Contents 4 0 R /Resources << >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.5\n';
  const at = objects.map((body, i) => {
    const start = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return start;
  });
  const xref = pdf.length;
  pdf += `xref\n0 5\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/** As Canvas X copies it: a Windows metafile. `picture`: only a screenshot inside. */
export function plotEmf(color: string, picture = false): Uint8Array {
  const [r, g, b] = channels(color);
  const record = (type: number, ...v: number[]) => [type, v.length * 4 + 8, ...v];
  const drawing = picture
    ? [record(81, 0, 0, 0, 0, 100, 50, 0, 0, 1, 1, 80, 40, 120, 4, 0, 0x00cc0020, 400, 300, 40, 1, 1, 1 | (24 << 16), 0, 4, 0, 0, 0, 0, b | (g << 8) | (r << 16))]
    : [
        record(95, 1, 0, 0, 0, 0, 0x12200, 2, 0, r | (g << 8) | (b << 16), 0, 0), // wide pen
        record(37, 1),
        record(37, 0x80000005), // no fill
        record(43, 100, 50, 500, 350), // rectangle, 0.1 mm units
      ];
  const body = [...drawing, record(14, 0, 16, 20)].flat();
  const header = record(1, 0, 0, 600, 450, 0, 0, 6000, 4500, 0x464d4520, 0x10000, 108 + body.length * 4, drawing.length + 2, 2, 0, 0, 0, 1000, 1000, 100, 100, 0, 0, 0, 100_000, 100_000);
  return new Uint8Array(new Uint32Array([...header, ...body]).buffer);
}
