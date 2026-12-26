/**
 * The built desktop app, end to end: the real window, disk, file watcher,
 * trash and Python, which e2e/ replaces with fakes. Linux and Windows only:
 * macOS offers no way to drive an app's web view.
 *
 *   node scripts/app-e2e.mjs <the carbon binary> [folder for screenshots]
 *
 * Needs `tauri-driver` (cargo install tauri-driver --locked) and the system's
 * web view driver: WebKitWebDriver (Debian: webkit2gtk-driver) on Linux, with a
 * display (xvfb-run) and a window manager; msedgedriver on Windows, of the
 * version of the WebView2 runtime, named by EDGEDRIVER when not on the PATH.
 *
 * On Linux the app gets a home folder of its own. On Windows it uses the
 * account's, so its recent files change: meant for CI there.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const windows = process.platform === 'win32';
if (!windows && process.platform !== 'linux') throw new Error('only Linux and Windows can drive the app');
const bin = resolve(process.argv[2] ?? '');
const shots = resolve(process.argv[3] ?? 'test-results/app');
if (!process.argv[2] || !existsSync(bin)) throw new Error(`no app at ${bin}`);
mkdirSync(shots, { recursive: true });

const PORT = 4744;
const PATIENCE = Number(process.env.CARBON_PATIENCE) || 30_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- a folder of notes

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'carbon-app-')));
// With a space and an accent: paths go through URLs, headers and globs on their way to the disk.
const root = join(home, 'My notés');
const at = (...p) => join(root, ...p);
mkdirSync(at('sub'), { recursive: true });
mkdirSync(at('assets'));
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
writeFileSync(at('assets', 'dot.png'), Buffer.from(PNG, 'base64'));
writeFileSync(at('Alpha.typ'), '= Alpha\n\nInline $a^2 + b^2$ math.\n\n$ integral_0^1 x dif x = 1/2 $\n\n#image("assets/dot.png", width: 2cm)\n\nEnd.\n');
writeFileSync(at('Cell.typ'), '```python\nimport os\nprint("answer", 6 * 7, "in", os.path.basename(os.getcwd()))\n```\n');
writeFileSync(at('Doomed.typ'), '= Doomed\n');
writeFileSync(at('sub', 'Beta.typ'), '= Beta\n');
const read = (...p) => (existsSync(at(...p)) ? readFileSync(at(...p), 'utf8') : '');

// ---------------------------------------------------------------- WebDriver

const env = { ...process.env };
if (!windows) {
  Object.assign(env, { HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local/share'), XDG_CACHE_HOME: join(home, '.cache') });
}
const edge = process.env.EDGEDRIVER;
const driver = spawn('tauri-driver', ['--port', `${PORT}`, '--native-port', `${PORT + 1}`, ...(edge ? ['--native-driver', edge] : [])], { env, stdio: 'inherit' });
const stopDriver = () => {
  if (windows) spawnSync('taskkill', ['/F', '/T', '/PID', `${driver.pid}`]);
  else driver.kill();
};

let session = '';
async function wd(method, path, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}${session && `/session/${session}`}${path}`, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60_000) }); // a page that hangs never answers
  const { value } = await res.json();
  if (value?.error) throw new Error(`${path}: ${value.message || value.error}`);
  return value;
}

async function launch(...args) {
  session = '';
  for (let tries = 0; ; tries++) {
    try {
      const caps = { alwaysMatch: { 'tauri:options': { application: bin, args }, ...(windows ? {} : { browserName: 'wry' }) } };
      session = (await wd('POST', '/session', { capabilities: caps })).sessionId;
      return;
    } catch (e) {
      if (tries >= 10) throw e;
      await sleep(1000);
    }
  }
}

/** Run a function in the page. */
const page = (fn, ...args) => wd('POST', '/execute/sync', { script: `return (${fn}).apply(null, arguments)`, args });

/** Wait until `check` gives something true, and give that. */
async function until(what, check, patience = PATIENCE) {
  const end = Date.now() + patience;
  for (let last; ; await sleep(100)) {
    try {
      const value = await check();
      if (value) return value;
      last = value;
    } catch (e) {
      last = e.message;
    }
    if (Date.now() > end) throw new Error(`waited ${patience / 1000} s for ${what} (last: ${last})`);
  }
}
const shows = (selector, text = '') =>
  until(`${selector}${text && ` with “${text}”`}`, () => page((s, t) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length > 0 && e.textContent.includes(t)), selector, text));

const KEYS = { Ctrl: '\uE009', Shift: '\uE008', Enter: '\uE007', End: '\uE010', ArrowDown: '\uE015' };
/** `press('Ctrl', 'n')`: hold all but the last. */
async function press(...keys) {
  const codes = keys.map((k) => KEYS[k] ?? k);
  const down = codes.map((value) => ({ type: 'keyDown', value }));
  const up = codes.toReversed().map((value) => ({ type: 'keyUp', value }));
  await wd('POST', '/actions', { actions: [{ type: 'key', id: 'keys', actions: [...down, ...up] }] });
}
const type = (text) => wd('POST', '/actions', { actions: [{ type: 'key', id: 'keys', actions: [...text].flatMap((value) => [{ type: 'keyDown', value }, { type: 'keyUp', value }]) }] });

async function click(selector, text = '') {
  await shows(selector, text);
  const { x, y } = await page(
    (s, t) => {
      const e = [...document.querySelectorAll(s)].find((e) => e.getClientRects().length > 0 && e.textContent.includes(t));
      e.scrollIntoView({ block: 'nearest' });
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.x + Math.min(r.width / 2, 200)), y: Math.round(r.y + r.height / 2) };
    },
    selector,
    text,
  );
  const move = { type: 'pointerMove', duration: 0, x, y };
  await wd('POST', '/actions', { actions: [{ type: 'pointer', id: 'mouse', actions: [move, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
}
const openNote = async (path) => {
  await click(`#panel-files [data-path="${path}"]`);
  await until(`${path} to open`, () => page((p) => !!document.querySelector(`#panel-files .active[data-path="${p}"]`), path));
};
/** Put the cursor at the end of the note. */
const toEnd = async () => {
  await click('.cm-content .cm-line');
  await press('Ctrl', 'End');
};
const screenshot = async (name) => {
  await sleep(400); // whatever is still fading in
  writeFileSync(join(shots, `${name}.png`), Buffer.from(await wd('GET', '/screenshot'), 'base64'));
};

/** Close the window the way its close button does. */
function closeWindow() {
  if (windows) return spawnSync('taskkill', ['/IM', 'carbon.exe'], { stdio: 'inherit' });
  return spawnSync('wmctrl', ['-F', '-c', titleNow], { stdio: 'inherit' });
}
let titleNow = '';
const running = () => {
  if (windows) return /carbon\.exe/i.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq carbon.exe'], { encoding: 'utf8' }).stdout);
  return spawnSync('pgrep', ['-x', 'carbon']).status === 0;
};
/** Python processes running Carbon's kernel script. */
const kernels = () => {
  const out = windows
    ? spawnSync('powershell', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'python*' -and $_.CommandLine -like '*carbon_kernel*' }).ProcessId"], { encoding: 'utf8' })
    : spawnSync('pgrep', ['-f', 'carbon_kernel.py'], { encoding: 'utf8' });
  return out.stdout.split(/\s+/).filter(Boolean).length;
};

// ---------------------------------------------------------------- checks

let failed = 0;
async function check(name, run) {
  const start = Date.now();
  try {
    await run();
    console.log(`ok    ${name} (${Date.now() - start} ms)`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${e.message}`);
    await screenshot(`failed ${name.replace(/[^\w ]/g, '')}`).catch(() => undefined);
  }
}

try {
  await sleep(1500);
  await launch(root);

  await check('opens the folder it was given', async () => {
    for (const p of ['Alpha.typ', 'Cell.typ']) await shows(`#panel-files [data-path="${p}"]`);
    await shows('#panel-files [data-dir="sub"]');
  });
  await check('Typst starts', () => until('the compiler', () => page(() => document.querySelector('#status-typst')?.dataset.state === 'ready'), 2 * PATIENCE));
  await check('math and an image from the disk render', async () => {
    await openNote('Alpha.typ');
    await shows('.cb-math svg');
    await shows('.cb-block svg');
    if (await page(() => document.querySelectorAll('.cb-error-msg').length)) throw new Error('an error shows in the note');
    await screenshot('note');
  });
  await check('typing is saved', async () => {
    await toEnd();
    await type('Typed here, é ü.');
    await until('the file', () => read('Alpha.typ').includes('Typed here, é ü.'));
    if (readdirSync(root).some((f) => f.endsWith('.tmp'))) throw new Error('a temporary file was left behind');
  });
  await check('a change by another program shows', async () => {
    writeFileSync(at('Alpha.typ'), read('Alpha.typ') + '\nFrom elsewhere.\n');
    await shows('.cm-content', 'From elsewhere.');
    writeFileSync(at('sub', 'New.typ'), '= New\n');
    await until('the new note', () => page(() => !!document.querySelector('#panel-files [data-path="sub/New.typ"]')));
  });
  await check('a new note, named', async () => {
    await press('Ctrl', 'n');
    await until('its name field', () => page(() => document.activeElement?.getAttribute('aria-label') === 'Note name'));
    await press('Ctrl', 'a');
    await type('Meeting notes');
    await press('Enter');
    await until('the file', () => existsSync(at('Meeting notes.typ')));
  });
  await check('a renamed folder keeps its notes', async () => {
    renameSync(at('sub'), at('moved'));
    await until('the folder', () => page(() => !!document.querySelector('#panel-files [data-path="moved/Beta.typ"]')));
  });
  await check('a Python cell runs', async () => {
    await openNote('Cell.typ');
    await click('.cm-line', 'print');
    await press('Shift', 'Enter');
    await until('its output', () => read('Cell.typ').includes('answer 42 in My not'), 2 * PATIENCE);
    if (!read('Cell.typ').includes('My notés')) throw new Error(`accents are lost: ${read('Cell.typ')}`);
    if (kernels() !== 1) throw new Error(`${kernels()} kernels are running`);
    await screenshot('python');
  });
  await check('the preview shows pages', async () => {
    await openNote('Alpha.typ');
    await press('Ctrl', 'e');
    await shows('.paper');
    await until('a drawn page', () => page(() => !!document.querySelector('.paper svg, .paper canvas, .paper img')));
    await screenshot('preview');
    await press('Ctrl', 'e');
    await shows('.cm-content');
  });
  await check('a deleted note goes to the trash', async () => {
    await openNote('Doomed.typ');
    await press('Ctrl', 'p');
    await shows('#palette-input');
    await type('delete note');
    await press('Enter');
    await click('dialog[open] button', 'Delete note');
    await until('the file to go', () => !existsSync(at('Doomed.typ')));
    if (!windows && !existsSync(join(home, '.local/share/Trash/files/Doomed.typ')) && !readdirSync('/').some((d) => d.startsWith('.Trash'))) throw new Error('it is not in the trash');
  });
  await check('closing the window saves what was typed last and stops Python', async () => {
    await openNote('Alpha.typ');
    await toEnd();
    await type('Last words.');
    titleNow = await wd('GET', '/title');
    // The window's title, not the page's: the two are set separately.
    if (!windows) titleNow = spawnSync('sh', ['-c', "wmctrl -l | cut -d' ' -f5-"], { encoding: 'utf8' }).stdout.trim().split('\n').at(-1);
    closeWindow();
    await until('Carbon to quit', () => !running());
    if (!read('Alpha.typ').includes('Last words.')) throw new Error('the last words are lost');
    await until('Python to stop', () => kernels() === 0, 5000);
  });

  await wd('DELETE', '').catch(() => undefined);
  await launch();
  await check('starts again where it was', async () => {
    await shows('#panel-files [data-path="Alpha.typ"]');
    await shows('.tab.active', 'Alpha');
    await shows('.cm-content', 'Last words.');
  });
  await check('nothing was logged as an error', async () => {
    const toasts = await page(() => [...document.querySelectorAll('.toast-error')].map((t) => t.textContent));
    if (toasts.length) throw new Error(toasts.join(' | '));
  });
  await wd('DELETE', '').catch(() => undefined);
} finally {
  stopDriver();
  await sleep(500);
  rmSync(home, { recursive: true, force: true, maxRetries: 20 });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
