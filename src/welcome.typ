#set math.equation(numbering: "(1)")

= Welcome to TypeMD

TypeMD is a *lightweight live-preview editor* for _Typst_. The file stays plain Typst source: move the cursor onto something to see its markup, move away and it renders.

== Text

You can write *strong*, _emphasized_ and `raw` text, links like https://typst.app, and references such as @gauss to labelled content. Escapes such as \# and \* stay literal.

// Comments are dimmed and never rendered.

== Lists

- Bullet lists use a dash
  - and can be nested
- Press Enter to continue a list
+ Numbered lists use a plus
+ like this
/ Term: and term lists define things

== Math

Inline math such as $a^2 + b^2 = c^2$ or $sum_(k=1)^n k = (n(n+1))/2$ renders in place.

$ integral_0^infinity e^(-x^2) dif x = sqrt(pi) / 2 $ <gauss>

Click an equation to edit it; a live preview appears underneath. Rules like the `#set` at the top of this note apply to every rendered snippet.

== Typst blocks

Block-level code is compiled by Typst itself:

#table(
  columns: 3,
  [*Shortcut*], [*Action*], [*Markup*],
  [⌘B], [Strong], [`*text*`],
  [⌘I], [Emphasis], [`_text_`],
  [⌘\`], [Raw], [#raw("`text`")],
  [⌘M], [Math], [`$x$`],
)

#rect(fill: gradient.linear(..color.map.crest), width: 100%, height: 24pt, radius: 4pt)

== Code

```rust
fn main() {
    println!("Hello from a raw block");
}
```

== Keys

- ⌘O / Ctrl+O: quick switcher
- ⌘P / Ctrl+P: command palette
- ⌘E / Ctrl+E: toggle reading view
- ⌘F / Ctrl+F: search in note
