// Fuse adapter without a ROM: bundle identity and stub handling, scope checks, checksum, the option and
// preset tables read from the bundle, the failure path vs the original-code oracle on synthetic data,
// and the worker client/protocol logic (with a fake Worker).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createFuseEngine,
  fuseChecksumOf,
  FuseEngineError,
  FUSE_BUNDLE_SHA256,
  FUSE_NOT_INCLUDED_MESSAGE,
  FUSE_VERSION,
  type FuseCoreEngine,
} from '../src/engines/fuse/index';
import { cloneRequestForTransfer, requestTransferables, type FuseWorkerRequest, type FuseWorkerResponse } from '../src/engines/fuse/protocol';
import { createFuseWorkerEngine } from '../src/engines/fuse/worker-client';
import { serializeFuseError } from '../src/engines/fuse/errors';
import { sha256Hex } from '../src/engines/fuse/sha256';
import type { FuseGenerateRequest } from '../src/engines/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const bundlePath = path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js');
const bundleText = fs.readFileSync(bundlePath, 'utf8');
const stubText = fs.readFileSync(path.join(ROOT, 'vendor-stub/fuse/aosrando-opt-bundle.js'), 'utf8');

interface Oracle {
  fuseChecksum(b: Uint8Array): number;
  syntheticRom(kind?: string): Uint8Array;
  generate(o: unknown): Promise<unknown>;
}
const fh = require(path.join(ROOT, 'tools/re/fuse-headless.js')) as Oracle;

describe('bundle identity', () => {
  it('FUSE_BUNDLE_SHA256 is the sha256 of vendor/fuse/aosrando-opt-bundle.js', () => {
    expect(createHash('sha256').update(fs.readFileSync(bundlePath)).digest('hex')).toBe(FUSE_BUNDLE_SHA256);
  });

  it('the public-build stub fails with the documented message (and contains no Fuse code)', async () => {
    expect(stubText.length).toBeLessThan(1024);
    await expect(createFuseEngine({ bundleText: stubText })).rejects.toMatchObject({ code: 'NOT_INCLUDED', message: FUSE_NOT_INCLUDED_MESSAGE });
    // Evaluating the stub itself throws the same message.
    expect(() => new Function(stubText)()).toThrow(FUSE_NOT_INCLUDED_MESSAGE);
  });

  it('refuses any other bundle text unless explicitly allowed', async () => {
    const changed = bundleText + '\n// changed';
    await expect(createFuseEngine({ bundleText: changed })).rejects.toMatchObject({ code: 'BUNDLE_MISMATCH' });
    const noAnchor = bundleText.replace('var r,i,o=e(4),a=e(5)', 'var r,i,o=e(4), a=e(5)');
    await expect(createFuseEngine({ bundleText: noAnchor, allowUnknownBundle: true })).rejects.toMatchObject({ code: 'BUNDLE_INIT' });
    const dev = await createFuseEngine({ bundleText: changed, allowUnknownBundle: true });
    expect(dev.bundleSha256).not.toBe(FUSE_BUNDLE_SHA256);
    expect(dev.version).toBe(FUSE_VERSION);
    // A module-scope function that no longer has the expected body (here the checksum's seed) fails the scope check.
    expect(bundleText.split('n=305419896').length).toBe(2);
    const otherChecksum = bundleText.replace('n=305419896', 'n=305419897');
    await expect(createFuseEngine({ bundleText: otherChecksum, allowUnknownBundle: true })).rejects.toMatchObject({
      code: 'BUNDLE_INIT',
      message: expect.stringContaining('ue is not the expected function'),
    });
  });

  it('plain-JS SHA-256 fallback equals node:crypto (empty, block edges, the bundle)', () => {
    const inputs = [new Uint8Array(0), new Uint8Array(55).fill(1), new Uint8Array(56).fill(2), new Uint8Array(64).fill(3), new Uint8Array(1000).map((_, i) => i * 7), fs.readFileSync(bundlePath)];
    for (const b of inputs) expect(sha256Hex(new Uint8Array(b))).toBe(createHash('sha256').update(b).digest('hex'));
  });

  it('uses an injected sha256 implementation', async () => {
    const seen: number[] = [];
    const engine = await createFuseEngine({
      bundleText,
      sha256: async (d) => {
        seen.push(d.length);
        return createHash('sha256').update(d).digest('hex');
      },
    });
    expect(seen).toEqual([Buffer.byteLength(bundleText, 'utf8')]);
    expect(engine.bundleSha256).toBe(FUSE_BUNDLE_SHA256);
  });
});

describe('core engine (synthetic data)', () => {
  let engine: FuseCoreEngine;
  beforeAll(async () => {
    engine = await createFuseEngine({ bundleText });
  });

  it('reports version and sha256', () => {
    expect(engine.version).toBe('20260913');
    expect(engine.bundleSha256).toBe('91937f9711b60d2c1a1d1ff901e20f6f4c89c5b16391c5b7a2283ffd7fbb51bf');
    expect(engine.bundleSha256).toBe(FUSE_BUNDLE_SHA256);
  });

  it('checksum = Fuse ue(Ce(), rom) over the 8 MiB-normalised buffer = our TypeScript copy = the oracle', () => {
    const synth = fh.syntheticRom('xorshift');
    for (const rom of [synth, synth.subarray(0, 4096), new Uint8Array(0x900000).fill(0x5a), new Uint8Array(0)]) {
      const ours = engine.checksum(rom);
      expect(ours).toBe(fuseChecksumOf(rom));
      const norm = new Uint8Array(0x800000);
      norm.set(rom.subarray(0, 0x800000));
      expect(ours).toBe(fh.fuseChecksum(norm));
    }
    expect(engine.checksum(synth)).toBe(-1328049823); // docs/re/fuse-pipeline.md §4
  });

  it('describe(): the 41 options and 30 presets read from the bundle match docs/re/fuse-settings.json plus consumstat', () => {
    // Full comparison of all 41 options and every preset with the doc (consumstat included), plus explicit checks of
    // consumstat, the one option 20260913 added (after weaponstat, Vanilla|Random, default Vanilla, Vanilla in every preset).
    const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/re/fuse-settings.json'), 'utf8')) as {
      options: Array<{ key: string; values: Array<string | { value: string }>; default: string }>;
      presets: Record<string, Record<string, string>>;
      presetOrder: string[];
    };
    const d = engine.describe();
    const docOptions = doc.options.filter((o) => o.key !== 'seed' && !o.key.startsWith('ui:'));
    expect(d.options.map((o) => o.key)).toEqual(docOptions.map((o) => o.key));
    for (const o of d.options) {
      const ref = docOptions.find((x) => x.key === o.key)!;
      expect(o.default, o.key).toBe(String(ref.default));
      expect(o.values, o.key).toEqual(ref.values.map((v) => (typeof v === 'object' ? v.value : String(v))));
    }
    expect(d.presets.map((p) => p.name)).toEqual(doc.presetOrder);
    for (const p of d.presets) expect(p.options, p.name).toEqual(doc.presets[p.name]);
    // consumstat on its own
    const keys = d.options.map((o) => o.key);
    expect(keys).toHaveLength(41);
    expect(keys.indexOf('consumstat')).toBe(keys.indexOf('weaponstat') + 1);
    expect(d.options.find((o) => o.key === 'consumstat')).toEqual({ key: 'consumstat', values: ['Vanilla', 'Random'], default: 'Vanilla' });
    for (const p of d.presets) expect(p.options.consumstat, p.name).toBe('Vanilla');
  });

  it('fails like the original on a synthetic ROM: same exception and same console lines as the oracle', async () => {
    const rom = fh.syntheticRom('xorshift');
    const err = (await engine.generate({ rom, settings: { seed: 12345, options: {} } }).catch((e: unknown) => e)) as FuseEngineError;
    expect(err).toBeInstanceOf(FuseEngineError);
    expect(err.code).toBe('GENERATION_FAILED');
    expect(err.fuseClass).toBe('java.util.NoSuchElementException');
    expect(err.message).toContain('empty.head');
    // The oracle's 'ui' engine (unmodified bundle in its real page) does not depend on minified names.
    const ref = (await fh.generate({ rom, query: 'seed=12345', engine: 'ui', bundlePath, debugSkipChecksum: true }).catch((e: unknown) => e)) as {
      report: { generationConsole: string[]; error: { name: string; message: string } };
    };
    expect(ref.report.error.name).toBe(err.fuseClass);
    expect(err.spoiler).toEqual(ref.report.generationConsole);
    expect(err.spoiler!.length).toBeGreaterThan(100);
  });

  it('rejects bad requests and relink without a relinker', async () => {
    const rom = new Uint8Array(16);
    await expect(engine.generate({ rom: [1, 2] as unknown as Uint8Array, settings: { seed: 0, options: {} } })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(engine.generate({ rom, settings: { seed: 2 ** 31, options: {} } })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      engine.generate({ rom, settings: { seed: 0, options: {} }, patches: { mode: 'relink', objects: [{ name: 'a.o', bytes: new Uint8Array(4) }] } }),
    ).rejects.toMatchObject({ code: 'RELINK_UNAVAILABLE' });
  });

  it('wraps relinker failures', async () => {
    const e2 = await createFuseEngine({
      bundleText,
      relink: async () => {
        throw new Error('Missing symbol: foo');
      },
    });
    await expect(
      e2.generate({ rom: new Uint8Array(16), settings: { seed: 0, options: {} }, patches: { mode: 'relink', objects: [{ name: 'a.o', bytes: new Uint8Array(4) }] } }),
    ).rejects.toMatchObject({ code: 'RELINK_FAILED', message: 'Relink failed: Missing symbol: foo' });
  });
});

describe('worker protocol and client (fake Worker)', () => {
  const req: FuseGenerateRequest = {
    rom: new Uint8Array([1, 2, 3]),
    settings: { seed: 5, options: { area: 'AreaRandom' } },
    patches: { mode: 'ips', before: [{ name: 'a.ips', bytes: new Uint8Array([9]) }], after: [{ name: 'b.ips', bytes: new Uint8Array([8]) }] },
  };

  it('copies every payload before transfer and lists each buffer once', () => {
    const c = cloneRequestForTransfer(req);
    expect(c).toEqual(req);
    expect(c.rom.buffer).not.toBe(req.rom.buffer);
    expect(requestTransferables(c)).toHaveLength(3);
  });

  /** Minimal stand-in for a module Worker: answers with a scripted response. */
  class FakeWorker {
    onmessage: ((ev: MessageEvent<FuseWorkerResponse>) => void) | null = null;
    onerror: ((ev: ErrorEvent) => void) | null = null;
    onmessageerror: (() => void) | null = null;
    terminated = false;
    received: FuseWorkerRequest[] = [];
    constructor(private readonly reply: (m: FuseWorkerRequest) => FuseWorkerResponse) {}
    postMessage(m: FuseWorkerRequest, transfer: Transferable[]): void {
      this.received.push(m);
      expect(Array.isArray(transfer)).toBe(true);
      queueMicrotask(() => this.onmessage?.({ data: this.reply(m) } as MessageEvent<FuseWorkerResponse>));
    }
    terminate(): void {
      this.terminated = true;
    }
  }

  it('generate(): result passthrough, caller buffers untouched, one worker per call, terminated afterwards', async () => {
    const workers: FakeWorker[] = [];
    const client = createFuseWorkerEngine({
      createWorker: () => {
        const w = new FakeWorker((m) =>
          m.type === 'generate'
            ? { type: 'result', id: m.id, version: FUSE_VERSION, bundleSha256: FUSE_BUNDLE_SHA256, result: { rom: new Uint8Array([7]), filename: 'aosrand_5.gba', spoiler: ['Seed: 5'], warnings: [] } }
            : { type: 'probe', id: m.id, version: FUSE_VERSION, bundleSha256: FUSE_BUNDLE_SHA256 },
        );
        workers.push(w);
        return w as unknown as Worker;
      },
    });
    expect(client.version).toBe(FUSE_VERSION);
    expect(client.bundleSha256).toBe(FUSE_BUNDLE_SHA256);
    const r1 = await client.generate(req);
    const r2 = await client.generate(req);
    expect(r1.filename).toBe('aosrand_5.gba');
    expect(r2.spoiler).toEqual(['Seed: 5']);
    expect(workers).toHaveLength(2);
    expect(workers.every((w) => w.terminated)).toBe(true);
    expect(req.rom.byteLength).toBe(3);
    expect(await client.probe()).toEqual({ version: FUSE_VERSION, bundleSha256: FUSE_BUNDLE_SHA256 });
    const synth = fh.syntheticRom('xorshift');
    expect(client.checksum(synth)).toBe(-1328049823);
  });

  it('generate(): worker errors arrive as FuseEngineError with the Fuse message and class', async () => {
    const client = createFuseWorkerEngine({
      createWorker: () =>
        new FakeWorker((m) => ({
          type: 'error',
          id: m.id,
          error: serializeFuseError(new FuseEngineError('GENERATION_FAILED', 'Fuse randomizer failed: java.util.NoSuchElementException: empty.head', { fuseClass: 'java.util.NoSuchElementException', spoiler: ['Seed: 1'] })),
        })) as unknown as Worker,
    });
    const err = (await client.generate(req).catch((e: unknown) => e)) as FuseEngineError;
    expect(err).toBeInstanceOf(FuseEngineError);
    expect(err.code).toBe('GENERATION_FAILED');
    expect(err.message).toBe('Fuse randomizer failed: java.util.NoSuchElementException: empty.head');
    expect(err.fuseClass).toBe('java.util.NoSuchElementException');
    expect(err.spoiler).toEqual(['Seed: 1']);
    const stub = createFuseWorkerEngine({
      createWorker: () => new FakeWorker((m) => ({ type: 'error', id: m.id, error: { code: 'NOT_INCLUDED', message: FUSE_NOT_INCLUDED_MESSAGE } })) as unknown as Worker,
    });
    await expect(stub.probe()).rejects.toMatchObject({ code: 'NOT_INCLUDED', message: FUSE_NOT_INCLUDED_MESSAGE });
  });
});
