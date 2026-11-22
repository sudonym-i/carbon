/**
 * Compiles every reference example, every settings field and every template with the bundled
 * Typst compiler (typst.ts in Node), so the lookup panel never shows an example
 * that fails. Run: node scripts/check-typst.mjs
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { reference, symbols } from '../src/typst/reference.ts';
import { sections, toPreamble } from '../src/typst/settings.ts';
import { templatePreamble, templates } from '../src/typst/templates.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const { $typst, TypstSnippet } = await import(`${root}node_modules/@myriaddreamin/typst.ts/dist/esm/contrib/snippet.mjs`);
const wasm = readFileSync(`${root}node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm`);
$typst.setCompilerInitOptions({ getModule: () => wasm });

// Packages: the same loader as the app (minus IndexedDB): imports are
// downloaded, with their dependencies, before each compilation.
const { prefetchPackages } = await import('../src/typst/packages.ts');
const { packageProviders } = await import('../src/typst/packageProviders.ts');
// The fonts bundled with the app (src/typst/fonts), not the CDN defaults.
const fontDir = `${root}src/typst/fonts/`;
const fonts = readdirSync(fontDir).filter((f) => /\.(otf|ttf)$/.test(f)).map((f) => new Uint8Array(readFileSync(fontDir + f)));
$typst.use(TypstSnippet.disableDefaultFontAssets(), TypstSnippet.preloadFonts(fonts), ...packageProviders());

const errMsg = (e) => {
  const raw = String(e);
  const m = [...raw.matchAll(/message: "((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]);
  return m.length ? m.join('; ') : raw.slice(0, 200);
};
let failures = 0;
async function check(label, src) {
  try {
    await prefetchPackages(src);
    await $typst.svg({ mainContent: src });
  } catch (e) {
    failures++;
    console.log(`✗ ${label}: ${errMsg(e)}`);
  }
}

for (const e of reference) await check(`reference ${e.name}`, e.example);
// Symbol glyphs must be what the compiler produces for the name (variation selectors aside).
const codes = (s) => [...s].map((c) => c.codePointAt(0)).filter((c) => c !== 0xfe0e && c !== 0xfe0f).join(',');
for (let i = 0; i < symbols.length; i += 50) {
  const chunk = symbols.slice(i, i + 50);
  await check(
    `symbols ${chunk[0].name}…`,
    chunk.map((s) => `#assert.eq(str(sym.${s.name}).codepoints().map(c => c.to-unicode()).filter(c => c != 0xfe0e and c != 0xfe0f).map(str).join(","), "${codes(s.char)}", message: "${s.name}")`).join('\n'),
  );
}

const sample = (f) => {
  if (f.type === 'bool') return true;
  if (f.type === 'select') return f.options[0][0];
  if (f.type === 'color') return '#336699';
  if (f.type === 'int') return '2';
  if (f.type === 'font') return 'Libertinus Serif, DejaVu Sans Mono';
  if (f.type === 'list') return 'one, two';
  if (f.type === 'content') return '*X*';
  if (f.type === 'length') return f.key === 'stroke' ? '0.5pt + gray' : f.key === 'spacing' && f.label === 'Word spacing' ? '120%' : '1cm';
  return f.suggest?.[0] ?? 'Sample';
};
const body = '= Heading\n- item\n+ item\n/ T: d\n$ x $\n#figure(rect(), caption: [c])\n#table(columns: 2)[a][b]\n#outline()\n#footnote[f] #quote[q] `raw` *b*';
for (const sec of sections) {
  for (const f of sec.fields) {
    const values = { [`${sec.id}.${f.key}`]: sample(f) };
    for (const mode of ['export', 'preview']) {
      const pre = toPreamble({ values, custom: '' }, mode);
      await check(`setting ${sec.id}.${f.key} (${mode}) → ${pre || '(none)'}`, `${pre}\n${body}`);
    }
  }
}
// A margin dictionary combining several keys.
const combo = toPreamble({ values: { 'page.margin': '2cm', 'page.margin.x': '1cm', 'page.margin.inside': '3cm' }, custom: '' }, 'export');
console.log('combined margin →', combo);
await check('combined margin', `${combo}\n${body}`);

for (const t of templates) await check(`template ${t.id}`, `${templatePreamble(t, 'Note "x"')}\n${body}`);

console.log(failures ? `\n${failures} failure(s)` : `\nAll ${reference.length} examples, ${symbols.length} symbols and ${sections.reduce((n, s) => n + s.fields.length, 0)} settings compile.`);
process.exit(failures ? 1 : 0);
