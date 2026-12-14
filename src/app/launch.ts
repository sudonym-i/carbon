/**
 * Launch milestones, as `performance` marks (`carbon:shell`, `carbon:note`,
 * `carbon:equation`, `carbon:typst`). The perf suite reads them from the page;
 * in the real app they go to the native side once, which drops them unless it
 * was started with `CARBON_LAUNCH_LOG=<file>` (see scripts/launch-time.mjs).
 */
import { invoke } from '@tauri-apps/api/core';

type Milestone = 'shell' | 'note' | 'equation' | 'typst';
const reached = new Set<Milestone>();

/** Note that a milestone was reached (the first time only). */
export function milestone(name: Milestone) {
  if (reached.has(name)) return;
  reached.add(name);
  performance.mark(`carbon:${name}`);
}

/** The same, at the next frame: when what was just put in the DOM is painted. */
export function milestonePainted(name: Milestone) {
  if (!reached.has(name)) requestAnimationFrame(() => milestone(name));
}

/** Hand the milestones to the native side, as milliseconds since the Unix epoch. */
export function reportLaunch() {
  const marks = performance.getEntriesByType('mark').filter((m) => m.name.startsWith('carbon:'));
  const at = Object.fromEntries(marks.map((m) => [m.name.slice('carbon:'.length), performance.timeOrigin + m.startTime]));
  at.page = performance.timeOrigin;
  invoke('launch_milestones', { at }).catch(() => undefined);
}
