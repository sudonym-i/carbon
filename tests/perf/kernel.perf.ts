/** The real Python kernel (src-tauri/kernel/carbon_kernel.py). Results → perf/results/kernel.json */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, describe, it } from 'vitest';
import { record, summarize, time, type Metric } from '../support/perf';

const HERE: string = (import.meta as any).dirname ?? __dirname;
const script = resolve(HERE, '../../src-tauri/kernel/carbon_kernel.py');
const results: Record<string, Metric> = {};
afterAll(() => record('kernel', results));

describe('kernel', () => {
  it('a cell printing 100,000 lines', async () => {
    const child = spawn('python3', ['-u', script], { stdio: ['pipe', 'pipe', 'ignore'] });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const until = async (type: string) => {
      for (;;) {
        const { value, done } = await lines.next();
        if (done) throw new Error('The kernel exited');
        if (value.startsWith(`{"type": "${type}"`)) return;
      }
    };
    await until('ready');
    const run = () => {
      child.stdin.write(JSON.stringify({ id: 'r', code: 'for i in range(100_000): print("line of output", i)' }) + '\n');
      return until('done');
    };
    results['print 100,000 lines'] = summarize(await time(run, 3), 'ms');
    child.kill();
  });
});
