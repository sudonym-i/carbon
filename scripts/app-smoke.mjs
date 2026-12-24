/**
 * Drives the real release app (macOS) through what must never break: opening
 * from Finder, typing, saving, quitting, being killed, running Python and
 * exporting a PDF. What counts is what ends up on disk.
 *
 *   pnpm test:app
 *   node scripts/app-smoke.mjs [part of a check's name]   # once it is built
 *
 * Builds the "Carbon Perf" app first, which has its own identifier: your recent
 * files and tabs stay as they are. Keep your hands off the keyboard for the
 * minute it takes: the app comes to the front. Key presses go to that app only,
 * for which macOS wants the terminal to be allowed under Privacy & Security →
 * Accessibility.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const bin = process.env.CARBON_BIN ?? join(root, 'src-tauri/target/release/bundle/macos/Carbon Perf.app/Contents/MacOS/carbon');
const bundle = bin.replace(/\/Contents\/MacOS\/.*$/, '');
if (!existsSync(bin)) {
  console.error(`${bin} not found: run \`pnpm test:app\``);
  process.exit(1);
}
const pids = (pattern) => spawnSync('pgrep', ['-f', pattern], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number);
/** Only this build: matched by its full path. */
const running = () => pids(`^${bin.replace(/[.()]/g, '\\$&')}`);
if (running().length) {
  console.error(`${bundle} is running already: quit it first`);
  process.exit(1);
}
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'carbon-smoke-')));
const notes = join(tmp, 'notes');
mkdirSync(join(notes, 'sub'), { recursive: true });

// ---------------------------------------------------------------- driving

const KEYS = `
import Cocoa
guard AXIsProcessTrusted() else { exit(3) }
if (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool == true { exit(5) }
let pid = pid_t(CommandLine.arguments[1])!
func press(_ code: CGKeyCode, _ flags: CGEventFlags, _ text: String?) {
  for down in [true, false] {
    let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)!
    event.flags = flags
    if let text { event.keyboardSetUnicodeString(stringLength: text.utf16.count, unicodeString: Array(text.utf16)) }
    event.postToPid(pid)
    usleep(4000)
  }
}
func get(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
  var value: CFTypeRef?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}
func button(_ name: String, in element: AXUIElement) -> AXUIElement? {
  if get(element, kAXRoleAttribute) as? String == kAXButtonRole, [kAXTitleAttribute, kAXDescriptionAttribute, kAXIdentifierAttribute].contains(where: { get(element, $0) as? String == name }) { return element }
  for child in get(element, kAXChildrenAttribute) as? [AXUIElement] ?? [] {
    if let found = button(name, in: child) { return found }
  }
  return nil
}
for step in CommandLine.arguments.dropFirst(2) {
  if step.hasPrefix("text:") {
    for c in step.dropFirst(5) { press(0, [], String(c)) }
  } else if step.hasPrefix("button:") {
    var found: AXUIElement?
    for _ in 0..<50 {
      found = button(String(step.dropFirst(7)), in: AXUIElementCreateApplication(pid))
      if found != nil { break }
      usleep(100_000)
    }
    guard let found else { exit(4) }
    AXUIElementPerformAction(found, kAXPressAction as CFString)
  } else {
    let parts = step.split(separator: "+")
    var flags: CGEventFlags = []
    if parts.contains("cmd") { flags.insert(.maskCommand) }
    if parts.contains("shift") { flags.insert(.maskShift) }
    press(CGKeyCode(parts.last!)!, flags, nil)
  }
}
`;
const keys = join(tmp, 'keys');
writeFileSync(`${keys}.swift`, KEYS);
execFileSync('swiftc', [`${keys}.swift`, '-o', keys], { stdio: ['ignore', 'ignore', 'inherit'] });
// Without key presses, or a screen to paint on, none of this can work.
const stop = { 3: 'Not allowed to send key presses: System Settings → Privacy & Security → Accessibility.', 5: 'The screen is locked: windows are not painted then.' }[spawnSync(keys, ['0']).status];
if (stop) {
  console.error(stop);
  rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
}

const Q = 'cmd+12';
const P = 'cmd+35';
const N = 'cmd+45';
const RETURN = '36';
const ESCAPE = '53';
const RUN_ALL = 'cmd+shift+36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, test, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await test()) return;
  throw new Error(`timed out waiting for ${what}`);
};
const read = (p) => (existsSync(join(notes, p)) ? readFileSync(join(notes, p), 'utf8') : '');
const holds = (p, text) => until(`“${text}” in ${p}, which has ${JSON.stringify(read(p).slice(0, 200))}`, () => read(p).includes(text));

function press(...steps) {
  const [pid] = running();
  if (!pid) throw new Error('the app is not running');
  const { status } = spawnSync(keys, [String(pid), ...steps]);
  if (status === 4) throw new Error(`no such button: ${steps}`);
  if (status) throw new Error(`sending key presses failed (${status})`);
}
const type = (text) => press(`text:${text}`);

/** Open the app as Finder does, and wait until the note can be typed in. */
let launches = 0;
async function launch(...paths) {
  const log = join(tmp, `launch-${++launches}.json`);
  execFileSync('open', ['-n', '--env', `CARBON_LAUNCH_LOG=${log}`, '-a', bundle, ...paths]);
  await until('the app to show a note', () => existsSync(log), 20_000);
  await sleep(300);
}
const gone = () => until('the app to quit', () => !running().length);
async function quit() {
  press(Q);
  await gone();
}
/** Run a command from the palette. */
async function command(name) {
  press(P);
  await sleep(400);
  type(name);
  await sleep(400);
  press(RETURN);
}

// ---------------------------------------------------------------- checks

const checks = {
  async 'opens a folder from Finder and saves what is typed'() {
    await launch(notes);
    type('first words ');
    await holds('a.typ', 'first words ');
  },
  async 'saves what was typed right before ⌘Q'() {
    press('text:last words ', Q);
    await gone();
    await holds('a.typ', 'last words ');
  },
  async 'opens the same note again, and quits without touching it'() {
    const before = read('a.typ');
    await launch();
    await quit();
    if (read('a.typ') !== before) throw new Error('the note changed');
    await launch();
    type('third start ');
    await holds('a.typ', 'third start ');
  },
  async 'keeps an edit made by another program'() {
    writeFileSync(join(notes, 'a.typ'), read('a.typ') + '\nfrom elsewhere\n');
    await sleep(1500);
    type('and mine ');
    await holds('a.typ', 'and mine ');
    await holds('a.typ', 'from elsewhere');
  },
  async 'loses nothing that was saved when it is killed'() {
    type('before the kill ');
    await holds('a.typ', 'before the kill ');
    for (const pid of running()) process.kill(pid, 'SIGKILL');
    await gone();
    const text = read('a.typ');
    await launch();
    if (read('a.typ') !== text) throw new Error('the note changed');
    const left = readdirSync(notes).filter((f) => f.endsWith('.tmp'));
    if (left.length) throw new Error(`left behind: ${left}`);
  },
  async 'opens a note from Finder while it runs'() {
    execFileSync('open', ['-a', bundle, join(notes, 'sub/b.typ')]);
    await sleep(1500);
    if (running().length !== 1) throw new Error('started a second time');
    type('typed in b ');
    await holds('sub/b.typ', 'typed in b ');
  },
  async 'keeps Windows line endings, and a note whose name differs only in case'() {
    execFileSync('open', ['-a', bundle, join(notes, 'windows.typ')]);
    await sleep(1500);
    type('typed ');
    await holds('windows.typ', 'typed ');
    if (read('windows.typ').replace('typed ', '') !== WINDOWS) throw new Error(`more changed: ${JSON.stringify(read('windows.typ'))}`);
    const before = read('windows.typ');
    press(N);
    await sleep(800);
    press('text:WINDOWS', RETURN);
    await sleep(1000);
    if (read('windows.typ') !== before) throw new Error(`written over: ${JSON.stringify(read('windows.typ'))}`);
    press(ESCAPE);
  },
  async 'exports a PDF next to the note'() {
    execFileSync('open', ['-a', bundle, join(notes, 'sub/b.typ')]);
    await sleep(1500);
    await command('Export current note');
    press('button:Export PDF');
    // Save, in the system's own dialog. It runs in another process, so key presses don't reach it.
    press('button:OKButton');
    await until('sub/b.pdf', () => read('sub/b.pdf').startsWith('%PDF-') && read('sub/b.pdf').includes('%%EOF'), 20_000);
  },
  async 'runs Python, and stops all of it when quitting'() {
    execFileSync('open', ['-a', bundle, join(notes, 'cell.typ')]);
    await sleep(1500);
    press(RUN_ALL);
    await holds('ran.txt', 'yes');
    const mark = read('ran.txt').split(' ')[1];
    if (!pids(`^sleep ${mark}`).length) throw new Error('the cell started nothing');
    await quit();
    await until('what the cell started to stop', () => !pids(`^sleep ${mark}`).length, 5000);
  },
};

const WINDOWS = '\ufeff= Windows\r\n\r\ntext\r\n';
const duration = 100_000 + process.pid;
writeFileSync(join(notes, 'a.typ'), '= A\n\n');
writeFileSync(join(notes, 'sub/b.typ'), '= B\n\n');
writeFileSync(join(notes, 'windows.typ'), WINDOWS);
writeFileSync(join(notes, 'cell.typ'), `= Cell\n\n\`\`\`python\nimport subprocess\nsubprocess.Popen(["sleep", "${duration}"])\nopen("ran.txt", "w").write("yes ${duration}")\n\`\`\`\n`);

let failed = 0;
try {
  for (const [name, check] of Object.entries(checks)) {
    if (!name.includes(process.argv[2] ?? '')) continue;
    const start = Date.now();
    try {
      if (process.argv[2]) await launch(notes);
      await check();
      console.log(`✓ ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
    } catch (e) {
      failed++;
      console.log(`✗ ${name}: ${e.message}`);
      if (!running().length) await launch(notes).catch(() => undefined);
    }
  }
} finally {
  for (const pid of [...running(), ...pids(`^sleep ${duration}`)]) process.kill(pid, 'SIGKILL');
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
