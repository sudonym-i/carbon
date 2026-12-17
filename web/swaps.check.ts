/** Never runs: has the type checker compare each replacement in swaps.ts with the original. */
import * as platform from './app/platform';
import * as start from './app/start';
import * as vaults from './app/vaults';
import * as opener from './tauri/plugin-opener';

platform satisfies typeof import('../src/platform');
start satisfies typeof import('../src/app/start');
vaults satisfies Pick<typeof import('../src/app/vaults'), keyof typeof vaults>;
opener satisfies Pick<typeof import('@tauri-apps/plugin-opener'), keyof typeof opener>;
