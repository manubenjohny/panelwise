import { describe, expect, it } from 'vitest';
import {
  deleteTextCharacter,
  createEmptySceneDocument,
  estimateTextWidthMm,
  getOrCreateLayer,
  hasTextScripts,
  insertTextScript,
  plainText,
  plainTextDeep,
  renderSceneToSvg,
  sliceText,
  textRuns,
  toggleTextScript,
  wrapTextToWidthMm,
} from '../src/index.js';

const shown = (t: string) => textRuns(t).map((r) => (r.script ? `${r.script}:${r.text}` : r.text));

describe('subscripts and superscripts in labels', () => {
  it('reads Unicode small characters and the _{…} notation', () => {
    expect(shown('IC₅₀ (nM)')).toEqual(['IC', 'sub:50', ' (nM)']);
    expect(shown('[Ca²⁺]ᵢ')).toEqual(['[Ca', 'sup:2+', ']', 'sub:i']);
    expect(shown('Ca_{V}1.2')).toEqual(['Ca', 'sub:V', '1.2']);
    expect(shown('Vₘₐₓ')).toEqual(['V', 'sub:max']);
    expect(shown('10⁻⁶ M, SO₄²⁻')).toEqual(['10', 'sup:−6', ' M, SO', 'sub:4', 'sup:2−']);
    expect(shown('x_{half-max}')).toEqual(['x', 'sub:half-max']);
  });

  it('leaves ordinary underscores, carets and braces alone', () => {
    for (const t of ['k_on', 'x^2', 'data_1_final', '{a}', '_{', 'a_{b', 'a}b_', 'α β Δ']) {
      expect(textRuns(t)).toEqual([{ text: t }]);
      expect(plainText(t)).toBe(t);
    }
    expect(textRuns('')).toEqual([]);
    expect(hasTextScripts('k_on ^ {x}')).toBe(false);
  });

  it('makes a selection small and puts it back', () => {
    const on = toggleTextScript('IC50 (nM)', 2, 4, 'sub');
    expect(on).toEqual({ text: 'IC₅₀ (nM)', selectionStart: 2, selectionEnd: 4 });
    expect(toggleTextScript(on.text, on.selectionStart, on.selectionEnd, 'sub').text).toBe('IC50 (nM)');
    expect(toggleTextScript(on.text, 2, 4, 'sup').text).toBe('IC⁵⁰ (nM)');

    // No small capital V or small d exist, so these need the notation.
    const v = toggleTextScript('CaV1.2', 2, 3, 'sub');
    expect(v.text).toBe('Ca_{V}1.2');
    expect(toggleTextScript(v.text, v.selectionStart, v.selectionEnd, 'sub').text).toBe('CaV1.2');
    expect(toggleTextScript('Kd', 1, 2, 'sub').text).toBe('K_{d}');
    // Next to an existing small run the two become one.
    expect(toggleTextScript('Ka₁d', 3, 4, 'sub').text).toBe('Ka_{1d}');
    expect(toggleTextScript('abc', 1, 1, 'sub').text).toBe('abc');
  });

  it('types small characters one at a time, and carries on after them on the line', () => {
    let e = { text: 'Ca', selectionStart: 2, selectionEnd: 2 };
    for (const ch of 'Vx') e = insertTextScript(e.text, e.selectionStart, e.selectionEnd, ch, 'sub');
    expect(e.text).toBe('Ca_{Vx}');
    expect(e.selectionStart).toBe(e.text.length);
    e = insertTextScript(e.text, e.selectionStart, e.selectionEnd, '1');
    expect(shown(e.text)).toEqual(['Ca', 'sub:Vx', '1']);
    expect(insertTextScript('F/F', 3, 3, '0', 'sub').text).toBe('F/F₀');
    expect(insertTextScript('F/F0', 0, 0, 'Δ').text).toBe('ΔF/F0');
  });

  it('shortens, wraps and measures labels by what is drawn', () => {
    expect(sliceText('Ca_{V}1.2', 3)).toBe('Ca_{V}');
    expect(sliceText('IC₅₀ x', 3)).toBe('IC₅');
    expect(estimateTextWidthMm('Ca_{V}1.2', 8)).toBeLessThan(estimateTextWidthMm('CaV1.2', 8));
    expect(estimateTextWidthMm('IC₅₀', 8)).toBeLessThan(estimateTextWidthMm('IC50', 8));
    const lines = wrapTextToWidthMm('Response at x_{half max of a} in all of the cells', 8, 26, { maxLines: 6 });
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.filter((l) => l.includes('_{half max of a}'))).toHaveLength(1);
    for (const l of wrapTextToWidthMm('Peak_{long subscript here} and more words', 8, 12, { maxLines: 1 })) {
      expect(l.split('{').length).toBe(l.split('}').length);
    }
  });

  it('gives lists, results and scripts a plain version', () => {
    expect(plainText('Ca_{V}1.2 K_{50} IC₅₀ x^{2}')).toBe('CaV1.2 K₅₀ IC₅₀ x²');
    expect(plainText('2^{-ΔΔCt}')).toBe('2^-ΔΔCt');
    expect(shown('2^{-ΔΔCt}')).toEqual(['2', 'sup:−ΔΔCt']);
    const table = { name: 'Ca_{V}', values: [1, null, 2], groups: [{ name: 'K_{d}' }, { name: 'ok' }], bytes: new Uint8Array(3) };
    const plain = plainTextDeep(table);
    expect(plain).toEqual({ ...table, name: 'CaV', groups: [{ name: 'Kd' }, { name: 'ok' }] });
    expect(plain.values).toBe(table.values);
    expect(plain.groups[1]).toBe(table.groups[1]);
    const same = { a: 'IC₅₀', b: ['k_on'] };
    expect(plainTextDeep(same)).toBe(same);
  });

  it('deletes one visible character at a time, never half of a pair of braces', () => {
    expect(deleteTextCharacter('Ca_{V}1.2', 6, -1)).toEqual({ text: 'Ca1.2', selectionStart: 2, selectionEnd: 2 });
    expect(deleteTextCharacter('Ca_{V}1.2', 2, 1)?.text).toBe('Ca1.2');
    expect(deleteTextCharacter('K_{dR}', 6, -1)).toEqual({ text: 'K_{d}', selectionStart: 5, selectionEnd: 5 });
    expect(deleteTextCharacter('K_{d}', 0, -1)).toBeNull();
    expect(deleteTextCharacter('K_{d}', 5, 1)).toBeNull();
  });

  it('draws them on screen and in SVG as one line of real text', () => {
    const doc = createEmptySceneDocument(50, 20);
    getOrCreateLayer(doc, 'axes').nodes.push(
      { kind: 'text', x: 10, y: 5, text: 'IC₅₀ <nM>', fontSizePt: 8, textAnchor: 'middle', dominantBaseline: 'central', rotateDeg: -90 },
      { kind: 'text', x: 10, y: 5, text: 'plain', fontSizePt: 8, dominantBaseline: 'central' },
    );
    const svg = renderSceneToSvg(doc);
    const [rich, plain] = svg.match(/<text[^]*?<\/text>/g)!;
    expect(rich.replace(/<[^>]+>/g, '')).toBe('IC50 &lt;nM&gt;');
    expect(rich).toMatch(/IC<tspan font-size="1\.976" dy="0\.452">50<\/tspan><tspan dy="-0\.452"> &lt;nM&gt;<\/tspan>/);
    expect(rich).toContain('rotate(-90 10 5)');
    expect(rich).not.toContain('dominant-baseline');
    expect(plain).toContain('dominant-baseline="central"');
    expect(plain).not.toContain('tspan');
  });
});
