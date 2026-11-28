// Browser-side FuseEngine: every generate() runs in its own short-lived module Web Worker
// (fuse.worker.ts), so the UI thread never blocks and no Scala.js global state leaks between runs.

import type { Bytes, FuseEngine, FuseGenerateRequest, FuseGenerateResult } from '../types';
import { FUSE_BUNDLE_SHA256, FUSE_VERSION } from './bundle';
import { fuseChecksumOf } from './checksum';
import { deserializeFuseError, FuseEngineError } from './errors';
import { cloneRequestForTransfer, requestTransferables, type FuseWorkerIdentity, type FuseWorkerRequest, type FuseWorkerResponse } from './protocol';

export interface FuseWorkerEngine extends FuseEngine {
  /**
   * Start a worker that only loads and verifies the bundle. Resolves with the version and sha256
   * the worker saw; rejects with code NOT_INCLUDED in a public build without the engine.
   */
  probe(): Promise<FuseWorkerIdentity>;
}

export interface FuseWorkerEngineOptions {
  /** Override for tests or custom hosting. Must create a module worker running fuse.worker.ts. */
  createWorker?: () => Worker;
}

function defaultWorker(): Worker {
  // This exact `new Worker(new URL(...), { type: 'module' })` shape lets Vite bundle the worker.
  return new Worker(new URL('./fuse.worker.ts', import.meta.url), { type: 'module', name: 'fuse-engine' });
}

export function createFuseWorkerEngine(options: FuseWorkerEngineOptions = {}): FuseWorkerEngine {
  const createWorker = options.createWorker ?? defaultWorker;
  // Known before any worker runs: the worker refuses any bundle with a different sha256.
  let identity: FuseWorkerIdentity = { version: FUSE_VERSION, bundleSha256: FUSE_BUNDLE_SHA256 };
  let nextId = 1;

  function run(msg: FuseWorkerRequest, transfer: Transferable[]): Promise<FuseWorkerResponse> {
    return new Promise((resolve, reject) => {
      let worker: Worker;
      try {
        worker = createWorker();
      } catch (e) {
        reject(new FuseEngineError('WORKER_FAILED', `Could not start the Fuse worker: ${(e as Error).message}`, { cause: e }));
        return;
      }
      const done = (): void => worker.terminate();
      worker.onmessage = (ev: MessageEvent<FuseWorkerResponse>) => {
        const res = ev.data;
        if (res.id !== msg.id) return;
        done();
        if (res.type === 'error') reject(deserializeFuseError(res.error));
        else resolve(res);
      };
      worker.onerror = (ev: ErrorEvent) => {
        ev.preventDefault();
        done();
        reject(new FuseEngineError('WORKER_FAILED', `Fuse worker failed: ${ev.message || 'script error'}`));
      };
      worker.onmessageerror = () => {
        done();
        reject(new FuseEngineError('WORKER_FAILED', 'Fuse worker sent a message that could not be deserialised'));
      };
      worker.postMessage(msg, transfer);
    });
  }

  return {
    get version() {
      return identity.version;
    },
    get bundleSha256() {
      return identity.bundleSha256;
    },
    checksum(rom: Bytes): number {
      // Same formula as Fuse's ue(Ce(), rom); equality is covered by tests/fuse-engine.test.ts.
      return fuseChecksumOf(rom);
    },
    async probe(): Promise<FuseWorkerIdentity> {
      const res = await run({ type: 'probe', id: nextId++ }, []);
      if (res.type !== 'probe') throw new FuseEngineError('WORKER_FAILED', `unexpected worker reply ${res.type}`);
      identity = { version: res.version, bundleSha256: res.bundleSha256 };
      return identity;
    },
    async generate(req: FuseGenerateRequest): Promise<FuseGenerateResult> {
      // Copy first: transferring would otherwise detach the caller's buffers.
      const request = cloneRequestForTransfer(req);
      const res = await run({ type: 'generate', id: nextId++, request }, requestTransferables(request));
      if (res.type !== 'result') throw new FuseEngineError('WORKER_FAILED', `unexpected worker reply ${res.type}`);
      identity = { version: res.version, bundleSha256: res.bundleSha256 };
      return res.result;
    },
  };
}
