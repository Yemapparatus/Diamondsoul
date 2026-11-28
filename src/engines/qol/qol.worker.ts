// Module Web Worker running the CopperSoul QoL engine (createQolEngine, the same code Node and the tests use) off
// the page's main thread. worker-client.ts talks to it; one worker serves any number of patches.

import type { QolEngine } from '../types';
import { createQolEngine } from './index';
import type { QolWorkerRequest, QolWorkerResponse } from './worker-client';

let engine: QolEngine | null = null;

/**
 * One request -> one response. Pure apart from the cached engine, so tests can run it in-process.
 * `make` is the engine factory (tests may pass their own); errors (the public build's missing templates included)
 * come back as { name, message }.
 */
export function handleQolWorkerRequest(msg: QolWorkerRequest, make: () => QolEngine = createQolEngine): QolWorkerResponse {
  try {
    engine ??= make();
    return { type: 'result', id: msg.id, rom: engine.patch(msg.rom, msg.settings, msg.source) };
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    return { type: 'error', id: msg.id, error: { name: err.name, message: err.message } };
  }
}

/** Forget the cached engine (tests). */
export function resetQolWorkerEngine(): void {
  engine = null;
}

// Only inside a real worker: importing this module elsewhere (tests) registers nothing.
const g = globalThis as { WorkerGlobalScope?: unknown };
if (typeof g.WorkerGlobalScope === 'function' && globalThis instanceof (g.WorkerGlobalScope as new () => object)) {
  const ctx = globalThis as unknown as DedicatedWorkerGlobalScope;
  ctx.onmessage = (ev: MessageEvent<QolWorkerRequest>) => {
    const res = handleQolWorkerRequest(ev.data);
    ctx.postMessage(res, res.type === 'result' ? [res.rom.buffer as ArrayBuffer] : []);
  };
}
