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

Run `pnpm check:typst` whenever you touch `src/typst/ref/`,
`src/typst/settings.ts` or `src/typst/templates.ts`: every example in the
reference must compile on its own.

Then try the change in the running app. Most of Carbon is UI, and the editor's
behavior around the cursor is easy to break in ways a type check won't catch.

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
