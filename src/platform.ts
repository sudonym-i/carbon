/**
 * Where the desktop app and the web version (web/) differ. This is the desktop
 * side; the web build uses web/app/platform.ts in its place.
 */

/** Python cells can run. */
export const HAS_PYTHON: boolean = true;

/** Notes are files the user can also see in the system's file manager. */
export const HAS_FILE_MANAGER: boolean = true;

/** Shown for New note: browsers keep ⌘N for themselves. */
export const NEW_NOTE_KEYS: string = '⌘N';

/** What happens to deleted notes and folders, after “This note …”. */
export const DELETED: string = `will be moved to the ${/Win/i.test(navigator.platform) ? 'Recycle Bin' : 'Trash'}.`;

/** Where the app icon the user picks shows, after “Your choice shows ”. */
export const APP_ICON_SHOWN: string = /Mac/.test(navigator.platform)
  ? 'in the Dock while Carbon is open. Finder keeps the standard icon.'
  : 'on Carbon’s window and its taskbar button.';
