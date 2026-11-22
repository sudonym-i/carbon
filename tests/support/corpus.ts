/** Synthetic Typst notes of a given size, for benchmarks and perf tests. */
const block = (i: number) => `= Section ${i}

Some *strong* and _emphasised_ text with \`raw\`, a link https://typst.app and a ref @sec${i}.
Inline math $x_${i}^2 + y^2 = z^2$ and an escape \\* here.

- bullet one
- bullet two
  + nested enum
/ Term: description

$ sum_(k=1)^n k = (n(n+1)) / 2 $ <sec${i}>

#table(columns: 2)[a][b][c][d]

\`\`\`python
print(${i})
\`\`\`

// a comment
`;

/** A note of roughly `chars` characters. */
export function note(chars: number): string {
  let out = '#set text(size: 11pt)\n#set math.equation(numbering: "(1)")\n#let accent = blue\n\n';
  for (let i = 0; out.length < chars; i++) out += block(i);
  return out;
}

/**
 * A note dense with rendered content: `n` sections, each with a unique inline
 * and display equation and a small table, so nothing hits the render cache
 * across seeds. Models a math-heavy lecture note.
 */
export function mathNote(n: number, seed = 0): string {
  let out = '#set math.equation(numbering: "(1)")\n\n';
  for (let i = 0; i < n; i++) {
    const k = seed * 1000 + i;
    out += `== Part ${i}\n\nWe know $a_${k} = b^${i % 9} + c$ holds.\n\n$ integral_0^${k} f(x) dif x = sum_(j=1)^${i + 2} j^2 $\n\n#table(columns: 3)[${k}][b][c]\n\n`;
  }
  return out;
}
