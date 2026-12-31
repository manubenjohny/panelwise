import { describe, expect, it } from 'vitest';
import {
  deleteTextCharacter,
  createEmptySceneDocument,
  estimateTextWidthMm,
  getOrCreateLayer,
  isFormattedText,
  insertTextScript,
  plainText,
  plainTextDeep,
  renderSceneToSvg,
  sliceText,
  textRuns,
  toggleTextBold,
  toggleTextItalic,
  toggleTextScript,
  toggleTextUnderline,
  visibleTextLength,
  wrapTextToWidthMm,
} from '../src/index.js';

const shown = (t: string) => textRuns(t).map((r) => (r.script ? `${r.script}:${r.text}` : r.text));

describe('italic letters in labels', () => {
  const runs = (t: string) => textRuns(t).map((r) => [r.script, r.italic && 'italic', r.text].filter(Boolean).join(' '));

  it('sets the selected letters, and only letters, in italics and back', () => {
    const on = toggleTextItalic('K_{a,EFF} (M)', 0, 1);
    expect(on).toEqual({ text: '𝘒_{a,EFF} (M)', selectionStart: 0, selectionEnd: 2 });
    expect(runs(on.text)).toEqual(['italic K', 'sub a,EFF', ' (M)']);
    expect(toggleTextItalic(on.text, 0, 2).text).toBe('K_{a,EFF} (M)');
    const mixed = toggleTextItalic('αh 5', 0, 4);
    expect(mixed.text).toBe('𝛼𝘩 5');
    expect([mixed.selectionStart, mixed.selectionEnd]).toEqual([0, 6]);
    expect(toggleTextItalic('50 %', 0, 4).text).toBe('50 %');
  });

  it('goes together with small letters', () => {
    const i = toggleTextItalic('x₁ᵢ', 1, 3);
    expect(i.text).toBe('x_{1𝘪}');
    expect(runs(i.text)).toEqual(['x', 'sub 1', 'sub italic i']);
    expect(toggleTextItalic(i.text, i.selectionStart, i.selectionEnd).text).toBe('x₁ᵢ');
    expect(toggleTextScript('𝘒𝘥', 2, 4, 'sub').text).toBe('𝘒_{𝘥}');
    expect(runs('2^{𝘯-1}')).toEqual(['2', 'sup italic n', 'sup −1']);
  });

  it('types and deletes them one letter at a time', () => {
    const typed = insertTextScript('E', 1, 1, 'k5', undefined, true);
    expect(typed).toEqual({ text: 'E𝘬5', selectionStart: 4, selectionEnd: 4 });
    expect(deleteTextCharacter('E𝘬_{𝘥}', 7, -1)!.text).toBe('E𝘬');
    expect(sliceText('𝘒𝘥 of', 1)).toBe('𝘒');
  });

  it('reads the italics of Word and LaTeX, and writes plain letters where only those fit', () => {
    expect(runs('𝐾ℎ𝜇')).toEqual(['italic Khμ']);
    expect(plainText('𝘒_{a,EFF} 𝘌_{𝘪}')).toBe('Ka,EFF Eᵢ');
    expect(isFormattedText('𝘒')).toBe(true);
    expect(estimateTextWidthMm('𝘒𝘥', 8)).toBeCloseTo(estimateTextWidthMm('Kd', 8));
  });

  it('are drawn as italics of the label’s own font', () => {
    const doc = createEmptySceneDocument(40, 10);
    getOrCreateLayer(doc, 'axes').nodes.push({ kind: 'text', x: 1, y: 5, text: '𝘒_{a}', fontSizePt: 8 });
    expect(renderSceneToSvg(doc)).toMatch(/><tspan font-style="italic">K<\/tspan><tspan font-size="[\d.]+" dy="[\d.]+">a<\/tspan></);
  });
});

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
    expect(isFormattedText('k_on ^ {x}')).toBe(false);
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

/** The Unicode bold letters and digits a text box shows: what is written for bold. */
const bold = (t: string): string =>
  [...t]
    .map((ch) =>
      /[A-Z]/.test(ch) ? String.fromCodePoint(0x1d5d4 + ch.charCodeAt(0) - 65)
        : /[a-z]/.test(ch) ? String.fromCodePoint(0x1d5ee + ch.charCodeAt(0) - 97)
        : /\d/.test(ch) ? String.fromCodePoint(0x1d7ec + Number(ch))
        : ch,
    )
    .join('');
/** Underlined: every character followed by the combining low line. */
const under = (t: string): string => [...t].map((ch) => `${ch}\u0332`).join('');

describe('bold and underlined characters in labels', () => {
  const runs = (t: string) =>
    textRuns(t).map((r) => [r.script, r.bold && 'bold', r.italic && 'italic', r.underline && 'underline', r.text].filter(Boolean).join(' '));

  it('sets the selected letters and digits bold, and back; brackets and signs follow the letters around them', () => {
    const on = toggleTextBold('Current (pA/pF) 5', 0, 17);
    expect(on.text).toBe(bold('Current (pA/pF) 5'));
    expect(runs(on.text)).toEqual(['bold Current (pA/pF) 5']);
    expect(toggleTextBold(on.text, 0, on.text.length).text).toBe('Current (pA/pF) 5');
    const word = toggleTextBold('Peak current', 0, 4);
    expect(runs(word.text)).toEqual(['bold Peak', ' current']);
    expect([word.selectionStart, word.selectionEnd]).toEqual([0, 8]);
    // A space or sign between a bold and a regular word stays regular; nothing with a bold form, nothing changes.
    expect(runs(`${bold('a')}-b`)).toEqual(['bold a', '-b']);
    expect(toggleTextBold('( % )', 0, 5).text).toBe('( % )');
  });

  it('goes together with italic and with small letters', () => {
    const both = toggleTextItalic(bold('Kd'), 0, 2);
    expect(both.text).toBe(String.fromCodePoint(0x1d63c + 10) + bold('d'));
    expect(runs(both.text)).toEqual(['bold italic K', 'bold d']);
    expect(toggleTextBold(both.text, 0, both.text.length).text).toBe('𝘒d');
    const small = toggleTextBold('IC₅₀', 0, 4);
    expect(small.text).toBe(`${bold('IC')}_{${bold('50')}}`);
    expect(runs(small.text)).toEqual(['bold IC', 'sub bold 50']);
    expect(toggleTextBold(small.text, 0, small.text.length).text).toBe('IC₅₀');
    const ion = toggleTextBold('Ca²⁺', 0, 4);
    expect(ion.text).toBe(`${bold('Ca')}^{${bold('2')}+}`);
    expect(runs(ion.text)).toEqual(['bold Ca', 'sup bold 2+']);
    // Small digits typed as such have no bold form: they stay as they are next to bold letters.
    expect(runs(`${bold('Ca')}²⁺`)).toEqual(['bold Ca', 'sup 2+']);
    expect(runs(toggleTextBold('αβ', 0, 1).text)).toEqual(['bold α', 'β']);
  });

  it('underlines the selected characters, spaces and signs too, and back', () => {
    const on = toggleTextUnderline('Dose (nM)', 0, 4);
    expect(on.text).toBe(`${under('Dose')} (nM)`);
    expect(runs(on.text)).toEqual(['underline Dose', ' (nM)']);
    expect([on.selectionStart, on.selectionEnd]).toEqual([0, 8]);
    expect(toggleTextUnderline(on.text, 0, 8).text).toBe('Dose (nM)');
    // Part of it underlined already: the rest joins.
    expect(toggleTextUnderline(on.text, 0, on.text.length).text).toBe(under('Dose (nM)'));
    expect(runs(toggleTextUnderline('x₁', 0, 2).text)).toEqual(['underline x', 'sub underline 1']);
    expect(runs(toggleTextUnderline(bold('Kd'), 0, 4).text)).toEqual(['bold underline Kd']);
    expect(runs(toggleTextUnderline('Ca_{V}1.2', 0, 9).text)).toEqual(['underline Ca', 'sub underline V', 'underline 1.2']);
  });

  it('types and deletes them one character at a time', () => {
    expect(insertTextScript('E', 1, 1, 'k5', undefined, false, true).text).toBe(`E${bold('k5')}`);
    const typed = insertTextScript('E', 1, 1, 'k ', undefined, false, false, true);
    expect(typed).toEqual({ text: `E${under('k ')}`, selectionStart: 5, selectionEnd: 5 });
    expect(deleteTextCharacter(`${under('ab')}c`, 4, -1)!.text).toBe(`${under('a')}c`);
    expect(sliceText(`${under('ab')}c`, 1)).toBe(under('a'));
    expect(visibleTextLength(`${under('ab')}${bold('c')}`)).toBe(3);
    // Pasted text keeps its lines; a line with nothing to stand under is dropped.
    expect(insertTextScript('x', 1, 1, under('ab')).text).toBe(`x${under('ab')}`);
    expect(runs(`\u0332${bold('mV')}`)).toEqual(['bold mV']);
  });

  it('reads the bold of Word and LaTeX, and writes plain characters where only those fit', () => {
    expect(runs('𝐊𝟏 𝑲')).toEqual(['bold K1 ', 'bold italic K']);
    expect(plainText(`${bold('Peak 5')} ${under('nM')} 𝘒_{d}`)).toBe('Peak 5 nM Kd');
    expect(plainTextDeep({ name: bold('WT'), n: [1, 2] })).toEqual({ name: 'WT', n: [1, 2] });
    expect(isFormattedText(bold('a'))).toBe(true);
    expect(isFormattedText(under('a'))).toBe(true);
    expect(estimateTextWidthMm(bold('Kd'), 8)).toBeCloseTo(estimateTextWidthMm('Kd', 8, true));
    expect(estimateTextWidthMm(under('Kd'), 8)).toBeCloseTo(estimateTextWidthMm('Kd', 8));
    // A long label breaks at its spaces, underlined ones too, and no line begins with a stray underline.
    const lines = wrapTextToWidthMm(under('one two three four five six'), 8, 14, { maxLines: 6 });
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.flatMap((l) => runs(l))).toEqual(lines.map((l) => `underline ${plainText(l)}`));
  });

  it('are drawn as the bold of the label’s own font and with a line under them', () => {
    const doc = createEmptySceneDocument(40, 10);
    const layer = getOrCreateLayer(doc, 'axes');
    layer.nodes.push({ kind: 'text', x: 1, y: 3, text: `${bold('Peak')} ${under('nM')}`, fontSizePt: 8 });
    layer.nodes.push({ kind: 'text', x: 1, y: 7, text: 'Whole', fontSizePt: 8, underline: true });
    const svg = renderSceneToSvg(doc);
    expect(svg).toContain('><tspan font-weight="bold">Peak</tspan> <tspan text-decoration="underline">nM</tspan></text>');
    expect(svg).toMatch(/<text [^>]*text-decoration="underline"[^>]*>Whole<\/text>/);
  });
});
