// The V8 code cache for the Fuse bundle in Node (src/engines/fuse/node-code-cache.ts; docs/FUSE-ENGINE.md §9):
// it is accepted after the first instance, a corrupt file is never handed to V8, other bundle texts and the
// reference switches keep the default compiler, and an instance compiled from the cache behaves like one compiled by
// `new Function`. No ROM needed. Byte-for-byte outputs are proven by tests/fuse.test.ts's golden hashes, which run
// through the cache whenever the setup file installed it.

import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultFuseCompiler, getFuseCompiler, instantiateFuse, prepareFuseBundle, setFuseCompiler } from '../src/engines/fuse/bundle';
import { bindFuseScope } from '../src/engines/fuse/scope';
import { fuseChecksumOf } from '../src/engines/fuse/checksum';
import {
  fuseCodeCacheCompiler,
  fuseCodeCacheDir,
  fuseCodeCacheMode,
  fuseCodeCacheStats,
  installFuseCodeCache,
  uninstallFuseCodeCache,
} from '../src/engines/fuse/node-code-cache';
import { cacheRoot } from '../tools/lib/cache-root.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
const prepared = prepareFuseBundle(bundleText);
const installedBySetup = getFuseCompiler() === fuseCodeCacheCompiler;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aos-v8c-'));
const env = { ...process.env, AOS_CACHE_DIR: dir, AOS_FUSE_V8_CACHE: 'use', AOS_REFERENCE: '', AOS_CACHE: '' };
const delta = (a: ReturnType<typeof fuseCodeCacheStats>, b: ReturnType<typeof fuseCodeCacheStats>) => ({
  loaded: b.loaded - a.loaded,
  corrupt: b.corrupt - a.corrupt,
  accepted: b.accepted - a.accepted,
  rejected: b.rejected - a.rejected,
  cold: b.cold - a.cold,
  other: b.other - a.other,
  written: b.written - a.written,
});
const cacheFiles = () => fs.readdirSync(path.join(dir, 'fuse-v8')).filter((f) => f.endsWith('.bin'));

/** What an instance answers: version, the option table, presets, a checksum. */
function fingerprint(): string {
  const S = bindFuseScope(instantiateFuse(prepared));
  const buf = new Uint8Array(0x800000);
  for (let i = 0; i < buf.length; i += 4097) buf[i] = i & 255;
  return JSON.stringify({ v: S.version(), opts: S.options().map((d) => [d.Nb(), d.$b()]), sum: S.checksum(buf), ours: fuseChecksumOf(buf) });
}

afterAll(() => {
  // leave the process as the setup file configured it
  if (installedBySetup) installFuseCodeCache();
  else uninstallFuseCodeCache();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('Fuse V8 code cache (Node only)', () => {
  it('the setup file installs it unless AOS_FUSE_V8_CACHE=off, AOS_CACHE=off or AOS_REFERENCE=1', () => {
    expect(installedBySetup).toBe(fuseCodeCacheMode() !== 'off');
    expect(fuseCodeCacheMode({ AOS_REFERENCE: '1' })).toBe('off');
    expect(fuseCodeCacheMode({ AOS_CACHE: 'off' })).toBe('off');
    expect(fuseCodeCacheMode({ AOS_FUSE_V8_CACHE: 'off' })).toBe('off');
    expect(fuseCodeCacheMode({ AOS_FUSE_V8_CACHE: 'refresh' })).toBe('refresh');
    expect(fuseCodeCacheMode({})).toBe('use');
    expect(installFuseCodeCache({ AOS_REFERENCE: '1' })).toBe('off');
    expect(getFuseCompiler()).toBe(defaultFuseCompiler);
  });

  it('is never stored inside the project', () => {
    expect(fuseCodeCacheDir({ AOS_CACHE_DIR: path.join(ROOT, 'node_modules', '.cache') })).toBeNull();
    expect(fuseCodeCacheDir({ AOS_CACHE_DIR: dir })).toBe(path.join(dir, 'fuse-v8'));
    // an absolute LOCALAPPDATA outside the project (a Windows path is relative elsewhere, so inside the working directory)
    const localAppData = process.platform === 'win32' ? 'C:\\Users\\x\\AppData\\Local' : '/home/x/AppData/Local';
    expect(fuseCodeCacheDir({ LOCALAPPDATA: localAppData })).toBe(path.join(localAppData, 'aos-diamondsoul-cache', 'fuse-v8'));
    // the same root as tools/lib/cache-root.mjs, for every way of choosing it
    for (const e of [{}, { AOS_CACHE_DIR: dir }, { LOCALAPPDATA: localAppData }, { XDG_CACHE_HOME: '/x/cache', HOME: '/home/x' }, { XDG_CACHE_HOME: 'relative', HOME: '/home/x' }, { HOME: '/home/x' }]) {
      expect(fuseCodeCacheDir(e)).toBe(path.join(cacheRoot(e), 'fuse-v8'));
    }
  });

  it('cold start: the first instance compiles without a cache and stores one; later instances are compiled from it', () => {
    expect(installFuseCodeCache(env)).toBe('use');
    const a = fuseCodeCacheStats();
    for (let i = 0; i < 3; i++) instantiateFuse(prepared);
    expect(delta(a, fuseCodeCacheStats())).toMatchObject({ cold: 1, written: 1, accepted: 2, rejected: 0, corrupt: 0 });
    expect(cacheFiles()).toHaveLength(1);
  });

  it('warm start (a new process reads the stored file): V8 accepts it after the warm-up', () => {
    installFuseCodeCache(env); // forgets the in-memory cache, as a new process would
    const a = fuseCodeCacheStats();
    for (let i = 0; i < 2; i++) instantiateFuse(prepared);
    expect(delta(a, fuseCodeCacheStats())).toMatchObject({ loaded: 1, accepted: 2, rejected: 0, cold: 0, written: 0 });
  });

  it('a corrupt file is a miss with a warning: deleted, never handed to V8, then rebuilt', () => {
    const f = path.join(dir, 'fuse-v8', cacheFiles()[0]!);
    const raw = fs.readFileSync(f);
    raw[raw.length - 100] = raw[raw.length - 100]! ^ 0x55;
    fs.writeFileSync(f, raw);
    installFuseCodeCache(env);
    const a = fuseCodeCacheStats();
    instantiateFuse(prepared);
    instantiateFuse(prepared);
    expect(delta(a, fuseCodeCacheStats())).toMatchObject({ corrupt: 1, loaded: 0, cold: 1, written: 1, accepted: 1 });
  });

  it('refresh ignores the stored file and stores a new one', () => {
    installFuseCodeCache({ ...env, AOS_FUSE_V8_CACHE: 'refresh' });
    const a = fuseCodeCacheStats();
    instantiateFuse(prepared);
    expect(delta(a, fuseCodeCacheStats())).toMatchObject({ loaded: 0, cold: 1, written: 1 });
  });

  it('another bundle text (not the pinned one) takes the default compiler', () => {
    installFuseCodeCache(env);
    const a = fuseCodeCacheStats();
    const changed = prepareFuseBundle(bundleText + '\n// not the pinned bundle\n');
    instantiateFuse(changed);
    expect(delta(a, fuseCodeCacheStats())).toMatchObject({ other: 1, cold: 0, accepted: 0 });
  });

  it('an instance compiled from the cache answers like one compiled by new Function', () => {
    setFuseCompiler(null);
    const plain = fingerprint();
    installFuseCodeCache(env);
    const a = fuseCodeCacheStats();
    const cached = fingerprint();
    expect(fuseCodeCacheStats().accepted - a.accepted).toBe(1);
    expect(cached).toBe(plain);
  });
});
