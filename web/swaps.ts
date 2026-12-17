/** Which modules the web build replaces, and with what. Paths from the repository's root. */

/** Desktop packages. */
export const packages = {
  '@tauri-apps/api/core': 'web/tauri/core.ts',
  '@tauri-apps/api/event': 'web/tauri/event.ts',
  '@tauri-apps/api/webview': 'web/tauri/webview.ts',
  '@tauri-apps/api/window': 'web/tauri/window.ts',
  '@tauri-apps/plugin-dialog': 'web/tauri/plugin-dialog.ts',
  '@tauri-apps/plugin-fs': 'web/tauri/plugin-fs.ts',
  '@tauri-apps/plugin-opener': 'web/tauri/plugin-opener.ts',
};

/** App modules that differ. Anything small enough for a constant goes in platform.ts instead. */
export const modules = {
  'src/platform.ts': 'web/app/platform.ts',
  'src/app/start.ts': 'web/app/start.ts',
  'src/app/vaults.ts': 'web/app/vaults.ts',
};
