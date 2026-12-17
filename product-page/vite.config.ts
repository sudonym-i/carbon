import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';

/** Put the styles and the script in the page, so that one request draws it. */
const inline: Plugin = {
  name: 'inline',
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = bundle['index.html'];
    if (page?.type !== 'asset') return;
    let html = String(page.source);
    for (const [name, file] of Object.entries(bundle)) {
      const tag = name.endsWith('.css') ? new RegExp(`<link[^>]*href="/${name}"[^>]*>`) : name.endsWith('.js') ? new RegExp(`<script[^>]*src="/${name}"[^>]*></script>`) : null;
      if (!tag) continue;
      if (!tag.test(html)) this.error(`${name} is not in the page`);
      const code = String(file.type === 'chunk' ? file.code : file.source).trim();
      // The script goes last: a module waits for the page anyway.
      if (name.endsWith('.css')) html = html.replace(tag, () => `<style>${code}</style>`);
      else html = html.replace(tag, '').replace('</body>', () => `<script type="module">${code}</script></body>`);
      delete bundle[name];
    }
    page.source = html.replace(/\n\s*/g, '\n');
  },
};

/** Compress once here, at the best setting, and not on the server per visit. */
const compress: Plugin = {
  name: 'compress',
  writeBundle({ dir }) {
    for (const name of readdirSync(dir!).filter((f) => f.endsWith('.html'))) {
      const path = join(dir!, name);
      writeFileSync(`${path}.br`, brotliCompressSync(readFileSync(path)));
      writeFileSync(`${path}.gz`, gzipSync(readFileSync(path), { level: 9 }));
    }
  },
};

export default defineConfig({
  build: { assetsInlineLimit: 0, modulePreload: false, emptyOutDir: true },
  plugins: [inline, compress],
});
