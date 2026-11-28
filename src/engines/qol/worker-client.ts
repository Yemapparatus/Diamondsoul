// Browser-side, asynchronous QoL engine: the patch runs in a module Web Worker (qol.worker.ts) that holds the same
// createQolEngine() as Node and the tests, so the page's main thread never blocks and the output bytes are the
// same as the synchronous engine's. The worker is started on first use and kept for later patches (the engine is
// stateless; keeping it saves loading the templates again). Node and the tests keep using createQolEngine().

import type { QolSettings } from '../types';

/** `source`: the clean ROM for Play as Shanoa's graphics (QolEngine.patch); only sent when it matters. */
export type QolWorkerRequest = { type: 'patch'; id: number; rom: Uint8Array; settings: QolSettings; source?: Uint8Array };

export interface SerializedQolError {
  name: string;
  message: string;
}

export type QolWorkerResponse = { type: 'result'; id: number; rom: Uint8Array } | { type: 'error'; id: number; error: SerializedQolError };

/** QolEngine.patch, but asynchronous (the work happens in the worker). */
export interface QolWorkerEngine {
  /** Patched copy of `rom`; the caller's buffers are copied, never transferred or changed. */
  patch(rom: Uint8Array, settings: QolSettings, source?: Uint8Array): Promise<Uint8Array>;
  /** Stops the worker (a later patch() starts a new one). */
  dispose(): void;
}

export interface QolWorkerEngineOptions {
  /** Override for tests or custom hosting. Must create a module worker running qol.worker.ts. */
  createWorker?: () => Worker;
}

/** Thrown when the worker itself fails (could not start, crashed, or sent something unreadable). */
export class QolWorkerError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'QolWorkerError';
  }
}

function defaultWorker(): Worker {
  // This exact `new Worker(new URL(...), { type: 'module' })` shape lets Vite bundle the worker.
  return new Worker(new URL('./qol.worker.ts', import.meta.url), { type: 'module', name: 'qol-engine' });
}

/** Rebuilds an engine error on this side with the worker's name and message (describeError matches on them). */
export function deserializeQolError(e: SerializedQolError): Error {
  const err = new Error(e.message);
  err.name = e.name;
  return err;
}

export function createQolWorkerEngine(options: QolWorkerEngineOptions = {}): QolWorkerEngine {
  const createWorker = options.createWorker ?? defaultWorker;
  let worker: Worker | null = null;
  let nextId = 1;
  const pending = new Map<number, { resolve: (b: Uint8Array) => void; reject: (e: Error) => void }>();

  const failAll = (err: Error): void => {
    const all = [...pending.values()];
    pending.clear();
    worker?.terminate();
    worker = null;
    for (const p of all) p.reject(err);
  };

  const start = (): Worker => {
    if (worker) return worker;
    let w: Worker;
    try {
      w = createWorker();
    } catch (e) {
      throw new QolWorkerError(`Could not start the QoL worker: ${(e as Error).message}`, { cause: e });
    }
    w.onmessage = (ev: MessageEvent<QolWorkerResponse>) => {
      const res = ev.data;
      const p = pending.get(res.id);
      if (!p) return;
      pending.delete(res.id);
      if (res.type === 'result') p.resolve(res.rom);
      else p.reject(deserializeQolError(res.error));
    };
    w.onerror = (ev: ErrorEvent) => {
      ev.preventDefault?.();
      failAll(new QolWorkerError(`QoL worker failed: ${ev.message || 'script error'}`));
    };
    w.onmessageerror = () => failAll(new QolWorkerError('QoL worker sent a message that could not be deserialised'));
    worker = w;
    return w;
  };

  return {
    patch(rom: Uint8Array, settings: QolSettings, source?: Uint8Array): Promise<Uint8Array> {
      return new Promise((resolve, reject) => {
        let w: Worker;
        try {
          w = start();
        } catch (e) {
          reject(e as Error);
          return;
        }
        const id = nextId++;
        pending.set(id, { resolve, reject });
        // Copy first, then transfer the copy: the caller keeps its own buffer intact.
        const copy = rom.slice();
        const msg: QolWorkerRequest = { type: 'patch', id, rom: copy, settings: structuredClone(settings) };
        const transfer: ArrayBuffer[] = [copy.buffer];
        if (source && source !== rom && settings.character === 'shanoa') {
          msg.source = source.slice();
          transfer.push(msg.source.buffer);
        }
        try {
          w.postMessage(msg, transfer);
        } catch (e) {
          pending.delete(id);
          reject(new QolWorkerError(`Could not send the ROM to the QoL worker: ${(e as Error).message}`, { cause: e }));
        }
      });
    },
    dispose(): void {
      failAll(new QolWorkerError('The QoL worker was stopped'));
    },
  };
}
