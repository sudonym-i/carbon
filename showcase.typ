// Carbon showcase: paste this into a note to try the main features.
// Comments like this one fade into the background until the cursor visits them.

#set heading(numbering: "1.1")
#let accent = rgb("#3b82f6")
#let callout(body) = block(
  fill: accent.lighten(88%),
  stroke: (left: 3pt + accent),
  inset: 10pt,
  radius: 4pt,
  width: 100%,
  body,
)

= Welcome to Carbon

Carbon is a live-preview editor for *Typst*. The markup hides itself as you
write and comes back wherever the cursor lands, so you can edit _plain source_
while reading something that looks like the finished page.

== Inline markup

- *Strong* text, _emphasis_, and `raw inline code`
- Links: #link("https://typst.app")[the Typst website] or a bare https://typst.app
- Escapes like \* and \_ stay literal
- Labels and references: see @math and @tables below

+ Numbered lists continue when you press Enter
+ Empty items end the list
  + Nested items work too

/ Live preview: markup is styled in place, not in a separate pane.
/ Plain files: every note is an ordinary `.typ` file the Typst CLI can compile.

== Math <math>

Inline math sits in the line, like $e^(i pi) + 1 = 0$ or $sum_(k=1)^n k = (n(n+1))/2$.
Click any equation to see its source with a live preview underneath.

Display math is centered on its own line:

$ integral_(-oo)^oo e^(-x^2) dif x = sqrt(pi) $

$ mat(1, 2; 3, 4) vec(x, y) = vec(5, 6) quad arrow.r.double quad
  cases(x = -4, y = 4.5) $

Try ⌘M to wrap a selection in `$…$`.

== Rendered Typst blocks <tables>

Block-level `#` expressions are compiled by the real Typst compiler and shown inline.
The `#let` and `#set` rules at the top of this note apply to every one of them.

#callout[
  *Tip:* this box comes from the `callout` function defined at the top of the note.
]

#figure(
  table(
    columns: 3,
    align: (left, center, right),
    stroke: 0.5pt + gray,
    table.header[*Feature*][*Shortcut*][*Where*],
    [Quick switcher], [⌘O], [Palette],
    [Command palette], [⌘P], [Palette],
    [Page preview], [⌘E], [Header],
    [Typst lookup], [⌘K], [Drawer],
    [Typst settings], [⌘,], [Dialog],
    [Insert image], [⌘⇧I], [Toolbar],
  ),
  caption: [A few of Carbon's shortcuts],
)

#align(center)[
  #rect(width: 70%, fill: gradient.linear(..color.map.crest), radius: 6pt, inset: 12pt)[
    #text(fill: white, weight: "bold")[Shapes, gradients and colours render too]
  ]
]

#grid(
  columns: (1fr, 1fr, 1fr),
  gutter: 8pt,
  ..range(1, 7).map(i => rect(
    width: 100%,
    height: 28pt,
    fill: accent.lighten(i * 12%),
    radius: 3pt,
    align(center + horizon, text(fill: white)[#i]),
  )),
)

== Code blocks

Fenced code is highlighted and kept verbatim:

```rust
fn main() {
    println!("Hello from a Typst raw block");
}
```

== Python cells

Put the cursor in a `python` block and press *Shift+Enter* to run it
(⌘⇧Enter runs every cell in the note). Output is written back into the note
as plain Typst, so the file still compiles anywhere.

```python
import math

primes = [n for n in range(2, 50) if all(n % d for d in range(2, int(math.sqrt(n)) + 1))]
print(f"{len(primes)} primes below 50:")
print(primes)
```

Plots show up as images (needs matplotlib in the selected interpreter):

```python
import numpy as np
import matplotlib.pyplot as plt

x = np.linspace(0, 2 * np.pi, 200)
plt.figure(figsize=(5, 2.5))
plt.plot(x, np.sin(x), label="sin")
plt.plot(x, np.cos(x), label="cos")
plt.legend()
plt.tight_layout()
plt.show()
```

== Images

Press ⌘⇧I, paste a screenshot, or drop an image file on the editor. Carbon copies
it into `assets/` and inserts an `#image("…")` line that renders right here,
in the preview, and in the PDF.

== Preview and export

- ⌘E shows the note page by page, exactly as the PDF will look.
- Pick a template: Article, Report, Two-column paper, Compact notes, Slides,
  Manuscript, or Plain. The export dialog shows live thumbnails of each.
- ⌘K opens the offline Typst reference, starting from the `#function` under the cursor.
- ⌘, opens Typst settings: page, fonts, headings, figures and more, saved per folder.
