/**
 * Writes src/typst/fonts/info.json: the font metadata (family, variant,
 * coverage) the Typst compiler needs to pick a font, for every bundled font.
 * With it the app registers the fonts without downloading and parsing them at
 * startup; each file is read the first time a document uses it.
 * Run after adding or replacing a font: node scripts/font-info.mjs
 * (tests/typst/render.test.ts fails while the file is out of date.)
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = `${root}node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/`;
const wasm = await import(`${pkg}typst_ts_web_compiler.mjs`);
await wasm.default({ module_or_path: readFileSync(`${pkg}typst_ts_web_compiler_bg.wasm`) });

const dir = `${root}src/typst/fonts/`;
const builder = new wasm.TypstFontResolverBuilder();
const info = {};
for (const f of readdirSync(dir).filter((f) => /\.(otf|ttf)$/.test(f)).sort()) info[f] = builder.get_font_info(new Uint8Array(readFileSync(dir + f)));
writeFileSync(`${dir}info.json`, JSON.stringify(info) + '\n');
console.log(`wrote ${Object.keys(info).length} fonts to src/typst/fonts/info.json`);
