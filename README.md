# Carbon

A lightweight, Obsidian-style live-preview desktop editor for [Typst](https://github.com/typst/typst),
built with [Tauri](https://tauri.app) (the system webview, not a bundled Chromium).

Notes stay plain `.typ` source. Markup is hidden and styled as you write, and
it comes back where the cursor is so you can edit it. Equations and block-level
Typst code (`#table`, `#figure`, `#rect`, …) are compiled by the real Typst
compiler (via [typst.ts](https://github.com/Myriad-Dreamin/typst.ts), Typst
compiled to WebAssembly) and shown inline.

```bash
pnpm install
pnpm app          # run the desktop app (Vite + Tauri dev)
pnpm app:build    # Carbon.app / .dmg in src-tauri/target/release/bundle/
```

Needs the Rust toolchain (`rustup`). `pnpm dev` alone serves the UI, but opening
folders and files only works inside the app.

## Features

- Live preview for headings, `*strong*`, `_emph_`, `` `raw` ``, links, labels,
  references, comments, escapes, bullet / numbered / term lists, and code blocks
- Inline and display math rendered by Typst; clicking an equation opens its
  source with a live preview below it
- Block `#…` expressions rendered by Typst; `#set` / `#show` / `#let` /
  `#import` rules in the note apply to every rendered snippet
- Images: insert with ⌘⇧I (or the toolbar button), paste a screenshot, or drop
  image files on the editor. Files outside the folder are copied into `assets/`;
  `#image("…")` lines render inline, in the preview and in PDF export, with
  paths relative to the note (or `/…` from the folder root) as with the Typst CLI
- Preview (⌘E) shows the note exactly as the PDF will look, page by page, in a
  template of your choice (Article, Report, Two-column paper, Compact notes,
  Slides, Manuscript, or Plain). The export button opens a dialog to pick the
  template with live thumbnails of the note; folder settings and the note's own
  rules still apply on top
- Open a folder of `.typ` files (subfolders included) or a single `.typ` file;
  `.typ` files open from Finder. The last folder and its tabs come back at launch,
  and changes made on disk by other programs show up live
- Typst lookup (⌘K): an offline reference of syntax, math and functions with
  rendered examples you can insert, seeded from the `#function` under the cursor
- Typst settings (⌘,): page, text, paragraph, headings, lists, equations,
  figures, tables and more as a form, plus free-form custom rules. Folder-wide
  defaults (`.carbon/typst.json` in the open folder), applied before each note's
  own rules; page setup and text size / color apply to PDF export only
- Quick switcher (⌘O), open folder (⌘⇧O), command palette (⌘P), outline, light / dark themes
- Shortcuts: ⌘B strong, ⌘I emphasis, ⌘M math, ⌘F search

`pnpm check:typst` compiles every reference example and every settings field
with the bundled Typst compiler (0.14).

## Layout

| File | Role |
| --- | --- |
| `src/typst/parse.ts` | Small forgiving scanner for Typst markup |
| `src/typst/render.ts` | typst.ts wrapper: snippets → SVG, documents → SVG / PDF; folder defaults |
| `src/typst/reference.ts` | Offline Typst reference and its search |
| `src/typst/settings.ts` | Settings schema (core `#set` rules) → Typst preamble |
| `src/editor/livePreview.ts` | CodeMirror decorations and widgets (the live preview) |
| `src/editor/setup.ts` | Editor extensions, keymaps, list continuation |
| `src/vault.ts` | Folder and single-file backends on Tauri's fs plugin |
| `src/main.ts` | Bootstrap: creates the editor and initialises the shell modules |
| `src/app/state.ts` | Shared signals (vault, files, current note, …), storage, the editor view |
| `src/app/notes.ts` | Open / create / rename / delete notes, autosave |
| `src/app/sidebar.ts` | File tree, outline, tabs, collapse / mobile drawer |
| `src/app/images.ts` | Insert images: picker, paste, drag and drop into `assets/` |
| `src/app/header.ts` | Title, breadcrumb, header actions, status bar |
| `src/app/palette.ts` | Quick switcher and command palette |
| `src/app/reading.ts` | Page preview, template picker, export dialog, PDF export |
| `src/app/ui.ts` | Toasts and confirm dialog |
| `src/app/lookup.ts` | Lookup drawer: the Typst reference |
| `src/app/vaults.ts` | Open folder / file, recent list, launch and Finder opens |
| `src/app/start.ts` | Start screen shown when nothing is open |
| `src/app/settings.ts` | Typst settings dialog and vault-wide persistence |
| `src-tauri/` | Tauri shell: plugins, file-association handling, permissions, CSP |
| `src/styles/` | Design tokens (12-step OKLCH neutrals), shell, palette and editor styles |

The Typst compiler WASM is ~28 MB (~11 MB gzipped) and fonts are fetched from
jsDelivr on first use; the editor itself is ~120 KB gzipped.
