/** Frontend side of the Python kernels in `src-tauri/src/kernel.rs`. */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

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

export interface PythonInfo {
  path: string;
  version: string;
  matplotlib: boolean;
  /** The virtualenv / conda env the interpreter belongs to, if any. */
  env: string | null;
  /** Whether that env is the opened folder's shared `.venv`. */
  shared: boolean;
}

export interface Package {
  name: string;
  version: string;
}

export const pythonCheck = (python: string, root: string) => invoke<PythonInfo>('python_check', { python, root });
export const venvCreate = (root: string) => invoke<string>('venv_create', { root });
/** `pip install` / `pip uninstall -y` with `args` as typed, in the folder's environment. */
export const pipRun = (python: string, root: string, args: string[], uninstall = false) => invoke<void>('pip_run', { python, root, args, uninstall });
export const pipList = (python: string, root: string) => invoke<Package[]>('pip_list', { python, root });
export function onPipOutput(fn: (line: string) => void) {
  return listen<{ line: string }>('pip-output', (e) => fn(e.payload.line));
}
export const startKernel = (id: string, python: string, cwd: string, root: string) => invoke<string>('kernel_start', { id, python, cwd, root });
export const execCell = (id: string, runId: string, code: string) => invoke<Done>('kernel_exec', { id, runId, code });
/** Answer a cell waiting in `input()`; `null` ends its input (EOFError). */
export const kernelInput = (id: string, value: string | null) => invoke<void>('kernel_input', { id, value });
export const interruptKernel = (id: string) => invoke<void>('kernel_interrupt', { id });
export const shutdownKernel = (id: string) => invoke<void>('kernel_shutdown', { id });
export const shutdownAllKernels = () => invoke<void>('kernel_shutdown_all');

export function onStream(fn: (runId: string, text: string) => void) {
  return listen<{ id: string; text: string }>('kernel-output', (e) => fn(e.payload.id, e.payload.text));
}

export function onInput(fn: (runId: string, prompt: string, password: boolean) => void) {
  return listen<{ id: string; prompt: string; password: boolean }>('kernel-input', (e) => fn(e.payload.id, e.payload.prompt, e.payload.password));
}
