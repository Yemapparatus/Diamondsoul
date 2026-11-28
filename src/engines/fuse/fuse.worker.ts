// Module Web Worker running the Fuse core adapter. worker-client.ts starts one worker per request
// and terminates it afterwards (fresh bundle instance, fresh Scala.js globals every time).

import bundleUrl from '@vendor/fuse/aosrando-opt-bundle.js?url';
import { createFuseEngine, type FuseRelinkFn } from './index';
import { FuseEngineError, serializeFuseError } from './errors';
import type { FuseWorkerRequest, FuseWorkerResponse } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

// Our relinker port (./relink, docs/RELINK.md) and its 0.5 MB site lists are a separate chunk, loaded only for
// relink requests. In a public build its data is a stub and relinking fails with a clear message.
async function loadRelink(): Promise<FuseRelinkFn> {
  const mod = await import('./relink/index');
  return mod.relink satisfies FuseRelinkFn;
}

async function loadBundleText(): Promise<string> {
  const res = await fetch(bundleUrl);
  if (!res.ok) throw new FuseEngineError('WORKER_FAILED', `Could not load the Fuse engine bundle (HTTP ${res.status})`);
  return res.text();
}

function post(msg: FuseWorkerResponse, transfer: Transferable[] = []): void {
  ctx.postMessage(msg, transfer);
}

async function handle(msg: FuseWorkerRequest): Promise<void> {
  try {
    const needsRelink = msg.type === 'generate' && msg.request.patches?.mode === 'relink';
    const relink = needsRelink ? await loadRelink() : undefined;
    const engine = await createFuseEngine({ bundleText: await loadBundleText(), ...(relink ? { relink } : {}) });
    const identity = { version: engine.version, bundleSha256: engine.bundleSha256 };
    if (msg.type === 'probe') {
      post({ type: 'probe', id: msg.id, ...identity });
      return;
    }
    const result = await engine.generate(msg.request);
    post({ type: 'result', id: msg.id, result, ...identity }, [result.rom.buffer as ArrayBuffer]);
  } catch (e) {
    post({ type: 'error', id: msg.id, error: serializeFuseError(e) });
  }
}

ctx.onmessage = (ev: MessageEvent<FuseWorkerRequest>) => {
  void handle(ev.data);
};
