/**
 * Web Worker running the Typst compiler (engine.ts), so compiling never blocks
 * the UI thread. render.ts sends one compile at a time; all messages are
 * handled strictly in order, as file mappings must land before the compile
 * that uses them.
 */
import { compile, mapFile, memoryUsed, ready, unmapFile, type CompileRequest } from './engine';
import { documentOutdated, firstPage, openDocument, renderPages, type PagesRequest } from './pages';

export type EngineRequest =
  | { op: 'init' }
  | { op: 'compile'; req: CompileRequest }
  | { op: 'preview'; req: PagesRequest }
  | { op: 'pages'; doc: number; pages: number[] }
  | { op: 'thumb'; req: PagesRequest }
  | { op: 'map'; path: string; bytes: Uint8Array }
  | { op: 'unmap'; path: string };
export type EngineCall = EngineRequest & { id: number };

/** `crashed`: the compiler stopped in this call, and this worker is of no more use. */
export type EngineReply = { id: number; result?: unknown; error?: string; crashed?: boolean; memory?: number };

const scope = self as unknown as { onmessage: ((e: MessageEvent<EngineCall>) => void) | null; postMessage(msg: EngineReply, transfer?: Transferable[]): void };
const reply = (msg: EngineReply, transfer: Transferable[] = []) => scope.postMessage({ ...msg, memory: memoryUsed() }, transfer);

let chain: Promise<unknown> = Promise.resolve();

async function handle(msg: EngineCall) {
  try {
    if (msg.op === 'compile') {
      const result = await compile(msg.req);
      // Hand PDF bytes over instead of copying them (only a buffer of their
      // own: never a view into the compiler's memory).
      const own = 'pdf' in result && result.pdf.byteOffset === 0 && result.pdf.byteLength === result.pdf.buffer.byteLength;
      reply({ id: msg.id, result }, own ? [result.pdf.buffer as ArrayBuffer] : []);
    } else if (msg.op === 'preview') {
      reply({ id: msg.id, result: await openDocument(msg.req) });
    } else if (msg.op === 'pages') {
      reply({ id: msg.id, result: renderPages(msg.doc, msg.pages) });
    } else if (msg.op === 'thumb') {
      reply({ id: msg.id, result: await firstPage(msg.req) });
    } else {
      if (msg.op !== 'init') documentOutdated();
      await (msg.op === 'init' ? ready() : msg.op === 'map' ? mapFile(msg.path, msg.bytes) : unmapFile(msg.path));
      reply({ id: msg.id });
    }
  } catch (e) {
    reply({ id: msg.id, error: e instanceof Error ? e.message : String(e), crashed: e instanceof WebAssembly.RuntimeError });
  }
}

scope.onmessage = (e) => {
  chain = chain.then(() => handle(e.data));
};
