/** `@tauri-apps/plugin-opener` in the browser. */
export async function openUrl(url: string | URL): Promise<void> {
  // Notes can link to anything, and `javascript:` would run here.
  if (!/^(https?|mailto):/i.test(String(url))) throw new Error(`Not a web link: ${url}`);
  window.open(url, '_blank', 'noopener');
}

/** Never offered: see HAS_FILE_MANAGER in ../app/platform.ts. */
export async function revealItemInDir(): Promise<void> {
  throw new Error('Not available in the web version');
}
