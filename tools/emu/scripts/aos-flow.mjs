// tools/emu/scripts/aos-flow.mjs - condition-driven building blocks for Aria of Sorrow (USA) and randomizer outputs.
// Every step waits on RAM state (docs/re/diamond/aos-kb.md), not on fixed frame counts, so the same script works on
// the clean ROM, Fuse outputs, QoL outputs and DiamondSoul test builds. Observed on the clean ROM with mGBA 0.10.5
// (docs/EMULATOR-TESTS.md "Boot flow"):
//   game state 0x02000010: 0 boot / logos, 12 licence screen, 1 intro + title, 7 attract demo / new-game transition,
//   2 file select + name entry, 4 in game. Input lock 0x0200001B is 0 when the title accepts input and while Soma is
//   controllable; dialogue boxes set it to 4.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, DS_BOSSES, EmuError, isReference, runnerSha256 } from '../run.mjs';
import { compareBoot, copyBootFiles, lookupBootState, persistentBootKey, recordBootMismatch, storeBootState } from '../cache/boot-states.mjs';
import { stats as emuCacheStats } from '../cache/common.mjs';
import { cacheRoot } from '../../lib/cache-root.mjs';

export const SECTOR_TABLE_PTR = 0x08001990; // literal of GetRoomPointer 0x08001980: -> 12 sector pointers
/** SHA-256 of this file: part of every boot-reuse key (a change to the flow never reuses an older boot). */
export const FLOW_VERSION = createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex').slice(0, 16);
/** SHA-256 of run.mjs (the commands the flow sends): part of the persistent boot key (rank 15). */
const RUN_MJS_SHA256 = createHash('sha256').update(fs.readFileSync(fileURLToPath(new URL('../run.mjs', import.meta.url)))).digest('hex');
export const LOADOUT_TIERS = ['early', 'mid', 'late', 'weak', 'stage']; // DIAMONDSOUL-DESIGN 4.5; 4 = the target's stage (gym.asm)

const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

/** Room header pointer for (sector, room), read from the loaded ROM exactly like GetRoomPointer does. */
export async function roomPointer(emu, sector, room) {
  const list = await emu.read(SECTOR_TABLE_PTR, 32);
  const sec = await emu.read(list + sector * 4, 32);
  return emu.read(sec + room * 4, 32);
}

/** Soma can be controlled: in game, menu state 1, no input lock, live player entity, HP > 0. */
export function inControl(aos) {
  return !!aos && aos.gameState === 4 && aos.menuState === 1 && aos.inputLock === 0
    && aos.player.update !== '0x00000000' && aos.hp > 0;
}

function must(reply, what) {
  if (reply.fail) throw new EmuError(`${what}: emulator ${reply.fail.kind}: ${reply.fail.detail}`, reply);
  if (reply.met === false) throw new EmuError(`${what}: condition not met after ${reply.ran} frames`, reply);
  return reply;
}

/** Boot to the title screen ("GAME START / SOUL TRADE") and return when it accepts input. */
export async function bootToTitle(emu, { maxFrames = 3000 } = {}) {
  must(await emu.until(AOS.gameState, 8, '==', 1, maxFrames), 'boot: game state 1 (title)');
  must(await emu.until(AOS.inputLock, 8, '==', 0, maxFrames), 'boot: title input unlocked');
  // The logo fades in for about two seconds; START/A pressed during the fade is ignored.
  const r = must(await emu.run(120), 'boot: title fade-in');
  return { frame: r.frame, status: r.status };
}

/**
 * From the title: GAME START -> file 1 (empty, "NEW GAME") -> name entry -> START (empty name) -> in game. The title only
 * reacts once its logo animation is over (about frame 1500 after power-on without input), so A is repeated.
 */
export async function startNewGame(emu, { maxTries = 40 } = {}) {
  for (let i = 0; i < maxTries && (await emu.read(AOS.gameState, 8)) !== 2; i++) must(await emu.press('A', 4, 30), 'title: GAME START');
  if ((await emu.read(AOS.gameState, 8)) !== 2) throw new EmuError('title: file select (game state 2) never appeared');
  must(await emu.press('A', 4, 40), 'file select: Select Data');
  must(await emu.press('A', 4, 40), 'file select: NEW GAME');
  for (let i = 0; i < 6; i++) {
    must(await emu.press('START', 4, 40), 'name entry: accept');
    const r = await emu.until(AOS.gameState, 8, '==', 4, 300);
    if (r.fail) must(r, 'new game');
    if (r.met) return { frame: r.frame, status: r.status };
    must(await emu.press('A', 4, 40), 'name entry: retry');
  }
  throw new EmuError('new game: game state 4 never reached');
}

/**
 * Advances dialogue (A presses only while Soma is NOT controllable; B closes the pause menu, menu state 6) until Soma
 * stays controllable for stableFrames idle frames. Returns the last reply. Note: optional story events can still start
 * later (in the first room Mina's "......" line starts after the player acts); call this again after such input.
 */
export async function waitForControl(emu, { maxFrames = 12000, stableFrames = 60 } = {}) {
  let spent = 0;
  for (;;) {
    const st = await emu.status();
    if (inControl(st.aos)) {
      const r = must(await emu.run(stableFrames), 'control: idle check');
      spent += r.ran;
      if (inControl(r.status.aos)) return { frame: r.frame, status: r.status, framesSpent: spent };
      continue;
    }
    if (spent > maxFrames) throw new EmuError(`control: Soma not controllable after ${spent} frames`);
    const r = st.aos.menuState === 6
      ? must(await emu.press('B', 4, 30), 'control: close pause menu')
      : must(await emu.press('A', 2, 10), 'control: advance dialogue');
    spent += r.ran;
  }
}

/**
 * Full "new game until Soma stands in the first room" flow.
 *
 * { reuse: true } (docs/speedup/PLAN.md rank 5): the first such boot of a ROM in this process runs for real and is
 * kept as a savestate plus the runner's own counters (runnerstate: frame number, watchdog and SWI counts, slot maxima,
 * events, logs, the picture); a later boot of the same ROM - same bytes, runner build, flow version, BIOS and runner
 * options - in this process loads them instead of playing the 4100 frames again, and returns the same result. The
 * machine state is the whole emulated GBA, so the run continues exactly as after a real boot (checked once by
 * boot-reuse-check.mjs). Only a runner that has run nothing yet is eligible; the boot scenarios themselves
 * (boot-to-title, new-game, control-check, hello-hook, watchdog-selftest, the ruleset boot part, gym-chord) never
 * pass reuse. Off with AOS_REFERENCE=1, AOS_EMU_BOOT_REUSE=0 or AOS_CACHE=off, and on runner 1.0.0.
 *
 * Across processes (PLAN rank 15, tools/emu/cache/boot-states.mjs): a boot of the same key kept by an earlier process
 * (<cache root>/emu-state) is loaded the same way - savestate plus runnerstate, so the boot's watchdog and SWI counts,
 * events and logs are part of the totals as after a real boot. A share of those hits (AOS_EMU_CACHE_VERIFY_RATE,
 * default 5 %; all in verify mode) boots for real instead and must give the stored state, counters and frames, or the
 * run fails. AOS_EMU_STATE_CACHE / AOS_EMU_CACHE / AOS_CACHE = off|use|refresh|verify; off with AOS_REFERENCE=1.
 */
export async function newGameToControl(emu, opts = {}) {
  const { reuse = false, ...flowOpts } = opts;
  const key = reuse ? bootReuseKey(emu, flowOpts) : null;
  if (key && BOOTS.has(key)) return loadKeptBoot(emu, BOOTS.get(key));
  const pkey = key ? persistentBootKey(key, { runMjs: RUN_MJS_SHA256, render: emu.render, sampling: emu.sampling }) : null;
  const stored = pkey ? lookupBootState(pkey) : null;
  if (stored && !stored.verify) {
    let files = null;
    try {
      files = copyBootFiles(stored, path.join(bootStoreDir(), createHash('sha1').update(key).digest('hex').slice(0, 20)));
    } catch (e) {
      console.error(`[aos-flow] stored boot not usable (${e.message}): booting for real`);
    }
    if (files) {
      const b = { ...files, result: structuredClone(stored.meta.result) };
      const r = await loadKeptBoot(emu, b);
      BOOTS.set(key, b);
      bootReuseStats.persistent++;
      emuCacheStats.states.hit++;
      return r;
    }
  }
  const title = await bootToTitle(emu, flowOpts);
  const started = await startNewGame(emu, flowOpts);
  const control = await waitForControl(emu, flowOpts);
  const result = { titleFrame: title.frame, inGameFrame: started.frame, controlFrame: control.frame, status: control.status };
  emu.readLog?.push('boot-end'); // (sampling / boot-reuse checks compare the reads after the boot)
  let kept = null;
  if (key && !emu.lastFail) {
    // (savestate and runnerstate change nothing in the machine; a failure to store only means no reuse)
    try {
      const dir = bootStoreDir();
      const base = path.join(dir, createHash('sha1').update(key).digest('hex').slice(0, 20));
      await emu.cmd(`savestate "${base}.state"`);
      await emu.cmd(`runnerstate save "${base}.rs"`);
      kept = { state: `${base}.state`, runnerState: `${base}.rs`, result: structuredClone(result) };
      BOOTS.set(key, kept);
      bootReuseStats.stored++;
    } catch (e) {
      console.error(`[aos-flow] boot not kept for reuse: ${e.message}`);
    }
  }
  if (kept && pkey) {
    const live = { stateFile: kept.state, rsFile: kept.runnerState, result };
    if (stored?.verify) {
      // spot verification of a stored boot (PLAN G5): this real boot must equal it
      const c = compareBoot(stored.meta, live);
      if (!c.same) {
        const where = recordBootMismatch(pkey, stored, live, c.diffs);
        throw new EmuError(`stored boot state ${pkey.slice(0, 12)} differs from a real boot (${c.diffs.join(', ')}); both kept in ${where}`);
      }
      emuCacheStats.states.verified++;
    } else {
      storeBootState(pkey, { ...live, describe: JSON.parse(key) });
    }
  }
  return result;
}

/** Loads a kept boot (savestate + runnerstate) into a fresh runner; resolves with the boot's result. */
async function loadKeptBoot(emu, b) {
  await emu.cmd(`loadstate "${b.state}"`);
  await emu.cmd(`runnerstate load "${b.runnerState}"`);
  emu.lastStatus = structuredClone(b.result.status);
  bootReuseStats.reused++;
  emu.readLog?.push('boot-end');
  return structuredClone(b.result);
}

// ------------------------------------------------------------------------------------------------ boot reuse

const BOOTS = new Map();
/** stored: real boots kept; reused: boots loaded instead of played (in-process or from disk); persistent: of those, from disk. */
export const bootReuseStats = { stored: 0, reused: 0, persistent: 0 };
const romShaCache = new Map();
let storeDir = null;

export function bootReuseEnabled() {
  return !isReference() && process.env.AOS_EMU_BOOT_REUSE !== '0' && process.env.AOS_CACHE !== 'off';
}

function romSha1(file) {
  const st = fs.statSync(file);
  const k = `${file}|${st.size}|${st.mtimeMs}`;
  if (!romShaCache.has(k)) romShaCache.set(k, createHash('sha1').update(fs.readFileSync(file)).digest('hex'));
  return romShaCache.get(k);
}

/** The reuse key, or null when this boot may not be reused or stored (a runner that already ran or changed things). */
function bootReuseKey(emu, flowOpts) {
  if (!bootReuseEnabled() || !emu.features?.has('runnerstate') || emu.touched) return null;
  const o = emu.opts || {};
  return JSON.stringify({
    rom: romSha1(o.rom),
    runner: runnerSha256(o.runner),
    flow: FLOW_VERSION,
    bios: o.bios ? romSha1(path.resolve(o.bios)) : null,
    hangFrames: o.hangFrames ?? null,
    aos: o.aos !== false,
    logAll: !!o.logAll,
    flowOpts,
  });
}

/** Per-process directory for the kept boots (ROM-derived: outside the project), removed when the process ends. */
function bootStoreDir() {
  if (storeDir) return storeDir;
  const root = cacheRoot();
  const parent = path.join(root, 'emu-boot-run');
  // leftovers of processes that died before their exit handler ran
  try {
    for (const d of fs.readdirSync(parent)) {
      const pid = Number(d.split('-')[0]);
      let alive = false;
      try {
        process.kill(pid, 0);
        alive = true;
      } catch (e) {
        alive = e.code === 'EPERM';
      }
      if (!alive) fs.rmSync(path.join(parent, d), { recursive: true, force: true });
    }
  } catch {
    /* no parent yet */
  }
  storeDir = path.join(parent, `${process.pid}-${randomBytes(4).toString('hex')}`);
  fs.mkdirSync(storeDir, { recursive: true });
  process.on('exit', () => {
    try {
      fs.rmSync(storeDir, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  });
  return storeDir;
}

/** Hold keys for n frames, then release for settle frames; returns the final status. */
export async function hold(emu, keys, n, settle = 10) {
  await emu.keys(keys);
  must(await emu.run(n), `hold ${keys}`);
  await emu.keys('none');
  const r = must(await emu.run(settle), `release ${keys}`);
  return r.status;
}

/**
 * Verifies "Soma standing in the first room and controllable" (player entity 0x020004E4 per aos-kb.md 2.2) and that
 * d-pad input moves him. Returns { pass, checks, ... }.
 */
export async function controlCheck(emu, { shotPrefix = 'control' } = {}) {
  const st0 = await emu.status();
  const a0 = st0.aos;
  const firstRoom = await roomPointer(emu, 0, 0);
  await emu.screenshot(`${shotPrefix}-0-idle.png`);
  const right = await hold(emu, 'RIGHT', 40);
  await emu.screenshot(`${shotPrefix}-1-right.png`);
  const left = await hold(emu, 'LEFT', 40);
  await emu.screenshot(`${shotPrefix}-2-left.png`);
  const movedRight = right.aos.player.roomX - a0.player.roomX;
  const movedLeft = left.aos.player.roomX - right.aos.player.roomX;
  const checks = {
    inGame: a0.gameState === 4 && a0.menuState === 1,
    inputUnlocked: a0.inputLock === 0,
    playerEntityLive: a0.player.update !== '0x00000000',
    playerStateNormal: a0.player.state === 0,
    grounded: a0.player.grounded,
    hpFull: a0.hp > 0 && a0.hp === a0.maxHp,
    firstRoom: a0.room === hex(firstRoom) && a0.area === 0 && a0.roomIdx === 0,
    walksRight: movedRight >= 8,
    walksLeft: movedLeft <= -8,
    englishLanguageWord: a0.langWord === 1, // DiamondSoul's French-block trampolines need != 2 (design section 1 row 9)
  };
  return {
    pass: Object.values(checks).every(Boolean),
    checks,
    firstRoomPointer: hex(firstRoom),
    player: { before: a0.player, afterRight: right.aos.player, afterLeft: left.aos.player, movedRight, movedLeft },
    hp: a0.hp, maxHp: a0.maxHp, level: a0.level, weapon: a0.weapon,
    screenshots: [`${shotPrefix}-0-idle.png`, `${shotPrefix}-1-right.png`, `${shotPrefix}-2-left.png`].map((f) => emu.out(f)),
  };
}

/**
 * Fills DiamondSoul's RAM block (0x0203F000-0x0203F7FF, design 2.5) with a pattern and lets the runner check it after
 * every frame (report mode: the run continues). Use on ROMs without DiamondSoul code to verify that the game itself
 * never touches the block. `skip` bytes at the start are left alone (e.g. the hello-hook counter).
 */
export async function armDsRamCanary(emu, { name = 'ds-ram', skip = 0, pattern = 'a55aa55a' } = {}) {
  const start = AOS.dsRam + skip;
  return emu.canary(name, start, 0x800 - skip, pattern, 'report');
}

/**
 * Fuse telestart recipe (aos-kb.md 5, VERIFIED from Fuse's generated code): room pointer to 0x020003F8, x | y << 16
 * (room pixels) to 0x020003FC, 0 to 0x02000400, then menu state 8. Refused during a boss fight like Fuse does.
 */
export async function teleport(emu, { sector, room, x, y, roomPtr = null, maxFrames = 600 }) {
  const st = await emu.status();
  if (!inControl(st.aos)) throw new EmuError('teleport: Soma is not controllable');
  if (st.aos.bossFight) throw new EmuError('teleport: refused during a boss fight (0x0200042C & 2)');
  const target = roomPtr ?? (await roomPointer(emu, sector, room));
  await emu.write(0x020003f8, 32, target);
  await emu.write(0x020003fc, 32, ((x & 0xffff) | ((y & 0xffff) << 16)) >>> 0);
  await emu.write(0x02000400, 32, 0);
  await emu.write(AOS.menuState, 8, 8);
  must(await emu.until(AOS.room, 32, '==', target, maxFrames), 'teleport: room change');
  const ctl = await waitForControl(emu, { maxFrames, stableFrames: 30 });
  return { roomPtr: hex(target), frame: ctl.frame, status: ctl.status };
}

export function bossIndex(name) {
  const i = DS_BOSSES.indexOf(name);
  if (i < 0) throw new EmuError(`unknown boss ${name}; one of ${DS_BOSSES.join(', ')}`);
  return i;
}
