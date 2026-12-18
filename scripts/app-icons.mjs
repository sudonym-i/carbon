/**
 * Draws Carbon's app icons: the element tile (6, C, 12.011) on the product
 * page's grounds. Each is HTML on a 200 px tile, in the page's Saint face,
 * with its fresco and chalk study where used; Chromium
 * renders it at 1024 px with the macOS margin and shadow.
 *
 *   node scripts/app-icons.mjs
 *
 * Writes src/app-icons/<id>.png (512 px, the icons the user can pick) and
 * the default design at 1024 px to the path given by --default-out (for
 * `tauri icon`, assets/logo-1024.png and the favicons).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { APP_ICONS, DEFAULT_ICON } from '../src/app/appIcons.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dataUrl = (path, type) => `data:${type};base64,${readFileSync(join(root, path)).toString('base64')}`;
const SAINT = dataUrl('product-page/fonts/saint.woff2', 'font/woff2');
const STUDY = dataUrl('product-page/images/study.webp', 'image/webp');
const FRESCO = dataUrl('product-page/images/flight.webp', 'image/webp');

const CREAM = '#f3efe6';
const BLACK = '#0b0b0b';
const SANS = `'Helvetica Neue', Helvetica, Arial, sans-serif`;
const fill = 'position: absolute; inset: 0';
const center = `${fill}; display: flex; align-items: center; justify-content: center`;
const letter = (size, color, shift, extra = '') =>
  `<span style="font-size: ${size}px; line-height: 1; color: ${color}; transform: translateY(${shift}px); ${extra}">C</span>`;
const study = `<img src="${STUDY}" style="position: absolute; left: -10px; top: -10px; width: 620px; filter: brightness(1.15) contrast(0.9)">`;
const fresco = `<img src="${FRESCO}" style="position: absolute; left: -150px; top: -40px; width: 560px">`;

/** The periodic-table tile, VII on the design canvas, and its variations. */
function element(o = {}) {
  const e = {
    bg: CREAM, fg: BLACK, frame: BLACK, frameW: 3, radius: 34, inset: 12, num: 34, size: 150, shift: 0, weightBottom: 24,
    border: true, weight: true, name: false, back: '',
    ...o,
  };
  return `<div style="${fill}; background: ${e.bg}; color: ${e.fg}">${e.back}
    ${e.border ? `<div style="position: absolute; inset: ${e.inset}px; border: ${e.frameW}px solid ${e.frame}; border-radius: ${e.radius}px"></div>` : ''}
    <span style="position: absolute; left: 30px; top: 22px; font: 700 ${e.num}px/1 ${SANS}">6</span>
    <div style="${center}">${letter(e.size, e.fg, e.shift)}</div>
    ${e.weight ? `<span style="position: absolute; left: 0; right: 0; bottom: ${e.weightBottom}px; text-align: center; font: 600 21px/1 ${SANS}; letter-spacing: 0.02em">12.011</span>` : ''}
    ${e.name ? `<span style="position: absolute; left: 0; right: 0; bottom: 22px; text-align: center; font-size: 30px; line-height: 1">Carbon</span>` : ''}
  </div>`;
}
const dark = { bg: BLACK, fg: CREAM, frame: CREAM, shift: 6, weightBottom: 20 };
const bare = { border: false, weight: false, num: 40, size: 178, shift: 16 };

const designs = {
  'element-dark': () => element(dark),
  element: () => element(),
  'element-paper': () => element({ bg: '#8d8b86', fg: '#1a1918', frame: '#1a1918', back: study }),
  'element-name': () => element({ name: true, weight: false, size: 132, shift: -6 }),
  'element-bare': () => element(bare),
  'element-bare-dark': () => element({ ...dark, ...bare }),
  'element-fresco': () => element({ bg: BLACK, fg: CREAM, frame: CREAM, back: `${fresco}<div style="${fill}; background: rgba(11,11,11,0.68)"></div>` }),
};

const missing = APP_ICONS.filter((i) => !designs[i.id]);
if (missing.length) throw new Error(`no design for ${missing.map((i) => i.id).join(', ')}`);

/** A 1024 px macOS icon: an 824 px tile, 100 px in, with the system’s shadow. `zoom` scales the offsets too. */
const page = (body) => `<!doctype html><html><head><style>
  @font-face { font-family: Saint; src: url(${SAINT}) format('woff2'); }
  html, body { margin: 0; background: transparent; }
  #icon { width: 1024px; height: 1024px; position: relative; }
  #tile { position: absolute; left: calc(100px / 4.12); top: calc(100px / 4.12); width: 200px; height: 200px; zoom: 4.12; overflow: hidden;
    border-radius: 45px; font-family: Saint, serif; box-shadow: 0 2.4px 6px rgba(0,0,0,0.3), 0 0 0 0.25px rgba(243,239,230,0.12) inset; }
  #tile img { max-width: none; }
</style></head><body><div id="icon"><div id="tile">${body}</div></div></body></html>`;

const args = process.argv.slice(2);
const at = args.indexOf('--default-out');
const defaultOut = at >= 0 ? args[at + 1] : null;
const outDir = join(root, 'src/app-icons');
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
try {
  for (const scale of [1, 0.5]) {
    const tab = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: scale });
    for (const { id } of APP_ICONS) {
      if (scale === 1 && (id !== DEFAULT_ICON || !defaultOut)) continue;
      await tab.setContent(page(designs[id]()), { waitUntil: 'load' });
      await tab.evaluate(() => document.fonts.ready);
      const png = await tab.locator('#icon').screenshot({ omitBackground: true });
      writeFileSync(scale === 1 ? defaultOut : join(outDir, `${id}.png`), png);
    }
    await tab.close();
  }
} finally {
  await browser.close();
}
console.log(`Drew ${APP_ICONS.length} icons in src/app-icons${defaultOut ? ` and ${DEFAULT_ICON} at 1024 px in ${defaultOut}` : ''}.`);
