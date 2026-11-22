/**
 * Shared format for performance results: perf/results/<suite>.json maps a
 * metric name to { median, p95, min, max, n, unit }. scripts/perf-report.mjs
 * compares these against perf/budgets.json.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface Metric {
  median: number;
  p95: number;
  min: number;
  max: number;
  n: number;
  unit: string;
}

const HERE: string = (import.meta as any).dirname ?? __dirname;
export const RESULTS_DIR = resolve(HERE, '../../perf/results');

export function summarize(samples: number[], unit: string): Metric {
  const s = [...samples].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
  const r = (x: number) => Number(x.toPrecision(4));
  return { median: r(q(0.5)), p95: r(q(0.95)), min: r(s[0]), max: r(s[s.length - 1]), n: s.length, unit };
}

/** Merge metrics into perf/results/<suite>.json. */
export function record(suite: string, metrics: Record<string, Metric>) {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const file = resolve(RESULTS_DIR, `${suite}.json`);
  const prev = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  writeFileSync(file, JSON.stringify({ ...prev, ...metrics }, null, 2) + '\n');
}

/** Time `fn` `runs` times (after `warmup` runs); returns samples in ms. */
export async function time(fn: () => unknown, runs = 10, warmup = 1): Promise<number[]> {
  for (let i = 0; i < warmup; i++) await fn();
  const out: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    out.push(performance.now() - t0);
  }
  return out;
}

/**
 * Micro-benchmark: runs `fn` in batches sized so each sample takes ≥ 1 ms,
 * for at least `minTime` ms and `minSamples` samples. Returns ms per call.
 */
export function benchmark(fn: () => unknown, { minTime = 300, minSamples = 15 } = {}): number[] {
  for (let i = 0; i < 3; i++) fn(); // warm up the JIT
  let batch = 1;
  for (;;) {
    const t0 = performance.now();
    for (let i = 0; i < batch; i++) fn();
    if (performance.now() - t0 >= 1 || batch >= 1 << 20) break;
    batch *= 2;
  }
  const samples: number[] = [];
  const start = performance.now();
  while (samples.length < minSamples || performance.now() - start < minTime) {
    const t0 = performance.now();
    for (let i = 0; i < batch; i++) fn();
    samples.push((performance.now() - t0) / batch);
  }
  return samples;
}
