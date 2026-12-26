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
```

`pnpm install` enables a pre-commit hook (`.githooks/pre-commit`) that runs the
heavy suites on your machine before each commit; see
[Where tests run](#where-tests-run).

Run `pnpm check:typst` whenever you touch `src/typst/ref/`,
`src/typst/settings.ts` or `src/typst/templates.ts`: every example in the
reference must compile on its own.

Then try the change in the running app. Most of Carbon is UI, and the editor's
behavior around the cursor is easy to break in ways a type check won't catch.

## Testing

| Command | What it covers | Needs |
| --- | --- | --- |
| `pnpm test` | Unit tests (`tests/unit/`) and integration tests (`tests/integration/`), except `*.slow.test.ts` | — |
| `pnpm test:slow` | `*.slow.test.ts`: CPU-heavy property tests and tests that race the wall clock | — |
| `pnpm test:local` | What the pre-commit hook runs, whatever is staged | All of the below |
| `pnpm test:typst` | The real Typst compiler: snippets, page preview, PDF export, showcase under every template | — |
| `pnpm test:e2e` | The web UI in Chromium and WebKit, driven by Playwright (`e2e/`) | `pnpm exec playwright install chromium webkit` |
| `pnpm test:web` | The web version (`web/`): its file store, and a build of it in Chromium, WebKit and Firefox, on a desktop and on phones (`pnpm test:web:e2e` for the browser part alone) | `pnpm exec playwright install chromium webkit firefox` |
| `pnpm test:rust` | The native side: saving, renaming, watching, access to files, kernels and what they start | — |
| `pnpm test:rust:real` | Its tests that install a Python package and put a small folder in your trash | Python 3, network |
| `pnpm test:py` | The Python kernel's JSON-lines protocol | Python 3 (matplotlib optional) |
| `pnpm test:coverage` | Unit + integration with a coverage report in `coverage/` | — |
| `pnpm test:app` | The real release app (macOS), built as a separate "Carbon Perf": opening from Finder, typing, quitting, being killed, Python, PDF export. Uses the keyboard for about a minute | Rust, and Accessibility access for your terminal |
| `pnpm check:deps` | Known security problems in what Carbon is built with | Network, `cargo install cargo-audit` |
| `pnpm perf` | Timings and sizes in `perf/results/`, checked against `perf/budgets.json` | Playwright Chromium and WebKit |
| `pnpm perf:app` | Launch times, size and memory of the real release app (macOS), built as a separate "Carbon Perf" | Rust |
| `node scripts/app-e2e.mjs <binary>` | The built app itself, with the real disk, watcher, trash and Python (Linux, Windows) | `tauri-driver`; see the script |
| `node scripts/app-launch.mjs <dmg or app>` | That the built macOS app is signed properly, starts and renders | macOS |
| `pnpm test:all` | Everything quick or slow that needs no real app, except perf | All of the above |
| `pnpm test:release` | Everything above, except `app-e2e.mjs` and `app-launch.mjs` | All of the above |

### Where tests run

CI runs only what is quick and gives the same answer on every machine:
`pnpm build`, `pnpm typecheck:tests`, `pnpm test:coverage`, `pnpm test:typst`
and the web version's unit tests. Everything heavy, slow or sensitive to the
machine's speed runs in the pre-commit hook instead, on the committer's
machine, for the parts the staged files can affect:

| Staged | Runs |
| --- | --- |
| `src-tauri/kernel/` | `pnpm test:py` |
| the rest of `src-tauri/` | `pnpm test:rust` |
| anything else but docs, `.github/` and `product-page/` | `pnpm test:slow`, `pnpm check:typst` (needs the network), `pnpm test:web:e2e`, `pnpm test:e2e`, `pnpm perf` |

Close other heavy programs before committing: `pnpm perf` is strict. To leave
out suites once, `CARBON_SKIP="perf e2e" git commit` (names: `slow typst web e2e
perf rust py`), or `git commit --no-verify` for all of them. The hook tests the
working tree, so unstaged changes count too. Actions > test > Run workflow runs
everything on a CI runner, with perf only reported.

The `build` workflow makes the installers for macOS, Windows and Linux, on
Intel and ARM, and tests each on its own system, the built app included. It
runs for pull requests that touch `src-tauri/`, for `v*` tags, and by hand
(Actions > build > Run workflow); the installers are its artifacts.

A new test goes in a `*.slow.test.ts` file when it takes more than a second or
so, or when its result depends on timing (a fixed sleep against a debounce, a
wall-clock budget).

### Before a release

Run `pnpm test:release` on an unlocked Mac with nothing else running. Then try
by hand what it cannot, in the app it built (`src-tauri/target/release/bundle/macos/`)
and in the web version (`pnpm web:build && pnpm exec vite preview -c web/vite.config.ts`):

- type in a long note, with an accent and with an input method such as Pinyin;
- put the Mac to sleep with unsaved typing, and wake it;
- open a folder on an external drive, unplug it, type, plug it in again;
- drag an image from Finder and one from a browser into a note;
- switch the system between light and dark, and make the window small;
- go through a note with VoiceOver.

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
1.5x to 3x what an idle M-series Mac measures. The pre-commit hook runs it,
and fails on those budgets and on `$counts` (IPC calls per save, compiles per
note open, data per preview, startup script size). Raise a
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
