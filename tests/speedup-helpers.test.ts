// The test plumbing of docs/speedup/PLAN.md ranks 2, 5 and 9 (no ROM needed): the in-file Fuse memo (every request
// field is in its key, hits are deep copies, failures are never kept, verify mode catches a difference, off is the
// engine itself), the identity memo, the emulator lane's lock, and the lane-aware file order.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { FuseEngine, FuseGenerateRequest, FuseGenerateResult } from '../src/engines/types';
import { identifyRom } from '../src/core/rom';
import { canonical, memoFuse, memoMode, requestKey } from './helpers/memo-fuse';
import { memoIdentity } from './helpers/rom-identity';
import { acquireSlot, holders } from './helpers/file-lock';
import { laneOrder } from './setup/lane-sequencer';

/** A stand-in Fuse engine: output = input with byte 0 set to the seed; counts its live runs. */
function fakeEngine(opts: { fail?: (req: FuseGenerateRequest) => boolean; drift?: boolean } = {}) {
  let runs = 0;
  const engine: FuseEngine & { runs(): number } = {
    version: 'fake',
    bundleSha256: 'f'.repeat(64),
    checksum: () => 0,
    runs: () => runs,
    async generate(req) {
      runs++;
      if (opts.fail?.(req)) throw new Error('generation failed');
      const rom = req.rom.slice();
      rom[0] = req.settings.seed & 255;
      if (opts.drift) rom[1] = runs; // a non-deterministic engine (verify mode must catch it)
      return { rom, filename: `aosrand_${req.settings.seed}.gba`, spoiler: [`seed ${req.settings.seed}`, JSON.stringify(req.settings.options)], warnings: [] } satisfies FuseGenerateResult;
    },
  };
  return engine;
}
const req = (patch: Partial<FuseGenerateRequest> = {}): FuseGenerateRequest => ({
  rom: new Uint8Array(64).fill(7),
  settings: { seed: 5, options: { area: 'true', music: 'Vanilla' } as Record<string, string> },
  patches: { mode: 'none' },
  ...patch,
});

describe('memoFuse (tests/helpers/memo-fuse.ts)', () => {
  it('every request field changes the key; key order and equal bytes do not', () => {
    const base = requestKey(req());
    const variants: FuseGenerateRequest[] = [
      req({ rom: new Uint8Array(64).fill(8) }),
      req({ rom: new Uint8Array(65).fill(7) }),
      req({ settings: { seed: 6, options: { area: 'true', music: 'Vanilla' } as Record<string, string> } }),
      req({ settings: { seed: 5, options: { area: 'false', music: 'Vanilla' } as Record<string, string> } }),
      req({ settings: { seed: 5, options: { area: 'true' } as Record<string, string> } }),
      req({ settings: { seed: 5, options: { area: 'true', music: 'Vanilla', x: undefined } as unknown as Record<string, string> } }),
      req({ patches: { mode: 'ips', before: [{ name: 'a.ips', bytes: new Uint8Array([1, 2]) }], after: [] } }),
      req({ patches: { mode: 'ips', before: [{ name: 'b.ips', bytes: new Uint8Array([1, 2]) }], after: [] } }),
      req({ patches: { mode: 'ips', before: [{ name: 'a.ips', bytes: new Uint8Array([1, 3]) }], after: [] } }),
      req({ patches: { mode: 'ips', before: [], after: [{ name: 'a.ips', bytes: new Uint8Array([1, 2]) }] } }),
      req({ patches: { mode: 'relink', objects: [{ name: 'a.o', bytes: new Uint8Array([1, 2]) }] } }),
      req({ patches: undefined }),
    ];
    const keys = new Set([base, ...variants.map(requestKey)]);
    expect(keys.size).toBe(variants.length + 1);
    expect(requestKey(req({ settings: { seed: 5, options: { music: 'Vanilla', area: 'true' } as Record<string, string> } }))).toBe(base);
    expect(requestKey(req({ rom: new Uint8Array(64).fill(7) }))).toBe(base);
    expect(canonical(-0)).not.toEqual(canonical(0));
  });

  it('a repeated request is served once, as a deep copy; failures are never kept; off returns the engine itself', async () => {
    const inner = fakeEngine({ fail: (r) => r.settings.seed === 99 });
    const fuse = memoFuse(inner, 'use');
    const a = await fuse.generate(req());
    a.rom[5] = 0xee; // the caller writes into its copy
    a.spoiler.push('changed');
    const b = await fuse.generate(req());
    expect(inner.runs()).toBe(1);
    expect(b.rom[5]).toBe(7);
    expect(b.spoiler).toEqual(['seed 5', JSON.stringify({ area: 'true', music: 'Vanilla' })]);
    expect(b.rom).not.toBe(a.rom);
    await fuse.generate(req({ settings: { seed: 6, options: {} as Record<string, string> } }));
    expect(inner.runs()).toBe(2);
    const bad = req({ settings: { seed: 99, options: {} as Record<string, string> } });
    await expect(fuse.generate(bad)).rejects.toThrow('generation failed');
    await expect(fuse.generate(bad)).rejects.toThrow('generation failed');
    expect(inner.runs()).toBe(4); // both failures ran live
    expect(fuse.version).toBe('fake');
    expect(memoFuse(inner, 'off')).toBe(inner);
  });

  it('verify mode runs every hit live and fails on any difference', async () => {
    const steady = fakeEngine();
    const v = memoFuse(steady, 'verify');
    await v.generate(req());
    await v.generate(req());
    expect(steady.runs()).toBe(2);
    const drifting = memoFuse(fakeEngine({ drift: true }), 'verify');
    await drifting.generate(req());
    await expect(drifting.generate(req())).rejects.toThrow(/differs from a live run at result\.rom/);
  });

  it('AOS_REFERENCE=1 and AOS_CACHE=off turn every memo off', () => {
    expect(memoMode('AOS_FUSE_MEMO', { AOS_REFERENCE: '1', AOS_FUSE_MEMO: 'use' })).toBe('off');
    expect(memoMode('AOS_FUSE_MEMO', { AOS_CACHE: 'off' })).toBe('off');
    expect(memoMode('AOS_FUSE_MEMO', { AOS_FUSE_MEMO: 'verify' })).toBe('verify');
    expect(memoMode('AOS_FUSE_MEMO', {})).toBe('use');
  });
});

describe('memoIdentity (tests/helpers/rom-identity.ts)', () => {
  it('equals identifyRom, keyed by content (a mutated copy gets its own identity)', () => {
    const rom = new Uint8Array(0x10000).map((_, i) => (i * 31) & 255);
    expect(memoIdentity(rom)).toEqual(identifyRom(rom));
    expect(memoIdentity(rom)).toEqual(identifyRom(rom));
    const copy = rom.slice();
    copy[100] ^= 1;
    expect(memoIdentity(copy)).toEqual(identifyRom(copy));
    expect(memoIdentity(copy).crc32).not.toBe(memoIdentity(rom).crc32);
    const id = memoIdentity(rom);
    id.warnings.push('x'); // a caller's change does not leak into the memo
    expect(memoIdentity(rom)).toEqual(identifyRom(rom));
  });
});

describe('the emulator lane (tests/helpers/file-lock.ts, tests/setup/lane-sequencer.ts)', () => {
  it('one holder at a time, the waiter names the holder, a dead holder is reclaimed', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aos-lane-'));
    try {
      const release = await acquireSlot({ pool: 'p', capacity: 1, label: 'first', timeoutMs: 1000, dir });
      await expect(acquireSlot({ pool: 'p', capacity: 1, label: 'second', timeoutMs: 1200, dir })).rejects.toThrow(`pid ${process.pid} (first)`);
      release();
      expect(holders('p', 1, dir)).toEqual([]);
      const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
      fs.writeFileSync(path.join(dir, 'p-0.lock'), JSON.stringify({ pid: Number(dead.stdout), t: Date.now(), label: 'gone' }));
      const again = await acquireSlot({ pool: 'p', capacity: 1, label: 'after', timeoutMs: 3000, dir });
      expect(holders('p', 1, dir).map((h) => h.label)).toEqual(['after']);
      again();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the lane order is a permutation that keeps each group in order and never needs two emulator files at once', () => {
    const r = (s: number) => () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let seed = 1; seed <= 30; seed++) {
      const rnd = r(seed);
      const n = 5 + Math.floor(rnd() * 50);
      const dur = Array.from({ length: n }, () => 1000 + Math.floor(rnd() * 300_000)).sort((a, b) => b - a);
      const emu = dur.map(() => rnd() < 0.3);
      for (const workers of [2, 3]) {
        const order = laneOrder(dur, emu, workers);
        expect([...order].sort((a, b) => a - b)).toEqual(dur.map((_, i) => i));
        const e = order.filter((i) => emu[i]);
        const o = order.filter((i) => !emu[i]);
        expect(e).toEqual([...e].sort((a, b) => a - b));
        expect(o).toEqual([...o].sort((a, b) => a - b));
        // dispatch in this order with the planned durations: an emulator file never has to wait for the lane while
        // other files remain to be run
        const free = new Array<number>(workers).fill(0);
        let laneFreeAt = 0;
        let waited = 0;
        order.forEach((i, k) => {
          let w = 0;
          for (let x = 1; x < workers; x++) if (free[x]! < free[w]!) w = x;
          const start = emu[i] ? Math.max(free[w]!, laneFreeAt) : free[w]!;
          if (start > free[w]! && order.slice(k + 1).some((j) => !emu[j])) waited++;
          free[w] = start + dur[i]!;
          if (emu[i]) laneFreeAt = free[w]!;
        });
        expect(waited).toBe(0);
      }
    }
  });
});
