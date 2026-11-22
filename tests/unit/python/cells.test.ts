import { describe, expect, it } from 'vitest';
import { buildOutput, cellAt, collapseCR, findCells, hash, imageExpr, isPython, pngWidth, svgWidth, typstString } from '../../../src/python/cells';

const cell = (code: string, lang = 'python') => `\`\`\`${lang}\n${code}\n\`\`\``;

describe('findCells', () => {
  it('finds python and py cells, not other languages', () => {
    const text = [cell('a = 1'), cell('b = 2', 'py'), cell('fn x() {}', 'rust')].join('\n\n');
    const cells = findCells(text);
    expect(cells.map((c) => [c.lang, c.code])).toEqual([
      ['python', 'a = 1'],
      ['py', 'b = 2'],
    ]);
    expect(cells[0].hash).toBe(hash('a = 1'));
    expect(text.slice(cells[0].from, cells[0].to)).toBe(cell('a = 1'));
  });

  it('ignores unterminated cells', () => {
    expect(findCells('```python\nprint(1)\n')).toEqual([]);
  });

  it('attaches the output region that follows a cell', () => {
    const region = buildOutput(hash('print(1)'), 3, [{ kind: 'text', text: '1\n' }]);
    const text = `${cell('print(1)')}\n${region}\n\nafter`;
    const [c] = findCells(text);
    expect(c.output).not.toBeNull();
    expect(c.output!.hash).toBe(hash('print(1)'));
    expect(c.output!.count).toBe(3);
    expect(text.slice(c.output!.from, c.output!.to)).toBe(region);
  });

  it('spots stale outputs by hash', () => {
    const text = `${cell('print(2)')}\n${buildOutput(hash('print(1)'), 1, [{ kind: 'text', text: '1' }])}`;
    const [c] = findCells(text);
    expect(c.output!.hash).not.toBe(c.hash);
  });

  it('an output without end marker is not an output', () => {
    expect(findCells(`${cell('x')}\n// carbon:output 0123abcd [1]\n#block[]`)[0].output).toBeNull();
  });

  it('cellAt covers code and output', () => {
    const region = buildOutput('0123abcd', 1, [{ kind: 'text', text: 'x' }]);
    const text = `intro\n${cell('x')}\n${region}\nend`;
    const cells = findCells(text);
    expect(cellAt(cells, 0)).toBeUndefined();
    expect(cellAt(cells, text.indexOf('x'))).toBe(cells[0]);
    expect(cellAt(cells, text.indexOf('carbon:end'))).toBe(cells[0]);
    expect(cellAt(cells, text.length)).toBeUndefined();
  });
});

describe('hash', () => {
  it('is 8 hex digits and stable', () => {
    expect(hash('')).toBe('811c9dc5');
    expect(hash('abc')).toMatch(/^[0-9a-f]{8}$/);
    expect(hash('abc')).toBe(hash('abc'));
    expect(hash('abc')).not.toBe(hash('abd'));
  });
});

describe('typstString', () => {
  it.each([
    ['plain', '"plain"'],
    ['say "hi"', '"say \\"hi\\""'],
    ['back\\slash', '"back\\\\slash"'],
    ['a\nb\tc\rd', '"a\\nb\\tc\\rd"'],
    ['bell\u0007', '"bell\\u{7}"'],
    ['#$*_ stay', '"#$*_ stay"'],
  ])('%j', (input, out) => expect(typstString(input)).toBe(out));
});

describe('collapseCR', () => {
  it('keeps the last overwrite of a progress line', () => {
    expect(collapseCR('10%\r50%\r100%\ndone')).toBe('100%\ndone');
  });
  it('treats CRLF as newline and strips ANSI colours', () => {
    expect(collapseCR('a\r\n\x1b[31mred\x1b[0m')).toBe('a\nred');
  });
  it('a trailing CR keeps the text', () => {
    expect(collapseCR('keep\r')).toBe('keep');
  });
});

describe('buildOutput', () => {
  it('returns empty for no visible output', () => {
    expect(buildOutput('0123abcd', 1, [])).toBe('');
    expect(buildOutput('0123abcd', 1, [{ kind: 'text', text: '  \n' }])).toBe('');
  });
  it('builds a region with text, error and image parts', () => {
    expect(
      buildOutput('0123abcd', 7, [
        { kind: 'text', text: 'hello\n' },
        { kind: 'error', text: 'Boom' },
        { kind: 'image', expr: 'image("p.svg")' },
      ]),
    ).toMatchInlineSnapshot(`
      "// carbon:output 0123abcd [7]
      #block(width: 100%, inset: (left: 10pt, y: 4pt), stroke: (left: 1.5pt + luma(55%)), {
        raw("hello", block: true)
        { set text(fill: rgb("#d4553f")); raw("Boom", block: true) }
        image("p.svg")
      })
      // carbon:end"
    `);
  });
  it('truncates huge output', () => {
    const out = buildOutput('0123abcd', 1, [{ kind: 'text', text: 'x\n'.repeat(1000) }]);
    expect(out).toContain('output truncated (1000 lines)');
  });
  it('round-trips through findCells', () => {
    const code = 'print("hi")';
    const text = `${cell(code)}\n${buildOutput(hash(code), 2, [{ kind: 'result', text: '"quoted" \\ ok' }])}`;
    expect(findCells(text)[0].output?.count).toBe(2);
  });
});

describe('image helpers', () => {
  it('svgWidth reads pt and px', () => {
    expect(svgWidth('<svg xmlns="x" width="120pt" height="1">')).toBe(120);
    expect(svgWidth('<svg width="100px">')).toBe(75);
    expect(svgWidth('<svg width="100">')).toBe(75);
    expect(svgWidth('<svg viewBox="0 0 1 1">')).toBeNull();
  });
  it('pngWidth reads the IHDR width', () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47], 0);
    png.set([0, 0, 0x01, 0x00], 16); // 256 px
    expect(pngWidth(png)).toBe(192);
    expect(pngWidth(new Uint8Array(10))).toBeNull();
    expect(pngWidth(new Uint8Array(24))).toBeNull();
  });
  it('imageExpr fits to width', () => {
    expect(imageExpr('"a.png"', null)).toBe('image("a.png", width: 100%)');
    expect(imageExpr('"a.svg"', 90.04, 'svg')).toBe('layout(s => image("a.svg", format: "svg", width: calc.min(s.width, 90pt)))');
  });
  it('isPython', () => {
    expect(['python', 'py', 'Python', 'js'].map(isPython)).toEqual([true, true, false, false]);
  });
});
