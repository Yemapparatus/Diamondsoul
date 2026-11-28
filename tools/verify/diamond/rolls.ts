// Skeptic: DiamondSoul's seeded rolls (docs/DIAMONDSOUL-DESIGN.md 2.6).
//   1. same seed + same settings -> identical ROM (twice, settings objects built in another key order, after a JSON
//      round trip, through the pipeline); the printed digest also compares two processes;
//   2. different seeds -> different rolls for every rolled item (room effect per boss, swarm kind, DVD start
//      direction, speed classes, weapon sequence), read from the spoiler lines and the module bytes;
//   3. one stream per mod: switching other mods on or off never changes a mod's rolls (and the rolls of a mod do not
//      depend on Fuse's other settings, only on the seed);
//   4. parameters of a switched-OFF mod: do they change the ROM? (reported, they feed the header's settings hash)
// Usage: AOS_ROM=... node tools/verify/diamond/run.mjs rolls.ts

import fs from 'node:fs';
import type { DiamondSettings, DsModId } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { diamondLayer } from '../../../src/engines/diamond/index';
import { GBA, allMods, makeEnv, sha1, type Any } from './common';

const SEEDS = [0, 1, 2, -1, 7, 424242, 2147483647, -2147483648, 99991, -31337];

interface Rolls {
  room: Record<string, string>;
  swarm: Record<string, string>;
  dvd: string | null;
  speed: string | null;
  weapons: string | null;
}
function rollsOf(lines: string[]): Rolls {
  const text = lines.join('\n');
  const room: Record<string, string> = {};
  const swarm: Record<string, string> = {};
  const roomLine = lines.find((l) => l.startsWith('  Room effects:')) ?? '';
  for (const m of roomLine.matchAll(/(?:: |, )([A-Z][A-Za-z ]+?) (windy|bouncy|windy and bouncy)(?: \(rolled per seed\))?/g)) room[m[1]!] = m[2]!;
  const swLine = lines.find((l) => l.startsWith('  Swarms:')) ?? '';
  for (const m of swLine.matchAll(/(?:: |; )([A-Z][A-Za-z ]+?) (Winged Skeletons|Ghosts|Medusa Heads \((?:yellow|blue)\))/g)) swarm[m[1]!] = m[2]!;
  const dvd = /starting ([a-z-]+)/.exec(lines.find((l) => l.includes('Spiral DVD core')) ?? '')?.[1] ?? null;
  const sp = lines.find((l) => l.startsWith('  Enemy speed ('));
  const speed = sp ? [...sp.matchAll(/(0x[0-9A-F]{2}) [^,]*? ([+-]\d+%)/g)].map((m) => `${m[1]}${m[2]}`).join(',') : null;
  const wl = lines.find((l) => l.startsWith('  Weapons per boss kill ('));
  const weapons = wl ? wl.slice(wl.indexOf('):') + 2).trim() : null;
  void text;
  return { room, swarm, dvd, speed, weapons };
}

const slotBytes = (rom: Uint8Array, a: number, len: number) => sha1(rom.subarray(a - GBA, a - GBA + len));
const SLOTS: Record<string, [number, number]> = {
  roomEffects: [0x087b1000, 0x1000],
  chaosDvd: [0x087b2000, 0x800],
  chaosDesperation: [0x087b2800, 0x800],
  swarms: [0x087b3000, 0x1000],
  enemySpeed: [0x087b4000, 0x1000],
  weaponPerKill: [0x087b5000, 0x1000],
  doubleHeadhunter: [0x087b6000, 0x800],
  juliusTwin: [0x087b7000, 0x1000],
};

export async function main(): Promise<number> {
  const env = await makeEnv();
  const clean = env.clean;
  const fails: string[] = [];
  const notes: string[] = [];
  const cs = core.applyCombinedPreset('CopperSoul2026');
  const ctxOf = (seed: number, fuseOpts = cs.fuse.options) => ({ seed, cleanRom: clean, test: true, fuse: { seed, options: fuseOpts }, qol: null, order: 'fuse-then-qol' as const });
  const apply = (rom: Uint8Array, d: DiamondSettings, seed: number, fuseOpts?: Record<string, string>) => diamondLayer.apply(rom, d, ctxOf(seed, fuseOpts));

  // the rolled configuration: every 'random' choice, the seed-rolled DVD start, mild speed, weapons by kill
  let R = allMods(false);
  for (const c of ['greatArmor', 'bigGolem', 'legion']) {
    R = core.setDiamondParam(R, c as DsModId, 'roomEffect', 'random');
    R = core.setDiamondParam(R, c as DsModId, 'swarm', 'random');
  }
  R = core.setDiamondParam(R, 'balore', 'roomEffect', 'random');
  R = core.setDiamondParam(R, 'chaosDvd', 'start', 'seed');
  const digest: string[] = [];

  // ---- 1. determinism ----
  for (const seed of SEEDS.slice(0, 4)) {
    const a = apply(clean, R, seed);
    const b = apply(clean, R, seed);
    const c = apply(clean, JSON.parse(JSON.stringify(R)) as DiamondSettings, seed);
    // the same settings built in the reverse order (other object key order)
    let rev: DiamondSettings = { enabled: true };
    const n = core.normalizeDiamondSettings(R);
    for (const m of [...core.DS_MODS].reverse()) {
      const mm = n.mods[m.id];
      for (const p of [...m.params].reverse()) rev = core.setDiamondParam(rev, m.id, p.id, mm.params[p.id]!);
      if (mm.enabled) rev = core.setDiamondModEnabled(rev, m.id, true);
    }
    const d = apply(clean, rev, seed);
    for (const [w, x] of [['twice', b], ['JSON round trip', c], ['reverse build order', d]] as const) {
      if (sha1(x.rom) !== sha1(a.rom)) fails.push(`seed ${seed}: ROM differs (${w})`);
      if (JSON.stringify(x.spoiler) !== JSON.stringify(a.spoiler)) fails.push(`seed ${seed}: spoiler differs (${w})`);
    }
    digest.push(sha1(a.rom));
  }

  // ---- 2. different seeds -> different rolls ----
  const per: Rolls[] = [];
  const slots: Record<string, Set<string>> = {};
  for (const seed of SEEDS) {
    const r = apply(clean, R, seed);
    per.push(rollsOf(r.spoiler));
    for (const [m, [a, len]] of Object.entries(SLOTS)) (slots[m] ??= new Set()).add(slotBytes(r.rom, a, len));
    digest.push(sha1(r.rom));
  }
  const distinct = (f: (r: Rolls) => string | null) => new Set(per.map(f)).size;
  const bosses = Object.keys(per[0]!.room);
  const swarmBosses = Object.keys(per[0]!.swarm);
  if (bosses.length < 10) fails.push(`room effects: only ${bosses.length} bosses parsed from the spoiler (${JSON.stringify(per[0]!.room)})`);
  if (swarmBosses.length < 5) fails.push(`swarms: only ${swarmBosses.length} bosses parsed (${JSON.stringify(per[0]!.swarm)})`);
  const report: string[] = [];
  for (const b of bosses) {
    const k = distinct((r) => r.room[b] ?? null);
    report.push(`room ${b}: ${k} values`);
    if (k < 2) fails.push(`room effect of ${b}: the same over ${SEEDS.length} seeds`);
  }
  for (const b of swarmBosses) {
    const k = distinct((r) => r.swarm[b] ?? null);
    report.push(`swarm ${b}: ${k} kinds`);
    if (k < 2) fails.push(`swarm kind of ${b}: the same over ${SEEDS.length} seeds`);
  }
  // pattern of all room effects: should be (nearly) unique per seed
  const roomPatterns = distinct((r) => JSON.stringify(r.room));
  const dvdK = distinct((r) => r.dvd);
  const speedK = distinct((r) => r.speed);
  const weapK = distinct((r) => r.weapons);
  report.push(`room patterns ${roomPatterns}/${SEEDS.length}, swarm patterns ${distinct((r) => JSON.stringify(r.swarm))}/${SEEDS.length}, DVD start ${dvdK} directions, speed rolls ${speedK}/${SEEDS.length}, weapon sequences ${weapK}/${SEEDS.length}`);
  if (dvdK < 3) fails.push(`DVD start direction: ${dvdK} distinct over ${SEEDS.length} seeds`);
  if (speedK !== SEEDS.length) fails.push(`speed rolls: ${speedK} distinct over ${SEEDS.length} seeds`);
  if (weapK < SEEDS.length - 1) fails.push(`weapon sequences: ${weapK} distinct over ${SEEDS.length} seeds`);
  if (roomPatterns < SEEDS.length - 1) fails.push(`room-effect patterns: ${roomPatterns} distinct over ${SEEDS.length} seeds`);
  report.push('slot bytes distinct over seeds: ' + Object.entries(slots).map(([m, s]) => `${m}=${s.size}`).join(' '));
  for (const m of ['chaosDesperation', 'doubleHeadhunter', 'juliusTwin']) if (slots[m]!.size !== 1) notes.push(`${m} slot bytes vary with the seed (${slots[m]!.size}) although it rolls nothing`);
  for (const m of ['roomEffects', 'swarms', 'chaosDvd', 'enemySpeed', 'weaponPerKill']) if (slots[m]!.size < 3) fails.push(`${m} slot bytes: ${slots[m]!.size} distinct over ${SEEDS.length} seeds`);

  // ---- 3. one stream per mod ----
  const seed = 424242;
  const full = rollsOf(apply(clean, R, seed).spoiler);
  const alone = (ids: DsModId[]) => {
    const n = core.normalizeDiamondSettings(R);
    let d: DiamondSettings = { enabled: true };
    for (const id of ids) {
      for (const [k, v] of Object.entries(n.mods[id].params)) d = core.setDiamondParam(d, id, k, v);
      d = core.setDiamondModEnabled(d, id, true);
    }
    return rollsOf(apply(clean, d, seed).spoiler);
  };
  const ownerOf: Record<string, DsModId> = { 'Great Armor': 'greatArmor', 'Big Golem': 'bigGolem', Legion: 'legion', Balore: 'balore' };
  for (const b of bosses) {
    const owner = ownerOf[b] ?? 'roomEffects';
    const a = alone([owner]).room[b];
    if (a !== full.room[b]) fails.push(`room effect of ${b}: ${a} with ${owner} alone, ${full.room[b]} with every mod on`);
  }
  for (const b of swarmBosses) {
    const owner = ownerOf[b] ?? 'swarms';
    const a = alone([owner]).swarm[b];
    if (a !== full.swarm[b]) fails.push(`swarm of ${b}: ${a} with ${owner} alone, ${full.swarm[b]} with every mod on`);
  }
  if (alone(['chaosDvd']).dvd !== full.dvd) fails.push('DVD start direction changes when other mods are switched on');
  if (alone(['weaponPerKill']).weapons !== full.weapons) fails.push('weapon sequence changes when other mods are switched on');
  // speed: every type but Graham (forced by grahamSpeed) keeps its class
  const strip = (s: string | null) => (s ?? '').split(',').filter((x) => !x.startsWith('0x6F')).join(',');
  if (strip(alone(['enemySpeed']).speed) !== strip(full.speed)) fails.push('speed classes change when other mods are switched on');
  // the rolls depend on the seed only, not on Fuse's other options (a ROM of another preset: the same seed)
  const area = core.applyCombinedPreset('fuse:Area');
  const other = rollsOf(apply(clean, R, seed, area.fuse.options).spoiler);
  if (JSON.stringify(other.room) !== JSON.stringify(full.room) || JSON.stringify(other.swarm) !== JSON.stringify(full.swarm) || other.dvd !== full.dvd || other.speed !== full.speed) {
    fails.push('room / swarm / DVD / speed rolls change with Fuse options other than the seed');
  }
  if (other.weapons !== full.weapons) notes.push(`weapon sequence differs between Fuse CopperSoul2026 and Area options at the same seed (expected: the pool follows Fuse's starting-weapon tier: ${core.normalizeFuseOptions(cs.fuse.options).startweap} vs ${core.normalizeFuseOptions(area.fuse.options).startweap})`);

  // ---- 4. parameters of a switched-off mod ----
  let d1: DiamondSettings = core.setDiamondModEnabled({ enabled: true }, 'deathSickles', true);
  let d2 = core.setDiamondParam(d1, 'chaosDvd', 'speed', 100); // chaosDvd stays OFF
  const r1 = apply(clean, d1, seed);
  const r2 = apply(clean, d2, seed);
  const diffs: number[] = [];
  for (let i = 0; i < r1.rom.length; i++) if (r1.rom[i] !== r2.rom[i]) diffs.push(i + GBA);
  if (diffs.length) notes.push(`a parameter of a switched-OFF mod (chaosDvd speed 100, chaosDvd off) changes ${diffs.length} ROM bytes (${diffs.slice(0, 4).map((a) => a.toString(16)).join(',')}): the header's settings hash covers off mods' parameters, and the marker re-stamp then changes the naming-screen markers too`);
  d1 = d2 = d1;
  // through the pipeline: does it change the markers?
  {
    const base = core.applyCombinedPreset('CopperSoul2026');
    base.fuse.seed = 5;
    const a = await env.gen({ ...base, diamond: core.setDiamondModEnabled({ enabled: true }, 'deathSickles', true) }, false);
    const b = await env.gen({ ...base, diamond: core.setDiamondParam(core.setDiamondModEnabled({ enabled: true }, 'deathSickles', true), 'chaosDvd', 'speed', 100) }, false);
    const ta = Buffer.from(a.rom.subarray(0x701400, 0x701430)).toString('hex');
    const tb = Buffer.from(b.rom.subarray(0x701400, 0x701430)).toString('hex');
    notes.push(`pipeline: same effective mods (Hard-mode Death only), chaosDvd OFF with speed 50 vs 100 -> ROM ${sha1(a.rom) === sha1(b.rom) ? 'identical' : 'DIFFERENT'}, markers ${ta === tb ? 'identical' : 'DIFFERENT'}`);
    digest.push(sha1(a.rom), sha1(b.rom));
  }

  for (const l of report) console.log(l);
  for (const n of notes) console.log('note: ' + n);
  console.log('digest:', sha1(Buffer.from(digest.join(','))));
  if (fails.length) {
    console.log(`FAIL (${fails.length}):`);
    for (const f of fails) console.log('  ' + f);
    return 1;
  }
  console.log('OK');
  void fs;
  return 0;
}
