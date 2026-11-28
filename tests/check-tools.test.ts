// The check tooling (docs/TESTING.md; docs/speedup/PLAN.md ranks 4, 12, 16, guardrail G1), without a ROM:
//   * tools/lib/slots.mjs: all-or-nothing weights, first come first served, stale-lock recovery, inheritance by child
//     processes, the timeout message, the disk floor;
//   * tools/lib/cache-root.mjs: the LRU cap never evicts fresh files;
//   * tools/check/snapshot.mjs: a snapshot of a fixture tree holds the same entries a tree walk sees (dependency
//     directories attached through junctions inside real directories), is named by its content, is reused, and
//     removing it never touches what the junctions point to;
//   * tools/check/impact.mjs: the area rules and the selection;
//   * tools/check/compare-reports.mjs: inventory parity.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = async <T>(rel: string) => (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, rel)).href)) as T;

interface Handle {
  release(): void;
  slots: number[];
  inherited: boolean;
  waitedMs: number;
}
interface Slots {
  acquire(pool: string, o: Record<string, unknown>): Promise<Handle>;
  holders(pool: string, o: Record<string, unknown>): { slot: number; pid: number; label: string }[];
  checkDiskFloor(o: Record<string, unknown>): { ok: boolean; warn: boolean; freeGB: number; message: string };
  WEIGHTS: Record<string, number>;
}

const tmpDir = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('tools/lib/slots.mjs: the machine-wide slot lock', () => {
  it('takes weights all or nothing, first come first served, and never more than the capacity', async () => {
    const S = await imp<Slots>('tools/lib/slots.mjs');
    const dir = tmpDir('aos-slots-');
    try {
      const o = { dir, capacity: 3, onWait: null, pollMs: 20, inherit: false };
      const a = await S.acquire('cpu', { ...o, weight: 2, label: 'a' });
      expect(a.slots).toEqual([0, 1]);
      const order: string[] = [];
      // c (weight 2) asks first and must wait for a; d (weight 1) asks later and must not overtake c
      const c = S.acquire('cpu', { ...o, weight: 2, label: 'c' }).then((h) => (order.push('c'), h));
      await sleep(80);
      const d = S.acquire('cpu', { ...o, weight: 1, label: 'd' }).then((h) => (order.push('d'), h));
      await sleep(150);
      expect(order).toEqual([]);
      expect(S.holders('cpu', { dir, capacity: 3 }).map((h) => h.label)).toEqual(['a', 'a']);
      a.release();
      const hc = await c;
      const hd = await d;
      expect(order).toEqual(['c', 'd']);
      expect(S.holders('cpu', { dir, capacity: 3 }).length).toBe(3);
      hc.release();
      hd.release();
      hd.release(); // idempotent
      expect(S.holders('cpu', { dir, capacity: 3 })).toEqual([]);
      expect(fs.readdirSync(dir).filter((f) => f.includes('-queue-'))).toEqual([]);
      // a weight above the capacity is clamped, so a smaller pool never deadlocks
      const big = await S.acquire('cpu', { ...o, capacity: 2, weight: 3, label: 'big' });
      expect(big.slots).toEqual([0, 1]);
      big.release();
      expect(S.WEIGHTS['check:full']).toBe(2);
      expect(S.WEIGHTS['check:quick']).toBe(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reclaims the slot of a dead process, a lock without heartbeat and an empty lock file; the timeout names the holder', async () => {
    const S = await imp<Slots>('tools/lib/slots.mjs');
    const dir = tmpDir('aos-slots-');
    try {
      const dead = spawn(process.execPath, ['-e', '0']);
      await new Promise((r) => dead.on('exit', r));
      fs.writeFileSync(path.join(dir, 'emu-0.lock'), JSON.stringify({ pid: dead.pid, t: Date.now(), label: 'dead' }));
      const h = await S.acquire('emu', { dir, capacity: 1, onWait: null, pollMs: 20, timeoutMs: 3000 });
      expect(h.slots).toEqual([0]);
      // held: a second request times out and says by whom
      const err = await S.acquire('emu', { dir, capacity: 1, onWait: null, pollMs: 20, timeoutMs: 300, label: 'late' }).then(
        () => '',
        (e: Error) => e.message,
      );
      expect(err).toMatch(/no emu slot within 0 s .*held by .*pid/);
      h.release();
      // a live PID whose heartbeat stopped long ago (a reused PID or a hung process), and an empty lock file
      fs.writeFileSync(path.join(dir, 'cpu-0.lock'), JSON.stringify({ pid: process.ppid, t: Date.now(), label: 'hung', hb: 30000 }));
      const old = new Date(Date.now() - 3600_000);
      fs.utimesSync(path.join(dir, 'cpu-0.lock'), old, old);
      fs.writeFileSync(path.join(dir, 'cpu-1.lock'), '');
      fs.utimesSync(path.join(dir, 'cpu-1.lock'), old, old);
      // a foreign lock (no heartbeat field) of a live process is kept
      fs.writeFileSync(path.join(dir, 'cpu-2.lock'), JSON.stringify({ pid: process.ppid, t: Date.now(), label: 'foreign' }));
      fs.utimesSync(path.join(dir, 'cpu-2.lock'), old, old);
      expect(S.holders('cpu', { dir, capacity: 3 }).map((x) => x.label)).toEqual(['foreign']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a child process runs inside its parent cpu holding (AOS_SLOTS_HELD); the emu pool is never inherited', async () => {
    const dir = tmpDir('aos-slots-');
    try {
      const lib = pathToFileURL(path.join(ROOT, 'tools/lib/slots.mjs')).href;
      const script = `
        import { acquire } from '${lib}';
        const o = { capacity: 3, onWait: null, pollMs: 20, timeoutMs: 2000 };
        const p = await acquire('cpu', { ...o, weight: 3, label: 'parent' });
        const { spawnSync } = await import('node:child_process');
        const child = \`import { acquire } from '${lib}';
          const c = await acquire('cpu', { capacity: 3, weight: 1, onWait: null, timeoutMs: 1000 });
          const e = await acquire('emu', { capacity: 1, onWait: null, timeoutMs: 1000 });
          console.log(JSON.stringify({ inherited: c.inherited, emu: e.slots }));\`;
        const r = spawnSync(process.execPath, ['--input-type=module', '-e', child], { encoding: 'utf8' });
        console.log(r.stdout.trim());
        p.release();`;
      const out = await new Promise<string>((resolve, reject) => {
        const c = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, AOS_SLOT_DIR: dir, AOS_SLOTS_HELD: '' } });
        let s = '';
        c.stdout.on('data', (d) => (s += d));
        c.stderr.on('data', (d) => (s += d));
        c.on('exit', (code) => (code === 0 ? resolve(s) : reject(new Error(s))));
      });
      expect(JSON.parse(out.trim().split('\n').pop()!)).toEqual({ inherited: true, emu: [0] });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the disk floor: refuses below AOS_DISK_FLOOR_GB, warns below AOS_DISK_WARN_GB', async () => {
    const S = await imp<Slots>('tools/lib/slots.mjs');
    const now = S.checkDiskFloor({ minGB: 0, warnGB: 0 });
    expect(now.ok).toBe(true);
    expect(now.freeGB).toBeGreaterThan(0);
    const low = S.checkDiskFloor({ minGB: 1e6, warnGB: 2e6 });
    expect(low.ok).toBe(false);
    expect(low.message).toMatch(/below the floor of 1000000 GB/);
  });
});

describe('tools/lib/cache-root.mjs: the size cap', () => {
  it('evicts the least recently used files first and never one changed in the last 10 minutes', async () => {
    const C = await imp<{ enforceCacheCap(o: Record<string, unknown>): { removed: number; totalBytes: number }; cacheRoot(env: Record<string, string>): string }>('tools/lib/cache-root.mjs');
    const root = tmpDir('aos-cache-');
    try {
      expect(C.cacheRoot({ AOS_CACHE_DIR: root })).toBe(path.resolve(root));
      expect(C.cacheRoot({ LOCALAPPDATA: 'C:\\L' })).toBe(path.join('C:\\L', 'aos-diamondsoul-cache'));
      if (process.platform !== 'win32') {
        // outside Windows: an absolute $XDG_CACHE_HOME, else ~/.cache (kept across reboots, unlike os.tmpdir())
        expect(C.cacheRoot({ XDG_CACHE_HOME: '/x/cache', HOME: '/home/x' })).toBe(path.join('/x/cache', 'aos-diamondsoul-cache'));
        expect(C.cacheRoot({ XDG_CACHE_HOME: 'relative', HOME: '/home/x' })).toBe(path.join('/home/x', '.cache', 'aos-diamondsoul-cache'));
        expect(C.cacheRoot({ HOME: '/home/x' })).toBe(path.join('/home/x', '.cache', 'aos-diamondsoul-cache'));
      }
      const mk = (name: string, ageMin: number) => {
        const f = path.join(root, 'oracle', name);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, Buffer.alloc(1000));
        const t = new Date(Date.now() - ageMin * 60_000);
        fs.utimesSync(f, t, t);
      };
      mk('oldest', 300);
      mk('older', 200);
      mk('old', 100);
      mk('fresh', 1);
      const r = C.enforceCacheCap({ root, capBytes: 1500 });
      expect(r.removed).toBe(3);
      expect(fs.readdirSync(path.join(root, 'oracle'))).toEqual(['fresh']);
      // nothing but fresh files left: over the cap, still kept
      mk('fresh2', 1);
      expect(C.enforceCacheCap({ root, capBytes: 500 }).removed).toBe(0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('tools/check/snapshot.mjs: checks against a snapshot of the tree', () => {
  interface Snap {
    createSnapshot(o: Record<string, unknown>): Promise<{ dir: string; state: string; reused: boolean; copied: number }>;
    removeSnapshot(base: string, name: string): void;
    listSnapshots(o: Record<string, unknown>): { name: string }[];
  }
  it('copies the tree, attaches the dependency directories, is named by its content, is reused, and removes safely', async () => {
    const S = await imp<Snap>('tools/check/snapshot.mjs');
    const tmp = tmpDir('aos-snaptest-');
    try {
      const root = path.join(tmp, 'proj');
      const w = (rel: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
      };
      w('src/a.ts', 'export const a = 1;\n');
      w('docs/re/golden/x.json', '{}');
      w('node_modules/pkg/index.js', 'module.exports = 1;\n');
      w('node_modules/.vite/vitest/results.json', '{}');
      w('tools/node_modules/dep/index.js', 'module.exports = 2;\n');
      w('tools/re/oracle.js', '// oracle\n');
      w('.tools/node/node.json', '{}');
      w('research/notes.txt', 'n');
      fs.mkdirSync(path.join(root, 'empty'));
      const base = path.join(tmp, 'snaps');
      const s1 = await S.createSnapshot({ root, base, keep: 2 });
      expect(s1.reused).toBe(false);
      expect(path.basename(s1.dir)).toBe(s1.state.slice(0, 16));
      // the same entries a tree walk sees: real directories everywhere a test walks
      for (const rel of ['src/a.ts', 'docs/re/golden/x.json', 'tools/re/oracle.js', 'research/notes.txt']) {
        expect(fs.readFileSync(path.join(s1.dir, rel), 'utf8'), rel).toBe(fs.readFileSync(path.join(root, rel), 'utf8'));
        expect(fs.lstatSync(path.join(s1.dir, rel)).isSymbolicLink()).toBe(false);
      }
      for (const d of ['node_modules', 'tools/node_modules', '.tools', 'research', 'empty']) expect(fs.lstatSync(path.join(s1.dir, d)).isDirectory(), d).toBe(true);
      // dependency entries resolve through the junctions; the run's own cache starts empty
      expect(fs.readFileSync(path.join(s1.dir, 'node_modules/pkg/index.js'), 'utf8')).toBe('module.exports = 1;\n');
      expect(fs.readFileSync(path.join(s1.dir, 'tools/node_modules/dep/index.js'), 'utf8')).toBe('module.exports = 2;\n');
      expect(fs.existsSync(path.join(s1.dir, 'node_modules/.vite'))).toBe(false);
      // the manifest is next to the snapshot, never inside it
      expect(fs.existsSync(`${s1.dir}.json`)).toBe(true);
      expect(fs.readdirSync(s1.dir).sort()).toEqual(fs.readdirSync(root).sort());
      // same state: reused; one changed byte: a new snapshot with another name
      const s2 = await S.createSnapshot({ root, base, keep: 2 });
      expect(s2).toMatchObject({ reused: true, dir: s1.dir });
      w('src/a.ts', 'export const a = 2;\n');
      const s3 = await S.createSnapshot({ root, base, keep: 2 });
      expect(s3.reused).toBe(false);
      expect(s3.dir).not.toBe(s1.dir);
      expect(fs.readFileSync(path.join(s1.dir, 'src/a.ts'), 'utf8')).toBe('export const a = 1;\n');
      // a snapshot that a run changed is not reused
      fs.writeFileSync(path.join(s3.dir, 'src', 'extra.ts'), '');
      const s4 = await S.createSnapshot({ root, base, keep: 2 });
      expect(s4.reused).toBe(false);
      // removing a snapshot removes the junctions, never the project's dependency files
      for (const s of S.listSnapshots({ base })) S.removeSnapshot(base, s.name);
      expect(fs.readFileSync(path.join(root, 'node_modules/pkg/index.js'), 'utf8')).toBe('module.exports = 1;\n');
      expect(fs.readFileSync(path.join(root, 'tools/node_modules/dep/index.js'), 'utf8')).toBe('module.exports = 2;\n');
      expect(fs.readFileSync(path.join(root, 'research/notes.txt'), 'utf8')).toBe('n');
      expect(S.listSnapshots({ base })).toEqual([]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('tools/check/impact.mjs: what check:quick selects', () => {
  interface Impact {
    areaOf(rel: string): string;
    selectTests(o: { changed: string[]; root: string }): Promise<{ full: boolean; files: string[]; buildCheck: string }>;
  }
  it('areas', async () => {
    const I = await imp<Impact>('tools/check/impact.mjs');
    expect(I.areaOf('tests/qol.test.ts')).toBe('test:qol.test.ts');
    expect(I.areaOf('tests/helpers/memo-fuse.ts')).toBe('all');
    expect(I.areaOf('vite.config.ts')).toBe('all');
    expect(I.areaOf('src-asm/diamond/inc/ds_core.inc')).toBe('ds-core');
    expect(I.areaOf('src-asm/diamond/gym/gym.asm')).toBe('mod:gym');
    expect(I.areaOf('src/engines/diamond/templates/swarms.json')).toBe('mod:swarms');
    expect(I.areaOf('src/engines/diamond/layout.json')).toBe('ds-core');
    expect(I.areaOf('src/core/diamond/registry.ts')).toBe('ds-settings');
    expect(I.areaOf('src/core/share.ts')).toBe('orig');
    expect(I.areaOf('tools/re/qol-headless.js')).toBe('orig');
    expect(I.areaOf('docs/re/golden/qol.json')).toBe('orig');
    expect(I.areaOf('src/app/App.tsx')).toBe('ui');
    expect(I.areaOf('tools/emu/run.mjs')).toBe('emu');
    expect(I.areaOf('docs/DIAMONDSOUL.md')).toBe('ds-doc');
    expect(I.areaOf('research/x.txt')).toBe('none');
  });

  it('selections', async () => {
    const I = await imp<Impact>('tools/check/impact.mjs');
    const names = (s: { files: string[] }) => s.files.map((f) => f.replace(/^tests\//, ''));
    const gym = await I.selectTests({ changed: ['src-asm/diamond/gym/gym.asm'], root: ROOT });
    expect(gym.full).toBe(false);
    expect(gym.buildCheck).toBe('check');
    // the gym's tests, the modules that read the gym's RAM, and the DiamondSoul shared files
    expect(names(gym)).toEqual(expect.arrayContaining(['diamond-gym.test.ts', 'diamond-chaosDvd.test.ts', 'diamond-weaponPerKill.test.ts', 'diamond-framework.test.ts', 'diamond-templates.test.ts']));
    expect(names(gym)).not.toContain('qol.test.ts');
    expect((await I.selectTests({ changed: ['src/core/share.ts'], root: ROOT })).full).toBe(true);
    expect((await I.selectTests({ changed: ['tests/helpers/memo-fuse.ts'], root: ROOT })).full).toBe(true);
    expect(names(await I.selectTests({ changed: ['tests/qol.test.ts'], root: ROOT }))).toEqual(['qol.test.ts']);
    expect(names(await I.selectTests({ changed: ['docs/DIAMONDSOUL.md'], root: ROOT }))).toContain('diamond-framework.test.ts');
    expect((await I.selectTests({ changed: ['research/x.txt'], root: ROOT })).files).toEqual([]);
    const ui = names(await I.selectTests({ changed: ['src/app/App.tsx'], root: ROOT }));
    expect(ui).toContain('ui.test.ts');
    expect(ui.every((f) => /ui|card|palette-ui/.test(f))).toBe(true);
  });
});

describe('tools/check/compare-reports.mjs: G1 inventory parity', () => {
  it('same IDs and status pass; a missing, extra or changed test fails; declared skips are allowed', async () => {
    const R = await imp<{
      inventory(r: unknown): Map<string, string>;
      compareInventories(a: Map<string, string>, b: Map<string, string>, o?: Record<string, unknown>): { ok: boolean; missing: string[]; extra: string[]; status: unknown[] };
    }>('tools/check/compare-reports.mjs');
    const rep = (root: string, tests: [string, string][]) => ({
      testResults: [{ name: `${root}/tests/a.test.ts`, status: 'passed', assertionResults: tests.map(([title, status]) => ({ ancestorTitles: ['block'], title, status })) }],
    });
    const a = R.inventory(rep('C:/proj', [['one', 'passed'], ['two', 'pending'], ['dup', 'passed'], ['dup', 'passed']]));
    expect([...a.keys()]).toEqual(['tests/a.test.ts > block > one', 'tests/a.test.ts > block > two', 'tests/a.test.ts > block > dup', 'tests/a.test.ts > block > dup #2']);
    expect(a.get('tests/a.test.ts > block > two')).toBe('skipped');
    // a snapshot path compares with the tree path
    const b = R.inventory(rep('C:/Temp/aos-snap/0123456789abcdef', [['one', 'passed'], ['two', 'pending'], ['dup', 'passed'], ['dup', 'passed']]));
    expect(R.compareInventories(a, b).ok).toBe(true);
    const c = R.inventory(rep('C:/proj', [['one', 'skipped'], ['three', 'passed'], ['dup', 'passed'], ['dup', 'passed']]));
    const r = R.compareInventories(a, c);
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['tests/a.test.ts > block > two']);
    expect(r.extra).toEqual(['tests/a.test.ts > block > three']);
    expect(r.status).toEqual([{ id: 'tests/a.test.ts > block > one', reference: 'passed', candidate: 'skipped' }]);
    expect(R.compareInventories(a, c, { allowSkip: /> one$/ }).status).toEqual([]);
  });
});

describe('tools/check/check.mjs: environments and results', () => {
  interface Check {
    runEnv(o: Record<string, unknown>): Record<string, string>;
    parseArgs(argv: string[]): { cmd: string; args: string[]; flags: Record<string, string | boolean>; passthrough: string[] };
    summarize(report: unknown, known?: { file: string; test: string | null }[]): { files: Record<string, number>; tests: Record<string, number>; failures: { file: string; test: string }[]; knownHits: unknown[] };
  }
  it('the full tier drops sample-size knobs; the reference run turns every speed-up switch off but keeps the cache root', async () => {
    const C = await imp<Check>('tools/check/check.mjs');
    const saved = { ...process.env };
    try {
      Object.assign(process.env, { E2E_RANDOM: '3', QOL_FUZZ: '50', AOS_FUSE_V8_CACHE: 'use', AOS_FUSE_MEMO: 'use', AOS_EMU_RENDER: 'off', AOS_ORACLE_CACHE: 'use', AOS_CACHE_DIR: 'X:\cache' });
      const full = C.runEnv({ tier: 'full', emuTier: 'full' });
      expect(full.E2E_RANDOM).toBeUndefined();
      expect(full.QOL_FUZZ).toBeUndefined();
      expect(full).toMatchObject({ AOS_TEST_TIER: 'full', AOS_EMU_TIER: 'full', AOS_FUSE_V8_CACHE: 'use' });
      const ref = C.runEnv({ tier: 'full', emuTier: 'full', reference: true });
      expect(ref).toMatchObject({ AOS_REFERENCE: '1', AOS_CACHE: 'off', AOS_EMU_RENDER: 'always', AOS_TEST_TIER: 'full', AOS_CACHE_DIR: 'X:\cache' });
      for (const k of ['AOS_FUSE_V8_CACHE', 'AOS_FUSE_MEMO', 'AOS_ORACLE_CACHE', 'E2E_RANDOM']) expect(ref[k], k).toBeUndefined();
      const quick = C.runEnv({ tier: 'quick', emuTier: 'quick' });
      expect(quick).toMatchObject({ AOS_TEST_TIER: 'quick', E2E_RANDOM: '3' });
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });

  it('arguments, and known failures that do not fail a run', async () => {
    const C = await imp<Check>('tools/check/check.mjs');
    expect(C.parseArgs(['mod', 'gym,swarms', '--workers', '3', '--matrix', '--', 'tests/x.test.ts', '-t', 'y'])).toMatchObject({ cmd: 'mod', args: ['gym,swarms'], flags: { workers: '3', matrix: true }, passthrough: ['tests/x.test.ts', '-t', 'y'] });
    const report = {
      testResults: [
        { name: 'C:/p/tests/a.test.ts', status: 'failed', assertionResults: [{ fullName: 'a b one', status: 'failed' }, { fullName: 'a b two', status: 'passed' }] },
        { name: 'C:/p/tests/c.test.ts', status: 'passed', assertionResults: [{ fullName: 'c skipped', status: 'pending' }] },
        { name: 'C:/p/tests/d.test.ts', status: 'failed', message: 'Error: cannot load\nstack', assertionResults: [] },
      ],
    };
    const s = C.summarize(report, [{ file: 'a.test.ts', test: 'one' }]);
    expect(s.files).toEqual({ passed: 0, failed: 2, skipped: 1, total: 3 });
    expect(s.tests).toEqual({ passed: 1, failed: 1, skipped: 1, total: 3 });
    expect(s.knownHits).toHaveLength(1);
    expect(s.failures).toEqual([{ file: 'tests/d.test.ts', test: '(file failed: Error: cannot load)' }]);
  });
});
