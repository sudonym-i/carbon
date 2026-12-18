<p align="center">
  <img src="assets/logo-1024.png" alt="Carbon logo" width="128" height="128" />
</p>

<h1 align="center">Carbon</h1>

<p align="center">
  A lightweight live-preview desktop editor for <a href="https://typst.app">Typst</a>.
</p>

<p align="center">
  <a href="https://github.com/sudonym-i/carbon/actions/workflows/test.yml"><img src="https://github.com/sudonym-i/carbon/actions/workflows/test.yml/badge.svg" alt="Tests" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
</p>

**Product page: https://carbon-editor.fly.dev/**

**Try it in the browser: https://carbon-editor-web.fly.dev/**

Carbon edits plain `.typ` files. Markup hides itself as you write and comes
back wherever the cursor is, so you edit real Typst source while reading
something close to the finished page. Equations and block-level Typst code
(`#table`, `#figure`, `#rect`, …) are compiled by the real Typst compiler,
running in the app as WebAssembly via
[typst.ts](https://github.com/Myriad-Dreamin/typst.ts), and shown inline.

It is built with [Tauri](https://tauri.app), so it uses the system webview
instead of bundling Chromium.

> **Status:** early (0.1). macOS is the primary target; Windows and Linux
> builds are expected to work but get less testing.

## Contents

- [Features](#features)
- [Installation](#installation)
- [Usage](#usage)
- [Python cells](#python-cells)
- [Where Carbon stores things](#where-carbon-stores-things)
- [Network access](#network-access)
- [Development](#development)
- [Web version](#web-version)
- [Project layout](#project-layout)
- [Contributing](#contributing)
- [License](#license)

## Features

- **Live preview** for headings, `*strong*`, `_emph_`, `` `raw` ``, links,
  labels, references, comments, escapes, bullet / numbered / term lists and
  code blocks.
- **Math rendered by Typst**, inline and display. Clicking an equation opens
  its source with a live preview below it.
- **Block code rendered by Typst.** `#set` / `#show` / `#let` / `#import`
  rules in the note apply to every rendered snippet. Typst Universe packages
  (`@preview/…`) are downloaded on first use and cached for offline use.
- **Images**: insert with ⌘⇧I, paste a screenshot, or drop files on the
  editor. Files from outside the folder are copied into `assets/`. Paths work
  as with the Typst CLI: relative to the note, or `/…` from the folder root.
- **Page preview** (⌘E) shows the note exactly as the PDF will look, in a
  template of your choice: Plain, Two-column paper, Slides, Poster, Book,
  Worksheet or Flashcards.
- **PDF export** with a template picker and live thumbnails.
- **Typst settings** (⌘,): page, text, paragraphs, headings, lists, equations,
  figures, tables and free-form custom rules, saved per folder.
- **Offline Typst reference** (⌘K): syntax, math, functions, symbols, recipes
  and popular packages, with rendered examples you can insert.
- **Python cells**: run ` ```python ` blocks and keep their output in the note
  (see [below](#python-cells)).
- **Folders and files**: open a folder of `.typ` files (subfolders included) or
  a single file; `.typ` files also open from Finder. The last folder and its
  tabs come back at launch, and edits made by other programs show up live.
- Quick switcher, command palette, outline, tabs, zoom, and light / dark themes.
- **App icons**: Carbon's element tile in seven versions, in the look of the
  product page. Pick one with *Change app icon…* in the command palette (see [below](#app-icons)).

Try [`examples/showcase.typ`](examples/showcase.typ) for a tour of the main
features.

## Installation

There are no prebuilt releases yet; build from source.

**Requirements**

- [Node.js](https://nodejs.org) 20.19+ and [pnpm](https://pnpm.io)
- [Rust](https://rustup.rs) 1.90+
- The [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your
  platform (Xcode Command Line Tools on macOS)
- Optional: Python 3 for [Python cells](#python-cells)

```bash
git clone https://github.com/sudonym-i/carbon.git
cd carbon
pnpm install
pnpm app:build
```

The app bundle (`Carbon.app` and a `.dmg` on macOS) is written to
`src-tauri/target/release/bundle/`.

## Usage

Open a folder with ⌘⇧O (or a single file from the start screen), then create a
note with ⌘N. Notes save automatically.

| Shortcut | Action |
| --- | --- |
| ⌘O | Quick switcher (go to file) |
| ⌘⇧O | Open folder |
| ⌘P | Command palette |
| ⌘N | New note |
| ⌘E | Toggle page preview |
| ⌘K | Typst reference |
| ⌘, | Typst settings |
| ⌘S | Toggle sidebar |
| ⌘⇧I | Insert image |
| ⌘B / ⌘I / ⌘M | Toggle strong / emphasis / math |
| ⌘F | Find in note |
| ⌘+ / ⌘− / ⌘0 | Zoom in / out / reset |
| ⇧↩ / ⌘⇧↩ | Run Python cell / all cells |

On Windows and Linux, use Ctrl in place of ⌘.

### App icons

Carbon's icon is its element tile, bare: a 6 and a large C in cream on black.
The tile also comes framed with the atomic weight 12.011 (on black, on cream,
on chalk paper and over the fresco), with the name in place of the weight, and
bare in black on cream. To use one of those, open the command palette (⌘P) and choose *Change app icon…*. The choice applies at once and stays across launches:

- **macOS**: in the Dock while Carbon is open. Finder, and the Dock when
  Carbon isn't running, keep the standard icon, since changing the app bundle
  would break its signature.
- **Windows and Linux**: on Carbon's window and its taskbar button.
- **Web version**: as the tab's icon.

## Python cells

A fenced ` ```python ` raw block in a note is a runnable cell. Press ⇧↩ inside
it (or click its run button) to run it. Each open note gets its own
long-running Python process, so variables carry over between cells. `input()`
prompts appear in the editor, and Matplotlib figures (`plt.show()`) render
under the cell.

The output is written back into the note as a plain Typst region between
`// carbon:output` and `// carbon:end` comments, so the note still compiles
with the Typst CLI. Images go to `.carbon/out/`.

Code only runs when you ask for it, never when a note is opened. Cells use, in
order: the interpreter set in **Settings → Python**, the folder's `.venv`, or
the first Python 3 found on your system. Packages installed from
**Settings → Python** go into the folder's `.venv` (created if needed), or into
the configured interpreter if it is itself a virtualenv or conda env. Carbon
never installs into a system Python.

## Where Carbon stores things

| What | Where |
| --- | --- |
| Notes | Your `.typ` files, unchanged apart from your edits and cell outputs |
| Folder Typst settings | `.carbon/typst.json` in the opened folder |
| Python cell images | `.carbon/out/` in the opened folder |
| Python environment | `.venv/` in the opened folder (only if you install packages) |
| Inserted images | `assets/` in the opened folder |
| Tabs, theme, recent folders | The app's local storage |
| Your app icon | `app-icon.png` in the app's config folder (`~/Library/Application Support/dev.carbon.app` on macOS) |
| Downloaded Typst packages | The app's IndexedDB |

Carbon can only read and write folders and files you have opened through a
dialog or from Finder.

## Network access

Carbon works offline: the Typst compiler and its fonts ship with the app. The
only request it makes is to:

- **packages.typst.org**: Typst Universe packages, only for `@preview/…`
  imports in your notes (cached for offline use after the first download).

Nothing else is sent anywhere. The allowed hosts are fixed by the content
security policy in [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json).

## Development

```bash
pnpm install
pnpm app            # run the desktop app with hot reload (Vite + Tauri)
```

| Command | What it does |
| --- | --- |
| `pnpm app` | Run the desktop app in development mode |
| `pnpm app:build` | Build a release bundle |
| `pnpm dev` | Serve only the web UI on <http://localhost:5173>; opening files needs the desktop app |
| `pnpm build` | Type-check and build the web UI into `dist/` |
| `pnpm test` | Unit and integration tests (quick; what CI runs, with the Typst tests) |
| `pnpm test:local` | The heavy and timing-sensitive suites the pre-commit hook runs (see [CONTRIBUTING.md](CONTRIBUTING.md#testing)) |
| `pnpm test:e2e` | Browser tests of the web UI (Chromium + WebKit) |
| `pnpm test:all` | Every test suite (see [CONTRIBUTING.md](CONTRIBUTING.md#testing)) |
| `pnpm perf` | Performance measurements against `perf/budgets.json` |
| `pnpm check:typst` | Compile every reference example, symbol, settings field and template with the bundled Typst compiler (0.14) |
| `pnpm icons` | Draw the app icons again into `src/app-icons/` |
| `pnpm check:web` | Check whether the desktop app and the web version have drifted apart; `--live` also checks the deployed site |
| `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored` | Python environment test; needs Python 3 and network access |

The Typst compiler WASM is about 28 MB (11 MB gzipped); the rest of the app,
including the offline reference, is about 210 KB gzipped.

## Web version

[`web/`](web/README.md) builds Carbon for the browser from the same `src/`,
without Python cells and with notes kept in the browser. Nothing in it is part
of the desktop app.

## Project layout

| Path | Role |
| --- | --- |
| `src/main.ts` | Bootstrap: creates the editor and starts the app modules |
| `src/vault.ts` | Folder and single-file backends on Tauri's fs plugin |
| `src/platform.ts` | What differs between the desktop app and the web version |
| `src/icons.ts` | Inline SVG icons |
| `src/editor/livePreview.ts` | CodeMirror decorations and widgets (the live preview) |
| `src/editor/setup.ts` | Editor extensions, keymaps, list continuation |
| `src/typst/parse.ts` | Small, forgiving scanner for Typst markup |
| `src/typst/render.ts` | typst.ts wrapper: snippets → SVG, documents → SVG / PDF |
| `src/typst/fonts/` | Fonts bundled for the Typst compiler, with their licenses |
| `src/typst/packages.ts` | Typst Universe package download and cache |
| `src/typst/settings.ts` | Settings schema (core `#set` rules) → Typst preamble |
| `src/typst/templates.ts` | Built-in page templates for preview and export |
| `src/typst/reference.ts`, `src/typst/ref/` | Offline Typst reference and its search |
| `src/python/` | Python cells: parsing, kernel IPC, run state |
| `src/app/state.ts` | Shared signals, local storage, the editor view |
| `src/app/notes.ts` | Open / create / rename / delete notes, tabs, autosave, file watching |
| `src/app/vaults.ts` | Open folder / file, recent list, launch and Finder opens |
| `src/app/start.ts` | Start screen shown when nothing is open |
| `src/app/sidebar.ts`, `tabs.ts`, `header.ts` | File tree and outline, tab strip, title and status bar |
| `src/app/palette.ts`, `shortcuts.ts` | Quick switcher, command palette, global shortcuts |
| `src/app/reading.ts` | Page preview, template picker, PDF export |
| `src/app/settings.ts`, `pythonSettings.ts` | Settings dialog: Typst settings and Python |
| `src/app/lookup.ts` | Typst reference drawer |
| `src/app/images.ts` | Image picker, paste, drag and drop |
| `src/app/theme.ts`, `textSize.ts`, `ui.ts`, `dom.ts` | Theme, zoom, toasts and dialogs, DOM helpers |
| `src/app/appIcons.ts`, `appIcon.ts`, `appIconDialog.ts` | The app icons, the user's choice, the picker |
| `src/app-icons/` | The app icons at 512 px, drawn by `scripts/app-icons.mjs` |
| `src/styles/` | Design tokens and component styles |
| `src-tauri/src/` | Tauri shell: plugins, file-open handling, the chosen app icon, Python kernel processes |
| `src-tauri/icons/` | The default icon for each platform: `pnpm icons --default-out icon.png`, then `pnpm tauri icon icon.png` |
| `src-tauri/kernel/carbon_kernel.py` | Python side of the cell kernel (JSON lines over stdio) |
| `web/` | The web version: what it replaces, its tests and hosting |
| `scripts/check-typst.mjs` | The `pnpm check:typst` script |
| `scripts/web-parity.mjs` | The `pnpm check:web` script |
| `scripts/app-icons.mjs` | The `pnpm icons` script: draws the seven app icons with headless Chromium |
| `scripts/app-assets.mjs` | Packs the Typst compiler for a release build (run by `pnpm app:build`) |
| `tests/`, `e2e/` | Unit, integration, Typst and performance tests; Playwright E2E tests |
| `tests/support/fakeTauri/` | Fake Tauri backend used by integration and E2E tests |
| `perf/budgets.json` | Performance budgets checked by `pnpm perf` |

## Contributing

Bug reports and pull requests are welcome. See
[CONTRIBUTING.md](CONTRIBUTING.md) for setup, code style and what to check
before opening a pull request.

## License

Carbon is released under the [MIT License](LICENSE).

The bundled Computer Modern Unicode fonts in `src/fonts/` are under the SIL
Open Font License; see [`src/fonts/OFL.txt`](src/fonts/OFL.txt). The Typst
compiler's fonts in `src/typst/fonts/` (Libertinus Serif, New Computer Modern,
DejaVu Sans Mono) are under their own free licenses; see
[`src/typst/fonts/NOTICE`](src/typst/fonts/NOTICE).

Carbon is not affiliated with Typst GmbH.
