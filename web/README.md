# Carbon for the web

The same app as the desktop version, built from the same `index.html` and
`src/`, running in a browser with no server behind it.

```bash
pnpm web:dev      # http://localhost:5183, with hot reload
pnpm web:build    # into web/dist/, compressed for the server
pnpm test:web     # type check, unit tests, and a build in Chromium and WebKit
pnpm web:deploy   # build and deploy to Fly
```

It is deployed at https://carbon-editor-web.fly.dev/.

## How it differs

| | Desktop | Web |
| --- | --- | --- |
| Notes | Any folder on disk | One folder, in the browser's IndexedDB |
| In and out | The files themselves | Import files or a folder; download all as `.zip` |
| PDF export | Save dialog | Download |
| Deleting | To the Trash | For good |
| Python cells | Run | Shown as code |
| New note | ⌘N | ⌘⌥N, as browsers keep ⌘N |

Notes stay on one device, and clearing the site's data deletes them. Tabs of the
same browser stay in step with each other.

## How it is put together

`src/` does not know about this folder. The web build replaces modules, all
listed in `swaps.ts`:

| Path | Role |
| --- | --- |
| `swaps.ts` | Which modules are replaced |
| `parity.json` | What `pnpm check:web` compares with: intended differences, and the code last found in step |
| `main.ts` | Entry point: starts `src/main.ts`, adds what only a browser needs |
| `app/` | Stand-ins for app modules: `platform.ts`, `vaults.ts`, `start.ts` |
| `tauri/` | Stand-ins for the `@tauri-apps/*` packages |
| `files/` | The file store, file picker, downloads and zip |
| `tests/`, `e2e/` | Unit and browser tests |
| `Caddyfile`, `Dockerfile`, `fly.toml` | Hosting |

To leave something out of the web version, add a constant to
[`src/platform.ts`](../src/platform.ts) and `app/platform.ts`. When the app
starts using another Tauri command or package, the web version needs a stand-in
for it, or a constant that hides the feature: commands it does not know fail
with “Not available in the web version”.

## Keeping in step with the desktop app

```bash
pnpm check:web            # exits 1 and says which side is ahead
pnpm check:web --live     # also whether the deployed site is this code
pnpm check:web --accept   # record changed code as in step, after comparing it
```

It reports native commands, events, packages and policy that only one side has,
and code written once for each side of which only one changed. Differences that
are meant to be there go in `parity.json` under `differences`, with the reason.
It does not run either app, so it cannot tell whether a stand-in *behaves* like
the original: that is what `pnpm test:web` is for.
