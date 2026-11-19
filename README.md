# TypeMD

A lightweight, Obsidian-style live-preview editor for [Typst](https://github.com/typst/typst).

Notes stay plain `.typ` source. Markup is hidden and styled as you write, and
it comes back where the cursor is so you can edit it. Equations and block-level
Typst code (`#table`, `#figure`, `#rect`, …) are compiled by the real Typst
compiler (via [typst.ts](https://github.com/Myriad-Dreamin/typst.ts), Typst
compiled to WebAssembly) and shown inline.

```bash
pnpm install
pnpm dev        # http://localhost:5173
pnpm build      # static site in dist/
```

## Features

- Live preview for headings, `*strong*`, `_emph_`, `` `raw` ``, links, labels,
  references, comments, escapes, bullet / numbered / term lists, and code blocks
- Inline and display math rendered by Typst; clicking an equation opens its
  source with a live preview below it
- Block `#…` expressions rendered by Typst; `#set` / `#show` / `#let` /
  `#import` rules in the note apply to every rendered snippet
- Reading view (⌘E) compiles the whole note; PDF export uses your own page setup
- Vault in the browser (localStorage) or a real folder of `.typ` files
  (File System Access API, Chromium browsers)
- Quick switcher (⌘O), command palette (⌘P), outline, light / dark themes
- Shortcuts: ⌘B strong, ⌘I emphasis, ⌘` raw, ⌘M math, ⌘F search

## Layout

| File | Role |
| --- | --- |
| `src/typst/parse.ts` | Small forgiving scanner for Typst markup |
| `src/typst/render.ts` | typst.ts wrapper: snippets → SVG, documents → SVG / PDF |
| `src/editor/livePreview.ts` | CodeMirror decorations and widgets (the live preview) |
| `src/editor/setup.ts` | Editor extensions, keymaps, list continuation |
| `src/vault.ts` | Browser and folder storage backends |
| `src/main.ts` | Bootstrap: creates the editor and initialises the shell modules |
| `src/app/state.ts` | Shared signals (vault, files, current note, …), storage, the editor view |
| `src/app/notes.ts` | Open / create / rename / delete notes, autosave |
| `src/app/sidebar.ts` | File tree, outline, tabs, collapse / mobile drawer |
| `src/app/header.ts` | Title, breadcrumb, header actions, status bar |
| `src/app/palette.ts` | Quick switcher and command palette |
| `src/app/reading.ts` | Reading view, PDF export, render-style refresh |
| `src/app/ui.ts` | Toasts and confirm dialog |
| `src/styles/` | Design tokens (12-step OKLCH neutrals), shell, palette and editor styles |

The Typst compiler WASM is ~28 MB (~11 MB gzipped) and fonts are fetched from
jsDelivr on first use; the editor itself is ~120 KB gzipped.
