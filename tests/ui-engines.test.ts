// K1 / UI-PERF-1: the page runs the QoL patch in a module Web Worker (src/engines/qol/qol.worker.ts through
// worker-client.ts) instead of on its main thread, reports each stage before it starts, and still produces the
// original tools' bytes. Node has no Web Worker, so a stand-in Worker runs the worker module's own message handler
// on the next task, with structured cloning and transfer like a real one. Fuse is our adapter in Node.
// Byte-exactness: docs/re/golden/qol.json, written by tools/re/golden-run.js from the ORIGINAL Fuse page and the
// ORIGINAL QoL patcher (Fuse -> QoL, and QoL -> Fuse as "reverseOrder"). Needs AOS_ROM for those; the plumbing
// tests run without it.

import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PHASE_TEXT, runGeneration, type GenerationEngines, type GenerationPhase } from '../src/app/engines';
import { describeError } from '../src/app/helpers';
import { fuseChecksum } from '../src/core';
import { FUSE_VERSION, createFuseEngine } from '../src/engines/fuse/index';
import { QOL_STUB_MESSAGE } from '../src/engines/qol/index';
import { handleQolWorkerRequest, resetQolWorkerEngine } from '../src/engines/qol/qol.worker';
import { createQolWorkerEngine, type QolWorkerRequest } from '../src/engines/qol/worker-client';
import type { CombinedSettings, FuseEngine, PatchOrder, QolEngine } from '../src/engines/types';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const sha1 = (b: Uint8Array) => crypto.createHash('sha1').update(b).digest('hex');
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** Stand-in for `new Worker(qol.worker.ts)`: the worker module's handler, one task later, with clone + transfer. */
class StandInWorker {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: Any) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: QolWorkerRequest[] = [];
  terminated = false;
  constructor(
    private readonly make?: () => QolEngine,
    private readonly onPost?: () => void,
  ) {}
  postMessage(msg: QolWorkerRequest, transfer: Transferable[] = []): void {
    this.onPost?.();
    const req = structuredClone(msg, { transfer: transfer as Any }); // detaches transferred buffers, like a worker
    this.posted.push(req);
    setTimeout(() => {
      const res = handleQolWorkerRequest(req, this.make);
      const back = structuredClone(res, { transfer: res.type === 'result' ? [res.rom.buffer as ArrayBuffer] : [] });
      this.onmessage?.({ data: back });
    }, 0);
  }
  terminate(): void {
    this.terminated = true;
  }
}

afterEach(() => resetQolWorkerEngine());

/** A Fuse stand-in for the plumbing tests (no ROM): copies its input and flips one byte. */
const fakeFuse: FuseEngine = {
  version: FUSE_VERSION,
  bundleSha256: 'f'.repeat(64),
  checksum: (rom) => fuseChecksum(rom),
  async generate(req) {
    const rom = req.rom.slice();
    rom[0] = (rom[0]! + 1) & 255;
    return { rom, filename: `aosrand_${req.settings.seed}.gba`, spoiler: ['fake'], warnings: [] };
  },
};
/** A QoL engine stand-in for the worker (no templates needed): copies and marks byte 1. */
const fakeQol = (): QolEngine => ({
  patch(rom) {
    const out = rom.slice();
    out[1] = 0x51;
    return out;
  },
});

describe('QoL in a worker: plumbing (no ROM)', () => {
  const settings = (order: PatchOrder): CombinedSettings => ({ ...plainPreset('CopperSoul2026'), order });

  for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
    it(`${order}: stages in order, QoL only through the worker, after the progress text had a task to paint`, async () => {
      const phases: GenerationPhase[] = [];
      let painted = false;
      const worker = new StandInWorker(fakeQol, () => {
        // The request leaves only after a task boundary following onPhase('qol') (the UI can render the text).
        expect(phases.at(-1)).toBe('qol');
        expect(painted).toBe(true);
      });
      const engines: GenerationEngines = { fuse: fakeFuse, qol: createQolWorkerEngine({ createWorker: () => worker as unknown as Worker }) };
      const rom = new Uint8Array(64);
      const r = await runGeneration(rom, settings(order), '', (p) => {
        phases.push(p);
        if (p === 'qol') {
          painted = false;
          setTimeout(() => (painted = true), 0);
        }
      }, engines);
      expect(phases).toEqual(order === 'fuse-then-qol' ? ['loading', 'fuse', 'qol'] : ['loading', 'qol', 'fuse']);
      expect(worker.posted).toHaveLength(1);
      // The worker got Fuse's output (Fuse first) or the input ROM (QoL first); the caller's ROM is untouched.
      expect(worker.posted[0]!.rom[0]).toBe(order === 'fuse-then-qol' ? 1 : 0);
      expect(rom.every((b) => b === 0)).toBe(true);
      expect([r.rom[0], r.rom[1]]).toEqual([1, 0x51]);
      expect(r.filename).toBe('aosrand_0_(csqol).gba');
    });
  }

  it('QoL off: no worker is used', async () => {
    const worker = new StandInWorker(fakeQol);
    const s = plainPreset('fuse:Normal');
    const phases: GenerationPhase[] = [];
    await runGeneration(new Uint8Array(64), s, '', (p) => phases.push(p), { fuse: fakeFuse, qol: createQolWorkerEngine({ createWorker: () => worker as unknown as Worker }) });
    expect(phases).toEqual(['loading', 'fuse']);
    expect(worker.posted).toHaveLength(0);
  });

  it('errors from the worker keep their message (public build without the QoL templates)', async () => {
    const worker = new StandInWorker(() => {
      throw new Error(QOL_STUB_MESSAGE);
    });
    const engines: GenerationEngines = { fuse: fakeFuse, qol: createQolWorkerEngine({ createWorker: () => worker as unknown as Worker }) };
    const err = await runGeneration(new Uint8Array(64), plainPreset('CopperSoul2026'), '', () => {}, engines).then(
      () => null,
      (e: unknown) => e,
    );
    expect(String((err as Error)?.message)).toContain('QoL templates not included');
    expect(describeError(err).title).toMatch(/QoL patch is not included/);
  });

  it('a crashed worker rejects the pending patch and the next patch starts a new worker', async () => {
    const workers: StandInWorker[] = [];
    const eng = createQolWorkerEngine({
      createWorker: () => {
        const w = new StandInWorker(fakeQol);
        workers.push(w);
        return w as unknown as Worker;
      },
    });
    const first = workers.length;
    const p = eng.patch(new Uint8Array(4), plainPreset('CopperSoul2026').qol!);
    workers[first]!.onerror?.({ message: 'boom', preventDefault() {} });
    await expect(p).rejects.toThrow(/QoL worker failed: boom/);
    expect(workers[first]!.terminated).toBe(true);
    const out = await eng.patch(new Uint8Array(4), plainPreset('CopperSoul2026').qol!);
    expect(out[1]).toBe(0x51);
    expect(workers).toHaveLength(2);
  });

  it('the progress text names the worker for the QoL stage', () => {
    expect(PHASE_TEXT.qol).toMatch(/background worker/);
  });
});

interface GoldenOnFuse {
  id: string;
  fusePreset: string;
  seed: number;
  output: { sha1: string };
  reverseOrder: { sha1: string };
}

describe.skipIf(!HAVE_ROM)('QoL in a worker: same bytes as the original tools (real ROM, docs/re/golden/qol.json)', () => {
  let rom: Uint8Array;
  let fuse: FuseEngine;
  const golden = (JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/golden/qol.json'), 'utf8')) as { onFuse: GoldenOnFuse[] }).onFuse;

  beforeAll(async () => {
    rom = new Uint8Array(fs.readFileSync(ROM_PATH!));
    fuse = await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
  });

  const cases = [
    { id: 'QoL CopperSoul on Fuse CopperSoul2026 seed 0', preset: 'CopperSoul2026', seed: 0 },
    { id: 'QoL IronSoul on Fuse IronSoul seed 3', preset: 'IronSoul', seed: 3 },
    { id: 'QoL CopperSoul on Fuse CopperSoul2024 seed 4', preset: 'CopperSoul2024', seed: 4 },
  ];
  for (const c of cases) {
    for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
      it(`${c.id}, ${order}`, async () => {
        const g = golden.find((x) => x.id === c.id)!;
        expect(g, c.id).toBeTruthy();
        const worker = new StandInWorker();
        const s: CombinedSettings = { ...plainPreset(c.preset), order };
        s.fuse.seed = c.seed;
        const r = await runGeneration(rom, s, '', () => {}, { fuse, qol: createQolWorkerEngine({ createWorker: () => worker as unknown as Worker }) });
        expect(worker.posted).toHaveLength(1);
        expect(sha1(r.rom)).toBe(order === 'fuse-then-qol' ? g.output.sha1 : g.reverseOrder.sha1);
      });
    }
  }
});
