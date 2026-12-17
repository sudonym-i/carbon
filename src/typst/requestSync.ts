/**
 * Read a URL synchronously, for what the compiler asks for in the middle of
 * compiling (in its worker, where that blocks nothing). Undefined when it
 * cannot be read.
 */
export function requestSync(url: string): Uint8Array | undefined {
  try {
    const req = new XMLHttpRequest();
    req.open('GET', url, false);
    // Only a worker may ask for bytes here. A page gets them as the characters of a string.
    if ('WorkerGlobalScope' in globalThis) req.responseType = 'arraybuffer';
    else req.overrideMimeType('text/plain; charset=x-user-defined');
    req.send(null);
    // Status 0: served by the app itself, depending on the web view.
    if (req.status !== 200 && req.status !== 0) return undefined;
    const body = req.response as ArrayBuffer | string | null;
    if (!body) return undefined;
    if (typeof body !== 'string') return body.byteLength ? new Uint8Array(body) : undefined;
    const bytes = new Uint8Array(body.length);
    for (let i = 0; i < body.length; i++) bytes[i] = body.charCodeAt(i); // keeps the low byte
    return bytes;
  } catch {
    return undefined;
  }
}
