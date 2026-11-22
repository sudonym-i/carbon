/**
 * The compiler's fonts (Libertinus Serif, New Computer Modern + Math, DejaVu
 * Sans Mono) ship with the app, so nothing is downloaded at first launch.
 * Licenses: ./fonts/NOTICE.
 */
const urls = import.meta.glob<string>('./fonts/*.{otf,ttf}', { query: '?url', import: 'default', eager: true });

/** URL of every bundled font file. */
export const bundledFonts: string[] = Object.values(urls);

/** Bundled fonts by file name (`NewCMMath-Book.otf` → URL). */
export const fontUrls: Record<string, string> = Object.fromEntries(Object.entries(urls).map(([path, url]) => [path.slice('./fonts/'.length), url]));
