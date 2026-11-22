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
