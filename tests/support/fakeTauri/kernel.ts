/**
 * Fake Python kernels behind `kernel_*`, `python_check` and `pip_*`.
 *
 * By default a tiny line interpreter stands in for Python, enough to drive the
 * UI: `print("…")`, `input("…")` (answer is echoed), `raise …`, and `#svg` /
 * `#png` lines that produce a plot. Tests replace `onExec` to script anything else.
 */

export type KernelOutput =
  | { kind: 'text' | 'result' | 'error'; text: string }
  | { kind: 'svg'; data: string }
  | { kind: 'png'; data: string };

export interface Done {
  id: string;
  ok: boolean;
  count: number;
  outputs: KernelOutput[];
}

export interface ExecContext {
  kernel: string;
  runId: string;
  count: number;
  /** Stream text as the kernel would (also add it to `outputs` yourself). */
  stream(text: string): void;
  /** Ask for `input()`; resolves with the reply (null = EOF). */
  input(prompt: string, password?: boolean): Promise<string | null>;
  /** Resolves when the cell is interrupted. */
  interrupted: Promise<void>;
}

export type ExecHandler = (code: string, ctx: ExecContext) => Promise<Omit<Done, 'id' | 'count'>> | Omit<Done, 'id' | 'count'>;

export const TINY_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="120pt" height="80pt" viewBox="0 0 120 80"><rect width="120" height="80" fill="#4a90d9"/></svg>';
// 1×1 transparent PNG.
export const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const lit = (s: string) => {
  const m = /^\s*(["'])(.*)\1\s*$/.exec(s);
  return m ? m[2] : s.trim();
};

export const defaultExec: ExecHandler = async (code, ctx) => {
  const outputs: KernelOutput[] = [];
  const text = (t: string) => {
    ctx.stream(t);
    const last = outputs[outputs.length - 1];
    if (last && last.kind === 'text') last.text += t;
    else outputs.push({ kind: 'text', text: t });
  };
  for (const line of code.split('\n')) {
    let m: RegExpExecArray | null;
    if ((m = /^print\((.*)\)\s*$/.exec(line))) text(lit(m[1]) + '\n');
    else if ((m = /^(?:\w+\s*=\s*)?input\((.*)\)\s*$/.exec(line))) {
      const answer = await ctx.input(lit(m[1] || '""'));
      if (answer === null) {
        outputs.push({ kind: 'error', text: 'EOFError: EOF when reading a line\n' });
        return { ok: false, outputs };
      }
      text(`you said ${answer}\n`);
    } else if ((m = /^raise\s+(.*)$/.exec(line))) {
      outputs.push({ kind: 'error', text: `Traceback (most recent call last):\n  File "<cell>", line 1\n${m[1]}\n` });
      return { ok: false, outputs };
    } else if (/^#\s*svg\b/.test(line)) outputs.push({ kind: 'svg', data: TINY_SVG });
    else if (/^#\s*png\b/.test(line)) outputs.push({ kind: 'png', data: TINY_PNG });
    else if ((m = /^sleep\((\d+)\)$/.exec(line))) {
      const ms = Number(m[1]);
      const stopped = await Promise.race([new Promise((r) => setTimeout(() => r(false), ms)), ctx.interrupted.then(() => true)]);
      if (stopped) {
        outputs.push({ kind: 'error', text: 'KeyboardInterrupt\n' });
        return { ok: false, outputs };
      }
    } else if (line.trim() && !line.trim().startsWith('#') && !/^\w+\s*=/.test(line)) outputs.push({ kind: 'result', text: line.trim() });
  }
  return { ok: true, outputs };
};

interface Kernel {
  id: string;
  count: number;
  pendingInput: ((v: string | null) => void) | null;
  interrupt: (() => void) | null;
}

export class FakeKernels {
  onExec: ExecHandler = defaultExec;
  /** What `python_check` reports; set to an Error to make it fail. */
  python: { path: string; version: string; matplotlib: boolean; env: string | null; shared: boolean } | Error = {
    path: '/usr/bin/python3',
    version: '3.12.0',
    matplotlib: true,
    env: null,
    shared: false,
  };
  /** Make `kernel_start` fail with this message. */
  startError: string | null = null;
  packages: { name: string; version: string }[] = [];
  readonly kernels = new Map<string, Kernel>();
  readonly log: { cmd: string; args: unknown }[] = [];

  constructor(private emit: (event: string, payload: unknown) => void) {}

  handle(cmd: string, args: any): unknown {
    this.log.push({ cmd, args });
    switch (cmd) {
      case 'python_check':
        if (this.python instanceof Error) throw this.python.message;
        return this.python;
      case 'pip_run':
        return this.pip(args.args as string[], args.uninstall as boolean);
      case 'pip_list':
        return this.packages;
      case 'kernel_start':
        if (this.startError) throw this.startError;
        if (!this.kernels.has(args.id)) this.kernels.set(args.id, { id: args.id, count: 0, pendingInput: null, interrupt: null });
        return args.id;
      case 'kernel_exec':
        return this.exec(args.id, args.runId, args.code);
      case 'kernel_input': {
        const k = this.kernels.get(args.id);
        if (!k) throw 'The kernel is not running.';
        const resolve = k.pendingInput;
        k.pendingInput = null;
        resolve?.(args.value ?? null);
        return null;
      }
      case 'kernel_interrupt':
        this.kernels.get(args.id)?.interrupt?.();
        return null;
      case 'kernel_shutdown':
        this.kernels.delete(args.id);
        return null;
      case 'kernel_shutdown_all':
        this.kernels.clear();
        return null;
    }
    throw new Error(`fake kernel: unknown command ${cmd}`);
  }

  private async pip(names: string[], uninstall: boolean) {
    for (const n of names) {
      this.emit('pip-output', { line: `${uninstall ? 'Uninstalling' : 'Installing'} ${n}` });
      if (uninstall) this.packages = this.packages.filter((p) => p.name !== n);
      else if (!this.packages.some((p) => p.name === n)) this.packages.push({ name: n, version: '1.0.0' });
    }
  }

  private async exec(id: string, runId: string, code: string): Promise<Done> {
    const k = this.kernels.get(id);
    if (!k) throw 'The kernel is not running.';
    const count = ++k.count;
    let onInterrupt!: () => void;
    const interrupted = new Promise<void>((r) => (onInterrupt = r));
    k.interrupt = onInterrupt;
    const ctx: ExecContext = {
      kernel: id,
      runId,
      count,
      interrupted,
      stream: (text) => this.emit('kernel-output', { id: runId, text }),
      input: (prompt, password = false) =>
        new Promise((resolve) => {
          k.pendingInput = resolve;
          this.emit('kernel-input', { id: runId, prompt, password });
        }),
    };
    try {
      const r = await this.onExec(code, ctx);
      return { id: runId, count, ...r };
    } finally {
      k.interrupt = null;
    }
  }
}
