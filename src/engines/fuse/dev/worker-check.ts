// DEV ONLY page script (src/engines/fuse/dev/worker-check.html, served by `vite` with AOS_ROM set):
// runs one generation through the real Web Worker path and, for comparison, the core adapter on the
// main thread with the browser's native DOMParser. Prints SHA-1s to compare with docs/re/golden.
// Not part of any build (only index.html is a build input).

import bundleUrl from '@vendor/fuse/aosrando-opt-bundle.js?url';
import { createFuseEngine } from '../index';
import { createFuseWorkerEngine } from '../worker-client';
import type { FuseUserPatches } from '../../types';

const out = document.getElementById('out') as HTMLPreElement;
const log = (o: unknown): void => {
  out.textContent += (typeof o === 'string' ? o : JSON.stringify(o)) + '\n';
};

async function sha1(b: Uint8Array): Promise<string> {
  const copy = new Uint8Array(b.byteLength);
  copy.set(b);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-1', copy.buffer));
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function main(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const seed = Number(q.get('seed') ?? '0');
  const options = JSON.parse(q.get('opts') ?? '{}') as Record<string, string>;
  const res = await fetch('/__dev/rom');
  if (!res.ok) throw new Error('start vite with AOS_ROM=<your dump> to serve /__dev/rom');
  const rom = new Uint8Array(await res.arrayBuffer());
  // ?relink=game_uptime.o,sound_hook_t1.tar loads SDK samples from research/sdk (dev server only).
  let patches: FuseUserPatches = { mode: 'none' };
  const relinkNames = (q.get('relink') ?? '').split(',').filter(Boolean);
  if (relinkNames.length) {
    const objects = await Promise.all(
      relinkNames.map(async (name) => ({ name, bytes: new Uint8Array(await (await fetch(`/research/sdk/${name.endsWith('.o') ? 'obj/' : ''}${name}`)).arrayBuffer()) })),
    );
    patches = { mode: 'relink', objects };
  }

  const worker = createFuseWorkerEngine();
  log({ step: 'probe', ...(await worker.probe()), checksum: worker.checksum(rom) });
  let t = performance.now();
  const w = await worker.generate({ rom, settings: { seed, options }, patches });
  log({ step: 'worker', ms: Math.round(performance.now() - t), filename: w.filename, size: w.rom.length, sha1: await sha1(w.rom), spoilerLines: w.spoiler.length, warnings: w.warnings });
  log({ step: 'rom still intact after transfer', size: rom.length });

  if (q.get('main') !== '0') {
    t = performance.now();
    const text = await (await fetch(bundleUrl)).text();
    const { relink } = await import('../relink/index');
    const core = await createFuseEngine({ bundleText: text, domParser: DOMParser, relink });
    const m = await core.generate({ rom, settings: { seed, options }, patches });
    log({ step: 'main thread, native DOMParser', ms: Math.round(performance.now() - t), sha1: await sha1(m.rom), sameSpoiler: JSON.stringify(m.spoiler) === JSON.stringify(w.spoiler) });
  }
  log('DONE');
}

main().catch((e: unknown) => log('ERROR ' + (e instanceof Error ? `${e.name}: ${e.message}` : String(e))));
