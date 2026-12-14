// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineCall, EngineReply } from '../../../src/typst/engine.worker';

/** A worker whose answers the test decides; it answers at once unless told otherwise. */
class FakeWorker {
  static all: FakeWorker[] = [];
  static memory = (_: FakeWorker) => 50e6;
  static answer: (w: FakeWorker, m: EngineCall) => Partial<EngineReply> | null = () => ({});
  onmessage?: (e: { data: EngineReply }) => void;
  calls: EngineCall[] = [];
  stopped = false;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(m: EngineCall) {
    this.calls.push(m);
    const given = FakeWorker.answer(this, m);
    const result = m.op === 'preview' ? { id: 1, fresh: true, sizes: [], defs: '', svgs: {} } : { svg: `<svg>${FakeWorker.all.indexOf(this)}</svg>` };
    if (given) queueMicrotask(() => !this.stopped && this.onmessage?.({ data: { id: m.id, result, memory: FakeWorker.memory(this), ...given } }));
  }
  terminate() {
    this.stopped = true;
  }
  ops = () => this.calls.map((c) => c.op);
}

const style = { color: '#000', size: 12, width: 400 };
let render: typeof import('../../../src/typst/render');

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  FakeWorker.all = [];
  FakeWorker.memory = () => 50e6;
  FakeWorker.answer = () => ({});
  vi.stubGlobal('Worker', FakeWorker);
  render = await import('../../../src/typst/render');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const idle = () => vi.advanceTimersByTimeAsync(5000);

describe('replacing the compiler', () => {
  it('keeps one that holds little', async () => {
    await render.openPages('a', '', [0]);
    await idle();
    expect(FakeWorker.all).toHaveLength(1);
  });

  it('replaces a full one once, when idle, with one that knows the document', async () => {
    FakeWorker.memory = (w) => (w === FakeWorker.all[0] ? 900e6 : 100e6);
    await render.openPages('my text', '', [0]);
    expect(FakeWorker.all).toHaveLength(1);
    await idle();
    const [old, next] = FakeWorker.all;
    expect(old.stopped).toBe(true);
    expect(next.ops()).toEqual(['init', 'thumb']);
    expect(JSON.stringify(next.calls[1])).toContain('my text');
    expect(await render.renderMath('$a$', style, '')).toEqual({ svg: '<svg>1</svg>' });
    await idle();
    expect(FakeWorker.all).toHaveLength(2);
  });

  it('does not replace again and again for a document that needs that much', async () => {
    FakeWorker.memory = () => 900e6;
    await render.openPages('huge', '', [0]);
    await idle();
    await render.openPages('huge!', '', [0]);
    await idle();
    expect(FakeWorker.all).toHaveLength(2);
  });

  it('lets what runs finish before taking over', async () => {
    FakeWorker.memory = (w) => (w === FakeWorker.all[0] ? 900e6 : 100e6);
    let hold: EngineCall | undefined;
    FakeWorker.answer = (w, m) => (w === FakeWorker.all[0] && m.op === 'compile' ? ((hold = m), null) : m.op === 'init' && w !== FakeWorker.all[0] ? null : {});
    await render.openPages('a', '', [0]);
    await idle();
    const [old, next] = FakeWorker.all;
    const job = render.renderMath('$a$', style, '');
    await vi.advanceTimersByTimeAsync(10);
    next.onmessage!({ data: { id: next.calls[0].id, memory: 100e6 } });
    await idle();
    expect(old.stopped).toBe(false);
    old.onmessage!({ data: { id: hold!.id, result: { svg: 'old' }, memory: 900e6 } });
    expect(await job).toEqual({ svg: 'old' });
    await idle();
    expect(old.stopped).toBe(true);
  });

  it('keeps the old one when a new one does not load', async () => {
    FakeWorker.memory = (w) => (w === FakeWorker.all[0] ? 900e6 : 0);
    await render.openPages('a', '', [0]);
    await idle();
    expect(FakeWorker.all.map((w) => w.stopped)).toEqual([false, true]);
    await render.openPages('b', '', [0]);
    await idle();
    expect(FakeWorker.all).toHaveLength(2);
  });

  it('still notices a changed image after the switch', async () => {
    FakeWorker.memory = (w) => (w === FakeWorker.all[0] ? 900e6 : 100e6);
    const load = vi.fn(async () => new Uint8Array(1));
    render.setAssetLoader(load);
    await render.renderBlock('#image("p.png")', style, '');
    await idle();
    expect(FakeWorker.all).toHaveLength(2);
    expect(render.invalidateAsset('p.png')).toBe(true);
    await render.renderBlock('#image("p.png")', style, '');
    expect(load).toHaveBeenCalledTimes(2);
    expect(FakeWorker.all[1].ops()).toContain('map');
  });
});

describe('a compiler that crashes', () => {
  const crash = { error: 'unreachable', result: undefined, crashed: true };

  it('is replaced, and the job done again', async () => {
    FakeWorker.answer = (w, m) => (w === FakeWorker.all[0] && m.op === 'preview' ? crash : {});
    expect(await render.openPages('a', '', [0])).toMatchObject({ id: 1 });
    expect(FakeWorker.all.map((w) => w.stopped)).toEqual([true, false]);
  });

  it('gives up on a job that always crashes it, and goes on with others', async () => {
    FakeWorker.answer = (_, m) => (JSON.stringify(m).includes('bad') ? crash : {});
    const [bad, good] = await Promise.all([render.renderMath('$bad$', style, ''), render.renderMath('$ok$', style, '')]);
    expect(bad).toEqual({ error: 'unreachable' });
    expect(good).toHaveProperty('svg');
  });
});
