// The tier and selection tooling of docs/speedup/PLAN.md ranks 16-18 (docs/TESTING.md sections 3 and 6), without a ROM:
//   * tests/tier.ts: which tests a tier registers to run (itIn, everyNth);
//   * tools/check/impact.mjs: an emulator script selects the test files of every script that imports it; the
//     emulator matrices a change can affect (selectMatrices); the inventory file's own area;
//   * tools/emu/tier.mjs: the quick budgets (600 frames, Balore and Headhunter keep theirs), the ruleset seeds per tier;
//   * tools/emu/cache/fight-states.mjs (quick tier only): its mode rules, a miss stores and a hit loads exactly what
//     the walk-in left (driven through a stand-in runner), a corrupt entry is a miss, every key input changes the key,
//     and spot verification fails on a difference.
// The fight-state cache's equivalence on the real emulator: tools/emu/cache/fight-states-check.mjs
// (docs/EMULATOR-TESTS.md 14.4).
import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { everyNth, itIn } from './tier';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = async <T = Any>(rel: string) => (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, rel)).href)) as T;
const tmpDir = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

/** Runs fn with these environment variables, then restores the environment exactly. */
async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T> | T): Promise<T> {
  const saved = { ...process.env };
  try {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return await fn();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

describe('tests/tier.ts: what a tier registers to run', () => {
  it('itIn keeps a test or registers it as skipped under the same name; everyNth samples by index', () => {
    const fake = Object.assign(() => 'run', { skip: () => 'skip' });
    expect(itIn(true, fake)()).toBe('run');
    expect(itIn(false, fake)()).toBe('skip');
    expect([0, 1, 2, 3, 4, 5, 6].filter(everyNth(3))).toEqual([0, 3, 6]);
    expect([0, 1, 2].filter(everyNth(1))).toEqual([0, 1, 2]);
    expect([0, 1].filter(everyNth(0))).toEqual([0, 1]);
  });
});

describe('tools/check/impact.mjs: test files and emulator matrices of a change', () => {
  it('an emulator script selects the files of every script that imports it; the inventory file only its test', async () => {
    const I = await imp('tools/check/impact.mjs');
    const names = (s: { files: string[] }) => s.files.map((f: string) => f.replace(/^tests\//, ''));
    // gym-matrix.mjs runs inside diamond-all-smoke.mjs: diamond-all.test.ts names only the latter
    const gm = names(await I.selectTests({ changed: ['tools/emu/scripts/gym-matrix.mjs'], root: ROOT }));
    expect(gm).toEqual(expect.arrayContaining(['diamond-gym.test.ts', 'diamond-all.test.ts']));
    expect(gm).not.toContain('qol.test.ts');
    expect(I.areaOf('tests/inventory/full-tier.json')).toBe('test:tier-inventory.test.ts');
    expect(names(await I.selectTests({ changed: ['tests/inventory/full-tier.json'], root: ROOT }))).toEqual(['tier-inventory.test.ts']);
    // the emulator tier settings are harness: every emulator file
    const tier = names(await I.selectTests({ changed: ['tools/emu/tier.mjs'], root: ROOT }));
    expect(tier).toEqual(expect.arrayContaining(['diamond-all.test.ts', 'diamond-gym.test.ts', 'diamond-weaponPerKill.test.ts']));
  });

  it('selectMatrices: our code builds every DiamondSoul ROM; a mod its own matrices; a script the matrices that import it', async () => {
    const I = await imp('tools/check/impact.mjs');
    const sel = (changed: string[]) => I.selectMatrices({ changed, root: ROOT });
    expect((await sel(['src/engines/diamond/layout.json'])).matrices).toEqual(['all', 'ruleset', 'chaos']);
    expect((await sel(['src/core/share.ts'])).matrices).toEqual(['all', 'ruleset', 'chaos']);
    expect((await sel(['tools/emu/run.mjs'])).matrices).toEqual(['all', 'ruleset', 'chaos']);
    expect(await sel(['src-asm/diamond/gym/gym.asm'])).toMatchObject({ matrices: [], mods: ['gym'] });
    expect(await sel(['src/engines/diamond/mods/swarms.ts'])).toMatchObject({ matrices: [], mods: ['swarms'] });
    expect((await sel(['tools/emu/scripts/weaponPerKill-smoke.mjs'])).matrices).toEqual(['ruleset']);
    expect((await sel(['tools/emu/scripts/gym-matrix.mjs'])).matrices).toEqual(expect.arrayContaining(['all', 'ruleset']));
    for (const quiet of [['tests/e2e.test.ts'], ['docs/TESTING.md'], ['src/app/App.tsx'], ['tests/helpers/memo-fuse.ts']]) expect(await sel(quiet), quiet[0]).toMatchObject({ matrices: [], mods: [] });
    expect(I.matrixCommand({ matrices: ['all'], mods: [] })).toBe('npm run check:matrix -- --matrices all --tier quick');
    expect(I.matrixCommand({ matrices: [], mods: ['gym', 'swarms'] }, 'full')).toBe('npm run check:matrix -- --mods gym,swarms --tier full');
    expect(I.matrixCommand({ matrices: [], mods: [] })).toBeNull();
  });
});

describe('tools/check/check.mjs: the tier of each command', () => {
  it('check:matrix runs the full tier unless --tier says otherwise, whatever the shell says; quick / mod / full set both tiers', async () => {
    const C = await imp('tools/check/check.mjs');
    await withEnv({ AOS_EMU_TIER: 'quick' }, () => {
      const dflt = C.matrixArgs(['--mods', 'gym'], C.parseArgs(['matrix', '--mods', 'gym']).flags);
      expect(dflt.slice(-2)).toEqual(['--tier', 'full']);
      expect(C.matrixArgs(['--tier', 'quick', '--jobs', '2'], C.parseArgs(['matrix', '--tier', 'quick', '--jobs', '2']).flags)).toEqual(['--jobs', '2', '--tier', 'quick']);
      expect(C.matrixArgs(['--label', 'me', '--in-tree'], { label: 'me', 'in-tree': true })).toEqual(['--tier', 'full']);
    });
    await withEnv({ AOS_TEST_TIER: 'quick', AOS_EMU_TIER: 'quick' }, () => {
      expect(C.runEnv({ tier: 'full', emuTier: 'full' })).toMatchObject({ AOS_TEST_TIER: 'full', AOS_EMU_TIER: 'full' });
      expect(C.runEnv({ tier: 'quick', emuTier: 'quick' })).toMatchObject({ AOS_TEST_TIER: 'quick', AOS_EMU_TIER: 'quick' });
    });
  });

  it("check:quick after a green check:full does not take the quick snapshot's missing emulator for a changed .tools", async () => {
    const C = await imp('tools/check/check.mjs');
    const t = (min: number) => new Date(Date.UTC(2026, 9, 21, 10, min)).toISOString();
    const full = { cmd: 'check:full', time: t(0), linkedSignature: 'ALL-1' }; // a full snapshot attaches everything
    const quickOld = { cmd: 'check:quick', time: t(5), linkedSignature: 'NOEMU-1' }; // before linkedAll was recorded
    const quick = { cmd: 'check:quick', time: t(9), linkedSignature: 'NOEMU-1', linkedAll: 'ALL-1' };
    const cur = { linkedSignature: 'NOEMU-1', linkedAll: 'ALL-1' };
    expect(C.linkedDiffers([full, null], cur)).toBe(false);
    expect(C.linkedDiffers([full, quickOld], cur)).toBe(false);
    expect(C.linkedDiffers([full, quick], cur)).toBe(false);
    expect(C.linkedDiffers([full, quick], { ...cur, linkedAll: 'ALL-2' })).toBe(true); // .tools or node_modules changed
    expect(C.linkedDiffers([{ ...full, linkedSignature: 'ALL-0' }, quick], cur)).toBe(false); // the newest known one counts
    expect(C.linkedDiffers([null, quickOld], cur)).toBe(false); // nothing knows the whole tree: the old comparison
    expect(C.linkedDiffers([null, quickOld], { ...cur, linkedSignature: 'NOEMU-2' })).toBe(true);
  });
});

describe('tools/emu/tier.mjs: the emulator tiers', () => {
  it('quick: 600-frame fights (Balore and Headhunter keep their budget), one ruleset seed, the fight-start states; full: today', async () => {
    const T = await imp('tools/emu/tier.mjs');
    expect(T.emuTier({})).toBe('full');
    expect(T.emuTier({ AOS_EMU_TIER: 'exhaustive' })).toBe('full');
    expect(() => T.emuTier({ AOS_EMU_TIER: 'fast' })).toThrow(/AOS_EMU_TIER/);
    const q = { AOS_EMU_TIER: 'quick' };
    expect(T.fightBudget('legion', 1800, q)).toBe(600);
    expect(T.fightBudget('legion', 300, q)).toBe(300);
    expect(T.fightBudget('balore', 1800, q)).toBe(1800);
    expect(T.fightBudget('headhunter', 1800, q)).toBe(1800);
    expect(T.emuTierSettings(q)).toMatchObject({ rulesetSeeds: [31337], fightStartStates: true, earlyStop: { cleanSamples: 4 } });
    expect(T.emuTierSettings({})).toMatchObject({ rulesetSeeds: [31337, 424242, 2026], fightStartStates: false, earlyStop: null, fightFrameCap: null });
  });
});

// ------------------------------------------------------------------------------------------------ fight-start states

/**
 * A stand-in runner with exactly the surface fight-states.mjs uses: side commands that write the "machine" and the
 * runner bookkeeping to files, and commands that load them. `machine` / `book` are the state; a live walk-in changes
 * them; loadstate / runnerstate load set them from the files.
 */
function fakeEmu(dir: string, rom: string) {
  const runner = path.join(dir, 'runner.exe');
  if (!fs.existsSync(runner)) fs.writeFileSync(runner, 'stand-in runner');
  const emu: Any = {
    machine: 'control',
    book: 'frame 4112',
    commands: [] as string[],
    features: new Set(['runnerstate']),
    opts: { rom, runner },
    render: 'lazy',
    sampling: 'batched',
    lastStatus: { frame: 1 },
    out: (n: string) => (path.isAbsolute(n) ? n : path.join(dir, n)),
    async sideCmd(line: string) {
      const m = /^(savestate|runnerstate save) "(.+)"$/.exec(line);
      if (!m) return { type: 'reply', ok: false };
      if (m[1] === 'savestate') {
        // a raw state: the core part (0x61000 bytes: here the "machine") and extdata that holds a creation time, which
        // must not count
        const core = Buffer.alloc(0x61000, 0);
        core.write(emu.machine);
        fs.writeFileSync(m[2], Buffer.concat([core, Buffer.from(`time ${Date.now()}-${Math.random()}`)]));
      } else fs.writeFileSync(m[2], emu.book);
      return { type: 'reply', ok: true };
    },
    async cmd(line: string) {
      emu.commands.push(line);
      const m = /^(loadstate|runnerstate load) "(.+)"$/.exec(line);
      if (m?.[1] === 'loadstate') emu.machine = fs.readFileSync(m[2]).subarray(0, 0x61000).toString('latin1').replace(/\0+$/, '');
      if (m?.[1] === 'runnerstate load') emu.book = fs.readFileSync(m[2], 'utf8');
      return { type: 'reply', ok: true };
    },
  };
  return emu;
}

/** The live walk-in of the stand-in: changes the machine and the bookkeeping, writes two screenshots, returns fields. */
function liveWalkIn(emu: Any, target: string) {
  emu.machine = `fight ${target}`;
  emu.book = `frame ${4112 + target.length * 100}`;
  emu.lastStatus = { frame: 4112 + target.length * 100, boss: target };
  fs.writeFileSync(emu.out('a.png'), `arrived ${target}`);
  fs.writeFileSync(emu.out('b.png'), `fight ${target}`);
  return { rec: { arrived: { room: '0x1', target }, fight: { fight: true, frames: 470 } }, dir: 'LEFT' };
}

describe('tools/emu/cache/fight-states.mjs: the fight-start state cache (quick tier only)', () => {
  it('is off in the full tier, in the reference run and with AOS_CACHE=off; on in the quick tier', async () => {
    const F = await imp('tools/emu/cache/fight-states.mjs');
    expect(F.fightStateMode({}).mode).toBe('off');
    expect(F.fightStateMode({ AOS_EMU_TIER: 'full' }).mode).toBe('off');
    expect(F.fightStateMode({ AOS_EMU_TIER: 'quick' }).mode).toBe('use');
    expect(F.fightStateMode({ AOS_EMU_TIER: 'quick', AOS_REFERENCE: '1' }).mode).toBe('off');
    expect(F.fightStateMode({ AOS_EMU_TIER: 'quick', AOS_CACHE: 'off' }).mode).toBe('off');
    expect(F.fightStateMode({ AOS_EMU_TIER: 'quick', AOS_EMU_CACHE: 'verify' }).mode).toBe('verify');
    expect(F.fightStateMode({ AOS_EMU_TIER: 'quick', AOS_EMU_FIGHT_STATES: 'refresh', AOS_EMU_CACHE: 'off' }).mode).toBe('refresh');
    expect(F.fightStateMode({ AOS_EMU_TIER: 'quick', AOS_EMU_FIGHT_STATES: 'sometimes' }).mode).toBe('off');
  });

  it('a miss stores, a hit loads the machine, the bookkeeping, the screenshots and the fields; corrupt = miss; verify compares', async () => {
    const work = tmpDir('aos-fight-');
    const rom = path.join(work, 'x.gba');
    fs.writeFileSync(rom, crypto.randomBytes(1024));
    const code = path.join(work, 'walk.mjs');
    fs.writeFileSync(code, '// walk-in v1');
    try {
      await withEnv({ AOS_CACHE_DIR: path.join(work, 'cache'), AOS_EMU_TIER: 'quick', AOS_EMU_FIGHT_STATES: undefined, AOS_EMU_CACHE: undefined, AOS_CACHE: undefined, AOS_REFERENCE: undefined, AOS_EMU_CACHE_VERIFY_RATE: '0', AOS_EMU_CACHE_QUIET: '1' }, async () => {
        const F = await imp('tools/emu/cache/fight-states.mjs');
        const shots = ['a.png', 'b.png'];
        const inputs = { target: 'legion', index: 7, tier: 4, god: true, meta: { room: '1:2' } };

        // 1. miss: the live walk-in is stored
        const e1 = fakeEmu(work, rom);
        const fs1 = F.openFightStates(e1, { code });
        const en1 = await fs1.begin(inputs);
        expect(en1.hit).toBeNull();
        const live = liveWalkIn(e1, 'legion');
        await fs1.finish(en1, live, shots);
        const files = F.fightEntryFiles(en1.key);
        expect(fs.existsSync(files.json)).toBe(true);
        expect(path.relative(ROOT, files.json).startsWith('..')).toBe(true); // never inside the project

        // 2. hit from the same start: loads exactly what the walk-in left
        const e2 = fakeEmu(work, rom);
        fs.rmSync(e2.out('a.png'));
        fs.rmSync(e2.out('b.png'));
        const fs2 = F.openFightStates(e2, { code });
        const en2 = await fs2.begin(inputs);
        expect(en2.key).toBe(en1.key);
        expect(en2.hit).toBeTruthy();
        expect(en2.verify).toBe(false);
        const got = await fs2.load(en2, shots);
        expect(got).toEqual(live);
        expect(e2.machine).toBe('fight legion');
        expect(e2.book).toBe(e1.book);
        expect(e2.lastStatus).toEqual(e1.lastStatus);
        expect(fs.readFileSync(e2.out('b.png'), 'utf8')).toBe('fight legion');
        expect(e2.commands.map((c: string) => c.split(' ')[0])).toEqual(['loadstate', 'runnerstate']);

        // 3. every key input on its own gives another key: the starting machine, the bookkeeping, the inputs, the code,
        //    the ROM, the render mode
        const keyOf = async (mut: (e: Any) => void, inp: Record<string, unknown> = inputs, codeFile = code) => {
          const e = fakeEmu(work, rom);
          mut(e);
          return (await F.openFightStates(e, { code: codeFile }).begin(inp)).key;
        };
        expect(await keyOf(() => {})).toBe(en1.key);
        const others = [
          await keyOf((e) => (e.machine = 'control2')),
          await keyOf((e) => (e.book = 'frame 4113')),
          await keyOf(() => {}, { ...inputs, target: 'death' }),
          await keyOf(() => {}, { ...inputs, tier: 2 }),
          await keyOf(() => {}, { ...inputs, god: false }),
          await keyOf(() => {}, { ...inputs, meta: { room: '1:3' } }),
          await keyOf((e) => (e.render = 'always')),
          await keyOf((e) => (e.sampling = 'legacy')),
        ];
        const rom2 = path.join(work, 'y.gba');
        fs.writeFileSync(rom2, crypto.randomBytes(1024));
        others.push(await keyOf((e) => (e.opts = { ...e.opts, rom: rom2 })));
        const code2 = path.join(work, 'walk2.mjs');
        fs.writeFileSync(code2, '// walk-in v1 ');
        others.push(await keyOf(() => {}, inputs, code2));
        expect(new Set([en1.key, ...others]).size).toBe(others.length + 1);

        // 4. a corrupt entry (a changed savestate) is a miss and is deleted, never a load
        fs.appendFileSync(files.state, 'x');
        const e4 = fakeEmu(work, rom);
        const en4 = await F.openFightStates(e4, { code }).begin(inputs);
        expect(en4.hit).toBeNull();
        expect(fs.existsSync(files.json)).toBe(false);

        // 5. verify mode: a live walk-in equal to the stored one passes; a different one throws, keeps both and drops
        //    the entry; a live walk-in that does not reach the fight differs too
        const store = async () => {
          const e = fakeEmu(work, rom);
          const c = F.openFightStates(e, { code });
          const en = await c.begin(inputs);
          await c.finish(en, liveWalkIn(e, 'legion'), shots);
        };
        await store();
        await withEnv({ AOS_EMU_FIGHT_STATES: 'verify' }, async () => {
          const e6 = fakeEmu(work, rom);
          const fs6 = F.openFightStates(e6, { code });
          const en6 = await fs6.begin(inputs);
          expect(en6.hit).toBeTruthy();
          expect(en6.verify).toBe(true);
          await fs6.finish(en6, liveWalkIn(e6, 'legion'), shots);
          const e7 = fakeEmu(work, rom);
          const fs7 = F.openFightStates(e7, { code });
          const en7 = await fs7.begin(inputs);
          const other = liveWalkIn(e7, 'legion');
          e7.book = 'frame 9999'; // the walk-in left other bookkeeping than the stored one
          await expect(fs7.finish(en7, other, shots)).rejects.toThrow(/differs from a live walk-in \(runnerstate\)/);
          expect(fs.readdirSync(path.join(work, 'cache', 'emu-fight', 'mismatch')).length).toBe(1);
          expect(fs.existsSync(files.json)).toBe(false);
        });
        await store();
        await withEnv({ AOS_EMU_FIGHT_STATES: 'verify' }, async () => {
          const fs8 = F.openFightStates(fakeEmu(work, rom), { code });
          const en8 = await fs8.begin(inputs);
          expect(en8.verify).toBe(true);
          await expect(fs8.finish(en8, null, [], false)).rejects.toThrow(/the live one did not/);
        });

        // 6. outside the quick tier the cache is not opened at all
        await withEnv({ AOS_EMU_TIER: 'full' }, () => expect(F.openFightStates(fakeEmu(work, rom), { code })).toBeNull());
        await withEnv({ AOS_REFERENCE: '1' }, () => expect(F.openFightStates(fakeEmu(work, rom), { code })).toBeNull());
      });
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });
});
