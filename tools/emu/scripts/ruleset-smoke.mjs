#!/usr/bin/env node
// tools/emu/scripts/ruleset-smoke.mjs - the DiamondSoul ruleset (the combined preset "DiamondSoul") in the
// window-free emulator (tools/emu), on the ROMs of ruleset-roms.mjs (one set per seed). docs/DIAMONDSOUL.md
// "DiamondSoul rules", docs/EMULATOR-TESTS.md.
//
//   node tools/emu/scripts/ruleset-smoke.mjs <part,...|all> --dir <ruleset-roms out dir> [--out <dir>] [--seeds a,b]
//        [--fight-frames 1800] [--combo-frames 2400] [--json <file>] [--jobs N]
//   default seeds: 31337, 424242, 2026; AOS_EMU_TIER=quick: 31337 only, and the gym part's fights quick-tier length
//   (diamond-all-smoke.mjs; tools/emu/tier.mjs)
//   --jobs N: one process per seed, N at once (each its own runners and emu slot; logs in <out>/logs)
//
// Parts (each per seed; "all" runs every part):
//   boot    the production ROM rs-<seed>.gba (no gym): its DiamondSoul header says production (flags bit 0 clear),
//           boot, new game, Soma controllable (controlCheck: moves right and left), no watchdog event.
//   gym     every gym target of rs-<seed>-gym.gba for --fight-frames (1800) through diamond-all-smoke.mjs: every 150
//           frames the DiamondSoul magic and canary, the core running, every installed hook called in one frame;
//           probes: a weapon grant (fakeKill) and the hook toggle (first target), the second Headhunter, the Julius twin
//           at 480 HP, the DVD direction through a pause and the desperation snake at 450 core HP. No watchdog event.
//   combo   the four swarm + arena bosses (Creaking Skull, Manticore, Great Armor, Big Golem: their challenges since
//           2026-10-22; Legion until then): gym (stage loadout, god mode), walk in, then
//           --combo-frames (2400) frames of fight with Soma walking and jumping, every frame sampled (the room-effect
//           module, the swarm module, a census of the room slots), then the kill (gym test HP and an attack bot) and
//           240 frames after it. Checks: the arena effect never runs before the fight / with a closed gate / during
//           forced input / inside the warm-up, and runs with the rolled mode (the spoiler's windy or bouncy); windy
//           pushes (wind delta) / bouncy bounces; the swarm's spawner appears with the rolled kind, never more
//           children than the cap, no birth while the room slots were at the reserve, one spawner; both effects
//           active in the same frames (overlap); the boss stays up during the fight phase; at the kill the swarm
//           stops and clears and the effect stops; BossFlags gets the boss's bit; the weapon grant follows the kill
//           (one grant, the option block's weapon for this boss, or for this kill number by kill number), and since
//           2026-10-24 the armor grant too (the ruleset's armor per kill: one grant, the option block's armor for this
//           boss, Soma wearing it). No watchdog event. Lag frames over the fight
//           phase (the game's frame counter not advancing) are reported (2026-10-22), not a pass criterion.
//   julius  juliusTwin-smoke.mjs on rs-<seed>-gym.gba: the twin with 500 HP as built, Julius held at 1 HP, both kill
//           orders, the hook toggle, the graphics multiplexer swapped in and out.
//   weapon  weaponPerKill-smoke.mjs, plan creakingSkull:gym,manticore:warp: real kills, the exact weapon and (since
//           2026-10-24) armor, the QoL gear reset first, ownership, both name popups in order, the RAM scenarios.
//   chaos   chaosDvd-smoke.mjs and chaosDesperation-smoke.mjs on rs-<seed>-gym.gba (Fuse chaos=Spiral).
//   kaizo   kaizoGraham-smoke.mjs "final" on kg-<seed>/kg-nospeed.gba and kg-final.gba (the ruleset with and without
//           the final-form speed).
// Screenshots and reports go to --out (default <dir>/out); one montage per part and seed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { cachedSmoke } from '../cache/verdict-cache.mjs';
import { controlCheck, inControl, newGameToControl } from './aos-flow.mjs';
import { montage } from './chaosDvd-lib.mjs';
import { runAllSmoke } from './diamond-all-smoke.mjs';
import { runDvdSmoke } from './chaosDvd-smoke.mjs';
import { runDesperationSmoke } from './chaosDesperation-smoke.mjs';
import { runJuliusSmoke } from './juliusTwin-smoke.mjs';
import { runWeaponSmoke } from './weaponPerKill-smoke.mjs';
import { runFinal } from './kaizoGraham-smoke.mjs';
import { BCG, DS_RAM, ENEMY_IDS, FLAG_BITS, ROOM_SLOT0, ROOM_SLOTS, ENTITY, decodeDs, enterFight, gymTo, must, safeOutDir } from './roomEffects-lib.mjs';
import { KIND_INFO, SW, census, decodeSw, freezeTracker, killBossSampled, toughen } from './swarms-lib.mjs';
import { AK, decodeWk, expectedGrant, WK } from './weaponPerKill-smoke.mjs';
import { RULESET_SEEDS, SWARM_ARENA_BOSSES, tierRulesetSeeds } from './ruleset-roms.mjs';
import { jobsOption, runJobs } from '../jobs.mjs';

const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');
const EQUIPPED = 0x02013268;
const EQUIPPED_ARMOR = 0x0201326c;
const WARMUP = 90; // roomEffects warm-up (registry default, "Shared: grace period after the fight starts")
const MODE = { windy: 0x01, bouncy: 0x02 };
const KIND_NAME = { 1: 'Ghosts', 2: 'Winged Skeletons', 3: 'Medusa Heads (blue)', 4: 'Medusa Heads (yellow)', 5: 'Zombies' };
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

// ------------------------------------------------------------------------------------------------ boot
async function partBoot(dir, out, seed) {
  const rom = path.join(dir, `rs-${seed}.gba`);
  const meta = readJson(rom.replace(/\.gba$/i, '.json'));
  const b = fs.readFileSync(rom);
  const hdr = 0x7b0000;
  // header: "DSOUL", 0, layout version, flags (bit 0 test build, bit 1 marker recompute requested)
  const rep = { rom: path.basename(rom), crc32: meta.crc32, filename: meta.filename, header: { magic: b.toString('latin1', hdr, hdr + 5), version: b[hdr + 6], flags: hex(b[hdr + 7], 2) }, checks: {} };
  const outDir = safeOutDir(path.join(out, `boot-${seed}`));
  const emu = await AosEmu.start({ rom, outDir });
  try {
    await newGameToControl(emu);
    const c = await controlCheck(emu, { shotPrefix: `rs-${seed}-control` });
    rep.control = { pass: c.pass, checks: c.checks };
    rep.screenshots = c.screenshots ?? [];
    rep.dsMagic = (await emu.readBytes(DS_RAM, 4)).toString('latin1');
    rep.checks.controlCheck = c.pass;
  } catch (e) {
    rep.error = e.message;
  } finally {
    rep.emulator = await emu.close();
  }
  // the DiamondSoul header: present, bit 0 (test build) clear in a production ROM, bit 1 (markers recomputed) set
  rep.checks.header = rep.header.magic === 'DSOUL' && (b[hdr + 7] & 1) === 0 && (b[hdr + 7] & 2) === 2;
  rep.checks.namedPreset = meta.matched === 'DiamondSoul' && meta.header.includes('Preset: DiamondSoul') && meta.header.includes('DiamondSoul layer: applied');
  rep.checks.productionName = meta.filename === `aosrand_${seed}_(csqol)_(ds).gba`;
  rep.checks.noWatchdogEvent = rep.emulator?.result === 'ok';
  rep.pass = !rep.error && Object.values(rep.checks).every(Boolean);
  rep.emulator = rep.emulator && { result: rep.emulator.result, fail: rep.emulator.fail ?? null, frames: rep.emulator.frames, slots: rep.emulator.slots };
  return rep;
}

// ------------------------------------------------------------------------------------------------ combo
/** One frame: hold `keys`, run one frame, read the DS RAM (core, boss context, room effects, swarm) and the room slots. */
async function comboStep(emu, keys, bossId) {
  // keys + run 1 + the DS RAM + the room slots in one round trip (emu.step: runner 1.1.0 `step`; with
  // AOS_EMU_SAMPLING=legacy or runner 1.0.0 the same keys / run / readbytes commands as before, docs/speedup rank 10)
  const st = await emu.step(keys === undefined ? '=' : keys, 1, [[DS_RAM, 0x300], [ROOM_SLOT0, ROOM_SLOTS * ENTITY]], { status: true });
  const r = must(st.reply, 'step');
  const a = r.status.aos;
  const [buf, slots] = st.regions;
  const ds = decodeDs(buf);
  const sw = decodeSw(buf, SW.base - DS_RAM);
  return {
    f: a.fc,
    menu: a.menuState,
    fight: a.bossFight,
    bossFlags: parseInt(a.bossFlags, 16),
    p: { grounded: a.player.grounded, x: a.player.roomX, vy: a.player.vy },
    ticks: buf.readUInt32LE(0x1c),
    ds,
    sw,
    c: census(slots, sw.kind, bossId),
  };
}

/** Walk / jump pattern (no attacks): left 50, idle 20, right 50, idle 20, a jump every 105 frames. */
function fightKeys(n) {
  const m = n % 140;
  const k = [];
  if (m < 50) k.push('LEFT');
  else if (m >= 70 && m < 120) k.push('RIGHT');
  if (n % 105 < 8) k.push('A');
  return k.length ? k.join('+') : 'none';
}

async function comboTarget(emu, meta, state, target, opts) {
  const bit = FLAG_BITS[target];
  const bossId = ENEMY_IDS[target];
  const row = meta.swOpts.rows[bit];
  const rolled = meta.rolled[target];
  const wantMode = MODE[rolled.effect];
  const shots = [];
  const shot = async (label) => {
    const f = `${opts.prefix}-${target}-${label}.png`;
    await emu.screenshot(f);
    shots.push(emu.out(f));
  };
  const rec = { target, rolled, row, shots, checks: {}, facts: {} };
  const g = await gymTo(emu, state, target, meta);
  rec.arrived = g.target.room;
  await shot('0-arrival');
  // ---- walk in: no arena effect in the antechamber, at the door or before the fight
  const pre = [];
  const f = await enterFight(emu, g, target, { onSample: (s, phase) => pre.push({ phase, fight: s.fight, active: s.ds.rm.active, last: s.ds.rm.lastFrame, gates: s.ds.gates, armed: s.ds.armed }) });
  rec.enter = { fight: f.fight, frames: f.frames };
  if (!f.fight) throw new Error(`${target}: the fight did not start`);
  const wkStart = decodeWk(await emu.readBytes(WK.base, WK.size));
  const akStart = decodeWk(await emu.readBytes(AK.base, AK.size));
  // ---- the fight phase
  const ev = { calls: 0, activeCalls: 0, gateViolations: [], modeSeen: {}, windDeltaFrames: 0, bouncesStart: null, bouncesEnd: null, spawnFrame: null, kind: null, maxChildren: 0, overCap: 0, births: 0, reserveViolations: [], maxSpawners: 0, overlapFrames: 0, bossDownFrames: 0, minFree: 99, frozenFrames: 0, firstActive: null, lagFrames: 0 };
  const isFrozen = freezeTracker();
  let prev = null;
  let frozen = false;
  let midShot = false;
  for (let n = 0; n < opts.comboFrames; n++) {
    if (n % 60 === 0) await toughen(emu);
    const st = emu.lastStatus.aos;
    let keys = fightKeys(n);
    if (frozen) {
      keys = n % 12 < 2 ? 'A' : 'none';
      ev.frozenFrames++;
    } else if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (!inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    const s = await comboStep(emu, keys, bossId);
    frozen = isFrozen(s);
    if (prev && s.f === prev.f) ev.lagFrames++;
    const rm = s.ds.rm;
    const call = prev ? rm.lastFrame !== prev.ds.rm.lastFrame : rm.lastFrame === s.f - 1 || rm.lastFrame === s.f;
    if (call) ev.calls++;
    const activeNow = call && rm.active === 1;
    if (activeNow) {
      ev.activeCalls++;
      if (ev.firstActive === null) ev.firstActive = { n, armed: s.ds.armed };
      ev.modeSeen[rm.mode] = (ev.modeSeen[rm.mode] ?? 0) + 1;
      if (rm.delta !== 0) ev.windDeltaFrames++;
      const g2 = s.ds.gates;
      if (!(g2 & BCG.fight) || !(g2 & BCG.eligible) || g2 & BCG.forced || s.ds.armed <= WARMUP) ev.gateViolations.push({ n, gates: hex(g2, 2), armed: s.ds.armed });
    }
    if (ev.bouncesStart === null) ev.bouncesStart = rm.bounces;
    ev.bouncesEnd = rm.bounces;
    const kids = s.c.children.length;
    if (ev.spawnFrame === null && s.sw.state === 2) {
      ev.spawnFrame = n;
      ev.kind = s.sw.kind;
    }
    if (s.c.spawners > ev.maxSpawners) ev.maxSpawners = s.c.spawners;
    if (kids > ev.maxChildren) ev.maxChildren = kids;
    if (row && kids > row.maxAlive) ev.overCap++;
    if (prev && kids > prev.c.children.length) {
      ev.births += kids - prev.c.children.length;
      if (row && prev.c.free <= row.reserve) ev.reserveViolations.push({ n, freeBefore: prev.c.free });
    }
    if (s.c.free < ev.minFree) ev.minFree = s.c.free;
    if (s.c.bossLive === 0) ev.bossDownFrames++;
    if (rm.active === 1 && s.sw.state === 2 && kids > 0) ev.overlapFrames++;
    if (!midShot && n >= opts.comboFrames / 2 && kids >= 1 && rm.active === 1) {
      midShot = true;
      await shot('1-both');
    }
    prev = s;
  }
  if (!midShot) await shot('1-mid');
  rec.fight = { ...ev, gateViolations: ev.gateViolations.slice(0, 5), gateViolationCount: ev.gateViolations.length, reserveViolations: ev.reserveViolations.slice(0, 5), endSwarm: { state: prev.sw.state, alive: prev.sw.alive, peak: prev.sw.peak, born: prev.sw.born, spawns: prev.sw.spawns } };
  // ---- the kill (gym test HP 1 + an attack bot), then 240 frames
  const flagsBefore = prev.bossFlags;
  const kill = await killBossSampled(emu, target, 0, { maxFrames: 5000, after: 60 });
  rec.kill = kill;
  await shot('2-killed');
  const post = { activeCalls: 0, children: 0, spawner: 0, grantFrame: null, armorGrantFrame: null };
  const ea = meta.expect.armor;
  const armorOn = !!ea && (ea.flags & 1) === 1 && ((ea.mask >> bit) & 1) === 1;
  let p2 = null;
  for (let n = 0; n < 2400; n++) {
    const st = emu.lastStatus.aos;
    const keys = !inControl(st) ? (n % 12 < 2 ? 'A' : 'none') : 'none';
    const s = await comboStep(emu, keys, bossId);
    if (n < 240) {
      const call = p2 ? s.ds.rm.lastFrame !== p2.ds.rm.lastFrame : false;
      if (call && s.ds.rm.active === 1) post.activeCalls++;
      if (s.c.children.length) post.children++;
      if (s.c.spawner) post.spawner++;
    }
    p2 = s;
    const wk = decodeWk(await emu.readBytes(WK.base, WK.size));
    if (post.grantFrame === null && wk.grants !== wkStart.grants) post.grantFrame = n;
    if (armorOn && post.armorGrantFrame === null && decodeWk(await emu.readBytes(AK.base, AK.size)).grants !== akStart.grants) post.armorGrantFrame = n;
    const last = armorOn ? (post.armorGrantFrame === null ? null : Math.max(post.grantFrame ?? n, post.armorGrantFrame)) : post.grantFrame;
    if (post.grantFrame !== null && last !== null && n >= 240 && n - last >= 30) break;
  }
  const wkEnd = decodeWk(await emu.readBytes(WK.base, WK.size));
  const akEnd = decodeWk(await emu.readBytes(AK.base, AK.size));
  const exp = meta.expect;
  // The kill number is the module's own counter WR_NEXTK (weaponPerKill-smoke.mjs killIndex), not the boss flags: every
  // target here starts from the same new-game state, so each kill is kill 1 whatever stage mask the gym's "go" wrote.
  // By boss (the ruleset's default since 2026-10-24): the boss table's entry for this boss.
  const k = wkStart.nextK;
  const want = expectedGrant(exp, flagsBefore, bit, k);
  post.weapon = { grantsBefore: wkStart.grants, grantsAfter: wkEnd.grants, lastId: wkEnd.lastId, lastName: exp.names[wkEnd.lastId] ?? null, equipped: await emu.read(EQUIPPED, 8), expected: want, expectedName: exp.names[want] ?? null, mode: exp.mode, killNumber: k + 1, flagsBefore };
  if (armorOn) {
    const wantA = expectedGrant(ea, flagsBefore, bit, akStart.nextK);
    post.armor = { grantsBefore: akStart.grants, grantsAfter: akEnd.grants, lastId: akEnd.lastId, lastName: ea.names[akEnd.lastId] ?? null, worn: await emu.read(EQUIPPED_ARMOR, 8), expected: wantA, expectedName: ea.names[wantA] ?? null, mode: ea.mode, grantFrame: post.armorGrantFrame, mirror: wkEnd.mirror[1] };
  }
  rec.post = post;
  await shot('3-after');
  // ---- checks
  const c = rec.checks;
  const preActive = pre.filter((x, i) => i > 0 && x.last !== pre[i - 1].last && x.active === 1);
  c.noEffectBeforeTheFight = preActive.filter((x) => x.phase === 'walk' || !x.fight).length === 0;
  c.effectRuns = ev.activeCalls > 0;
  c.effectGated = ev.gateViolations.length === 0;
  c.warmupRespected = !!ev.firstActive && ev.firstActive.armed >= WARMUP + 1;
  c.rolledMode = Object.keys(ev.modeSeen).length === 1 && Number(Object.keys(ev.modeSeen)[0]) === wantMode;
  c.effectActs = rolled.effect === 'windy' ? ev.windDeltaFrames > 0 : ev.bouncesEnd - ev.bouncesStart > 0;
  c.swarmSpawned = ev.spawnFrame !== null && KIND_NAME[ev.kind] === rolled.swarm;
  c.childrenSeen = ev.maxChildren > 0;
  c.underCap = ev.overCap === 0;
  c.reserveKept = ev.reserveViolations.length === 0;
  c.oneSpawner = ev.maxSpawners <= 1;
  c.bothAtOnce = ev.overlapFrames >= 60;
  c.bossUp = ev.bossDownFrames === 0;
  c.defeated = kill.flagFrame !== null;
  c.swarmStoppedAtKill = kill.stopFrame !== null && kill.killFrame !== null && kill.stopFrame - kill.killFrame <= meta.swOpts.downFrames + 4;
  c.nothingAfterKill = post.activeCalls === 0 && post.children === 0 && post.spawner === 0;
  c.weaponGranted = post.grantFrame !== null && wkEnd.grants === ((wkStart.grants + 1) & 255);
  c.weaponAsBuilt = post.weapon.lastId === post.weapon.expected && post.weapon.equipped === post.weapon.expected;
  if (armorOn) {
    c.armorGranted = post.armorGrantFrame !== null && akEnd.grants === ((akStart.grants + 1) & 255);
    c.armorAsBuilt = post.armor.lastId === post.armor.expected && post.armor.worn === post.armor.expected;
    c.armorAfterWeapon = post.grantFrame !== null && post.armorGrantFrame !== null && post.armorGrantFrame >= post.grantFrame;
  }
  rec.pass = Object.values(c).every(Boolean);
  return rec;
}

async function partCombo(dir, out, seed, opts) {
  const rom = path.join(dir, `rs-${seed}-gym.gba`);
  const meta = readJson(rom.replace(/\.gba$/i, '.json'));
  const outDir = safeOutDir(path.join(out, `combo-${seed}`));
  const rep = { rom: path.basename(rom), crc32: meta.crc32, targets: [] };
  const emu = await AosEmu.start({ rom, outDir });
  try {
    await newGameToControl(emu, { reuse: true });
    await emu.saveState('control.state');
    for (const t of opts.targets ?? SWARM_ARENA_BOSSES) {
      const t0 = Date.now();
      let r;
      try {
        await emu.clearFail();
        r = await comboTarget(emu, meta, 'control.state', t, { comboFrames: opts.comboFrames, prefix: `rs-${seed}` });
      } catch (e) {
        r = { target: t, pass: false, error: e.stack || e.message };
      }
      r.seconds = Math.round((Date.now() - t0) / 1000);
      rep.targets.push(r);
      console.log(`combo ${seed} ${t}: ${r.pass ? 'PASS' : 'FAIL'} ${r.error ?? ''} ${r.rolled ? `${r.rolled.effect} + ${r.rolled.swarm}` : ''} ${r.fight ? `active ${r.fight.activeCalls} overlap ${r.fight.overlapFrames} max ${r.fight.maxChildren}/${r.row?.maxAlive} births ${r.fight.births} minFree ${r.fight.minFree} lag ${r.fight.lagFrames}/${opts.comboFrames}` : ''} ${r.post ? `weapon #${r.post.weapon.killNumber} ${r.post.weapon.lastName}${r.post.armor ? `, armor ${r.post.armor.lastName}` : ''}` : ''} ${r.checks ? Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => '!' + k).join(' ') : ''}`);
    }
  } finally {
    const e = await emu.close();
    rep.emulator = e && { result: e.result, fail: e.fail ?? null, frames: e.frames, slots: e.slots };
  }
  const files = rep.targets.flatMap((t) => t.shots ?? []).filter((f) => /-1-(both|mid)\.png$/.test(f) && fs.existsSync(f));
  if (files.length) rep.montage = montage(path.join(out, `combo-${seed}-montage.png`), files, 5);
  rep.pass = rep.targets.length > 0 && rep.targets.every((t) => t.pass) && rep.emulator?.result === 'ok';
  return rep;
}

// ------------------------------------------------------------------------------------------------ the others
async function partGym(dir, out, seed, opts) {
  const rom = path.join(dir, `rs-${seed}-gym.gba`);
  const r = await runAllSmoke({ rom, out: safeOutDir(path.join(out, `gym-${seed}`)), 'fight-frames': opts.fightFrames });
  if (r.montage) {
    const to = path.join(out, `gym-${seed}-montage.png`);
    fs.copyFileSync(r.montage, to);
    r.montage = to;
  }
  return {
    rom: path.basename(rom),
    pass: r.pass,
    hooks: hex(r.hooks, 4),
    fightFrames: r.fightFrames,
    montage: r.montage,
    emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail ?? null, frames: r.emulator.frames, slots: r.emulator.slots },
    targets: r.targets.map((t) => ({ id: t.id, pass: t.pass, error: t.error, ds: t.ds.ok ? 'ok' : t.ds.problems, room: t.arrived && `${t.arrived.area}:${t.arrived.roomIdx}`, fightAfter: t.fight?.frames, ticks: t.ds.ticks, fullMaskSamples: t.ds.fullMaskSamples, maxSlots: t.ds.maxSlots, lag: t.ds.lag, probes: t.ds.probes, boss: (t.boss ?? []).map((b) => `${b.slot}:${b.hp}`).join(' ') })),
  };
}

async function partJulius(dir, out, seed) {
  const rom = path.join(dir, `rs-${seed}-gym.gba`);
  const r = await runJuliusSmoke({ rom, out: safeOutDir(path.join(out, `julius-${seed}`)) });
  return { rom: path.basename(rom), pass: r.pass, checks: r.checks, twinHp: r.twinHp, error: r.error, montage: r.montage, emulator: r.emulator && { result: r.emulator.result, fail: r.emulator.fail ?? null, frames: r.emulator.frames, slots: r.emulator.slots } };
}

async function partWeapon(dir, out, seed) {
  const rom = path.join(dir, `rs-${seed}-gym.gba`);
  const r = await runWeaponSmoke({ rom, out: safeOutDir(path.join(out, `weapon-${seed}`)), plan: 'creakingSkull:gym,manticore:warp' });
  const run = r.runs[0];
  return { rom: path.basename(rom), pass: r.pass, kills: run.kills.map((k) => ({ target: k.target, pass: k.pass, error: k.error, expected: k.expectedName, granted: k.grantedName, expectedArmor: k.expectedArmorName, grantedArmor: k.grantedArmorName, popupGapFrames: k.popupGapFrames, checks: k.checks })), ram: run.ram && { pass: run.ram.pass, error: run.ram.error, checks: run.ram.checks }, fake: run.fake && { pass: run.fake.pass, checks: run.fake.checks }, emulator: run.emulator };
}

async function partChaos(dir, out, seed) {
  const rom = path.join(dir, `rs-${seed}-gym.gba`);
  const dvd = await runDvdSmoke({ rom, out: safeOutDir(path.join(out, `chaos-${seed}`, 'dvd')) });
  const desp = await runDesperationSmoke({ rom, out: safeOutDir(path.join(out, `chaos-${seed}`, 'snake')) });
  const em = (e) => e && { result: e.result, fail: e.fail ?? null, frames: e.frames, slots: e.slots };
  return {
    rom: path.basename(rom),
    pass: dvd.pass && desp.pass,
    dvd: { pass: dvd.pass, checks: dvd.checks, error: dvd.error, options: dvd.options, montage: dvd.montage, emulator: em(dvd.emulator) },
    snake: { pass: desp.pass, checks: desp.checks, error: desp.error, emulator: em(desp.emulator) },
  };
}

/**
 * Harness only, as in diamond-all-smoke.mjs and swarms-smoke.mjs: while `fn` runs, every 30th frame-run of any emulator
 * sets Soma's max HP and HP to 9999 in the game. With IronSoul's no-levelling Soma (level 1) one hit of Graham's final
 * form can exceed his max HP, which gets past the gym's god mode and ends in a game over (seen on seed 31337 without
 * it), so the final form would stop being measured.
 */
async function withHpHold(fn) {
  const orig = AosEmu.prototype.run;
  AosEmu.prototype.run = async function (frames) {
    const r = await orig.call(this, frames);
    this.hpHoldCalls = (this.hpHoldCalls ?? 0) + 1;
    if (this.hpHoldCalls % 30 === 0 && r?.status?.aos?.gameState === 4 && !r.fail) {
      await this.write(0x0201327e, 16, 9999);
      await this.write(0x0201327a, 16, 9999);
    }
    return r;
  };
  try {
    return await fn();
  } finally {
    AosEmu.prototype.run = orig;
  }
}

async function partKaizo(dir, out, seed) {
  const roms = path.join(dir, `kg-${seed}`);
  const r = await withHpHold(() => runFinal({ roms, out: safeOutDir(path.join(out, `kaizo-${seed}`)) }));
  const files = r.runs.flatMap((x) => x.screenshots ?? []).filter((f) => fs.existsSync(f));
  return {
    pass: r.pass,
    montage: files.length ? montage(path.join(out, `kaizo-${seed}-montage.png`), files, 6) : null,
    runs: r.runs.map((x) => ({ rom: x.rom, pass: x.pass, checks: x.checks, error: x.error, finalRate: x.finalRate, directorRatio: x.directorRatio, counters: x.counters, toPhase2: x.toPhase2, toPhase3: x.toPhase3, kill: x.kill && { flagFrame: x.kill.flagFrame, changedAfterBlow: x.kill.changedAfterBlow }, finalForm: x.finalForm, screenshots: x.screenshots, emulator: x.emulator })),
  };
}

const PARTS = { boot: partBoot, gym: partGym, combo: partCombo, julius: partJulius, weapon: partWeapon, chaos: partChaos, kaizo: partKaizo };

export async function runRulesetSmoke({ parts, dir, out, seeds = RULESET_SEEDS, fightFrames = 1800, comboFrames = 2400, targets }) {
  const report = { parts, seeds, results: {} };
  for (const seed of seeds) {
    for (const part of parts) {
      const t0 = Date.now();
      let r;
      try {
        // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs); the boot part always boots live
        const args = { dir, out, seed, fightFrames, comboFrames, targets };
        r = await cachedSmoke({ url: import.meta.url, fn: `part:${part}`, args, skip: part === 'boot' }, () => PARTS[part](dir, out, seed, { fightFrames, comboFrames, targets }));
      } catch (e) {
        r = { pass: false, error: e.stack || e.message };
      }
      r.seconds = Math.round((Date.now() - t0) / 1000);
      (report.results[part] ??= {})[seed] = r;
      console.log(JSON.stringify({ part, seed, pass: r.pass, seconds: r.seconds, error: r.error }));
      fs.writeFileSync(path.join(out, `ruleset-${part}-${seed}.json`), JSON.stringify(r, null, 1));
    }
  }
  report.pass = Object.values(report.results).every((bySeed) => Object.values(bySeed).every((r) => r.pass));
  return report;
}

/** --jobs N: one process per seed (its own runners and emu slot), N at once; the reports merged as one run gives them. */
async function runRulesetJobs({ which, dir, out, seeds, jobs, passArgs }) {
  const tmp = fs.mkdtempSync(path.join(out, '.jobs-'));
  const res = await runJobs(seeds.map((seed) => ({
    id: `seed-${seed}`, script: fileURLToPath(import.meta.url),
    args: [which.join(','), '--dir', dir, '--out', out, '--seeds', String(seed), '--json', path.join(tmp, `${seed}.json`), ...passArgs],
    result: path.join(tmp, `${seed}.json`),
  })), { concurrency: jobs, logDir: path.join(out, 'logs'), onDone: (r) => console.log(JSON.stringify({ seed: r.id, pass: r.result?.pass ?? false, seconds: r.seconds, code: r.code, log: r.log })) });
  fs.rmSync(tmp, { recursive: true, force: true });
  const report = { parts: null, seeds, results: {}, jobs };
  for (const [i, r] of res.entries()) {
    if (!r.result) {
      for (const part of which) (report.results[part] ??= {})[seeds[i]] = { pass: false, error: `job exited ${r.code}; log ${r.log}` };
      continue;
    }
    report.parts = r.result.parts;
    for (const [part, bySeed] of Object.entries(r.result.results)) Object.assign((report.results[part] ??= {}), bySeed);
  }
  report.pass = Object.values(report.results).every((bySeed) => Object.values(bySeed).every((x) => x.pass));
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const which = (argv[0] && !argv[0].startsWith('--') ? argv[0] : 'all').split(',');
  const parts = which.includes('all') ? Object.keys(PARTS) : which;
  for (const p of parts) if (!PARTS[p]) throw new Error(`unknown part ${p}; one of ${Object.keys(PARTS).join(', ')}, all`);
  const dir = path.resolve(opt('--dir', '.'));
  const out = safeOutDir(opt('--out', path.join(dir, 'out')));
  // default seeds: the emulator tier's (tools/emu/tier.mjs: all three in the full tier, the first in the quick tier)
  const seeds = opt('--seeds', null)?.split(',').map(Number) ?? tierRulesetSeeds();
  const targets = opt('--targets', null)?.split(',');
  const jobs = jobsOption(opt('--jobs', 1));
  const passArgs = ['--fight-frames', '--combo-frames', '--targets'].flatMap((k) => (opt(k, null) != null ? [k, opt(k)] : []));
  const run = jobs > 1 && seeds.length > 1
    ? runRulesetJobs({ which, dir, out, seeds, jobs, passArgs })
    : runRulesetSmoke({ parts, dir, out, seeds, fightFrames: Number(opt('--fight-frames', 1800)), comboFrames: Number(opt('--combo-frames', 2400)), targets });
  run.then(
    (r) => {
      const json = opt('--json', path.join(out, 'ruleset-smoke.json'));
      fs.writeFileSync(json, JSON.stringify(r, null, 1));
      console.log(JSON.stringify({ pass: r.pass, json }));
      process.exitCode = r.pass ? 0 : 2;
    },
    (e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    },
  );
}
