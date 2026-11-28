// Messages between worker-client.ts (main thread) and fuse.worker.ts. One worker serves exactly one
// request and is then terminated, so no Scala.js state survives between generations.

import type { FuseGenerateRequest, FuseGenerateResult, FuseUserPatches } from '../types';
import type { SerializedFuseError } from './errors';

export type FuseWorkerRequest =
  | { type: 'probe'; id: number }
  | { type: 'generate'; id: number; request: FuseGenerateRequest };

export interface FuseWorkerIdentity {
  version: string;
  bundleSha256: string;
}

export type FuseWorkerResponse =
  | ({ type: 'probe'; id: number } & FuseWorkerIdentity)
  | ({ type: 'result'; id: number; result: FuseGenerateResult } & FuseWorkerIdentity)
  | { type: 'error'; id: number; error: SerializedFuseError };

/** ArrayBuffers of every byte payload in a request (for the postMessage transfer list). */
export function requestTransferables(req: FuseGenerateRequest): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  const add = (b: Uint8Array): void => {
    if (b.buffer instanceof ArrayBuffer) out.add(b.buffer);
  };
  add(req.rom);
  const p: FuseUserPatches | undefined = req.patches;
  if (p?.mode === 'ips') [...p.before, ...p.after].forEach((f) => add(f.bytes));
  if (p?.mode === 'relink') p.objects.forEach((f) => add(f.bytes));
  return [...out];
}

/** Deep copy of a request whose byte arrays own exactly their buffers (safe to transfer). */
export function cloneRequestForTransfer(req: FuseGenerateRequest): FuseGenerateRequest {
  const copy = (b: Uint8Array): Uint8Array => b.slice();
  const p = req.patches;
  let patches: FuseUserPatches | undefined;
  if (!p || p.mode === 'none') patches = p;
  else if (p.mode === 'ips') {
    patches = {
      mode: 'ips',
      before: p.before.map((f) => ({ name: f.name, bytes: copy(f.bytes) })),
      after: p.after.map((f) => ({ name: f.name, bytes: copy(f.bytes) })),
    };
  } else patches = { mode: 'relink', objects: p.objects.map((f) => ({ name: f.name, bytes: copy(f.bytes) })) };
  return {
    rom: copy(req.rom),
    settings: { seed: req.settings.seed, options: { ...req.settings.options } },
    ...(patches ? { patches } : {}),
  };
}
