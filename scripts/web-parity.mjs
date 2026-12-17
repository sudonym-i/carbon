/**
 * Are the desktop app and the web version (web/) still in step? The desktop app
 * is the reference. Both are built from src/, so they can only drift apart in:
 *  - what the desktop app offers natively: Rust commands and events, Tauri
 *    packages, content security policy;
 *  - code written once for each (swaps.ts, and `counterparts` in parity.json),
 *    when one side has changed since the two were last compared;
 *  - the deployed site, when it is older than the code (--live).
 *
 *   node scripts/web-parity.mjs            # check the code
 *   node scripts/web-parity.mjs --live     # also build the web version and compare it with the deployed one
 *   node scripts/web-parity.mjs --accept   # after comparing changed counterparts: record them as in step
 *
 * Differences that are meant to be there are listed in web/parity.json with the
 * reason. Exits 1 if the versions have drifted apart, 2 if it could not tell.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';
import { modules, packages } from '../web/swaps.ts';

const SITE = 'https://carbon-editor-web.fly.dev/';
const PARITY = 'web/parity.json';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const filesIn = (dir, ext) => readdirSync(join(root, dir), { recursive: true }).filter((f) => f.endsWith(ext)).map((f) => `${dir}/${f.replaceAll('\\', '/')}`);

/** The check no longer understands the code it reads: better to stop than to report all is well. */
function cannotTell(why) {
  console.error(`Could not compare the versions: ${why}`);
  process.exit(2);
}
process.on('uncaughtException', (e) => cannotTell(e.message));

const args = process.argv.slice(2);
const unknown = args.find((a) => !['--live', '--accept'].includes(a));
if (unknown) cannotTell(`unknown option ${unknown}`);

const parity = JSON.parse(read(PARITY));
const ahead = { desktop: [], web: [], unclear: [] };

// ---------------------------------------------------------------- reading code

const parsed = new Map();
function parse(path) {
  if (!parsed.has(path)) {
    const result = parseSync(path, read(path));
    if (result.errors.length) cannotTell(`${path}: ${result.errors[0].message}`);
    parsed.set(path, result);
  }
  return parsed.get(path);
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (node.type) visit(node);
  for (const value of Object.values(node)) walk(value, visit);
}

const keysOf = (object) => object.properties.map((p) => p.key?.name ?? p.key?.value).filter(Boolean);
const exportsOf = (path) => new Set(parse(path).module.staticExports.flatMap((e) => e.entries.map((x) => x.exportName.name)));

/** What src/ contributes to the web build: all of it but the replaced modules. */
const shared = filesIn('src', '.ts').filter((f) => !(f in modules));

// ---------------------------------------------------------------- what each side offers

/** Report what only one side has, unless parity.json lists it. `kind` starts the entry's name there. */
const listed = new Set();
function compare(kind, desktop, web, describe) {
  for (const [side, has, other] of [['desktop', desktop, web], ['web', web, desktop]]) {
    for (const name of has) {
      if (other.has(name)) continue;
      const id = `${kind} ${name}`;
      if (id in parity.differences) listed.add(id);
      else ahead[side].push({ id, text: describe(name, side) });
    }
  }
}

function checkCommandsAndEvents() {
  const rust = filesIn('src-tauri/src', '.rs').map(read);
  const handler = rust.join('\n').match(/generate_handler!\[([^\]]+)\]/)?.[1].replace(/\/\/.*/g, '');
  if (!handler) cannotTell('no generate_handler![…] in src-tauri/src');
  const native = new Set(handler.split(',').map((c) => c.trim().split('::').pop()).filter(Boolean));

  let web;
  walk(parse('web/tauri/core.ts').program, (n) => {
    if (n.type === 'VariableDeclarator' && n.id.name === 'commands' && n.init?.type === 'ObjectExpression') web = new Set(keysOf(n.init));
  });
  if (!web) cannotTell('no `commands` in web/tauri/core.ts');

  const callers = new Map();
  for (const path of shared) {
    walk(parse(path).program, (n) => {
      if (n.type !== 'CallExpression' || n.callee.name !== 'invoke') return;
      const name = n.arguments[0]?.value;
      callers.set(name, [...new Set([...(callers.get(name) ?? []), path])]);
    });
  }
  compare('command', native, web, (name, side) =>
    side === 'web'
      ? `web/tauri/core.ts has the command \`${name}\`, which the desktop app does not`
      : `the native command \`${name}\` has no stand-in in web/tauri/core.ts${callers.has(name) ? `; called in ${callers.get(name).join(', ')}, where it fails unless src/platform.ts hides it` : ''}`,
  );

  const events = new Set(rust.flatMap((code) => [...code.matchAll(/\.emit(?:_to|_filter)?\(\s*"([^"]+)"/g)].map((m) => m[1])));
  compare('event', events, new Set(), (name) => `the native event \`${name}\` never reaches the web version`);
}

/** Every name the shared code imports from a replaced package or module, and every method it calls on the window. */
function checkStandIns() {
  const used = new Map();
  const use = (from, standIn, name, path) => {
    const id = `${from} ${name}`;
    used.set(id, { from, standIn, name, paths: [...(used.get(id)?.paths ?? []), path] });
  };
  for (const path of shared) {
    const { module, program } = parse(path);
    for (const { moduleRequest, entries } of module.staticImports) {
      const from = moduleRequest.value;
      if (!from.startsWith('@tauri-apps/')) continue;
      for (const e of entries) if (!e.isType) use(from, packages[from], e.importName.name ?? '*', path);
    }
    walk(program, (n) => {
      if (n.type !== 'MemberExpression' || n.object.type !== 'CallExpression') return;
      const from = { getCurrentWindow: '@tauri-apps/api/window', getCurrentWebview: '@tauri-apps/api/webview' }[n.object.callee.name];
      if (from) use(from, packages[from], `${n.object.callee.name}().${n.property.name}`, path);
    });
  }
  for (const { from, standIn, name, paths } of used.values()) {
    const where = `used in ${[...new Set(paths)].join(', ')}`;
    if (!standIn) {
      ahead.desktop.push({ id: `package ${from}`, text: `\`${from}\` has no stand-in in web/swaps.ts; ${where}` });
      continue;
    }
    const [call, method] = name.split('().');
    let has = name === '*' || exportsOf(standIn).has(call);
    if (has && method) {
      has = false;
      walk(parse(standIn).program, (n) => {
        if (n.type === 'VariableDeclarator' && n.id.name === call) walk(n.init, (o) => (has ||= o.type === 'ObjectExpression' && keysOf(o).includes(method)));
      });
    }
    if (!has) ahead.desktop.push({ id: `import ${from} ${name}`, text: `${standIn} lacks \`${name}\` of \`${from}\`; ${where}` });
  }
}

const webPolicy = () => read('web/Caddyfile').match(/Content-Security-Policy "(.+)"/)?.[1] ?? cannotTell('no Content-Security-Policy in web/Caddyfile');

function checkPolicy() {
  const each = (directives) => new Set(directives.flatMap(([name, sources]) => sources.map((s) => `${name} ${s}`)));
  const desktop = Object.entries(JSON.parse(read('src-tauri/tauri.conf.json')).app.security.csp).map(([name, v]) => [name, [v].flat().join(' ').split(/\s+/)]);
  const web = webPolicy().split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources]);
  compare('policy', each(desktop), each(web), (name, side) =>
    side === 'web' ? `web/Caddyfile has \`${name}\`, src-tauri/tauri.conf.json does not` : `src-tauri/tauri.conf.json allows \`${name}\`, web/Caddyfile does not`,
  );
}

// ---------------------------------------------------------------- code written twice

/** As git does, so that `git diff <hash> <file>` shows what changed. */
function hashOf(path) {
  if (!existsSync(join(root, path))) return 'missing';
  const bytes = readFileSync(join(root, path));
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

const counterparts = [...Object.entries(modules).map(([desktop, web]) => ({ desktop: [desktop], web: [web] })), ...parity.counterparts];

function checkCounterparts() {
  const changed = (path) => parity.reviewed[path] !== hashOf(path);
  for (const { desktop, web } of counterparts) {
    const [d, w] = [desktop.filter(changed), web.filter(changed)];
    if (!d.length && !w.length) continue;
    const side = !w.length ? 'desktop' : !d.length ? 'web' : 'unclear';
    const text = {
      desktop: `${d.join(', ')} changed, its counterpart ${web.join(', ')} did not`,
      web: `${w.join(', ')} changed, ${desktop.length ? `its counterpart ${desktop.join(', ')} did not` : 'which only the web version has'}`,
      unclear: `${d.join(', ')} and ${w.join(', ')} ${[...d, ...w].some((p) => p in parity.reviewed) ? 'changed on both sides' : 'have not been compared yet'}`,
    }[side];
    ahead[side].push({ id: `code ${[...d, ...w].join(' ')}`, text, changed: [...d, ...w], review: true });
  }
}

const diffCommand = (path) => {
  const old = parity.reviewed[path];
  try {
    git('cat-file', '-e', old);
    return `git diff ${old.slice(0, 10)} ${path}`;
  } catch {
    return null; // never recorded, or not in this clone
  }
};

// ---------------------------------------------------------------- the deployed site

/** Builds are reproducible and name files by content, so the page is the same only if everything is. */
async function checkLive() {
  const out = mkdtempSync(join(tmpdir(), 'carbon-web-'));
  let built;
  try {
    const vite = join(root, 'node_modules/vite/bin/vite.js');
    // `--mode test` skips compressing, as in web/playwright.config.ts.
    execFileSync(process.execPath, [vite, 'build', '-c', 'web/vite.config.ts', '--mode', 'test', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
    built = readFileSync(join(out, 'index.html'), 'utf8');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  const response = await fetch(SITE, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) cannotTell(`${SITE} answered ${response.status}`);
  const samePage = (await response.text()) === built;
  const samePolicy = response.headers.get('content-security-policy') === webPolicy();
  if (samePage && samePolicy) return console.log(`${SITE} is this code.\n`);

  const time = new Date(response.headers.get('last-modified') ?? NaN);
  const since = isNaN(time) ? '' : git('log', '--oneline', `--since=${time.toISOString()}`, '--', 'src', 'index.html', 'web', 'package.json', 'pnpm-lock.yaml', 'vite.config.ts');
  const what = samePage ? 'serves another security policy than web/Caddyfile' : 'is not built from this code';
  ahead[since ? 'desktop' : 'unclear'].push({
    id: 'live',
    text: `${SITE} ${what}${isNaN(time) ? '' : ` (it was built ${time.toISOString().slice(0, 16).replace('T', ' ')} UTC)`}`,
    notes: since ? ['Committed since:', ...since.split('\n').map((l) => `  ${l}`), 'Deploy with: pnpm web:deploy'] : ['No commits since: uncommitted or unpulled changes here, other installed packages, or a deploy from elsewhere'],
  });
}

// ---------------------------------------------------------------- report

if (args.includes('--accept')) {
  const paths = [...new Set(counterparts.flatMap((c) => [...c.desktop, ...c.web]))].sort();
  const gone = paths.find((p) => hashOf(p) === 'missing');
  if (gone) cannotTell(`${gone} does not exist`);
  parity.reviewed = Object.fromEntries(paths.map((p) => [p, hashOf(p)]));
  writeFileSync(join(root, PARITY), JSON.stringify(parity, null, 2) + '\n');
  console.log(`Recorded ${paths.length} files as in step in ${PARITY}. Commit it with the change.\n`);
}

checkCommandsAndEvents();
checkStandIns();
checkPolicy();
checkCounterparts();
if (args.includes('--live')) await checkLive();

const outdated = Object.keys(parity.differences).filter((id) => !listed.has(id));
const titles = { desktop: 'Desktop is ahead of web', web: 'Web is ahead of desktop', unclear: 'Differs, could be either' };
for (const [side, title] of Object.entries(titles)) {
  if (!ahead[side].length) continue;
  console.log(`${title}:`);
  for (const { text, changed = [], notes = [] } of ahead[side]) {
    console.log(`  ✗ ${text}`);
    for (const line of [...changed.map(diffCommand).filter(Boolean), ...notes]) console.log(`      ${line}`);
  }
  console.log();
}
if (outdated.length) console.log(`No longer a difference, remove from ${PARITY}:\n${outdated.map((id) => `  ✗ ${id}`).join('\n')}\n`);

const found = Object.values(ahead).flat();
if (found.some((f) => f.review)) console.log('Changed code: carry the change over if the other side needs it, then run `pnpm check:web --accept`.');
if (found.some((f) => /^(command|event|policy) /.test(f.id))) console.log(`Missing on one side on purpose: add it to \`differences\` in ${PARITY}, e.g. "${found.find((f) => /^(command|event|policy) /.test(f.id)).id}": "why".`);
if (found.length || outdated.length) process.exitCode = 1;
else console.log(`Desktop and web are in step, with ${listed.size} intended differences (${PARITY}).`);
