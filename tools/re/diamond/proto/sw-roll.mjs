#!/usr/bin/env node
// sw-roll.mjs - REFERENCE seed logic for two DiamondSoul mods (docs/re/diamond/stats-and-weapons.md):
//   speed    "Plus or Minus speed as an optional stat randomizer" + "Graham always +Speed"
//   weapons  "Different starting weapon at every boss kill"
// It reads the FINAL ROM of the pipeline (after Fuse and the QoL), rolls with its own generator seeded from the
// Fuse seed (never Fuse's java.util.Random stream, so Fuse output stays byte-identical), prints the result and,
// with --write, fills the option blocks of a test ROM built from speed_mod_testrom.asm / weapon_kill_testrom.asm
// (located through the armips -sym2 file). This is what src/engines/diamond will do in the browser.
//
//   node sw-roll.mjs speed   --rom <rom> --seed <n> [--profile mild|wild|plus|minus|allplus|allminus|none]
//                            [--graham <k>] [--tags text|none] [--sym <sym2> --write [--out <rom>]] [--json]
//   node sw-roll.mjs weapons --rom <rom> --seed <n> [--schedule starter|escalate|any] [--tier LowMid|Mid|HighTop|Top|Any]
//                            [--mode kill|boss|roll] [--ban <id,id..>] [--no-op] [--atk-floor <n>] [--no-julius]
//                            [--flags own,text,sound,mirror] [--sym <sym2> --write [--qol-mirror] [--out <rom>]] [--json]
// Nothing is written into the repository; --write patches the given ROM (or --out) in place.

import fs from 'node:fs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const has = (k) => argv.includes(k);
const romPath = opt('--rom');
if (!['speed', 'weapons'].includes(cmd) || !romPath || opt('--seed') === undefined) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 15).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(2);
}
const rom = fs.readFileSync(romPath);
const B = 0x08000000;
const u8 = (a) => rom[a - B], u16 = (a) => rom.readUInt16LE(a - B), u32 = (a) => rom.readUInt32LE(a - B) >>> 0;
const H = (n, w = 8) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(w, '0');
const SEED = String(opt('--seed'));

// ------------------------------------------------------------------ DiamondSoul generator (one stream per mod)
// state = FNV-1a 32 of "DiamondSoul/<tag>/<seed>", then mulberry32. nextInt(n) = floor(u32 * n / 2^32).
function dsRng(tag) {
  let h = 0x811C9DC5;
  for (const c of Buffer.from(`DiamondSoul/${tag}/${SEED}`, 'utf8')) { h ^= c; h = Math.imul(h, 0x01000193) >>> 0; }
  let s = h >>> 0;
  const next = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  return { next, int: (n) => Number((BigInt(next()) * BigInt(n)) >> 32n) };
}

// ------------------------------------------------------------------ game strings (EN table 0x08506B38)
const STR_TABLE = 0x08506B38;
function strBytes(i) { // bytes between the 01 00 header and the 06 0A terminator
  const p = u32(STR_TABLE + i * 4); const out = [];
  for (let k = 2; k < 64; k++) { const c = u8(p + k); if (c === 0x06 && u8(p + k + 1) === 0x0A) break; out.push(c); }
  return { ptr: p, bytes: out };
}
const show = (bytes) => bytes.map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : `<${c}>`)).join('');

function readSym(path) {
  const m = new Map();
  for (const line of fs.readFileSync(path, 'utf8').split(/\r?\n/)) { const x = line.match(/^([0-9A-Fa-f]{8}) ([A-Za-z_]\w*)$/); if (x) m.set(x[2].toLowerCase(), parseInt(x[1], 16)); }
  return m;
}
function writeOut(patches) { // [{addr, bytes}]
  const out = Buffer.from(rom);
  for (const p of patches) Buffer.from(p.bytes).copy(out, p.addr - B);
  const dst = opt('--out', romPath);
  fs.writeFileSync(dst, out);
  console.log(`wrote ${dst} (${patches.reduce((n, p) => n + p.bytes.length, 0)} bytes in ${patches.length} patches)`);
}

// ================================================================== speed
if (cmd === 'speed') {
  const ENEMY_COUNT = 113, ENEMY_TABLE = 0x080E9644;
  // Never rolled (stats-and-weapons.md A.5): bosses and Chaos, boss-capable ids (the boss instance shares the id),
  // Minotaur (Fuse MinotaurFakeOut replaces its create), Quetzalcoatl / Man-Eater / Needles (Xanthus's hyper mode
  // special-cases them: segment desync, tentacles, hazard), Succubus (var A 0 = scripted fake Mina).
  const EXCLUDED = new Set([0x15, 0x1A, 0x21, 0x36, 0x3C, 0x3F, 0x40, 0x45, 0x5F, 0x6A, 0x6B, 0x6C, 0x6D, 0x6E, 0x6F, 0x70]);
  const PROFILES = {
    none: { pPlus: 0, pMinus: 0 },
    mild: { pPlus: 0.15, pMinus: 0.15, plus: [2, 4], minus: [2] },
    wild: { pPlus: 0.25, pMinus: 0.25, plus: [4, 6, 8], minus: [2, 4] },
    plus: { pPlus: 0.30, pMinus: 0, plus: [2, 4] },
    minus: { pPlus: 0, pMinus: 0.30, minus: [2] },
    allplus: { all: 0x04 },
    allminus: { all: 0x84 },
  };
  const prof = PROFILES[opt('--profile', 'mild')];
  if (!prof) throw new Error('unknown profile');
  const rng = dsRng('speed');
  const cls = new Array(ENEMY_COUNT).fill(0);
  for (let id = 0; id < 0x6A; id++) {
    if (EXCLUDED.has(id)) continue;
    if (prof.all !== undefined) { cls[id] = prof.all; continue; }
    const r = rng.next() / 2 ** 32; // one draw per eligible id, in id order, even when it gives no mod
    if (r < prof.pPlus) cls[id] = prof.plus[rng.int(prof.plus.length)];
    else if (r < prof.pPlus + prof.pMinus) cls[id] = 0x80 | prof.minus[rng.int(prof.minus.length)];
  }
  const grahamK = Number(opt('--graham', '0'));
  const cfg = Buffer.alloc(0x10C);
  cfg[0] = cls.some((c) => c) || grahamK ? 1 : 0; // enabled
  cfg[1] = 1; cfg[2] = 12;                          // spread by slot, budget 12 extra updates per frame
  Buffer.from([0x00, 0x01, 0x11, 0x25, 0x55, 0x5B, 0x77, 0x7F, 0xFF]).copy(cfg, 0x08);
  if (grahamK) {
    cls[0x6F] = grahamK;
    cfg.writeUInt32LE(0x080D374D, 0x8C); cfg[0x90] = 0x6F;        // companion: Graham's hands (no HP)
    cfg[3] = 1;
    cfg[0xCC] = 0x6F; cfg[0xCD] = 3; cfg[0xCE] = 0x01; cfg[0xCF] = 0xE0; cfg[0xD0] = 0xF0; // core states never sped
    cfg[4] = 1;
    cfg.writeUInt32LE(0x0851FD70, 0xEC); cfg[0xF0] = 0x6F;        // room-wide: Graham's room 9:4
    cfg[5] = 1;
    cfg.writeUInt32LE(0x080D5455, 0xFC);                          // excluded: spinning fireballs (Xanthus: lag)
    cfg[6] = 1;
  }
  for (let id = 0; id < ENEMY_COUNT; id++) cfg[0x18 + id] = cls[id];

  // Name tags in the style of Fuse's EnemyStatRando suffixes (" +Hp,-At,W-<glyph>"): ",+Sp" / " +Sp" etc.
  const tagOf = (c) => (c & 0x80 ? ((c & 15) <= 2 ? '-Sp' : '--Sp') : ((c & 15) <= 4 ? '+Sp' : '++Sp'));
  const FUSE_NAMES = [0x08704000, 0x08708000];
  const lines = [], strings = [];
  for (let id = 0; id < ENEMY_COUNT; id++) {
    if (!cls[id]) continue;
    const s = strBytes(605 + id);
    const fuseBuilt = s.ptr >= FUSE_NAMES[0] && s.ptr < FUSE_NAMES[1];
    const tag = tagOf(cls[id]);
    const text = [...s.bytes, ...Buffer.from((fuseBuilt ? ',' : ' ') + tag, 'latin1')];
    lines.push(`${H(id, 2)} ${show(s.bytes).padEnd(28)} class ${H(cls[id], 2)} (${cls[id] & 0x80 ? '-' : '+'}${(cls[id] & 15) * 12.5}%)  -> "${show(text)}"`);
    if (opt('--tags', 'text') === 'text' && !(id === 0x6F && !has('--tag-graham'))) strings.push({ id, text });
  }
  console.log(`speed profile ${opt('--profile', 'mild')}, seed ${SEED}: ${lines.length} enemy types changed`);
  for (const l of lines) console.log('  ' + l);
  if (has('--json')) console.log(JSON.stringify({ classes: cls }));
  if (has('--write')) {
    const sym = readSym(opt('--sym'));
    const at = sym.get('spd_config');
    if (!at) throw new Error('spd_config not in sym file');
    const patches = [{ addr: at, bytes: [...cfg] }];
    let cur = Number(opt('--strings', '0x087B6000'));
    for (const s of strings) {
      const bytes = [1, 0, ...s.text, 6, 10, 0, 0]; while (bytes.length & 3) bytes.push(0);
      for (let i = 0; i < bytes.length; i++) if (u8(cur + i) !== 0) throw new Error('string area not empty at ' + H(cur + i));
      patches.push({ addr: cur, bytes });
      const p = Buffer.alloc(4); p.writeUInt32LE(cur); patches.push({ addr: STR_TABLE + (605 + s.id) * 4, bytes: [...p] });
      cur += bytes.length;
    }
    writeOut(patches);
  }
}

// ================================================================== weapons
if (cmd === 'weapons') {
  const W = 59, WEAPONS = 0x08505D3C;
  // Fuse StartingEquiptment$ tiers (docs/re/fuse-logic.md 11), weapon index = item code - 0x300.
  const TIERS = {
    LowMid: [0x01, 0x02, 0x05, 0x06, 0x09, 0x12, 0x13, 0x14, 0x1E, 0x22, 0x29, 0x2A, 0x2B, 0x2C, 0x2D, 0x32, 0x33],
    Mid: [0x07, 0x08, 0x0A, 0x0E, 0x16, 0x1D, 0x1F, 0x23, 0x26, 0x2E, 0x2F, 0x35, 0x38],
    HighTop: [0x0B, 0x0C, 0x0D, 0x0F, 0x10, 0x11, 0x16, 0x17, 0x18, 0x19, 0x1A, 0x20, 0x21, 0x24, 0x25, 0x27, 0x30, 0x31, 0x35, 0x36, 0x39],
    Top: [0x0D, 0x0F, 0x11, 0x18, 0x19, 0x1A, 0x21, 0x24, 0x27, 0x31, 0x39],
    Any: [...Array(W).keys()],
  };
  const OP = new Set([0x19, 0x1A, 0x24, 0x18, 0x11, 0x27, 0x39]); // IronSoul / QoL IronSoul equipment ban list
  const tier = opt('--tier', 'LowMid');
  const SCHED = {
    starter: Array(10).fill(tier),
    escalate: ['LowMid', 'LowMid', 'LowMid', 'LowMid', 'Mid', 'Mid', 'Mid', 'HighTop', 'HighTop', 'HighTop'],
    any: Array(10).fill('Any'),
  };
  const sched = SCHED[opt('--schedule', 'starter')];
  if (!sched) throw new Error('unknown schedule');
  const bans = new Set(String(opt('--ban', '')).split(',').filter(Boolean).map((x) => parseInt(x, 16)));
  if (has('--no-op')) for (const w of OP) bans.add(w);
  const atkFloor = Number(opt('--atk-floor', '0'));
  const starter = u8(0x08014576);
  const atk = (w) => u8(WEAPONS + w * 28 + 0x0A);
  const name = (w) => show(strBytes(u16(0x08506734 + u16(WEAPONS + w * 28) * 2)).bytes);
  const ok = (w) => !bans.has(w) && w !== starter && atk(w) >= atkFloor;
  const rng = dsRng('weaponPerKill');
  const seq = [], used = new Set();
  for (let k = 0; k < 10; k++) {
    let pool = TIERS[sched[k]].filter((w) => ok(w) && !used.has(w));
    if (!pool.length) pool = TIERS[sched[k]].filter((w) => ok(w) && w !== seq[k - 1]); // exhausted: allow repeats, not twice in a row
    if (!pool.length) pool = TIERS.Any.filter(ok);
    const w = pool[rng.int(pool.length)];
    seq.push(w); used.add(w);
  }
  const mode = { kill: 0, boss: 1, roll: 2 }[opt('--mode', 'kill')];
  const BOSS_BITS = [0, 1, 2, 4, 5, 6, 10, 11, 12, 15]; // Graham .. Great Armor, in BossFlags bit order
  const BOSS_NAMES = { 0: 'Graham', 1: 'Death', 2: 'Julius', 4: 'Headhunter', 5: 'Legion', 6: 'Balore', 10: 'Manticore', 11: 'Creaking Skull', 12: 'Big Golem', 15: 'Great Armor' };
  const cfg = Buffer.alloc(0x60, 0xFF);
  cfg[0] = 1; cfg[1] = mode;
  const flagNames = String(opt('--flags', 'own,text')).split(',');
  cfg[2] = (flagNames.includes('own') ? 1 : 0) | (flagNames.includes('text') ? 2 : 0) | (flagNames.includes('sound') ? 4 : 0) | (flagNames.includes('mirror') ? 8 : 0);
  const pool = TIERS[tier].filter(ok);
  cfg[3] = mode === 2 ? pool.length : 0;
  cfg.writeUInt16LE(has('--no-julius') ? 0x9C73 : 0x9C77, 4);
  cfg.writeUInt16LE(Number(opt('--sound', '0')), 6);
  for (let k = 0; k < 12; k++) cfg[0x08 + k] = seq[Math.min(k, 9)];
  BOSS_BITS.forEach((b, i) => { cfg[0x14 + b] = seq[i]; });
  if (mode === 2) pool.forEach((w, i) => { cfg[0x24 + i] = w; });
  console.log(`weapons: seed ${SEED}, mode ${opt('--mode', 'kill')}, schedule ${opt('--schedule', 'starter')} (${tier}), starter ${H(starter, 2)} ${name(starter)}, bans [${[...bans].map((x) => H(x, 2)).join(' ')}], ATK floor ${atkFloor}`);
  if (mode === 0) seq.forEach((w, k) => console.log(`  kill ${k + 1}: ${H(w, 2)} ${name(w)} (ATK ${atk(w)}, ${sched[k]})`));
  if (mode === 1) BOSS_BITS.forEach((b, i) => console.log(`  ${BOSS_NAMES[b].padEnd(15)}: ${H(seq[i], 2)} ${name(seq[i])} (ATK ${atk(seq[i])})`));
  if (mode === 2) console.log(`  pool (${pool.length}): ${pool.map((w) => name(w)).join(', ')}`);
  if (has('--json')) console.log(JSON.stringify({ seq, mode }));
  if (has('--write')) {
    const sym = readSym(opt('--sym'));
    const at = sym.get('wk_config');
    if (!at) throw new Error('wk_config not in sym file');
    const patches = [{ addr: at, bytes: [...cfg] }];
    if (has('--qol-mirror')) {
      // B.6 refinement: re-point the CopperSoul QoL gear-reset routine's starting-gear literal (0x08014576, read
      // with ldrb r1,[r4,#0/#8/#16]) to the module's RAM mirror. Found by pattern, never by a fixed address.
      const hits = [];
      for (let a = 0x08113DF0; a < 0x081183D8; a += 4) {
        if (u32(a) !== 0x08014576) continue;
        for (let p = a - 0x40; p < a; p += 2) {
          const hw = u16(p);
          if ((hw & 0xF800) === 0x4800 && ((p + 4) & ~3) + (hw & 0xFF) * 4 === a && u16(p - 4) === 0xB504 && u16(p + 2) === 0x7821) hits.push(a);
        }
      }
      if (hits.length !== 1) throw new Error('QoL gear-reset literal: expected exactly 1 match, found ' + hits.length);
      const mk = Buffer.from('DSOUL-WEAPON-TEST', 'latin1'); let m = -1;
      for (let a = 0x087B0000; a < 0x087D0000; a += 4) if (rom.subarray(a - B, a - B + mk.length).equals(mk)) { m = a; break; }
      if (m < 0) throw new Error('weapon test build marker not found');
      const mirror = u32(m + 0x18) + 0x14; const p = Buffer.alloc(4); p.writeUInt32LE(mirror);
      patches.push({ addr: hits[0], bytes: [...p] });
      console.log('QoL gear-reset literal ' + H(hits[0]) + ' -> mirror ' + H(mirror));
    }
    writeOut(patches);
  }
}
