#!/usr/bin/env node
// tools/emu/scripts/doubleBalore-smoke.mjs - emulator smoke test of "Double Balore (second round)" (DiamondSoul mod
// doubleBalore, experimental) in the window-free emulator (tools/emu). Grown from the feasibility spike
// (doubleBalore-spike.mjs, docs/re/diamond/double-balore.md 4.7). For a test-build ROM made by doubleBalore-roms.mjs
// (gym + doubleBalore, optionally the Balore challenge with windy / bouncy):
//   setup     new game, god mode (gym mailbox), gym route to Balore, through his door, walk in until his cutscene takes
//             over, wait until the real body (BaloreUpdate) idles in state 2 with input free; the module has adopted
//             him as round 1 and noted his palette entries (savestate <rom>-fight.state);
//   p1        round 1 fights --round1 frames (default 3600; the bot hits him, his HP kept above 2000: phase 1), then
//             is killed (his HP set to 1 first, so like every real kill it passes his phase-2 threshold: his hands
//             retract and hide just before the killing blow):
//             the second Balore (uid 0x3C, var A 0) appears once while round 1 is at death substate 5, with the round-2
//             HP, on the room's Balore spot; round 1's hidden hands and arms are retired; round 1 is deleted on entering
//             substate 6: no orb, no soul, BossFlags bit 6 clear, the fight bit on, no gear reset; round 2 takes no new
//             palette entry (the four are the ones in use when he came), the graphics (VRAM slots unchanged), plays his
//             entry (three face parts, both hands and arms, nothing of round 1 left; affine use back to the
//             fight's); round 2 fights --long frames (default 3600, HP kept
//             >= 300; phase 2 at <= 1999; still above 1999 a third of the way in - hpPercent 100 or a high Fuse HP -
//             he is set to 1900, so his phase 2 is sampled on every ROM): resources sampled (room / particle slots, affine, OAM, every body and hand
//             with a valid palette entry), screenshots; round 2 killed: exactly one orb and one soul, BossFlags bit 6,
//             the fight bit off, module state done, Soma controllable again (no softlock);
//   p2        (from the setup state) round 1 fights in phase 2 for 400 frames first (HP 1500: beams, flares, floor
//             flames) and is killed: his hidden hands and arms are retired at the takeover (none left), round 2's
//             hands come; round 2 fights 1200 frames and is killed: one orb, one soul;
//   fallback  (from the setup state) round 1 is killed and, before the trigger, every free room slot is filled with an
//             inert entity: the spawn is refused every frame, the module gives up (state failed) and round 1 keeps his
//             vanilla rewards: one orb, one soul, BossFlags bit 6, fight bit off;
//   windy / bouncy ROMs (the Balore challenge on): the arena effect runs in round 1, stops at his killing blow, runs
//             again while round 2 fights, stops at round 2's killing blow (roomEffects RAM 0x0203F102).
//
//   node tools/emu/scripts/doubleBalore-smoke.mjs --rom <db-*.gba> [--out <dir>] [--json <file>] [--plans p1,p2,fallback]
//        [--round1 3600] [--long 3600] [--keep-states]
//   node tools/emu/scripts/doubleBalore-smoke.mjs --dir <dir of db-*.gba> [--out <dir>]
//   (an all-mods test ROM of diamond-all-roms.mjs works too: --rom <dir>/all-<build>.gba)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AOS, AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { inControl, newGameToControl } from './aos-flow.mjs';
import { GAME, chaseAndHit, enterBossRoom, gymTo, hex, montage, must, parseArgs, readMeta, readOptions, safeOutDir, toughen, waitUntil } from './juliusTwin-lib.mjs';
import { baloreCensus, resources } from './doubleBalore-spike-lib.mjs';

export const DB = Object.freeze({
  ram: 0x0203f270,
  uid: 0x3c,
  id: 0x6d,
  update: 0x080b5dc1,
  hand: 0x080b4c7d,
  arm: 0x080b4a29,
  cutscene: 0x080b6881,
  flagBit: 6,
  dying: 4,
  trigger: 5,
  reward: 6,
  rewards: { orb: 0x080d6b0d, soul: 0x080446d5 },
  record: 0x0203f2a0,
  states: ['idle', 'round1', 'round2', 'done', 'failed'],
  status: [
    'none',
    'new visit',
    'fight started',
    'second Balore spawned',
    'spawn refused, retrying',
    'gave up (vanilla rewards for the first)',
    'first Balore removed before his rewards',
    'second Balore gone',
    'first Balore lost',
  ],
  events: { rows: 0x01, spawned: 0x02, deleted: 0x04, fallback: 0x08, done: 0x10, rearmed: 0x20 },
});
/** An inert update (FUN_0800C5D4: bx lr) for the fallback plan's slot fillers. */
const INERT_UPDATE = 0x0800c5d5;
const RM_ACTIVE = 0x0203f102; // roomEffects RAM: 1 = the effect ran this frame
const SONG = 0x02000090;

export function readDbOptions(romFile) {
  const { bytes: b } = readOptions(romFile, 'doubleBalore', 'db_opts', 0x14);
  return {
    flags: b[0], pct: b[1], x: b.readInt16LE(2), y: b.readInt16LE(4), hp: b.readUInt16LE(6), maxHp: b.readUInt16LE(8),
    trigger: b[10], reward: b[11], tries: b[12], bodyRow: b[13], handRow: b[14], minFree: b[15], update: b.readUInt32LE(16),
  };
}

export async function dbRam(emu) {
  const b = await emu.readBytes(DB.ram, 0x10);
  return {
    state: b[0], stateText: DB.states[b[0]] ?? String(b[0]), status: b[1], statusText: DB.status[b[1]] ?? String(b[1]), tries: b[2], fights: b[3],
    round1: b.readUInt32LE(4), round2: b.readUInt32LE(8), palBody: b[12], palHand0: b[13], palHand1: b[14], events: b[15],
  };
}

async function globals(emu) {
  return {
    bossFlags: await emu.read(AOS.bossFlags, 16), globalFlags: await emu.read(AOS.globalFlags, 32), song: await emu.read(SONG, 16),
    equip: [...(await emu.readBytes(GAME.equip, 6))], level: await emu.read(0x02013279, 8), xp: await emu.read(GAME.xp, 32),
  };
}
const fightOn = (g) => (g.globalFlags & 2) !== 0;
const flagSet = (g) => ((g.bossFlags >> DB.flagBit) & 1) === 1;
const palPtrs = (r) => r.palettes.map((p) => p.pal).join(',');

/** The bodies by role: round 1 (not ours) and round 2 (uid 0x3C), plus each one's hands and arms. */
async function bodies(emu) {
  const c = await baloreCensus(emu);
  const r1 = c.bodies.find((b) => b.uid !== DB.uid) ?? null;
  const r2 = c.bodies.find((b) => b.uid === DB.uid) ?? null;
  const of = (b, role) => (b ? c.entities.filter((e) => e.role === role && e.w18 === b.addr) : []);
  return { c, r1, r2, r1Hands: of(r1, 'handCtl'), r1Arms: of(r1, 'handArm'), r2Hands: of(r2, 'handCtl'), r2Arms: of(r2, 'handArm') };
}

/** Counts distinct reward entities (orb, soul) in the particle slots into `seen`. */
async function scanRewards(emu, seen) {
  const buf = await emu.readBytes(0x02002a88, 135 * 0x84);
  for (let i = 0; i < 135; i++) {
    const u = buf.readUInt32LE(i * 0x84);
    if (u === DB.rewards.orb) seen.orb.add(i);
    if (u === DB.rewards.soul) seen.soul.add(i);
  }
}

/** Walks in until the boss context says input is forced (his cutscene takes over), then lets go. */
async function approach(emu, dir, maxFrames = 900) {
  const forced = async () => ((await emu.read(0x0203f046, 8)) & 0x08) !== 0;
  let spent = 0;
  while (spent < maxFrames && (await forced())) {
    must(await emu.run(10), 'door walk-in');
    spent += 10;
  }
  while (spent < maxFrames) {
    await emu.keys(dir);
    must(await emu.run(10), 'approach');
    spent += 10;
    if (await forced()) break;
  }
  await emu.keys('none');
  return spent;
}

/**
 * Fights `addr` with the bot for `frames` frames, keeping his HP >= floor; samples resources; screenshots. With
 * `phase2At`, a body still above his phase-2 threshold at that frame is set to 1900 HP (the bot alone takes a high-HP
 * round 2 - hpPercent 100, or Fuse's stat randomizer - nowhere near 1999 in 3600 frames), so his second phase is
 * sampled on every ROM (`forcedPhase2At` in the report).
 */
async function fight(emu, ctx, addr, frames, label, { floor = 300, onSample = null, phase2At = null } = {}) {
  const max = { room: 0, particles: 0, affine: 0, oamOn: 0, vram: 0 };
  const pals = new Set();
  const badPal = [];
  let k = 0;
  let lastSample = -1000;
  let forcedPhase2At = null;
  const r = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === addr) ?? null,
    maxFrames: frames,
    done: async (es, st, n) => {
      const b = es.find((e) => e.addr === addr);
      if (b && b.hp > 0 && b.hp < floor) await emu.write(addr + 0x34, 16, floor + 200);
      if (phase2At !== null && forcedPhase2At === null && n >= phase2At && b && b.hp > 1999) {
        await emu.write(addr + 0x34, 16, 1900);
        forcedPhase2At = n;
      }
      const s = emu.lastStatus.aos.slots;
      max.room = Math.max(max.room, s.room);
      max.particles = Math.max(max.particles, s.particles);
      if (n - lastSample >= 30) {
        lastSample = n;
        const res = await resources(emu);
        max.affine = Math.max(max.affine, res.affineUsed);
        max.oamOn = Math.max(max.oamOn, res.oamOn);
        max.vram = Math.max(max.vram, res.vramSlotsUsed);
        pals.add(palPtrs(res));
        const c = await baloreCensus(emu);
        for (const e of c.entities) if ((e.role === 'body' || e.role === 'handCtl') && (e.pal2c < 0x0a || e.pal2c > 0x0d)) badPal.push({ n, role: e.role, pal: e.pal2c });
        if (onSample) await onSample(n, res);
      }
      if (Math.floor(n / 600) > k) {
        k = Math.floor(n / 600);
        await ctx.shot(`${label}-${String(k).padStart(2, '0')}`);
      }
      return false;
    },
  });
  const b = (await bodies(emu)).c.bodies.find((x) => x.addr === addr);
  return { frames: r.frames, swings: r.swings, forcedPhase2At, max, palettePointerSets: [...pals], badPalettes: badPal.slice(0, 8), body: b && { state: b.state, sub: b.sub, hp: b.hp }, playerUpdate: hex(await emu.read(0x020004e4, 32)) };
}

/** Kills `addr` (HP 1 while the bot hits) and returns when he enters his death state. */
async function deal(emu, addr, maxFrames = 4000) {
  const r = await chaseAndHit(emu, {
    pick: (es) => es.find((e) => e.addr === addr) ?? null,
    maxFrames,
    done: async () => {
      const b = (await baloreCensus(emu)).bodies.find((x) => x.addr === addr);
      if (!b) return true;
      if (b.state === DB.dying) return true;
      if (b.hp > 1) await emu.write(addr + 0x34, 16, 1);
      return false;
    },
  });
  return r;
}

/** Presses A while a message box freezes the game (soul get, level up). */
async function dismissBoxes(emu, maxTries = 12) {
  let n = 0;
  for (let i = 0; i < maxTries; i++) {
    const t0 = await emu.read(0x0203f01c, 32); // core ticks: frozen while a box is open
    must(await emu.run(10), 'box?');
    if ((await emu.read(0x0203f01c, 32)) !== t0) break;
    must(await emu.press('A', 2, 20), 'box: A');
    n++;
  }
  return n;
}

/**
 * Kills round 1 and follows his death frame by frame until round 2 has run his entry (or, without a round 2, until
 * the rewards). `whileDying(b1)` may act after each frame of round 1's death while no round 2 stands.
 */
async function killRound1(emu, ctx, r1Addr, { whileDying = null, windy = false } = {}) {
  const res0 = await resources(emu);
  const g0 = await globals(emu);
  const ram0 = await dbRam(emu);
  const k = await deal(emu, r1Addr);
  await ctx.shot('r1-hit');
  const seen = { orb: new Set(), soul: new Set() };
  const states = [];
  const rep = { botFrames: k.frames, killed: k.done, states, before: { palettes: palPtrs(res0), vram: res0.vramSlots.join(','), affine: res0.affineUsed, globals: g0, ram: ram0 } };
  let spawn = null;
  let gone = null;
  let r2Seen = 0;
  let r2HandsAt = [];
  let r2Ready = null;
  let rmTrace = [];
  let orphansAfter = null;
  let r1HandsAtTrigger = null;
  for (let f = 0; f < 2400; f++) {
    const s = await bodies(emu);
    const b1 = s.c.bodies.find((x) => x.addr === r1Addr && x.uid !== DB.uid) ?? null;
    const st = b1 ? `${b1.state}/${b1.sub}` : 'gone';
    if (states[states.length - 1]?.st !== st) states.push({ f, st, timer: b1?.timer });
    if (b1 && b1.state === DB.dying && !s.r2 && whileDying) await whileDying(b1, f);
    if (b1 && b1.state === DB.dying && b1.sub === DB.trigger && r1HandsAtTrigger === null) r1HandsAtTrigger = { hands: s.r1Hands.map((h) => ({ state: h.state, pal: h.pal2c })), arms: s.r1Arms.length };
    if (s.r2) {
      r2Seen = Math.max(r2Seen, s.c.bodies.filter((x) => x.uid === DB.uid).length);
      if (!spawn) {
        const res = await resources(emu);
        spawn = {
          f, round1: st, ram: await dbRam(emu), r2: { addr: hex(s.r2.addr), hp: s.r2.hp, varA: s.r2.varA, state: s.r2.state, x: s.r2.x, y: s.r2.y, pal: s.r2.pal2c, gfx: s.r2.gfx17 },
          camX: res.camX, camY: res.camY, palettes: res.palettes,
        };
        await ctx.shot('r2-spawned');
      }
      if (orphansAfter === null && spawn && f >= spawn.f + 2) orphansAfter = { hands: s.r1Hands.length, arms: s.r1Arms.length, affine: (await resources(emu)).affineUsed };
      for (const h of s.r2Hands) if (!r2HandsAt.some((x) => x.addr === h.addr)) r2HandsAt.push({ addr: h.addr, f, pal: h.pal2c, hflip: (h.f58 & 0x40) !== 0, roomX: h.roomX24, r2timer: s.r2.timer });
      if (s.r2.state >= 2 && r2Ready === null) {
        r2Ready = f;
        await ctx.shot('r2-ready');
      }
    }
    if (!b1 && gone === null) gone = f;
    if (f % 2 === 0) await scanRewards(emu, seen);
    if (windy && f % 10 === 0) rmTrace.push({ f, active: await emu.read(RM_ACTIVE, 8), r1: st, r2: s.r2 ? `${s.r2.state}/${s.r2.sub}` : null });
    if (f === 60 || f === 200) await ctx.shot(`r1-dying-${f}`);
    if (gone !== null && ((r2Ready !== null && f >= r2Ready + 30) || (!s.r2 && f >= gone + 150))) break;
    must(await emu.run(1), 'round 1 death');
  }
  const boxes = seen.soul.size ? await dismissBoxes(emu) : 0;
  await scanRewards(emu, seen);
  const res1 = await resources(emu);
  // a hand loads its palette on its first update: read the entries now
  const cNow = await baloreCensus(emu);
  for (const h of r2HandsAt) h.pal = cNow.entities.find((e) => e.addr === h.addr && e.role === 'handCtl')?.pal2c ?? h.pal;
  // round 2 complete (three face parts, two hands, two arms) and nothing of round 1 left behind (parts, hands, arms)
  const live = new Set(cNow.bodies.map((b) => b.addr));
  const parts = { r2: cNow.bodies.filter((b) => b.uid === DB.uid).map((b) => cNow.byBody[hex(b.addr)]), stray: cNow.entities.filter((e) => e.role !== 'body' && e.role !== 'p2Child' && !live.has(e.w18)).map((e) => `${e.role}:${e.state}`) };
  const g1 = await globals(emu);
  const ram1 = await dbRam(emu);
  const s = await bodies(emu);
  Object.assign(rep, {
    spawn, r2Count: r2Seen, round1GoneAt: gone, r2Hands: r2HandsAt.map((h) => ({ ...h, addr: hex(h.addr) })), r2ReadyAt: r2Ready, r1HandsAtTrigger, orphansAfter, parts,
    orbs: seen.orb.size, souls: seen.soul.size, boxes, rmTrace,
    after: { palettes: palPtrs(res1), rows: res1.palettes.map((p) => p.row), vram: res1.vramSlots.join(','), affine: res1.affineUsed, globals: g1, ram: ram1 },
    r2: s.r2 && { addr: s.r2.addr, state: s.r2.state, sub: s.r2.sub, hp: s.r2.hp, pal: s.r2.pal2c },
  });
  return rep;
}

/** Kills round 2 and follows his vanilla death to the rewards; then waits for control (no softlock). */
async function killRound2(emu, ctx, r2Addr, { windy = false } = {}) {
  const k = await deal(emu, r2Addr);
  await ctx.shot('r2-hit');
  const seen = { orb: new Set(), soul: new Set() };
  let gone = null;
  const rm = [];
  for (let f = 0; f < 1200; f++) {
    must(await emu.run(1), 'round 2 death');
    if (f % 2 === 0) await scanRewards(emu, seen);
    if (windy && f % 10 === 0) rm.push(await emu.read(RM_ACTIVE, 8));
    const b = (await baloreCensus(emu)).bodies.find((x) => x.addr === r2Addr);
    if (!b && gone === null) gone = f;
    if (f === 120) await ctx.shot('r2-dying');
    if (gone !== null && f >= gone + 60) break;
  }
  await scanRewards(emu, seen);
  await ctx.shot('r2-rewards');
  const boxes = await dismissBoxes(emu);
  let g = await globals(emu);
  for (let i = 0; i < 60 && fightOn(g); i++) {
    must(await emu.run(10), 'fight bit off');
    g = await globals(emu);
  }
  let control = null;
  for (let f = 0; f < 900; f += 10) {
    const st = (await emu.status()).aos;
    if (inControl(st)) {
      control = f;
      break;
    }
    if (st.menuState === 1 && st.inputLock) await emu.press('A', 2, 8);
    else must(await emu.run(10), 'control');
  }
  await ctx.shot('after-fight');
  return { botFrames: k.frames, killed: k.done, goneAfter: gone, orbs: seen.orb.size, souls: seen.soul.size, boxes, globals: g, ram: await dbRam(emu), controlAfter: control, rmAfterKill: rm };
}

async function setup(emu, rom, statePath, ctx) {
  const meta = readMeta(rom);
  await newGameToControl(emu, { reuse: true });
  const a = await gymTo(emu, { target: 'balore', tier: 'stage', meta });
  const dir = await enterBossRoom(emu, a.target);
  const walked = await approach(emu, dir);
  const w = await waitUntil(emu, async (ents, st) => (await baloreCensus(emu)).bodies.some((b) => b.state === 2) && st.inputLock === 0, { dir, maxFrames: 4000, nudge: false });
  if (!w.ok) throw new Error('Balore: the real body never reached state 2');
  await toughen(emu);
  must(await emu.run(30), 'settle');
  await ctx.shot('fight');
  await emu.saveState(statePath);
  return { arrived: a.target && { room: a.target.room, x: a.target.x, y: a.target.y, method: a.target.method }, walked, waited: w.frames, dir };
}

export async function runBaloreSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runBaloreSmoke', args: opts }, () => runBaloreSmokeLive(opts));
}

async function runBaloreSmokeLive(opts) {
  const rom = path.resolve(opts.rom);
  const name = path.basename(rom, path.extname(rom));
  const outDir = safeOutDir(opts.out || path.join(path.dirname(rom), `${name}-smoke`));
  const o = readDbOptions(rom);
  const meta = readMeta(rom);
  // the Balore challenge's arena effect is on (doubleBalore-roms.mjs windy / bouncy, or an all-mods ROM of diamond-all-roms.mjs)
  const balore = meta?.diamond?.mods?.balore;
  const windy = !!meta?.mods?.balore || (!!balore?.enabled && balore.params?.roomEffect !== 'off');
  const plans = String(opts.plans ?? 'p1,p2,fallback').split(',');
  const round1Frames = Number(opts.round1 ?? 3600);
  const long = Number(opts.long ?? 3600);
  const checks = {};
  const rep = { rom, outDir, options: { ...o, update: hex(o.update) }, windy, plans, checks, screenshots: [] };
  const emu = await AosEmu.start({ rom, outDir });
  let plan = 'setup';
  const ctx = {
    shot: async (label) => {
      const f = path.join(outDir, `${name}-${plan}-${String(rep.screenshots.length).padStart(2, '0')}-${label}.png`);
      await emu.screenshot(f);
      rep.screenshots.push(f);
    },
  };
  const statePath = path.join(outDir, `${name}-fight.state`);
  try {
    rep.setup = await setup(emu, rom, statePath, ctx);
    const ram = await dbRam(emu);
    const s0 = await bodies(emu);
    rep.setup.ram = ram;
    rep.setup.affine = (await resources(emu)).affineUsed;
    rep.setup.playerUpdate = hex(await emu.read(0x020004e4, 32));
    rep.setup.round1 = s0.r1 && { addr: hex(s0.r1.addr), uid: s0.r1.uid, hp: s0.r1.hp, pal: s0.r1.pal2c, hands: s0.r1Hands.map((h) => h.pal2c) };
    checks['setup.round1Adopted'] = ram.state === 1 && !!s0.r1 && ram.round1 === s0.r1.addr && ram.fights >= 1 && ram.palBody === s0.r1.pal2c;
    checks['setup.handPalettesNoted'] = s0.r1Hands.length === 2 && s0.r1Hands.every((h) => [ram.palHand0, ram.palHand1].includes(h.pal2c)) && ram.palHand0 !== ram.palHand1;

    for (plan of plans) {
      await emu.loadState(statePath);
      await emu.clearFail();
      await toughen(emu);
      must(await emu.run(2), 'settle');
      const s = await bodies(emu);
      const r1 = s.r1;
      const p = (rep[plan] = {});
      if (plan === 'p1') {
        const rmBefore = [];
        p.round1Fight = await fight(emu, ctx, r1.addr, round1Frames, 'r1-fight', { floor: 2100, onSample: windy ? async () => rmBefore.push(await emu.read(RM_ACTIVE, 8)) : null });
        if (windy) p.round1Effect = rmBefore;
        const g0 = await globals(emu);
        const k = await killRound1(emu, ctx, r1.addr, { windy });
        p.kill1 = k;
        checks['p1.round1FoughtLong'] = p.round1Fight.frames >= round1Frames && p.round1Fight.badPalettes.length === 0 && p.round1Fight.body?.state === 2;
        checks['p1.round2AppearsOnce'] = !!k.spawn && k.r2Count === 1 && k.spawn.round1 === `${DB.dying}/${DB.trigger}` && k.spawn.ram.state === 2;
        const roomX = k.spawn ? k.spawn.r2.x + k.spawn.camX : null;
        p.round2RoomX = roomX;
        checks['p1.round2Fresh'] = !!k.spawn && k.spawn.r2.hp === o.hp && k.spawn.r2.varA === 0 && Math.abs(roomX - o.x) <= 1;
        checks['p1.round1RemovedBeforeRewards'] = k.round1GoneAt !== null && k.orbs === 0 && k.souls === 0 && (k.after.ram.events & DB.events.deleted) !== 0 && !flagSet(k.after.globals) && fightOn(k.after.globals);
        checks['p1.round1DeletedAtRewardPoint'] = k.states.some((x) => x.st === `${DB.dying}/${DB.reward}`) && k.states[k.states.length - 1].st === 'gone' && k.states[k.states.length - 2]?.st === `${DB.dying}/${DB.reward}`;
        checks['p1.noGearResetAtRound1'] = k.after.globals.equip.join() === g0.equip.join();
        checks['p1.paletteEntriesReused'] = !!k.spawn && k.spawn.palettes.map((x) => x.pal).join(',') === k.after.palettes && k.r2 && k.r2.pal === k.before.ram.palBody && k.r2Hands.length === 2 && k.r2Hands.every((h) => [k.before.ram.palHand0, k.before.ram.palHand1].includes(h.pal)) && k.r2Hands[0].pal !== k.r2Hands[1].pal;
        checks['p1.vramUnchanged'] = k.before.vram === k.after.vram;
        checks['p1.orphansRetired'] = !!k.r1HandsAtTrigger && !!k.orphansAfter && k.orphansAfter.hands === 0 && k.orphansAfter.arms === 0;
        checks['p1.round2EntryRuns'] = k.r2ReadyAt !== null && k.r2Hands.length === 2 && k.after.affine === rep.setup.affine;
        checks['p1.round2CompleteNothingLeft'] = k.parts.r2.length === 1 && ['pupil', 'mirrorHalf', 'part3'].every((r) => k.parts.r2[0][r] === 1) && k.parts.r2[0].handCtl === 2 && k.parts.r2[0].handArm === 2 && k.parts.stray.length === 0;
        if (windy) {
          const killI = k.rmTrace.findIndex((x) => x.r1 !== '2/0' && x.r1 !== '2/1' && x.r1 !== '3/0');
          p.effect = { during: rmBefore.some((v) => v === 1), afterKill: k.rmTrace.slice(0, 8).map((x) => x.active), resumedAt: k.rmTrace.find((x) => x.r2 && x.active)?.f ?? null, spawnAt: k.spawn?.f, killI };
          checks['windy.effectRunsInRound1'] = rmBefore.some((v) => v === 1);
          // (the first sample is the frame of the killing blow: the hook ran before the hit)
          checks['windy.effectStopsAtKill'] = k.rmTrace.length > 1 && k.rmTrace.slice(1).filter((x) => x.r1 !== 'gone' && !x.r2).every((x) => x.active === 0);
          checks['windy.effectBackWithRound2'] = p.effect.resumedAt !== null && p.effect.resumedAt - k.spawn.f <= 20;
        }
        // round 2 fights
        const r2 = k.r2;
        const rmDuring = [];
        p.round2Fight = r2 ? await fight(emu, ctx, r2.addr, long, 'r2-fight', { phase2At: Math.floor(long / 3), onSample: windy ? async () => rmDuring.push(await emu.read(RM_ACTIVE, 8)) : null }) : null;
        if (windy) {
          p.round2Effect = rmDuring;
          checks['windy.effectRunsInRound2'] = rmDuring.some((v) => v === 1);
        }
        const f2 = p.round2Fight;
        checks['p1.round2FoughtLong'] = !!f2 && f2.frames >= long && !!f2.body && f2.body.hp > 0;
        checks['p1.round2ReachedPhase2'] = !!f2 && !!f2.body && f2.body.state === 3;
        checks['p1.resourcesUnderLimits'] = !!f2 && f2.max.room < 46 && f2.max.particles < 135 && f2.max.affine < 32 && f2.max.oamOn < 128 && p.round1Fight.max.room < 46;
        checks['p1.palettesValidDuringRound2'] = !!f2 && f2.badPalettes.length === 0 && f2.playerUpdate === rep.setup.playerUpdate;
        await emu.saveState(path.join(outDir, `${name}-round2.state`));
        const e = r2 ? await killRound2(emu, ctx, r2.addr, { windy }) : null;
        p.kill2 = e;
        checks['p1.exactlyOneOrbAndSoul'] = !!e && k.orbs + e.orbs === 1 && k.souls + e.souls === 1;
        checks['p1.fightEnds'] = !!e && flagSet(e.globals) && !fightOn(e.globals) && e.ram.state === 3 && (e.ram.events & DB.events.done) !== 0;
        checks['p1.noSoftlock'] = !!e && e.controlAfter !== null;
        if (windy) checks['windy.effectStopsAtSecondKill'] = !!e && e.rmAfterKill.slice(3).every((v) => v === 0);
      } else if (plan === 'p2') {
        await emu.write(r1.addr + 0x34, 16, 1500);
        p.round1Fight = await fight(emu, ctx, r1.addr, 400, 'r1-p2');
        const sP = await bodies(emu);
        p.round1Phase2 = { state: sP.r1?.state, hidden: sP.r1Hands.map((h) => h.state), arms: sP.r1Arms.length };
        const k = await killRound1(emu, ctx, r1.addr);
        p.kill1 = k;
        checks['p2.round1InPhase2'] = sP.r1?.state === 3;
        checks['p2.round2AppearsOnce'] = !!k.spawn && k.r2Count === 1 && k.spawn.round1 === `${DB.dying}/${DB.trigger}`;
        checks['p2.orphansAtTrigger'] = !!k.r1HandsAtTrigger && k.r1HandsAtTrigger.hands.length === 2;
        checks['p2.orphansRetired'] = !!k.orphansAfter && k.orphansAfter.hands === 0 && k.orphansAfter.arms === 0;
        checks['p2.round1RemovedBeforeRewards'] = k.round1GoneAt !== null && k.orbs === 0 && k.souls === 0 && !flagSet(k.after.globals) && fightOn(k.after.globals);
        checks['p2.round2EntryRuns'] = k.r2ReadyAt !== null && k.r2Hands.length === 2 && k.after.affine === rep.setup.affine;
        checks['p2.round2CompleteNothingLeft'] = k.parts.r2.length === 1 && ['pupil', 'mirrorHalf', 'part3'].every((r) => k.parts.r2[0][r] === 1) && k.parts.stray.length === 0;
        checks['p2.paletteEntriesReused'] = !!k.spawn && k.spawn.palettes.map((x) => x.pal).join(',') === k.after.palettes && k.r2Hands.every((h) => [k.before.ram.palHand0, k.before.ram.palHand1].includes(h.pal));
        p.round2Fight = k.r2 ? await fight(emu, ctx, k.r2.addr, 1200, 'r2-fight') : null;
        checks['p2.round2Fights'] = !!p.round2Fight && p.round2Fight.frames >= 1200 && p.round2Fight.max.room < 46 && p.round2Fight.max.affine < 32 && p.round2Fight.badPalettes.length === 0;
        const e = k.r2 ? await killRound2(emu, ctx, k.r2.addr) : null;
        p.kill2 = e;
        checks['p2.exactlyOneOrbAndSoul'] = !!e && k.orbs + e.orbs === 1 && k.souls + e.souls === 1 && flagSet(e.globals) && !fightOn(e.globals);
        checks['p2.noSoftlock'] = !!e && e.controlAfter !== null;
      } else if (plan === 'single') {
        // control: one Balore (round 1, the game's own) in his second phase for --long frames, no kill: the resource
        // use to compare round 2's with (the speed roll can make him faster on an all-mods ROM)
        await emu.write(r1.addr + 0x34, 16, 1500);
        p.round1Fight = await fight(emu, ctx, r1.addr, long, 'single-p2');
        p.ram = await dbRam(emu);
        checks['single.round1Phase2Long'] = p.round1Fight.frames >= long && p.round1Fight.body?.state === 3 && p.ram.state === 1;
      } else if (plan === 'fallback') {
        const fillers = new Set();
        const fill = async () => {
          const buf = await emu.readBytes(0x020012d0, 0x2e * 0x84);
          for (let i = 0; i < 0x2e; i++) {
            if (buf.readUInt32LE(i * 0x84) !== 0) continue;
            const a = 0x020012d0 + i * 0x84;
            const e = Buffer.alloc(0x84);
            e[0x10] = 0x1b + i;
            e[0x58] = 0x20; // not drawn
            await emu.writeBytes(a + 4, e.subarray(4));
            await emu.write(a, 32, INERT_UPDATE);
            fillers.add(a);
          }
        };
        const k = await killRound1(emu, ctx, r1.addr, { whileDying: async (b1) => (b1.sub >= 3 ? fill() : null) });
        // keep them while round 1 gives his rewards, then free them
        p.fillers = fillers.size;
        for (const a of fillers) await emu.write(a, 32, 0);
        must(await emu.run(30), 'fillers gone');
        const g = await globals(emu);
        p.kill1 = k;
        p.after = { globals: g, ram: await dbRam(emu) };
        checks['fallback.noRound2'] = !k.spawn && k.r2Count === 0 && fillers.size > 0;
        checks['fallback.gaveUp'] = p.after.ram.state === 4 && (p.after.ram.events & DB.events.fallback) !== 0 && p.after.ram.tries === o.tries;
        checks['fallback.vanillaRewards'] = k.orbs === 1 && k.souls === 1 && flagSet(g) && !fightOn(g);
      }
      const st = await emu.report();
      p.watchdog = st.fail ?? null;
      checks[`${plan}.noWatchdogEvent`] = !st.fail;
    }
    const pick = rep.screenshots.filter((f) => !/-r2-fight-0[3-5]|-r1-fight-0[2-5]/.test(f)).slice(0, 24);
    rep.montage = montage(path.join(outDir, `${name}-montage.png`), pick, 4);
  } catch (e) {
    rep.error = e.stack || e.message;
    try {
      await ctx.shot('error');
    } catch {
      /* runner gone */
    }
  } finally {
    rep.emulator = await emu.close();
    if (!opts['keep-states']) for (const f of fs.readdirSync(outDir)) if (/\.(state|raw)$/.test(f)) fs.rmSync(path.join(outDir, f), { force: true });
  }
  const sl = rep.emulator?.slots;
  checks.slotsUnderLimits = !!sl && sl.roomMax <= sl.roomLimit && sl.particlesMax < sl.particleLimit;
  checks.noWatchdogEvent = rep.emulator?.result === 'ok';
  rep.pass = !rep.error && Object.values(checks).every(Boolean);
  return rep;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const roms = args.dir ? fs.readdirSync(args.dir).filter((f) => /^db-.*\.gba$/.test(f)).map((f) => path.join(args.dir, f)) : [args.rom];
  (async () => {
    const reports = [];
    for (const rom of roms) {
      const r = await runBaloreSmoke({ ...args, rom, out: args.out ? path.join(args.out, path.basename(rom, '.gba')) : undefined });
      reports.push(r);
      console.log(JSON.stringify({ rom: path.basename(rom), pass: r.pass, checks: r.checks, error: r.error, emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail, frames: r.emulator.frames, slots: r.emulator.slots }, montage: r.montage }));
    }
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(reports, null, 1));
    process.exitCode = reports.every((r) => r.pass) ? 0 : 2;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
