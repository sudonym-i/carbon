/** A note, an image or a package from someone else must not get anything into the app but pictures of text. */
import 'fake-indexeddb/auto';
import { useLocalWasm } from '../support/typst-wasm';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import * as render from '../../src/typst/render';

useLocalWasm();

const style = { color: '#222222', size: 16, width: 600 };
const EVIL = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" onload="alert(1)"><script>alert(2)</script>
<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(3)"/></body></foreignObject><a href="javascript:alert(4)"><rect width="10" height="10"/></a></svg>`;

/** Everything in rendered output that could run, load or lead somewhere. */
function active(svg: string): string[] {
  const out: string[] = [];
  const { body } = new Window().document;
  body.innerHTML = svg;
  for (const el of body.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase();
    if (['script', 'foreignobject', 'iframe', 'object', 'embed', 'img', 'style', 'animate', 'set'].includes(tag)) out.push(`<${tag}>`);
    for (const name of el.getAttributeNames()) {
      const value = el.getAttribute(name)!;
      if (/^on/i.test(name)) out.push(`${tag} ${name}=${value}`);
      if (/href$/i.test(name) && !value.startsWith('#') && !(tag === 'image' && value.startsWith('data:image/'))) out.push(`${tag} → ${value}`);
    }
  }
  return out;
}

describe('hostile notes', () => {
  it.each([
    ['a script link', '#link("javascript:alert(1)")[click]', []],
    ['one in disguise', '#link(" JaVaScRiPt:alert(1)")[a] #link("java\\nscript:alert(1)")[b] #link("data:text/html,<script>alert(1)</script>")[c] #link("file:///etc/passwd")[d]', []],
    ['a link that closes its attribute', '#link("https://example.com/\\"onclick=\\"alert(1)")[click]', ['a → https://example.com/"onclick="alert(1)']],
    ['web and mail links', '#link("https://example.com")[a] #link("mailto:a@example.com")[b]', ['a → https://example.com', 'a → mailto:a@example.com']],
    ['links within the document', '#set heading(numbering: "1.")\n#outline()\n= One <one>\nSee @one. #link(<one>)[there]', []],
    ['markup as text', '`<script>alert(1)</script>` \\<img src=x onerror=alert(1)\\>', []],
    ['markup in code', '#raw("</text></svg><img src=x onerror=alert(1)>", lang: "html", block: true)', []],
    ['markup in names', '#figure(kind: "</g><script>alert(1)</script>", supplement: "<img src=x onerror=alert(1)>", caption: "\\"><script>alert(1)</script>")[x]', []],
    ['an image with scripts', '#image("evil.svg", alt: "\\" onload=\\"alert(1)")', []],
    ['one made in the note', `#image(bytes(${JSON.stringify(EVIL)}), format: "svg")`, []],
  ])('%s', async (_what, source, links) => {
    render.setAssetLoader(async () => new TextEncoder().encode(EVIL));
    const result = await render.renderBlock(source, style, '');
    if ('error' in result) throw new Error(result.error);
    expect(result.svg).toMatch(/^<svg/);
    expect(active(result.svg)).toEqual(links);
  });
});
