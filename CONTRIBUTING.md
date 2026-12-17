# Contributing to Carbon

Thanks for your interest in Carbon. Bug reports, ideas and pull requests are
all welcome.

## Reporting bugs and asking for features

Open an issue and include:

- what you did, what you expected, and what happened instead;
- your OS and version, and Carbon's version or commit;
- a minimal `.typ` snippet that shows the problem, if it is about editing or
  rendering.

For a large change, please open an issue to discuss it before writing code, so
we can agree on the approach first.

## Security issues

Please don't report security problems in a public issue. Use GitHub's
**Report a vulnerability** button (private vulnerability reporting) on the
repository instead.

## Setting up

You need Node.js 20.19+, pnpm, Rust 1.90+ and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your
platform. Python 3 is optional and only needed to work on Python cells.

```bash
pnpm install
pnpm app
```

`pnpm app` starts Vite and the Tauri shell with hot reload for the frontend;
Rust changes rebuild and restart the app. See the
[README](README.md#project-layout) for a map of the source tree.

## Before opening a pull request

Run the checks that apply to your change:

```bash
pnpm build                                        # type-check and build the UI
pnpm check:typst                                  # reference, settings and templates still compile
cargo check --manifest-path src-tauri/Cargo.toml  # Rust shell
```

Then run the tests (see [Testing](#testing)):

```bash
pnpm test        # unit + integration, a few seconds
pnpm test:e2e    # browser tests (Chromium + WebKit)
```

Run `pnpm check:typst` whenever you touch `src/typst/ref/`,
`src/typst/settings.ts` or `src/typst/templates.ts`: every example in the
reference must compile on its own.

Then try the change in the running app. Most of Carbon is UI, and the editor's
behavior around the cursor is easy to break in ways a type check won't catch.

## Testing

| Command | What it covers | Needs |
| --- | --- | --- |
| `pnpm test` | Unit tests (`tests/unit/`) and integration tests (`tests/integration/`) | — |
| `pnpm test:typst` | The real Typst compiler: snippets, page preview, PDF export, showcase under every template | — |
| `pnpm test:e2e` | The web UI in Chromium and WebKit, driven by Playwright (`e2e/`) | `pnpm exec playwright install chromium webkit` |
| `pnpm test:web` | The web version (`web/`): its file store, and a build of it in Chromium and WebKit | Playwright Chromium and WebKit |
| `pnpm test:rust` | Interpreter and virtualenv resolution in `src-tauri/src/kernel.rs` | — |
| `pnpm test:py` | The Python kernel's JSON-lines protocol | Python 3 (matplotlib optional) |
| `pnpm test:coverage` | Unit + integration with a coverage report in `coverage/` | — |
| `pnpm perf` | Timings and sizes in `perf/results/`, checked against `perf/budgets.json` | Playwright Chromium and WebKit |
| `pnpm perf:app` | Launch times, size and memory of the real release app (macOS), built as a separate "Carbon Perf" | Rust |
| `pnpm test:all` | Everything above except perf | All of the above |

**No Tauri in tests.** Integration and E2E tests run the real frontend against
a fake Tauri backend (`tests/support/fakeTauri/`): an in-memory disk, scripted
open/save dialogs, an event bus and fake Python kernels. Every `invoke()` the
app makes goes through it; an unknown command throws, so add new commands
there when the app starts using them. In E2E tests, `window.__carbonTest` is
that backend: seed files with `carbon.boot({ files, folder })`, queue dialog
answers with `t.dialog.open.push(path)`, and simulate other programs with
`t.fs.externalWrite(path, text)`.

**Typst in tests.** Unit and integration tests stub the renderer; the `typst`
project and E2E use the real compiler with the fonts bundled in
`src/typst/fonts/`. Nothing reaches the network: tests fail on any request to
the old font CDN, and E2E also blocks Typst Universe.

**Known bugs** are pinned with `it.fails(...)` and a comment; remove `.fails`
when fixing them.

**Performance.** `pnpm perf` measures core functions (parser, search, cell
output), editor updates on 20 KB to 1 MB notes, Typst compile times, bundle
size, and the production build in Chromium and WebKit: boot, keystroke to
paint, equation render, note switch, page preview, and the app under load (a
2,000-note folder, a 200-page note, slow figures, chatty cells). `pnpm perf:report` prints the table;
`node scripts/perf-report.mjs --save-baseline` stores a baseline to compare
later runs with. Close other heavy programs first: the time budgets are
1.5x to 3x what an idle M-series Mac measures, and CI only reports them. CI does
fail on `$counts` (IPC calls per save, compiles per note open, data per
preview, startup script size), which are the same on every machine. Raise a
budget in `perf/budgets.json` only with a reason in the pull request.

## Code style

- TypeScript is strict; keep `pnpm build` free of errors.
- Indent with 2 spaces (4 in Python); see [`.editorconfig`](.editorconfig).
- Prefer small modules with one job. App modules talk through the signals in
  `src/app/state.ts` rather than reaching into each other's DOM.
- Only export what another module uses.
- Write comments that explain *why*; every module starts with a short doc
  comment saying what it is for.
- Avoid new dependencies unless they clearly pay for themselves. Carbon aims to
  stay small.
- Editor CSS classes use the `cb-` prefix; colors and sizes come from the
  tokens in `src/styles/tokens.css`.

## Commits and pull requests

- Keep each pull request focused on one change.
- Write commit messages in the imperative ("Fix list continuation in quotes").
- Describe what changed and how you tested it. Include a screenshot or short
  recording for visible changes.

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
