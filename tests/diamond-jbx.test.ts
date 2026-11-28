// DiamondSoul "JB-X" (mod "jbx", docs/DIAMONDSOUL-DESIGN.md 3.16; the site owner's request of 2026-11-07: fusecv's JB-X
// patch for Fuse, Julius hunting Soma room after room, as our own module):
//   * the module (src-asm/diamond/jbx): the room-load site as EXPECT, its 8-byte stub, the slot, the RAM block and hook
//     bit 12 in layout.json (no frame hook, no trampoline); asm constants = TS; the saved kill bits (43 bytes) =
//     layout.json's claim; the registry entry (code 30, the mode's frozen choices) and the link record;
//   * the written code run on a small Thumb model (the game's functions it calls are recorded and stood in for): the
//     room load (room index, allowed, killed, the spawner's fields, the off switches, the previous room's Grand Cross
//     bit, the way back into the game), the spawner (30 + 120 updates, the event gate, the palette check), the create
//     (its three side effects undone, also when it fails), the on-damaged callback (DamageEnemy's steps, the game's hurt
//     branch with its frame, the lethal hit, the kill bits in every mode), the removal (his own update through unsafe
//     states, the death effect, the Grand Cross bit);
//   * his own stats (only when Fuse rolled the enemy stats): the roll (Fuse's rules, the mod's own stream), the flag,
//     his private enemy record and name string, the three extra sites; the two record hooks and his name popup on the
//     model (the Garden's Julius keeps the table); a kill of him leaves Julius's Enemy Data entry alone;
//   * the engine on a synthetic ROM (rooms built from the documented tags): only jbx, the core, the header and the
//     credits write; the room tags and the eligible rooms; the option block of every mode; the rolls come from the
//     mod's own streams; deterministic, other seeds roll other rooms; the refusals (SITE_CHANGED, MOD_PRECHECK);
//   * fusecv's JB-X IPS in the compatibility rules (a synthetic file with its footprint: the real file is never in the
//     project);
//   * with AOS_ROM: the EXPECT bytes and the fingerprints are the clean ROM's, its room tags are the known lists, the
//     kill bits' map cells are empty, the model runs the built ROM's room list; on real pipeline outputs in both patch
//     orders only DiamondSoul's ranges (and the markers) change, the enemy table (the Garden's roll) is Fuse's.
//   * with the emulator: tools/emu/scripts/jbx-smoke.mjs on its six test ROMs (jbx-lib.mjs JBX_BUILDS, built here):
//     every mode, the kill and its saved bits through a save, a reset and a new game, the opening on CopperSoul 2026,
//     the QoL gear reset, Second Julius, the hook-off toggle, his own stats on the Fuse builds
//     (docs/EMULATOR-TESTS.md 9e).
// Nothing derived from the ROM is written anywhere but the emulator block's temporary directory.

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CombinedSettings, DiamondSettings, FuseEngine, QolEngine } from '../src/engines/types';
import * as core from '../src/core';
import {
  activeDiamondMods,
  analyzeCompatibility,
  applyCombinedPreset,
  DS_BOSSES,
  decodeDiamondLink,
  diamondLinkBytes,
  dsMod,
  encodeDiamondLink,
  generateCombined,
  identifyRom,
  normalizeDiamondSettings,
  setDiamondEnabled,
  setDiamondModEnabled,
  setDiamondParam,
  type RomIdentity,
} from '../src/core';
import { isJbxIps, JBX_IPS } from '../src/core/diamond/compat';
import { DS_LAYOUT, DS_MOD_IMPLS, DS_TEMPLATES, DiamondError, diamondLayer, dsRng, hexBytes } from '../src/engines/diamond/index';
import {
  JBX_AREAS,
  JBX_BASE_STATS,
  JBX_CEMETERY,
  JBX_ELEMENTS,
  JBX_FLAG,
  JBX_HURT_TAIL,
  JBX_KILL_OFFSETS,
  JBX_MODES,
  JBX_NAME_BYTES,
  JBX_NAME_STRING,
  JBX_OPT,
  JBX_PALETTE,
  JBX_PALETTE_LITERAL,
  JBX_RAM,
  JBX_REC,
  JBX_ROOM_COUNTS,
  JBX_SITE,
  JBX_STAT_ROLL,
  JBX_STAT_SITES,
  JBX_STATUS,
  JBX_TIMING,
  jbxEligible,
  jbxEveryRoom,
  jbxOptionBlock,
  jbxStatsRoll,
  jbxStatsSpoiler,
  readJbxRooms,
  type JbxMode,
  type JbxStats,
} from '../src/engines/diamond/mods/jbx';
import { EN_STRING_TABLE, FUSE_ELEMENT_GLYPHS, readableText, stringRecord } from '../src/engines/diamond/mods/enemySpeed';
import { ENEMY_RECORD, ENEMY_TABLE, JULIUS } from '../src/engines/diamond/mods/juliusTwin';
import { createFuseEngine } from '../src/engines/fuse/index';
import { memoFuse } from './helpers/memo-fuse';
import { createQolEngine } from '../src/engines/qol/index';
import { DEFAULT_RUNNER } from '../tools/tool-paths.mjs';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROM_PATH = process.env.AOS_ROM;
const HAVE_ROM = !!ROM_PATH && fs.existsSync(ROM_PATH);
const HAVE_EMU = HAVE_ROM && fs.existsSync(DEFAULT_RUNNER);
const GBA = 0x08000000;
const DS = 0x087b0000;
const SLOT = 0x087bc600;
const SLOT_SIZE = 0x800;
const RAM = 0x0203f770;
const CORE_STATE = 0x0203f000;
const HOOK = 12;
const T = () => DS_TEMPLATES.jbx!;
const VANILLA_SITE = '0a480268101c8e30'; // ldr r0,[pc,#0x28]; ldr r2,[r0]; adds r0,r2,#0; adds r0,#0x8E
const H = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const sym = (label: string) => DS + parseInt(T().symbols[label]!, 16);
const coreSym = (label: string) => DS + parseInt(DS_TEMPLATES.core!.symbols[label]!, 16);

// the game's functions the module calls (Thumb entries without bit 0) and its RAM
const V = {
  getEntitySlot: 0x08000da0,
  juliusCreate: JULIUS.create & ~1,
  juliusUpdate: JULIUS.update & ~1,
  damageFormula: 0x08021530,
  calcDamage: 0x0806b7d8,
  damageNumber: 0x08042b8c,
  hurtTail: JBX_HURT_TAIL.start,
  clearHitBlock: 0x08042828,
  playSound: 0x080d7910,
  deathFlames: 0x0806be74,
  loadRoomTail: JBX_SITE + 8,
  messageReset: 0x0801093c,
  calcRecordTail: JBX_STAT_SITES.calcRecord + 8,
  grandCrossTail: JBX_STAT_SITES.grandCross + 8,
} as const;
const RAMBASE_PTR = 0x084f0b14;
const CUR_ROOM = 0x02000088;
const GFLAGS = 0x0200042c;
const CURBOSS = 0x02013220;
const PAUSE = 0x0200a074;
const PLAYER_POS = 0x0201320c;
const PALETTES = 0x020003e0;
const BESTIARY = 0x020133ad;
const MSG_STRING = 0x02000420; // the message box: its string id (u16) and kind (u8)
const MSG_KIND = 0x02000423;
const ENT = 0x020012d0; // room slot 0x1B
const MAGIC = 0x4c4f5344; // 'DSOL'

const jbxOn = (mode?: JbxMode): DiamondSettings => {
  const d = setDiamondModEnabled({ enabled: true }, 'jbx', true);
  return mode ? setDiamondParam(d, 'jbx', 'mode', mode) : d;
};
const range = (r: { start: number; endExclusive: number }) => [r.start, r.endExclusive] as const;
function diff(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + GBA);
  return out;
}
const inside = (addr: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([s, e]) => addr >= s && addr < e);
const ALLOWED = [
  ...['header', 'credits', 'core', 'jbx'].flatMap((m) => DS_LAYOUT.modules[m]!.rom.map(range)),
  range(DS_LAYOUT.sites.frameHook!),
  range(DS_LAYOUT.sites.inputStamp!),
  range(DS_LAYOUT.sites.jbxRoomLoad!),
];
// with his own stats (Fuse rolled the enemy stats): the two record lookups and the pointer of his name string
const ALLOWED_STATS = [...ALLOWED, range(DS_LAYOUT.sites.jbxCalcRecord!), range(DS_LAYOUT.sites.jbxGrandCross!), range(DS_LAYOUT.sites.jbxNameStr!)];
const hexAt = (rom: Uint8Array, addr: number, len: number) => Buffer.from(rom.subarray(addr - GBA, addr - GBA + len)).toString('hex');
const rd32 = (rom: Uint8Array, a: number) => (rom[a - GBA]! | (rom[a - GBA + 1]! << 8) | (rom[a - GBA + 2]! << 16) | (rom[a - GBA + 3]! << 24)) >>> 0;
const optsOf = (rom: Uint8Array) => rom.subarray(SLOT - GBA, SLOT - GBA + JBX_OPT.size);
/** His private enemy record in the option block (the fields the game reads from it). */
const recordOf = (rom: Uint8Array): JbxStats => {
  const o = optsOf(rom);
  const u16 = (f: number) => o[JBX_OPT.record + f]! | (o[JBX_OPT.record + f + 1]! << 8);
  return { hp: u16(JBX_REC.hp), atk: o[JBX_OPT.record + JBX_REC.atk]!, def: o[JBX_OPT.record + JBX_REC.def]!, weak: u16(JBX_REC.weak), resist: u16(JBX_REC.resist) };
};
/** The enemy table's Julius (the Garden's): the same fields. */
const tableStats = (rom: Uint8Array): JbxStats => {
  const e = ENEMY_TABLE + JULIUS.id * ENEMY_RECORD - GBA;
  const u16 = (f: number) => rom[e + f]! | (rom[e + f + 1]! << 8);
  return { hp: u16(JBX_REC.hp), atk: rom[e + JBX_REC.atk]!, def: rom[e + JBX_REC.def]!, weak: u16(JBX_REC.weak), resist: u16(JBX_REC.resist) };
};
/** His name string as it stands in the slot: the string record, zeros up to its room. */
const nameRecord = (name: readonly number[]) => [...stringRecord(name), ...new Array<number>(JBX_NAME_BYTES).fill(0)].slice(0, JBX_NAME_BYTES);
const statsOf = ({ hp, atk, def, weak, resist }: JbxStats): JbxStats => ({ hp, atk, def, weak, resist });
const allowedOf = (rom: Uint8Array) => {
  const o = optsOf(rom);
  const ks: number[] = [];
  for (let k = 0; k < 344; k++) if (o[JBX_OPT.allowed + (k >> 3)]! & (1 << (k & 7))) ks.push(k);
  return ks;
};

// ------------------------------------------------------------------------------------------------ the known room tags
// (the clean USA ROM, docs/re/diamond/jbx.md; "s:r")
const KNOWN = {
  boss: ['0:10', '1:6', '2:15', '3:19', '4:11', '5:6', '6:7', '7:37', '8:1', '9:4', '11:20', '11:22'],
  warp: ['0:1', '1:12', '3:17', '4:21', '6:16', '7:40', '8:22', '9:25'],
  event: ['0:0', '0:26', '2:4', '2:5', '3:14', '5:6', '6:11', '6:30', '7:7', '8:1', '11:11', '11:23', '11:40'],
  transition: ['0:4', '0:7', '0:27', '0:28', '0:29', '0:30', '0:32', '0:34', '1:13', '2:13', '3:23', '4:15', '6:34', '7:38', '9:24', '10:7'],
  save: ['0:14', '0:31', '0:36', '1:14', '2:12', '3:21', '3:22', '4:20', '5:11', '5:12', '6:15', '6:31', '7:39', '7:41', '7:48', '8:21', '9:22', '11:1', '11:18', '11:30'],
};
/** The boss enemy of each boss room (the core's boss table ids). */
const BOSS_ID: Record<string, number> = { '0:10': 0x21, '1:6': 0x36, '2:15': 0x3c, '3:19': 0x45, '4:11': 0x6a, '5:6': 0x6e, '6:7': 0x6b, '7:37': 0x6c, '8:1': 0x6d, '9:4': 0x6f, '11:20': 0x70, '11:22': 0x70 };
/** Eligible rooms per area for the rolled modes (no boss, event, warp or transition room), counts. */
const ELIGIBLE_COUNTS = [33, 14, 18, 25, 19, 14, 30, 40, 21, 23, 11, 36, 12];
const PREFIX = JBX_ROOM_COUNTS.reduce<number[]>((a, n) => [...a, a[a.length - 1]! + n], [0]);
const flat = (name: string) => {
  const [s, r] = name.split(':').map(Number);
  return PREFIX[s!]! + r!;
};

// ------------------------------------------------------------------------------------------------ synthetic ROM
const SYN = { headers: 0x08600000, ents: 0x08640000, sectors: 0x08680000, list: 0x08680100, transitions: 0x08681000 } as const;
const synHeader = (k: number) => SYN.headers + 0x40 * k;

/**
 * A blank 8 MiB image with the core's and jbx's EXPECT bytes, Julius's enemy-table functions, his on-damaged literal and
 * palette literal, the game's RAM-base literal, and 343 rooms in 12 sector lists (one array) whose entity lists carry
 * the documented tags (a common-enemy Creaking Skull with var A 0 in 0:2, which is no boss room). His on-damaged code is
 * blank: the tests pass the image as its own clean ROM.
 */
function synthetic(): Uint8Array {
  const rom = new Uint8Array(0x800000);
  const w32 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24], a - GBA);
  const w16 = (a: number, v: number) => rom.set([v & 255, (v >>> 8) & 255], a - GBA);
  for (const t of [DS_TEMPLATES.core!, T()]) for (const e of Object.values(t.expect)) rom.set(hexBytes(e.hex), parseInt(e.site, 16) - GBA);
  const e = ENEMY_TABLE + JULIUS.id * ENEMY_RECORD;
  w32(e, JULIUS.create);
  w32(e + 4, JULIUS.update);
  w32(JULIUS.onDamagedLiteral, JULIUS.onDamaged);
  w32(JBX_PALETTE_LITERAL, JBX_PALETTE);
  w32(RAMBASE_PTR, 0x02000000);
  w32(0x08001990, SYN.sectors);
  w32(0x080017dc, SYN.transitions);
  KNOWN.transition.forEach((n, i) => w32(SYN.transitions + 4 * i, synHeader(flat(n))));
  for (let s = 0; s < 12; s++) w32(SYN.sectors + 4 * s, SYN.list + 4 * PREFIX[s]!);
  let k = 0;
  for (let s = 0; s < 12; s++) {
    for (let r = 0; r < JBX_ROOM_COUNTS[s]!; r++, k++) {
      const name = `${s}:${r}`;
      const hdr = synHeader(k);
      w32(SYN.list + 4 * k, hdr);
      const el = SYN.ents + 0x40 * k;
      w32(hdr + 0x14, el);
      const recs: [number, number, number][] = []; // type, id, var A
      if (BOSS_ID[name] !== undefined) recs.push([1, BOSS_ID[name]!, 1]);
      if (name === '0:2') recs.push([1, 0x21, 0]);
      if (KNOWN.warp.includes(name)) recs.push([2, 0x1f, 0]);
      if (KNOWN.event.includes(name)) recs.push([2, 0x20, 3]);
      if (KNOWN.save.includes(name)) recs.push([2, 0x1c, 0]);
      recs.forEach(([type, id, varA], i) => {
        const a = el + 12 * i;
        w16(a, 0x40);
        w16(a + 2, 0x80);
        rom[a + 5 - GBA] = type;
        rom[a + 6 - GBA] = id;
        w16(a + 8, varA);
      });
      w16(el + 12 * recs.length, 0x7fff);
    }
  }
  return rom;
}
const build = (mode: JbxMode = 'everyRoom', seed = 7, rom = synthetic()) => diamondLayer.apply(rom, jbxOn(mode), { seed, cleanRom: rom });
type EnemyStat = 'Vanilla' | 'Random' | 'RandomElementOnly';
/** As `build`, after a Fuse run with this enemy-stat option (the engine reads only the option). */
const buildStats = (enemystat: EnemyStat = 'Random', mode: JbxMode = 'everyRoom', seed = 7, rom = synthetic()) =>
  diamondLayer.apply(rom, jbxOn(mode), { seed, cleanRom: rom, fuse: { seed, options: { enemystat } } });

// ------------------------------------------------------------------------------------------------ Thumb model
type Handler = (m: Thumb) => void;
const RET = 0x0bad0000;

/**
 * A small Thumb (ARMv4T) interpreter over a ROM image and a sparse RAM, enough for the module's code and the core's
 * veneers. Calls into the game land on a stand-in (`on`): it does what the test needs and returns (r1-r3 and r12 come
 * back as junk, as the calling convention allows). Writes into the ROM, unaligned accesses and ARM-mode branches fail.
 */
class Thumb {
  r = new Array<number>(16).fill(0);
  N = false;
  Z = false;
  C = false;
  V = false;
  pc = 0;
  ram = new Map<number, number>();
  calls: { fn: number; r: number[] }[] = [];
  on = new Map<number, Handler>();
  stopped = false;
  constructor(readonly rom: Uint8Array) {}
  rd8(a: number) {
    a >>>= 0;
    return a >= GBA && a < GBA + this.rom.length ? this.rom[a - GBA]! : (this.ram.get(a) ?? 0);
  }
  rd16(a: number) {
    if (a & 1) throw new Error(`unaligned halfword read ${H(a)}`);
    return this.rd8(a) | (this.rd8(a + 1) << 8);
  }
  rd32(a: number) {
    if (a & 3) throw new Error(`unaligned word read ${H(a)}`);
    return (this.rd16(a) | (this.rd16(a + 2) << 16)) >>> 0;
  }
  wr8(a: number, v: number) {
    a >>>= 0;
    if (a >= GBA && a < 0x0a000000) throw new Error(`write into the ROM at ${H(a)}`);
    this.ram.set(a, v & 255);
  }
  wr16(a: number, v: number) {
    if (a & 1) throw new Error(`unaligned halfword write ${H(a)}`);
    this.wr8(a, v);
    this.wr8(a + 1, v >>> 8);
  }
  wr32(a: number, v: number) {
    if (a & 3) throw new Error(`unaligned word write ${H(a)}`);
    this.wr16(a, v & 0xffff);
    this.wr16(a + 2, v >>> 16);
  }
  /** Returns from a stand-in: pc = lr, junk in the scratch registers it does not return. */
  ret(r0?: number) {
    if (r0 !== undefined) this.r[0] = r0 >>> 0;
    [this.r[1], this.r[2], this.r[3], this.r[12]] = [0xdead0001, 0xdead0002, 0xdead0003, 0xdead000c];
    this.pc = this.r[14]! & ~1;
  }
  pop(): number {
    const v = this.rd32(this.r[13]!);
    this.r[13] = (this.r[13]! + 4) >>> 0;
    return v;
  }
  private nz(v: number) {
    v >>>= 0;
    this.N = v >>> 31 === 1;
    this.Z = v === 0;
    return v;
  }
  private add(a: number, b: number, carry = 0) {
    const res = (a + b + carry) >>> 0;
    this.C = (a >>> 0) + (b >>> 0) + carry > 0xffffffff;
    this.V = ((a ^ res) & (b ^ res)) >>> 31 === 1;
    return this.nz(res);
  }
  private sub(a: number, b: number, carry = 1) {
    return this.add(a >>> 0, ~b >>> 0, carry);
  }
  private cond(c: number) {
    const { N, Z, C, V } = this;
    return [Z, !Z, C, !C, N, !N, V, !V, C && !Z, !C || Z, N === V, N !== V, !Z && N === V, Z || N !== V, true][c]!;
  }
  private bx(target: number) {
    if (!(target & 1)) throw new Error(`bx into ARM code at ${H(target)}`);
    return target & ~1;
  }
  /** Runs from `entry` until a stand-in stops it or the code returns to RET. */
  run(entry: number, regs: Partial<Record<number, number>> = {}, maxSteps = 200_000) {
    this.stopped = false;
    for (const [i, v] of Object.entries(regs)) this.r[Number(i)] = v! >>> 0;
    if (regs[13] === undefined) this.r[13] = 0x03007e00;
    if (regs[14] === undefined) this.r[14] = RET | 1;
    this.pc = entry & ~1;
    for (let n = 0; n < maxSteps; n++) {
      if (this.stopped || this.pc === RET) return this;
      const h = this.on.get(this.pc);
      if (h) {
        this.calls.push({ fn: this.pc, r: this.r.slice(0, 4) });
        h(this);
        continue;
      }
      if (this.pc < DS || this.pc >= 0x087d0000) throw new Error(`a call into the game at ${H(this.pc)} without a stand-in`);
      this.step();
    }
    throw new Error(`no return after ${maxSteps} steps (pc ${H(this.pc)})`);
  }
  private step() {
    const r = this.r;
    const pc = this.pc;
    const op = this.rd16(pc);
    let next = pc + 2;
    const lo3 = op & 7;
    const mid3 = (op >> 3) & 7;
    if (op >>> 13 === 0) {
      if (((op >> 11) & 3) !== 3) {
        const kind = (op >> 11) & 3;
        const n = (op >> 6) & 31;
        const v = r[mid3]!;
        let res: number;
        if (kind === 0) {
          if (n) this.C = ((v >>> (32 - n)) & 1) === 1;
          res = n ? v << n : v;
        } else if (kind === 1) {
          const s = n || 32;
          this.C = ((v >>> (s - 1)) & 1) === 1;
          res = s === 32 ? 0 : v >>> s;
        } else {
          const s = n || 32;
          this.C = (((v | 0) >> Math.min(s - 1, 31)) & 1) === 1;
          res = (v | 0) >> Math.min(s, 31);
        }
        r[lo3] = this.nz(res);
      } else {
        const b = (op >> 10) & 1 ? (op >> 6) & 7 : r[(op >> 6) & 7]!;
        r[lo3] = (op >> 9) & 1 ? this.sub(r[mid3]!, b) : this.add(r[mid3]!, b);
      }
    } else if (op >>> 13 === 1) {
      const rd = (op >> 8) & 7;
      const imm = op & 255;
      const kind = (op >> 11) & 3;
      if (kind === 0) r[rd] = this.nz(imm);
      else if (kind === 1) this.sub(r[rd]!, imm);
      else if (kind === 2) r[rd] = this.add(r[rd]!, imm);
      else r[rd] = this.sub(r[rd]!, imm);
    } else if ((op & 0xfc00) === 0x4000) {
      const a = r[lo3]!;
      const b = r[mid3]!;
      const s = b & 255;
      switch ((op >> 6) & 15) {
        case 0: r[lo3] = this.nz(a & b); break;
        case 1: r[lo3] = this.nz(a ^ b); break;
        case 2: if (s) { this.C = s <= 32 ? ((a >>> (32 - s)) & 1) === 1 : false; } r[lo3] = this.nz(s >= 32 ? 0 : a << s); break;
        case 3: if (s) { this.C = s <= 32 ? ((a >>> (s - 1)) & 1) === 1 : false; } r[lo3] = this.nz(s >= 32 ? 0 : a >>> s); break;
        case 4: if (s) { this.C = (((a | 0) >> Math.min(s - 1, 31)) & 1) === 1; } r[lo3] = this.nz((a | 0) >> Math.min(s, 31)); break;
        case 5: r[lo3] = this.add(a, b, this.C ? 1 : 0); break;
        case 6: r[lo3] = this.sub(a, b, this.C ? 1 : 0); break;
        case 8: this.nz(a & b); break;
        case 9: r[lo3] = this.sub(0, b); break;
        case 10: this.sub(a, b); break;
        case 11: this.add(a, b); break;
        case 12: r[lo3] = this.nz(a | b); break;
        case 13: r[lo3] = this.nz(Math.imul(a, b)); break;
        case 14: r[lo3] = this.nz(a & ~b); break;
        case 15: r[lo3] = this.nz(~b); break;
        default: throw new Error(`unexpected ALU opcode ${op.toString(16)} at ${H(pc)}`);
      }
    } else if ((op & 0xfc00) === 0x4400) {
      const rd = lo3 | ((op >> 4) & 8);
      const rs = mid3 | ((op >> 3) & 8);
      const val = (i: number) => (i === 15 ? pc + 4 : r[i]!);
      const kind = (op >> 8) & 3;
      if (kind === 0) r[rd] = (val(rd) + val(rs)) >>> 0;
      else if (kind === 1) this.sub(val(rd), val(rs));
      else if (kind === 2) r[rd] = val(rs);
      else next = this.bx(val(rs));
      if (kind !== 1 && kind !== 3 && rd === 15) throw new Error(`pc written by a hi-register op at ${H(pc)}`);
    } else if ((op & 0xf800) === 0x4800) {
      r[(op >> 8) & 7] = this.rd32(((pc + 4) & ~3) + (op & 255) * 4);
    } else if ((op & 0xf000) === 0x5000) {
      const a = (r[mid3]! + r[(op >> 6) & 7]!) >>> 0;
      switch ((op >> 9) & 7) {
        case 0: this.wr32(a, r[lo3]!); break;
        case 1: this.wr16(a, r[lo3]! & 0xffff); break;
        case 2: this.wr8(a, r[lo3]!); break;
        case 3: r[lo3] = ((this.rd8(a) << 24) >> 24) >>> 0; break;
        case 4: r[lo3] = this.rd32(a); break;
        case 5: r[lo3] = this.rd16(a); break;
        case 6: r[lo3] = this.rd8(a); break;
        case 7: r[lo3] = ((this.rd16(a) << 16) >> 16) >>> 0; break;
      }
    } else if ((op & 0xe000) === 0x6000) {
      const off = (op >> 6) & 31;
      const byte = (op >> 12) & 1;
      const a = (r[mid3]! + (byte ? off : off * 4)) >>> 0;
      if ((op >> 11) & 1) r[lo3] = byte ? this.rd8(a) : this.rd32(a);
      else if (byte) this.wr8(a, r[lo3]!);
      else this.wr32(a, r[lo3]!);
    } else if ((op & 0xf000) === 0x8000) {
      const a = (r[mid3]! + ((op >> 6) & 31) * 2) >>> 0;
      if ((op >> 11) & 1) r[lo3] = this.rd16(a);
      else this.wr16(a, r[lo3]! & 0xffff);
    } else if ((op & 0xf600) === 0xb400) {
      const list = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => op & (1 << i));
      if ((op >> 11) & 1) {
        for (const i of list) r[i] = this.pop();
        if (op & 0x100) next = this.bx(this.pop() | 1);
      } else {
        const vals = [...list.map((i) => r[i]!), ...(op & 0x100 ? [r[14]!] : [])];
        r[13] = (r[13]! - 4 * vals.length) >>> 0;
        vals.forEach((v, i) => this.wr32(r[13]! + 4 * i, v));
      }
    } else if ((op & 0xf000) === 0xd000) {
      const c = (op >> 8) & 15;
      if (c >= 14) throw new Error(`unexpected opcode ${op.toString(16)} at ${H(pc)}`);
      if (this.cond(c)) next = pc + 4 + ((op << 24) >> 23);
    } else if ((op & 0xf800) === 0xe000) {
      next = pc + 4 + ((op << 21) >> 20);
    } else if ((op & 0xf800) === 0xf000) {
      const lo = this.rd16(pc + 2);
      if ((lo & 0xf800) !== 0xf800) throw new Error(`bad bl at ${H(pc)}`);
      r[14] = (pc + 4) | 1;
      next = pc + 4 + ((((op & 0x7ff) << 21) >> 9) | ((lo & 0x7ff) << 1));
    } else throw new Error(`unexpected opcode ${op.toString(16)} at ${H(pc)}`);
    this.pc = next >>> 0;
  }
}

interface World {
  m: Thumb;
  /** Julius's on-damaged etc.: settings of the stand-ins. */
  opts: { slot: boolean; createFails: boolean; base: number; damage: number; updateState?: (m: Thumb) => void };
}

/**
 * A model of the game around the module: the core initialised (magic), the stand-ins for every function the module
 * calls, the room pointer, Soma's position. GetEntitySlot gives room slot 0x1B (zero-filled as the game's: +0x64 0xFF,
 * +8 / +9 0xFE, the update, +0x10 the slot); JuliusBelmontCreate makes the game's side effects (fight bit, current
 * boss, 0x0200A074 bit 1), then loads him (on-damaged 0x080D1A45, the game's 6000 HP, attack 95 at +0x1C and defence
 * 80 at +0x3D, state 3) or, failing, deletes him; the
 * death effect counts +0x0D down and sets +0x59 bit 3 at 0.
 */
function world(rom: Uint8Array, roomK: number, list = rd32(rom, SLOT + JBX_OPT.rooms)): World {
  const m = new Thumb(rom);
  const opts: World['opts'] = { slot: true, createFails: false, base: 0x00010032, damage: 40 };
  m.wr32(CORE_STATE, MAGIC);
  m.wr32(CUR_ROOM, rd32(rom, list + 4 * roomK));
  m.wr32(PLAYER_POS, 0x00238000); // x 35.5 px
  m.wr32(PLAYER_POS + 4, 0x00720000); // y 114 px
  m.on.set(V.getEntitySlot, (x) => {
    if (!opts.slot) return x.ret(0);
    for (let i = 0; i < 0x84; i++) x.wr8(ENT + i, 0);
    x.wr8(ENT + 0x64, 0xff);
    x.wr8(ENT + 8, 0xfe);
    x.wr8(ENT + 9, 0xfe);
    x.wr32(ENT, x.r[2]!);
    x.wr8(ENT + 0x10, 0x1b);
    x.ret(ENT);
  });
  m.on.set(V.juliusCreate, (x) => {
    const e = x.r[0]!;
    x.wr32(GFLAGS, x.rd32(GFLAGS) | 2);
    x.wr32(CURBOSS, e);
    x.wr8(PAUSE, x.rd8(PAUSE) | 2);
    if (opts.createFails) {
      for (let i = 0; i < 0x84; i++) x.wr8(e + i, 0);
      x.wr8(e + 0x64, 0xff);
    } else {
      x.wr32(e + 0x80, JULIUS.onDamaged);
      x.wr16(e + 0x34, JBX_BASE_STATS.hp);
      x.wr8(e + 0x1c, JBX_BASE_STATS.atk);
      x.wr8(e + 0x3d, JBX_BASE_STATS.def);
      x.wr8(e + 0x0a, 3);
    }
    x.ret();
  });
  m.on.set(V.damageFormula, (x) => x.ret(opts.base));
  m.on.set(V.calcDamage, (x) => x.ret((0xabcd0000 | (opts.damage & 0xffff)) >>> 0)); // the high half must be ignored
  m.on.set(V.damageNumber, (x) => x.ret());
  m.on.set(V.clearHitBlock, (x) => x.ret());
  m.on.set(V.playSound, (x) => x.ret());
  m.on.set(V.juliusUpdate, (x) => {
    opts.updateState?.(x);
    x.ret();
  });
  m.on.set(V.deathFlames, (x) => {
    const e = x.r[0]!;
    const t = x.rd8(e + 0x0d);
    x.wr8(e + 0x0d, t - 1);
    if (t - 1 <= 0) x.wr8(e + 0x59, x.rd8(e + 0x59) | 8);
    x.ret();
  });
  // the game's not-killed branch of his callback returns through its own pop {r4,r5}; pop {r0}; bx r0
  m.on.set(V.hurtTail, (x) => {
    x.r[4] = x.pop();
    x.r[5] = x.pop();
    x.pc = x.pop() & ~1;
  });
  m.on.set(V.loadRoomTail, (x) => {
    x.stopped = true;
  });
  return { m, opts };
}
const ramU8 = (m: Thumb, off: number) => m.rd8(RAM + off);
const ramU16 = (m: Thumb, off: number) => m.rd16(RAM + off);
const callsTo = (m: Thumb, fn: number) => m.calls.filter((c) => c.fn === fn);
const killByte = (k: number) => 0x02000000 + JBX_KILL_OFFSETS[k >> 3]!;
const SAVED = [0x44444444, 0x55555555, 0x66666666, 0x77777777];

/** jbx_load from the stub: the result registers, the stack pointer and r4-r7 (kept). */
function load(m: Thumb) {
  m.calls = [];
  m.run(rd32(m.rom, JBX_SITE + 4), { 4: SAVED[0], 5: SAVED[1], 6: SAVED[2], 7: SAVED[3], 13: 0x03007e00 });
  expect(m.pc).toBe(V.loadRoomTail); // back into LoadRoomEntities
  expect(m.r[2]).toBe(0x02000000); // r2 = [RamBasePtr], r0 = r2 + 0x8E, as the replaced instructions left them
  expect(m.r[0]).toBe(0x0200008e);
  expect(m.r[13]).toBe(0x03007e00);
  expect(m.r.slice(4, 8)).toEqual(SAVED);
  return m;
}
/** One update of the entity at ENT through its update function. */
function update(m: Thumb) {
  m.calls = [];
  const fn = m.rd32(ENT);
  m.run(fn, { 0: ENT, 4: SAVED[0], 5: SAVED[1], 6: SAVED[2], 7: SAVED[3] });
  expect(m.r.slice(4, 8)).toEqual(SAVED);
  return m;
}
/** A hit on Julius at ENT through his on-damaged callback (CheckCollisions: r0 Julius, r1 attacker, r2 hit record). */
function hit(m: Thumb, kind = 2) {
  const HIT = 0x03001000;
  m.wr16(HIT, kind);
  m.wr16(HIT + 4, 7);
  m.calls = [];
  m.run(m.rd32(ENT + 0x80), { 0: ENT, 1: 0x020004e4, 2: HIT, 4: SAVED[0], 5: SAVED[1], 6: SAVED[2], 7: SAVED[3] });
  expect(m.r.slice(4, 8)).toEqual(SAVED);
  return m;
}
/** Load the room and run the spawner until it has become Julius (150 updates when nothing holds it). */
function spawnJulius(m: Thumb) {
  load(m);
  for (let i = 0; i < JBX_TIMING.sampleUpdates + JBX_TIMING.spawnUpdates; i++) update(m);
  expect(m.rd32(ENT)).toBe(JULIUS.update);
  return m;
}

// ------------------------------------------------------------------------------------------------ module
describe('JB-X: module, templates, layout and registry', () => {
  it('the template: the room-load site and the three own-stats sites as EXPECT, their stubs, the code in the slot; no frame hook, no trampoline', () => {
    const t = T();
    expect(t.module).toBe('jbx');
    expect(t.frameHook).toBeNull();
    expect(t.expect).toEqual({
      jbxcalcrecord: { site: '0x0806B7F4', len: 8, hex: '36300078c1000918' }, // adds r0,#0x36; ldrb r0,[r0]; lsls r1,r0,#3; adds r1,r1,r0
      jbxgrandcross: { site: '0x080D00B4', len: 8, hex: '281c36300178c800' }, // adds r0,r5,#0; adds r0,#0x36; ldrb r1,[r0]; lsls r0,r1,#3
      jbxnamestr: { site: '0x08508574', len: 4, hex: 'a0561008' },
      jbxroomload: { site: '0x0800F71C', len: 8, hex: VANILLA_SITE },
    });
    expect(Object.keys(t.templates).sort()).toEqual(['jbx_calc_stub', 'jbx_code', 'jbx_gc_stub', 'jbx_name_ptr', 'jbx_stub']);
    expect(t.templates.jbx_stub).toMatchObject({ site: '0x0800F71C', len: 8, holes: 1, hex: '00480047{u32(ds:jbx.jbx_load|1)}' });
    // his own stats: ldr r0 / bx r0 where r0 is scratch, ldr r3 / bx r3 where r0-r2 are not; the pointer of string 0x68F
    expect(t.templates.jbx_calc_stub).toMatchObject({ site: '0x0806B7F4', len: 8, holes: 1, hex: '00480047{u32(ds:jbx.jbx_calc_hook|1)}' });
    expect(t.templates.jbx_gc_stub).toMatchObject({ site: '0x080D00B4', len: 8, holes: 1, hex: '004b1847{u32(ds:jbx.jbx_gc_hook|1)}' });
    expect(t.templates.jbx_name_ptr).toMatchObject({ site: '0x08508574', len: 4, holes: 1, hex: '{u32(ds:jbx.jbx_name)}' });
    expect([JBX_STAT_SITES.calcRecord, JBX_STAT_SITES.grandCross, JBX_STAT_SITES.nameStr]).toEqual([0x0806b7f4, 0x080d00b4, EN_STRING_TABLE + 4 * JBX_NAME_STRING]);
    expect(t.templates.jbx_code).toMatchObject({ site: 'DS+0xC600' });
    expect(t.templates.jbx_code!.len).toBeLessThanOrEqual(SLOT_SIZE);
    expect(t.symbols.jbx_opts).toBe('0xC600');
    expect(sym('jbx_name')).toBe(SLOT + JBX_OPT.size); // his name string follows the option block
    expect(hexAt(hexBytes(t.templates.jbx_code!.hex.slice(0, 2 * (JBX_OPT.size + JBX_NAME_BYTES))), GBA, JBX_OPT.size + JBX_NAME_BYTES)).toMatch(/^(00)+$/);
    // every RAM address the code uses is its own block or the core's state
    for (const m of t.templates.jbx_code!.hex.matchAll(/\{u32\(dsram\+0x([0-9a-fA-F]+)\)\}/g)) {
      const a = DS_LAYOUT.ram.start + parseInt(m[1]!, 16);
      expect((a >= RAM && a < RAM + JBX_RAM.size) || a === CORE_STATE, H(a)).toBe(true);
    }
  });

  it('layout.json: slot 0x087BC600 (0x800), RAM 0x0203F770 (0x20), hook bit 12 (no other module has it), the sites without a trampoline; the saved kill bits', () => {
    const m = DS_LAYOUT.modules.jbx!;
    expect(m).toMatchObject({ owner: 'mod', hook: HOOK, sites: ['jbxRoomLoad', 'jbxCalcRecord', 'jbxGrandCross', 'jbxNameStr'], trampolines: [], owned: [], testOnly: false, vendor: null });
    expect(m.rom).toEqual([{ start: SLOT, endExclusive: SLOT + SLOT_SIZE }]);
    expect(m.ram.map((x) => [x.start, x.endExclusive])).toEqual([[RAM, RAM + JBX_RAM.size]]);
    expect(Object.values(DS_LAYOUT.modules).filter((x) => x.hook === HOOK).map((x) => x.id)).toEqual(['jbx']);
    expect(DS_LAYOUT.sites.jbxRoomLoad).toMatchObject({ start: JBX_SITE, endExclusive: JBX_SITE + 8, trampoline: null });
    expect(DS_LAYOUT.sites.jbxCalcRecord).toMatchObject({ start: JBX_STAT_SITES.calcRecord, endExclusive: JBX_STAT_SITES.calcRecord + 8, trampoline: null });
    expect(DS_LAYOUT.sites.jbxGrandCross).toMatchObject({ start: JBX_STAT_SITES.grandCross, endExclusive: JBX_STAT_SITES.grandCross + 8, trampoline: null });
    expect(DS_LAYOUT.sites.jbxNameStr).toMatchObject({ start: JBX_STAT_SITES.nameStr, endExclusive: JBX_STAT_SITES.nameStr + 4, trampoline: null });
    expect(DS_LAYOUT.version).toBe(1);
    expect(DS_LAYOUT.hookCount).toBe(16);
    // the saved kill bits: the documented claim equals the offsets the engine writes into the option block
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/engines/diamond/layout.json'), 'utf8'));
    const c = raw.savedRam.jbxKills;
    expect(c.owner).toBe('jbx');
    const claimed = [...Array.from({ length: c.count }, (_, j) => parseInt(c.base, 16) + c.stride * j), ...c.extra.map((x: string) => parseInt(x, 16))];
    expect(claimed).toEqual(JBX_KILL_OFFSETS.map((o) => 0x02000000 + o));
  });

  it('the kill-bit storage: 43 distinct bytes (344 bits >= 343 rooms) of the explored-map visited bits, never the QoL Doppelganger\'s row', () => {
    expect(JBX_KILL_OFFSETS).toHaveLength(43);
    expect(JBX_KILL_OFFSETS.slice(0, 39)).toEqual(Array.from({ length: 39 }, (_, j) => 0x1f7 + 8 * j));
    expect(JBX_KILL_OFFSETS.slice(39)).toEqual([0x315, 0x316, 0x31d, 0x31e]);
    expect(JBX_KILL_OFFSETS.map((o) => H(0x02000000 + o))).toEqual([
      ...Array.from({ length: 39 }, (_, j) => H(0x020001f7 + 8 * j)),
      '0x02000315', '0x02000316', '0x0200031D', '0x0200031E',
    ]);
    expect(new Set(JBX_KILL_OFFSETS).size).toBe(43);
    expect(JBX_KILL_OFFSETS.length * 8).toBeGreaterThanOrEqual(JBX_ROOM_COUNTS.reduce((a, b) => a + b, 0));
    for (const o of JBX_KILL_OFFSETS) {
      const a = 0x02000000 + o;
      expect(a >= 0x020001f4 && a < 0x02000334, H(a)).toBe(true); // A-words of x 32..63 (the saved map block)
      expect((a - 0x020001f4) & 7, H(a)).toBeLessThan(4); // a visited (A) bit, never an explored (B) bit (map %)
      expect(a >= 0x0200032d && a < 0x02000334, H(a)).toBe(false); // the QoL Doppelganger
    }
  });

  it('the asm constants equal the TS ones', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src-asm/diamond/jbx/jbx.asm'), 'utf8');
    const equ = (name: string) => Number(new RegExp(`^${name}\\s+equ\\s+(0x[0-9A-Fa-f]+|\\d+)`, 'm').exec(src)![1]);
    const label = (name: string) => Number(new RegExp(`^\\.definelabel ${name},\\s+(0x[0-9A-Fa-f]+)`, 'm').exec(src)![1]);
    const opt: [string, number][] = [['JBO_MODE', JBX_OPT.mode], ['JBO_FLAGS', JBX_OPT.flags], ['JBO_COUNT', JBX_OPT.count], ['JBO_ROOMS', JBX_OPT.rooms], ['JBO_ALLOWED', JBX_OPT.allowed], ['JBO_KILLOFS', JBX_OPT.killOffsets], ['JBO_SIZE', JBX_OPT.size], ['JBF_AREA', JBX_FLAG.area],
      ['JBO_RECORD', JBX_OPT.record], ['JBF_OWNSTATS', JBX_FLAG.ownStats], ['JB_NAME_BYTES', JBX_NAME_BYTES], ['JB_NAME_STRING', JBX_NAME_STRING], ['REC_HP', JBX_REC.hp], ['REC_ATK', JBX_REC.atk], ['REC_DEF', JBX_REC.def]];
    const ram: [string, number][] = [['JBR_LIVE', JBX_RAM.live], ['JBR_GCSNAP', JBX_RAM.gcSnap], ['JBR_STATUS', JBX_RAM.status], ['JBR_ROOM', JBX_RAM.room], ['JBR_LOADS', JBX_RAM.loads], ['JBR_SPAWNERS', JBX_RAM.spawners], ['JBR_JULIUS', JBX_RAM.julius], ['JBR_FAILED', JBX_RAM.failed], ['JBR_KILLS', JBX_RAM.kills], ['JBR_REMOVED', JBX_RAM.removed], ['JBR_HOLDS', JBX_RAM.holds], ['JBR_FRAME', JBX_RAM.frame], ['JBR_ENTITY', JBX_RAM.entity], ['JBR_KILLROOM', JBX_RAM.killRoom], ['JBR_SIZE', JBX_RAM.size]];
    for (const [k, v] of [...opt, ...ram]) expect(equ(k), k).toBe(v);
    const status = ['NONE', 'OFF', 'NOTLISTED', 'NOTALLOWED', 'KILLED', 'NOSLOT', 'SPAWNER', 'JULIUS', 'FAILED', 'LETHAL', 'REMOVING', 'REMOVED'];
    expect(status).toHaveLength(JBX_STATUS.length);
    status.forEach((s, i) => expect(equ(`JBS_${s}`), s).toBe(i));
    expect(equ('JB_SAMPLE_UPDATES')).toBe(JBX_TIMING.sampleUpdates);
    expect(equ('JB_SPAWN_UPDATES')).toBe(JBX_TIMING.spawnUpdates);
    expect(equ('JB_DIE_FRAMES')).toBe(JBX_TIMING.dieFrames);
    expect(equ('JB_DIE_SOUND')).toBe(JBX_TIMING.dieSound);
    expect(equ('JB_UNSAFE')).toBe(JBX_TIMING.unsafeStates.reduce((a, s) => a | (1 << s), 0));
    expect(equ('JB_PALETTE')).toBe(JBX_PALETTE);
    expect(equ('JB_JULIUS_ID')).toBe(JULIUS.id);
    expect(equ('JB_KILL_BYTES')).toBe(JBX_KILL_OFFSETS.length);
    expect(JBX_OPT.allowed + 44).toBeLessThanOrEqual(JBX_OPT.killOffsets);
    expect(JBX_OPT.killOffsets + 2 * JBX_KILL_OFFSETS.length).toBeLessThanOrEqual(JBX_OPT.size);
    expect(label('JB_JuliusCreate')).toBe(JULIUS.create);
    expect(label('JB_JuliusUpdate')).toBe(JULIUS.update);
    expect(label('JB_HurtTail')).toBe(JBX_HURT_TAIL.start | 1);
    expect(label('JB_LoadRoomTail')).toBe((JBX_SITE + 8) | 1);
    expect(label('JB_Bestiary')).toBe(0x020133a0 + (JULIUS.id >> 3)); // the bestiary's killed bits, one per enemy id
    expect(1 << (JULIUS.id & 7)).toBe(equ('JB_BESTIARY_BIT'));
    // his own stats: the record in the option block, the tails of the two sites, the message box
    expect(JBX_OPT.record + ENEMY_RECORD).toBe(JBX_OPT.size);
    expect([JBX_OPT.record & 3, JBX_OPT.size & 3]).toEqual([0, 0]); // the record's distance from the table is in words
    expect(label('JB_EnemyTable')).toBe(ENEMY_TABLE);
    expect(label('JB_CalcRecordTail')).toBe(V.calcRecordTail | 1);
    expect(label('JB_GrandCrossTail')).toBe(V.grandCrossTail | 1);
    expect(label('JB_MessageReset')).toBe(V.messageReset | 1);
    expect([equ('JB_MSG_FLAGS'), equ('JB_MSG_STRING'), equ('JB_MSG_KIND'), equ('JB_MSG_BUSY')]).toEqual([GFLAGS - 0x02000000, MSG_STRING - 0x02000000, MSG_KIND - 0x02000000, 0x03000200]);
    expect([equ('ENT_JATK'), equ('ENT_DEF'), equ('ENT_NAMED')]).toEqual([0x1c, 0x3d, 0x3e]);
  });

  it("the emulator harness's copies (tools/emu/scripts/jbx-lib.mjs) are the module's: RAM block, statuses, kill bits, option block, rooms, areas, bosses", async () => {
    const lib = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/jbx-lib.mjs')).href)) as Any;
    expect(lib.JBX_RAM).toEqual({ base: RAM, size: JBX_RAM.size });
    expect(lib.JBX_STATUS).toEqual([...JBX_STATUS]);
    expect(lib.JBX_KILL_OFFSETS).toEqual([...JBX_KILL_OFFSETS]);
    // decodeJbxRam reads every field of the block (all of JBX_RAM but its size) at the module's offsets
    const b = Buffer.from(Array.from({ length: JBX_RAM.size }, (_, i) => i + 1));
    const width: Partial<Record<keyof typeof JBX_RAM, number>> = { live: 1, gcSnap: 1, status: 1, frame: 4, entity: 4 };
    const fields = (Object.keys(JBX_RAM) as (keyof typeof JBX_RAM)[]).filter((k) => k !== 'size');
    const want = Object.fromEntries(fields.map((k) => [k, (width[k] ?? 2) === 1 ? b[JBX_RAM[k]] : (width[k] ?? 2) === 2 ? b.readUInt16LE(JBX_RAM[k]) : b.readUInt32LE(JBX_RAM[k])]));
    const { statusText, ...decoded } = lib.decodeJbxRam(b);
    expect(decoded).toEqual(want);
    expect(statusText).toBe(JBX_STATUS[b[JBX_RAM.status]!] ?? String(b[JBX_RAM.status]));
    // the option block's fields readJbxRom reads, the rooms and areas it builds, the boss ids of its boss rooms
    expect(lib.JBX_OPT).toEqual({ mode: JBX_OPT.mode, flags: JBX_OPT.flags, count: JBX_OPT.count, rooms: JBX_OPT.rooms, allowed: JBX_OPT.allowed, record: JBX_OPT.record });
    expect([lib.JBX_FLAG, lib.JBX_REC, lib.JBX_NAME_STRING, lib.ENEMY_TABLE, lib.ENEMY_RECORD]).toEqual([{ ...JBX_FLAG }, { ...JBX_REC }, JBX_NAME_STRING, ENEMY_TABLE, ENEMY_RECORD]);
    expect(lib.G.msgString).toBe(MSG_STRING);
    expect(lib.ROOM_COUNTS).toEqual([...JBX_ROOM_COUNTS]);
    expect(lib.CEMETERY).toEqual([...JBX_CEMETERY.rooms]);
    expect(lib.AREA_NAMES).toEqual(JBX_AREAS.map((a) => a.name));
    expect([...lib.BOSS_IDS]).toEqual(DS_BOSSES.map((x) => x.enemyId));
  });

  it('registry: code 30, not a list item, title JB-X, experimental, fusecv credited, the mode with its frozen choices (default every room)', () => {
    const m = dsMod('jbx')!;
    expect(m).toMatchObject({ code: 30, listItem: null, listText: null, title: 'JB-X', group: 'enemies', experimental: true, modules: ['jbx'], design: '3.16' });
    expect(m.gymTargets.length).toBeGreaterThan(0);
    expect(m.credits).toHaveLength(1);
    expect(m.credits[0]!.who).toBe('fusecv');
    expect(m.credits[0]!.module).toBeUndefined(); // our own code: not licence-relevant
    expect(m.description).toMatch(/fusecv's JB-X patch/);
    expect(m.description).toMatch(/boss or warp rooms/);
    expect(m.description).toMatch(/no QoL gear reset/);
    // his own stats (2026-11-10): the page says that his roll is not the Garden fight's
    expect(m.description).toMatch(/gets a roll of his own per seed/);
    expect(m.description).toMatch(/stays unseen until that fight/);
    expect(m.description).toMatch(/Enemy Data entry empty/);
    expect(m.params.map((p) => p.id)).toEqual(['mode']);
    const p = m.params[0]!;
    expect(p.kind).toBe('choice');
    if (p.kind !== 'choice') return;
    expect(p.default).toBe('everyRoom');
    expect(p.choices.map((c) => [c.value, c.label])).toEqual([['everyRoom', 'Every room'], ['roomPerArea', 'One room per area'], ['oneArea', 'One area']]);
    expect(p.choices.map((c) => c.value)).toEqual([...JBX_MODES]);
    expect(normalizeDiamondSettings(jbxOn()).mods.jbx).toEqual({ enabled: true, params: { mode: 'everyRoom' } });
    expect(normalizeDiamondSettings(jbxOn('oneArea')).mods.jbx.params.mode).toBe('oneArea');
    expect(normalizeDiamondSettings({ enabled: true }).mods.jbx.enabled).toBe(false);
    expect(DS_MOD_IMPLS.find((x) => x.id === 'jbx')!.implemented).toBe(true);
  });

  it('the link record: code 30, length 2 (on, the mode index), round trip in every mode; off writes no record', () => {
    JBX_MODES.forEach((mode, i) => {
      const bytes = [...diamondLinkBytes(jbxOn(mode)).dso!];
      const at = bytes.findIndex((b, j) => b === 30 && bytes[j + 1] === 2 && bytes[j + 2] === 1);
      expect(at, mode).toBeGreaterThanOrEqual(0);
      expect(bytes.slice(at, at + 4)).toEqual([30, 2, 1, i]);
      const enc = encodeDiamondLink(jbxOn(mode));
      const back = decodeDiamondLink({ ds: '1', dso: enc.dso, dsdbg: enc.dsdbg });
      expect(back.warnings).toEqual([]);
      expect(normalizeDiamondSettings(back.settings).mods.jbx).toEqual({ enabled: true, params: { mode } });
    });
    const off = [...diamondLinkBytes(setDiamondModEnabled({ enabled: true }, 'legionCorpses', true)).dso!];
    expect(off.some((b, j) => b === 30 && off[j + 1] === 2)).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------ the written code
describe('JB-X: the written code on a small Thumb model', () => {
  let every: Uint8Array;
  let oneArea: Uint8Array;
  let area: number[];
  beforeAll(() => {
    every = build('everyRoom').rom;
    oneArea = build('oneArea', 11).rom;
    area = allowedOf(oneArea);
  });
  const K = flat('0:2');

  it('a room load in an allowed room: one spawner in room slots 0x1B-0x48 with the camera bit, var A / B 0, id 0x6E; the way back into the game', () => {
    const { m } = world(every, K);
    load(m);
    expect(callsTo(m, V.getEntitySlot).map((c) => c.r.slice(0, 3))).toEqual([[0x1b, 0x48, sym('jbx_spawner') | 1]]);
    expect(m.rd32(ENT)).toBe(sym('jbx_spawner') | 1);
    expect(m.rd8(ENT + 0x59) & 2).toBe(2);
    expect([m.rd16(ENT + 0x30), m.rd16(ENT + 0x32), m.rd32(ENT + 4), m.rd32(ENT + 8), m.rd8(ENT + 0x36)]).toEqual([0, 0, 0, 0, 0x6e]);
    expect([ramU8(m, JBX_RAM.status), ramU16(m, JBX_RAM.room), ramU16(m, JBX_RAM.loads), ramU16(m, JBX_RAM.spawners)]).toEqual([JBX_STATUS.indexOf('spawner'), K, 1, 1]);
  });

  it('no spawner: a room outside the list, a room not allowed, a killed room, no free slot, the kill switch or hook bit 12 set', () => {
    const cases: [string, (w: World) => void, string][] = [
      ['not listed', (w) => w.m.wr32(CUR_ROOM, 0x08523600), 'not listed'],
      ['boss room', (w) => w.m.wr32(CUR_ROOM, synHeader(flat('0:10'))), 'not allowed'],
      ['warp room', (w) => w.m.wr32(CUR_ROOM, synHeader(flat('0:1'))), 'not allowed'],
      ['killed', (w) => w.m.wr8(killByte(K), 1 << (K & 7)), 'killed before'],
      ['no slot', (w) => (w.opts.slot = false), 'no slot'],
      ['kill switch', (w) => w.m.wr8(CORE_STATE + 0x06, 1), 'off'],
      ['hook off', (w) => w.m.wr16(CORE_STATE + 0x24, 1 << HOOK), 'off'],
    ];
    for (const [name, prep, status] of cases) {
      const w = world(every, K);
      prep(w);
      load(w.m);
      expect(callsTo(w.m, V.getEntitySlot).length, name).toBe(name === 'no slot' ? 1 : 0);
      expect(JBX_STATUS[ramU8(w.m, JBX_RAM.status)], name).toBe(status);
    }
    // other hook-off bits (the gym's B writes 0xFFFE, which includes bit 12) and a cutscene room do not stop it
    const other = world(every, flat('0:0'));
    other.m.wr16(CORE_STATE + 0x24, 0xffff & ~(1 << HOOK));
    load(other.m);
    expect(JBX_STATUS[ramU8(other.m, JBX_RAM.status)]).toBe('spawner');
    const gymB = world(every, K);
    gymB.m.wr16(CORE_STATE + 0x24, 0xfffe);
    load(gymB.m);
    expect(JBX_STATUS[ramU8(gymB.m, JBX_RAM.status)]).toBe('off');
  });

  it('before the core has run (power-on): the module\'s block is cleared, nothing counts as switched off', () => {
    const { m } = world(every, K);
    m.wr32(CORE_STATE, 0);
    m.wr8(CORE_STATE + 0x06, 1); // garbage, not a kill switch yet
    for (let i = 0; i < JBX_RAM.size; i++) m.wr8(RAM + i, 0xa5);
    m.wr32(GFLAGS, 0x1000);
    load(m);
    expect(JBX_STATUS[ramU8(m, JBX_RAM.status)]).toBe('spawner');
    expect([ramU8(m, JBX_RAM.live), ramU16(m, JBX_RAM.loads), ramU16(m, JBX_RAM.spawners), m.rd32(RAM + JBX_RAM.entity)]).toEqual([0, 1, 1, 0]);
    expect(m.rd32(GFLAGS)).toBe(0x1000); // no stale "live" Julius cleared the bit
  });

  it("the previous room's Julius: his Grand Cross bit cleared at the next load when it was clear before his create, kept otherwise", () => {
    for (const snap of [0, 1]) {
      const { m } = world(every, K);
      m.wr8(RAM + JBX_RAM.live, 1);
      m.wr8(RAM + JBX_RAM.gcSnap, snap);
      m.wr32(RAM + JBX_RAM.entity, ENT);
      m.wr32(GFLAGS, 0x1000 | 0x400);
      load(m);
      expect(m.rd32(GFLAGS), String(snap)).toBe(snap ? 0x1400 : 0x400);
      expect([ramU8(m, JBX_RAM.live), m.rd32(RAM + JBX_RAM.entity)]).toEqual([0, 0]);
    }
    const { m } = world(every, K); // no Julius stood: the bit is not his
    m.wr32(GFLAGS, 0x1000);
    load(m);
    expect(m.rd32(GFLAGS)).toBe(0x1000);
  });

  it("the spawner: Soma's position at its 30th update, Julius at its 150th; the timers wait while an event runs or the module is switched off", () => {
    const { m } = world(every, K);
    load(m);
    for (let i = 1; i < JBX_TIMING.sampleUpdates; i++) update(m);
    expect([m.rd8(ENT + 0x0a), m.rd8(ENT + 0x0b), m.rd32(ENT + 0x40)]).toEqual([0, JBX_TIMING.sampleUpdates - 1, 0]);
    // an event (GlobalFlags & 0x201) and the hook-off bit hold the timer
    for (const gf of [0x200, 0x001]) {
      m.wr32(GFLAGS, gf);
      update(m);
      expect(m.rd8(ENT + 0x0b)).toBe(JBX_TIMING.sampleUpdates - 1);
    }
    m.wr32(GFLAGS, 0);
    m.wr16(CORE_STATE + 0x24, 1 << HOOK);
    update(m);
    expect(m.rd8(ENT + 0x0b)).toBe(JBX_TIMING.sampleUpdates - 1);
    m.wr16(CORE_STATE + 0x24, 0);
    update(m);
    expect([m.rd8(ENT + 0x0a), m.rd8(ENT + 0x0b), m.rd32(ENT + 0x40), m.rd32(ENT + 0x44)]).toEqual([1, 0, 0x00238000, 0x00720000]);
    for (let i = 1; i < JBX_TIMING.spawnUpdates; i++) update(m);
    expect(m.rd32(ENT)).toBe(sym('jbx_spawner') | 1);
    expect(callsTo(m, V.juliusCreate)).toHaveLength(0);
    update(m);
    expect(callsTo(m, V.juliusCreate).map((c) => c.r[0])).toEqual([ENT]);
    expect(m.rd32(ENT)).toBe(JULIUS.update);
    expect(m.rd32(ENT + 0x80)).toBe(sym('jbx_on_damaged') | 1); // ours, not the game's 0x080D1A45
    expect([ramU8(m, JBX_RAM.live), m.rd32(RAM + JBX_RAM.entity), ramU16(m, JBX_RAM.julius), JBX_STATUS[ramU8(m, JBX_RAM.status)]]).toEqual([1, ENT, 1, 'Julius']);
  });

  it('the palette check: four room palettes taken by others hold the spawner (checked every frame); his own or a free slot lets him come', () => {
    const { m } = world(every, K);
    load(m);
    for (let i = 0; i < 4; i++) m.wr32(PALETTES + 4 * i, 0x08200000 + 0x100 * i);
    for (let i = 0; i < JBX_TIMING.sampleUpdates + JBX_TIMING.spawnUpdates + 5; i++) update(m);
    expect(m.rd32(ENT)).toBe(sym('jbx_spawner') | 1);
    expect(ramU16(m, JBX_RAM.holds)).toBe(6);
    m.wr32(PALETTES + 8, JBX_PALETTE);
    update(m);
    expect(m.rd32(ENT)).toBe(JULIUS.update);
    const free = world(every, K).m;
    load(free);
    for (let i = 0; i < 3; i++) free.wr32(PALETTES + 4 * i, 0x08200000 + 0x100 * i);
    for (let i = 0; i < JBX_TIMING.sampleUpdates + JBX_TIMING.spawnUpdates; i++) update(free);
    expect(free.rd32(ENT)).toBe(JULIUS.update);
  });

  it("the create's side effects undone (fight bit, current boss, 0x0200A074 bit 1) to what they were before him, also when it fails; the Grand Cross snapshot", () => {
    for (const fails of [false, true]) {
      for (const before of [{ gf: 0x0000, boss: 0, pause: 0x00 }, { gf: 0x1002, boss: 0x02001500, pause: 0x03 }]) {
        const w = world(every, K);
        w.opts.createFails = fails;
        w.m.wr32(GFLAGS, before.gf);
        w.m.wr32(CURBOSS, before.boss);
        w.m.wr8(PAUSE, before.pause);
        load(w.m);
        for (let i = 0; i < JBX_TIMING.sampleUpdates + JBX_TIMING.spawnUpdates; i++) update(w.m);
        const label = `${fails ? 'failed' : 'made'} ${H(before.gf)}`;
        expect(w.m.rd32(GFLAGS), label).toBe(before.gf);
        expect(w.m.rd32(CURBOSS), label).toBe(before.boss);
        expect(w.m.rd8(PAUSE), label).toBe(before.pause);
        expect(ramU8(w.m, JBX_RAM.gcSnap), label).toBe(before.gf & 0x1000 ? 1 : 0);
        expect(JBX_STATUS[ramU8(w.m, JBX_RAM.status)], label).toBe(fails ? 'create failed' : 'Julius');
        expect(ramU8(w.m, JBX_RAM.live), label).toBe(fails ? 0 : 1);
        expect(ramU16(w.m, JBX_RAM.failed), label).toBe(fails ? 1 : 0);
        if (fails) expect(w.m.rd32(ENT)).toBe(0);
      }
    }
  });

  it("a hit he survives: DamageEnemy's steps (s16 base and damage), the white flash, the damage number, then the game's hurt branch with its frame", () => {
    const w = world(every, K);
    spawnJulius(w.m);
    w.m.wr32(GFLAGS, 0);
    hit(w.m, 2);
    const c = w.m.calls.map((x) => x.fn);
    expect(c).toEqual([V.damageFormula, V.calcDamage, V.damageNumber, V.hurtTail]);
    expect(callsTo(w.m, V.damageFormula)[0]!.r[0]).toBe(7); // the hit record's attack kind
    expect(callsTo(w.m, V.calcDamage)[0]!.r).toEqual([ENT, 0x020004e4, 0x03001000, 0x32]); // base sign-extended
    expect(callsTo(w.m, V.damageNumber)[0]!.r.slice(0, 3)).toEqual([ENT, 40, 0]);
    expect(w.m.rd16(ENT + 0x34)).toBe(6000 - 40);
    expect(w.m.rd8(ENT + 0x2d)).toBe(8);
    expect(w.m.rd32(ENT)).toBe(JULIUS.update);
    expect(ramU16(w.m, JBX_RAM.kills)).toBe(0);
  });

  it('the lethal hit: HP 1, Grand Cross counted as cast, removal pending, the kill saved (only its bit), the bestiary bit; no DamageEnemy end, no drops', () => {
    const w = world(every, K);
    spawnJulius(w.m);
    w.m.wr16(ENT + 0x34, 30);
    w.m.wr8(killByte(K), 0x5a & ~(1 << (K & 7))); // the game's own bits there stay
    w.m.wr8(BESTIARY, 0x01);
    hit(w.m);
    expect(w.m.calls.map((x) => x.fn)).toEqual([V.damageFormula, V.calcDamage, V.damageNumber]);
    expect(w.m.rd16(ENT + 0x34)).toBe(1);
    expect(w.m.rd8(ENT + 0x14) & 8).toBe(8);
    expect(w.m.rd32(ENT)).toBe(sym('jbx_pending') | 1);
    expect(w.m.rd8(killByte(K))).toBe((0x5a & ~(1 << (K & 7))) | (1 << (K & 7)));
    expect(w.m.rd8(BESTIARY)).toBe(0x41);
    expect([ramU16(w.m, JBX_RAM.kills), ramU16(w.m, JBX_RAM.killRoom), JBX_STATUS[ramU8(w.m, JBX_RAM.status)]]).toEqual([1, K, 'lethal hit']);
    // a hit while the removal waits does nothing
    hit(w.m);
    expect(w.m.calls.map((x) => x.fn)).toEqual([]);
    // the kill counts: the next load of the room places no spawner
    load(w.m);
    expect(JBX_STATUS[ramU8(w.m, JBX_RAM.status)]).toBe('killed before');
    // every other kill byte is untouched
    for (const o of JBX_KILL_OFFSETS) if (0x02000000 + o !== killByte(K)) expect(w.m.rd8(0x02000000 + o)).toBe(0);
  });

  it('one area: a kill marks every room of the area (and only those), so he never comes back into it', () => {
    expect(area.length).toBeGreaterThan(5);
    const k = area[Math.floor(area.length / 2)]!;
    const w = world(oneArea, k);
    spawnJulius(w.m);
    w.m.wr16(ENT + 0x34, 1);
    hit(w.m);
    const set: number[] = [];
    for (let j = 0; j < 344; j++) if (w.m.rd8(killByte(j)) & (1 << (j & 7))) set.push(j);
    expect(set).toEqual(area);
    for (const other of [area[0]!, area[area.length - 1]!]) {
      w.m.wr32(CUR_ROOM, rd32(oneArea, rd32(oneArea, SLOT + JBX_OPT.rooms) + 4 * other));
      load(w.m);
      expect(JBX_STATUS[ramU8(w.m, JBX_RAM.status)]).toBe('killed before');
    }
    // a room outside the area: not allowed (never killed)
    const outside = [...Array(343).keys()].find((x) => !area.includes(x))!;
    w.m.wr32(CUR_ROOM, rd32(oneArea, rd32(oneArea, SLOT + JBX_OPT.rooms) + 4 * outside));
    load(w.m);
    expect(JBX_STATUS[ramU8(w.m, JBX_RAM.status)]).toBe('not allowed');
  });

  it("the removal: his own update while his state is unsafe (Grand Cross, scripted moves), then the hit block, the death effect, his death cry; the Grand Cross bit", () => {
    for (const snap of [0, 1]) {
      const w = world(every, K);
      w.m.wr32(GFLAGS, snap ? 0x1000 : 0);
      spawnJulius(w.m);
      w.m.wr32(GFLAGS, 0x1000 | 0x20); // he cast Grand Cross meanwhile (or it was set before him)
      w.m.wr16(ENT + 0x34, 5);
      w.m.wr8(ENT + 0x0a, 8); // state 8: Grand Cross
      hit(w.m);
      let left = 3;
      w.opts.updateState = (x) => {
        if (--left === 0) x.wr8(ENT + 0x0a, 2); // his cross ends after three of his updates
      };
      for (let i = 0; i < 2; i++) {
        update(w.m);
        expect(w.m.calls.map((x) => x.fn)).toEqual([V.juliusUpdate]);
        expect(w.m.rd32(ENT)).toBe(sym('jbx_pending') | 1);
      }
      update(w.m); // his update ends the cross; the removal starts in the same update
      expect(w.m.calls.map((x) => x.fn)).toEqual([V.juliusUpdate, V.clearHitBlock, V.playSound]);
      expect(callsTo(w.m, V.playSound)[0]!.r[0]).toBe(JBX_TIMING.dieSound);
      expect(w.m.rd8(ENT + 0x0d)).toBe(JBX_TIMING.dieFrames);
      expect(w.m.rd32(ENT)).toBe(sym('jbx_dying') | 1);
      expect(JBX_STATUS[ramU8(w.m, JBX_RAM.status)]).toBe('removing');
      for (let i = 1; i < JBX_TIMING.dieFrames; i++) {
        update(w.m);
        expect(callsTo(w.m, V.deathFlames)[0]!.r).toEqual([ENT, 15, 0x00200000, 0x00300000]);
      }
      expect(ramU8(w.m, JBX_RAM.live)).toBe(1);
      expect(w.m.rd32(GFLAGS)).toBe(0x1020);
      update(w.m); // the effect's last frame: +0x59 bit 3, UpdateEntities deletes him
      expect(w.m.rd8(ENT + 0x59) & 8).toBe(8);
      expect([ramU8(w.m, JBX_RAM.live), w.m.rd32(RAM + JBX_RAM.entity), ramU16(w.m, JBX_RAM.removed), JBX_STATUS[ramU8(w.m, JBX_RAM.status)]]).toEqual([0, 0, 1, 'removed']);
      expect(w.m.rd32(GFLAGS), String(snap)).toBe(snap ? 0x1020 : 0x0020);
    }
  });

  it('every state that allows the removal is below 16 and not 1, 8, 9, 12 or 13', () => {
    for (let s = 0; s < 0x100; s += s < 20 ? 1 : 37) {
      const w = world(every, K);
      spawnJulius(w.m);
      w.m.wr16(ENT + 0x34, 1);
      hit(w.m);
      w.m.wr8(ENT + 0x0a, s);
      update(w.m);
      const removed = w.m.rd32(ENT) === (sym('jbx_dying') | 1);
      expect(removed, `state ${s}`).toBe(s < 16 && !JBX_TIMING.unsafeStates.includes(s));
    }
  });
});

// ------------------------------------------------------------------------------------------------ synthetic ROM
describe('JB-X: engine on a synthetic ROM', () => {
  it('the room tags and the rolled modes\' rooms from the entity lists and the transition list (the documented lists)', () => {
    const { list, rooms } = readJbxRooms(synthetic());
    expect(list).toBe(SYN.list);
    expect(rooms).toHaveLength(343);
    const names = (f: (r: (typeof rooms)[number]) => boolean) => rooms.filter(f).map((r) => `${r.sector}:${r.room}`);
    expect(names((r) => r.boss)).toEqual(KNOWN.boss); // 0:2's common-enemy Creaking Skull (var A 0) is no boss
    expect(names((r) => r.warp)).toEqual(KNOWN.warp);
    expect(names((r) => r.event)).toEqual(KNOWN.event);
    expect(names((r) => r.transition)).toEqual(KNOWN.transition);
    expect(names((r) => r.save)).toEqual(KNOWN.save);
    expect(names((r) => r.area === 12)).toEqual(JBX_CEMETERY.rooms.map((r) => `7:${r}`));
    expect(jbxEveryRoom(rooms)).toHaveLength(343 - 20);
    expect(jbxEligible(rooms).map((e) => e.length)).toEqual(ELIGIBLE_COUNTS);
  });

  it('every mode: only jbx, the core, the header and the credits write; the stub, the option block, the spoiler line', () => {
    for (const mode of JBX_MODES) {
      const rom = synthetic();
      const r = build(mode, 7, rom);
      for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED), `${mode} ${H(a)}`).toBe(true);
      expect([...new Set(r.writes.map((w) => w.owner))].sort(), mode).toEqual(['core', 'credits', 'header', 'jbx']);
      expect(hexAt(r.rom, JBX_SITE, 4), mode).toBe('00480047');
      expect(rd32(r.rom, JBX_SITE + 4), mode).toBe(sym('jbx_load') | 1);
      const o = optsOf(r.rom);
      expect([o[JBX_OPT.mode], o[JBX_OPT.flags]], mode).toEqual([JBX_MODES.indexOf(mode), mode === 'oneArea' ? JBX_FLAG.area : 0]);
      expect(o[JBX_OPT.count]! | (o[JBX_OPT.count + 1]! << 8)).toBe(343);
      expect(rd32(r.rom, SLOT + JBX_OPT.rooms)).toBe(SYN.list);
      expect(JBX_KILL_OFFSETS.map((_, j) => o[JBX_OPT.killOffsets + 2 * j]! | (o[JBX_OPT.killOffsets + 2 * j + 1]! << 8))).toEqual([...JBX_KILL_OFFSETS]);
      expect(r.spoiler.filter((l) => l.startsWith('  JB-X ('))).toHaveLength(1);
      expect(r.credits).toEqual(["fusecv: the JB-X idea and the original JB-X patch (aos_jb-x.ips) this follows (our own code)"]);
      // no frame hook: the hook table stays empty
      const table = coreSym('ds_hook_table');
      expect(r.rom.subarray(table - GBA, table - GBA + 64).every((b) => b === 0)).toBe(true);
    }
  });

  it('every room: all rooms but the boss and warp rooms (cutscene, save and transition rooms included); nothing rolled', () => {
    const r = build('everyRoom');
    const want = [...Array(343).keys()].filter((k) => ![...KNOWN.boss, ...KNOWN.warp].map(flat).includes(k));
    expect(allowedOf(r.rom)).toEqual(want);
    expect(r.spoiler).toContain('  JB-X (every room): Julius comes into 323 of the 343 rooms (boss and warp rooms left out); nothing is rolled; a kill keeps him out of that room for the rest of the seed');
  });

  it('one room per area: stream jbx/room/<area> picks one eligible room per area; one area: stream jbx/area picks the area', () => {
    const { rooms } = readJbxRooms(synthetic());
    const el = jbxEligible(rooms);
    for (const seed of [1, 7, 424242]) {
      const per = JBX_AREAS.map((a, i) => dsRng(`jbx/room/${a.key}`, seed).pick(el[i]!));
      const r = build('roomPerArea', seed);
      expect(allowedOf(r.rom), String(seed)).toEqual([...per].sort((x, y) => x - y));
      const line = r.spoiler.find((l) => l.startsWith('  JB-X (one room per area'))!;
      expect(line).toBe(`  JB-X (one room per area, rolled per seed): ${per.map((k, i) => `${JBX_AREAS[i]!.name} ${rooms[k]!.sector}:${rooms[k]!.room}`).join(', ')}; a kill keeps him out of that room for the rest of the seed`);
      const ar = dsRng('jbx/area', seed).pick(JBX_AREAS.map((_, i) => i));
      const o = build('oneArea', seed);
      expect(allowedOf(o.rom), String(seed)).toEqual(el[ar]);
      expect(o.spoiler.find((l) => l.startsWith('  JB-X (one area'))).toBe(
        `  JB-X (one area, rolled per seed): ${JBX_AREAS[ar]!.name}, ${el[ar]!.length} rooms (${el[ar]!.map((k) => `${rooms[k]!.sector}:${rooms[k]!.room}`).join(', ')}); a kill keeps him out of the area for the rest of the seed`,
      );
      // the rolled rooms are never boss, cutscene, warp or transition rooms
      for (const k of [...per, ...el[ar]!]) expect(rooms[k]!.boss || rooms[k]!.event || rooms[k]!.warp || rooms[k]!.transition).toBe(false);
    }
  });

  it('deterministic; other seeds roll other rooms and areas; the rolls never depend on the mode', () => {
    for (const mode of JBX_MODES) expect(Buffer.from(build(mode, 99).rom).equals(Buffer.from(build(mode, 99).rom)), mode).toBe(true);
    const per = new Set([1, 2, 3, 4, 5].map((s) => allowedOf(build('roomPerArea', s).rom).join(',')));
    expect(per.size).toBeGreaterThan(1);
    const areas = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => allowedOf(build('oneArea', s).rom).join(',')));
    expect(areas.size).toBeGreaterThan(1);
    // every room has nothing to roll: another seed writes the same slot
    expect(Buffer.from(build('everyRoom', 1).rom.subarray(SLOT - GBA, SLOT - GBA + SLOT_SIZE)).equals(Buffer.from(build('everyRoom', 2).rom.subarray(SLOT - GBA, SLOT - GBA + SLOT_SIZE)))).toBe(true);
    // the engine asks for exactly the streams room/<area> (13, in area order) and area, in every mode
    const impl = DS_MOD_IMPLS.find((m) => m.id === 'jbx')!;
    for (const mode of JBX_MODES) {
      const calls: string[] = [];
      const rom = synthetic();
      impl.apply({
        params: { mode },
        input: rom,
        rom,
        ctx: { seed: 1, cleanRom: rom },
        rng: (sub?: string) => {
          calls.push(String(sub));
          return dsRng(`jbx/${sub}`, 1);
        },
        writeAt: () => undefined,
        writeTemplate: () => undefined,
        spoiler: () => undefined,
      } as never);
      expect(calls, mode).toEqual([...JBX_AREAS.map((a) => `room/${a.key}`), 'area']);
    }
  });

  it('refuses a changed site (SITE_CHANGED: an IPS such as fusecv\'s JB-X), and a ROM whose Julius or room lists were changed (MOD_PRECHECK)', () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        expect(e).toBeInstanceOf(DiamondError);
        return (e as DiamondError).code;
      }
      return null;
    };
    // the site rewritten by another patch (a stub of its own and code in free space): any byte differs
    const ips = synthetic();
    ips.set([0x00, 0x48, 0x00, 0x47, 0x01, 0x20, 0x70, 0x08], JBX_SITE - GBA);
    for (let i = 0; i < 0xb8; i++) ips[0x70a000 + i] = (i * 37 + 11) & 255;
    expect(code(() => build('everyRoom', 1, ips))).toBe('SITE_CHANGED');
    const one = synthetic();
    one[JBX_SITE - GBA + 7] ^= 1;
    expect(code(() => build('everyRoom', 1, one))).toBe('SITE_CHANGED');
    const changes: [string, (rom: Uint8Array) => void][] = [
      ['create', (rom) => (rom[ENEMY_TABLE + JULIUS.id * ENEMY_RECORD - GBA] ^= 0x10)],
      ['update', (rom) => (rom[ENEMY_TABLE + JULIUS.id * ENEMY_RECORD + 4 - GBA] ^= 0x10)],
      ['on-damaged literal', (rom) => (rom[JULIUS.onDamagedLiteral - GBA] ^= 0x10)],
      ['palette literal', (rom) => (rom[JBX_PALETTE_LITERAL - GBA] ^= 0x10)],
      ['sector lists apart', (rom) => (rom[SYN.sectors + 4 * 5 - GBA] += 4)],
      ['a room twice', (rom) => rom.set(rom.subarray(SYN.list - GBA, SYN.list - GBA + 4), SYN.list + 4 * 100 - GBA)],
      ["no Julius room", (rom) => (rom[SYN.ents + 0x40 * flat('5:6') + 6 - GBA] = 0x21)],
    ];
    for (const [name, change] of changes) {
      const clean = synthetic();
      const rom = synthetic();
      change(rom);
      let err: DiamondError | null = null;
      try {
        diamondLayer.apply(rom, jbxOn(), { seed: 1, cleanRom: clean });
      } catch (e) {
        err = e as DiamondError;
      }
      expect(err?.code, name).toBe('MOD_PRECHECK');
      expect(err?.message, name).toMatch(/^JB-X: /);
    }
    // his on-damaged code: against the clean ROM when it is known, else against its CRC32 (a blank image fails that)
    const tail = synthetic();
    tail[JBX_HURT_TAIL.start + 3 - GBA] = 0x99;
    expect(code(() => diamondLayer.apply(tail, jbxOn(), { seed: 1, cleanRom: synthetic() }))).toBe('MOD_PRECHECK');
    expect(code(() => diamondLayer.apply(synthetic(), jbxOn(), { seed: 1 }))).toBe('MOD_PRECHECK');
    // off: none of it is checked
    expect(code(() => diamondLayer.apply(ips, setDiamondModEnabled({ enabled: true }, 'scimitarCurse', true), { seed: 1, cleanRom: ips }))).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------ his own stats
describe('JB-X: his own stats when Fuse rolled the enemy stats', () => {
  const K = flat('0:2');
  const B = JBX_BASE_STATS;
  const RECORD = SLOT + JBX_OPT.record;
  const roll = (seed: number, elementOnly = false) => jbxStatsRoll(B, elementOnly, dsRng('jbx/stats', seed));
  /** The name a roll's stats stand for, in Fuse's tag order. */
  const nameOf = (r: JbxStats) => {
    const tags: string[] = [];
    const pm = (v: number, b: number, t: string) => v !== b && tags.push((v > b ? '+' : '-') + t);
    pm(r.hp, B.hp, 'Hp');
    pm(r.atk, B.atk, 'At');
    pm(r.def, B.def, 'Df');
    const els = (now: number, was: number) => JBX_ELEMENTS.filter((e) => now & e.bit && !(was & e.bit)).map((e) => `[${e.name}]`).join('');
    if (els(r.weak, B.weak)) tags.push('W-' + els(r.weak, B.weak));
    if (els(r.resist, B.resist)) tags.push('R-' + els(r.resist, B.resist));
    return ['JB-X', tags.join(',')].join(' ').trim();
  };
  let plain: Uint8Array;
  let own: Uint8Array;
  beforeAll(() => {
    plain = build().rom;
    own = buildStats('Random').rom;
  });

  it("the roll: Fuse's rules (three rounds, a harder change at least, 140-200 % up, 50-80 % down, the caps) on the game's Julius; his name carries Fuse's tags", () => {
    expect(B).toEqual({ hp: 6000, atk: 95, def: 80, weak: 0, resist: 0x0fe0 });
    expect(JBX_ELEMENTS.map((e) => e.name)).toEqual(['Slash', 'Flame', 'Water', 'Thunder', 'Dark', 'Holy', 'Poison', 'Curse', 'Stone']);
    expect(JBX_ELEMENTS.map((e) => [e.bit, FUSE_ELEMENT_GLYPHS[e.glyph]])).toEqual(JBX_ELEMENTS.map((e, i) => [1 << i, e.name]));
    expect(JBX_STAT_ROLL).toEqual({ rounds: 3, upMin: 140, upSpan: 61, downMin: 50, downSpan: 31, hpMax: 9999, byteMax: 255 });
    const up = (v: number, max: number) => [Math.min(max, Math.floor(v * 1.4)), Math.min(max, v * 2)] as const;
    const down = (v: number) => [Math.floor(v * 0.5), Math.floor(v * 0.8)] as const;
    const within = (v: number, [lo, hi]: readonly [number, number]) => v >= lo && v <= hi;
    const seen = new Set<string>();
    const names = new Set<string>();
    for (const elementOnly of [false, true]) {
      for (let seed = 0; seed < 3000; seed++) {
        const r = roll(seed, elementOnly);
        const label = `${elementOnly ? 'elements ' : ''}seed ${seed}`;
        if (seed < 50) expect(roll(seed, elementOnly), label).toEqual(r);
        expect(r.hp === B.hp || within(r.hp, up(B.hp, 9999)) || within(r.hp, down(B.hp)), `${label} HP ${r.hp}`).toBe(true);
        expect(r.atk === B.atk || within(r.atk, up(B.atk, 255)) || within(r.atk, down(B.atk)), `${label} ATK ${r.atk}`).toBe(true);
        expect(r.def === B.def || within(r.def, up(B.def, 255)) || within(r.def, down(B.def)), `${label} DEF ${r.def}`).toBe(true);
        if (elementOnly) expect([r.hp, r.atk, r.def], label).toEqual([B.hp, B.atk, B.def]);
        // the game's bits above the nine elements stay; no element is both weak and resisted
        expect([r.weak & ~0x1ff, r.resist & ~0x1ff, r.weak & r.resist], label).toEqual([0, 0x0e00, 0]);
        // at most three changes, one of them makes him harder
        const changes = [r.hp !== B.hp, r.atk !== B.atk, r.def !== B.def, ...JBX_ELEMENTS.map((e) => !!(r.weak & e.bit)), ...JBX_ELEMENTS.map((e) => !!(r.resist & ~B.resist & e.bit))].filter(Boolean).length;
        expect(changes >= 1 && changes <= JBX_STAT_ROLL.rounds, `${label}: ${changes} changes`).toBe(true);
        expect(r.hp > B.hp || r.atk > B.atk || r.def > B.def || (r.resist & ~B.resist & 0x1ff) !== 0, label).toBe(true);
        // the name: "JB-X" and the tags; it fits its room in the slot
        expect(readableText(r.name), label).toBe(nameOf(r));
        expect(r.name.slice(0, 5), label).toEqual([0x4a, 0x42, 0x2d, 0x58, 0x20]);
        expect(r.name.slice(5), label).toEqual(r.tags);
        expect(stringRecord(r.name).length, label).toBeLessThanOrEqual(JBX_NAME_BYTES);
        if (!elementOnly) for (const t of ['+Hp', '-Hp', '+At', '-At', '+Df', '-Df']) if (nameOf(r).includes(t)) seen.add(t);
        names.add(`${elementOnly}${nameOf(r)}`);
      }
    }
    expect([...seen].sort()).toEqual(['+At', '+Df', '+Hp', '-At', '-Df', '-Hp']);
    expect(names.size).toBeGreaterThan(300);
    // a stat at its cap; a defence of 0 is never rolled
    expect(jbxStatsRoll({ ...B, atk: 200, def: 0 }, false, dsRng('jbx/stats', 1)).def).toBe(0);
    for (let seed = 0; seed < 200; seed++) {
      const r = jbxStatsRoll({ ...B, atk: 200, def: 0 }, false, dsRng('jbx/stats', seed));
      expect([r.def, r.atk <= 255, r.hp <= 9999], `seed ${seed}`).toEqual([0, true, true]);
    }
  });

  it('the option block: the flag and his record (HP, attack, defence, weak, resist at the enemy record\'s offsets), nothing without stats', () => {
    const o = { mode: 'oneArea' as JbxMode, list: SYN.list, count: 343, allowed: [1, 2, 3] };
    const none = jbxOptionBlock(o);
    const stats = { hp: 0x1234, atk: 0x56, def: 0x78, weak: 0x019a, resist: 0x0e45 };
    const b = jbxOptionBlock({ ...o, stats });
    expect([none.length, b.length]).toEqual([JBX_OPT.size, JBX_OPT.size]);
    expect([none[JBX_OPT.flags], b[JBX_OPT.flags]]).toEqual([JBX_FLAG.area, JBX_FLAG.area | JBX_FLAG.ownStats]);
    expect(none.subarray(JBX_OPT.record).every((x) => x === 0)).toBe(true);
    const want = new Uint8Array(ENEMY_RECORD);
    want.set([0x34, 0x12], JBX_REC.hp);
    want.set([0x56], JBX_REC.atk);
    want.set([0x78], JBX_REC.def);
    want.set([0x9a, 0x01], JBX_REC.weak);
    want.set([0x45, 0x0e], JBX_REC.resist);
    expect(Buffer.from(b.subarray(JBX_OPT.record)).toString('hex')).toBe(Buffer.from(want).toString('hex'));
    // the rest of the block is the same
    expect(Buffer.from(b.subarray(2, JBX_OPT.record)).equals(Buffer.from(none.subarray(2, JBX_OPT.record)))).toBe(true);
  });

  it("the engine after Fuse's Random / RandomElementOnly: the flag, his record, his name string, the three extra sites, a second spoiler line; the rooms are the same", () => {
    for (const enemystat of ['Random', 'RandomElementOnly'] as const) {
      for (const mode of JBX_MODES) {
        const label = `${enemystat} ${mode}`;
        const rom = synthetic();
        const r = buildStats(enemystat, mode, 7, rom);
        const base = build(mode, 7).rom;
        const want = roll(7, enemystat === 'RandomElementOnly');
        for (const a of diff(rom, r.rom)) expect(inside(a, ALLOWED_STATS), `${label} ${H(a)}`).toBe(true);
        expect([...new Set(r.writes.map((w) => w.owner))].sort(), label).toEqual(['core', 'credits', 'header', 'jbx']);
        expect(optsOf(r.rom)[JBX_OPT.flags], label).toBe((mode === 'oneArea' ? JBX_FLAG.area : 0) | JBX_FLAG.ownStats);
        expect(recordOf(r.rom), label).toEqual(statsOf(want));
        expect(hexAt(r.rom, sym('jbx_name'), JBX_NAME_BYTES), label).toBe(Buffer.from(nameRecord(want.name)).toString('hex'));
        expect([hexAt(r.rom, JBX_STAT_SITES.calcRecord, 4), rd32(r.rom, JBX_STAT_SITES.calcRecord + 4)], label).toEqual(['00480047', sym('jbx_calc_hook') | 1]);
        expect([hexAt(r.rom, JBX_STAT_SITES.grandCross, 4), rd32(r.rom, JBX_STAT_SITES.grandCross + 4)], label).toEqual(['004b1847', sym('jbx_gc_hook') | 1]);
        expect(rd32(r.rom, JBX_STAT_SITES.nameStr), label).toBe(sym('jbx_name'));
        expect(r.spoiler.filter((l) => l.startsWith('  JB-X')), label).toEqual([build(mode, 7).spoiler.find((l) => l.startsWith('  JB-X ('))!, '  ' + jbxStatsSpoiler(want)]);
        // against the build without his stats: the flag, the record, the name and the three sites, nothing else
        const mine = [[SLOT + JBX_OPT.flags, SLOT + JBX_OPT.flags + 1], [RECORD, RECORD + ENEMY_RECORD + JBX_NAME_BYTES], ...ALLOWED_STATS.slice(ALLOWED.length)] as const;
        for (const a of diff(base, r.rom)) expect(inside(a, mine), `${label} ${H(a)}`).toBe(true);
        expect(allowedOf(r.rom), label).toEqual(allowedOf(base));
      }
    }
    // the line names every changed stat and the popup's text
    const line = jbxStatsSpoiler(roll(7));
    expect(line).toContain(`HP ${roll(7).hp}, ATK ${roll(7).atk}, DEF ${roll(7).def}`);
    expect(line).toContain(`his name popup reads "${nameOf(roll(7))}"`);
    expect(line).toContain("a kill of him does not fill Julius's Enemy Data entry");
    // per seed, from the stream jbx/stats alone
    expect(new Set(Array.from({ length: 20 }, (_, s) => JSON.stringify(recordOf(buildStats('Random', 'everyRoom', s + 1).rom)))).size).toBeGreaterThan(10);
    expect(recordOf(buildStats('Random', 'oneArea', 33).rom)).toEqual(statsOf(roll(33)));
  });

  it('nothing of it when Fuse left the enemy stats alone (Vanilla, an option-less Fuse run) or did not run: byte for byte the build without', () => {
    const base = build('everyRoom', 7);
    const rom = synthetic();
    const cases: [string, Parameters<typeof diamondLayer.apply>[2]][] = [
      ['Vanilla', { seed: 7, cleanRom: rom, fuse: { seed: 7, options: { enemystat: 'Vanilla' } } }],
      ['no option', { seed: 7, cleanRom: rom, fuse: { seed: 7, options: {} } }],
      ['no Fuse', { seed: 7, cleanRom: rom }],
    ];
    for (const [label, ctx] of cases) {
      const r = diamondLayer.apply(rom, jbxOn('everyRoom'), ctx);
      expect(Buffer.from(r.rom).equals(Buffer.from(base.rom)), label).toBe(true);
      expect(r.spoiler, label).toEqual(base.spoiler);
      for (const e of Object.values(T().expect)) if (e.site !== '0x0800F71C') expect(hexAt(r.rom, parseInt(e.site, 16), e.len), `${label} ${e.site}`).toBe(e.hex);
      expect(optsOf(r.rom)[JBX_OPT.flags]! & JBX_FLAG.ownStats, label).toBe(0);
    }
    // the stream jbx/stats is asked for after the room rolls, and only then
    const impl = DS_MOD_IMPLS.find((m) => m.id === 'jbx')!;
    const streams = (enemystat?: EnemyStat) => {
      const calls: string[] = [];
      impl.apply({
        params: { mode: 'everyRoom' },
        input: rom,
        rom,
        ctx: { seed: 1, cleanRom: rom, ...(enemystat ? { fuse: { seed: 1, options: { enemystat } } } : {}) },
        rng: (sub?: string) => {
          calls.push(String(sub));
          return dsRng(`jbx/${sub}`, 1);
        },
        writeAt: () => undefined,
        writeTemplate: () => undefined,
        spoiler: () => undefined,
      } as never);
      return calls;
    };
    const rooms = [...JBX_AREAS.map((a) => `room/${a.key}`), 'area'];
    expect([streams(), streams('Vanilla'), streams('Random'), streams('RandomElementOnly')]).toEqual([rooms, rooms, [...rooms, 'stats'], [...rooms, 'stats']]);
  });

  it("a changed own-stats site is refused (SITE_CHANGED) only when his stats are written", () => {
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e instanceof DiamondError ? e.code : String(e);
      }
      return 'ok';
    };
    for (const site of [JBX_STAT_SITES.calcRecord, JBX_STAT_SITES.grandCross, JBX_STAT_SITES.nameStr]) {
      const rom = synthetic();
      rom[site - GBA]! ^= 0xff;
      expect(code(() => buildStats('Random', 'everyRoom', 7, rom)), H(site)).toBe('SITE_CHANGED');
      expect(code(() => build('everyRoom', 7, rom)), H(site)).toBe('ok');
    }
  });

  it('his create: his own HP, attack (+0x1C, what his attacks deal) and defence (+0x3D) on the entity; the table\'s without the flag', () => {
    const want = roll(7);
    expect(statsOf(want)).not.toEqual({ ...B });
    const a = world(own, K);
    spawnJulius(a.m);
    expect([a.m.rd16(ENT + 0x34), a.m.rd8(ENT + 0x1c), a.m.rd8(ENT + 0x3d)]).toEqual([want.hp, want.atk, want.def]);
    expect(a.m.rd32(ENT + 0x80)).toBe(sym('jbx_on_damaged') | 1);
    const b = world(plain, K);
    spawnJulius(b.m);
    expect([b.m.rd16(ENT + 0x34), b.m.rd8(ENT + 0x1c), b.m.rd8(ENT + 0x3d)]).toEqual([B.hp, B.atk, B.def]);
  });

  /** CalcDamageToEnemy's record lookup through the stub at the site (r7 the enemy; r2 / r3 hold arguments). */
  function calc(m: Thumb, enemy: number) {
    m.on.set(V.calcRecordTail, (x) => {
      x.stopped = true;
    });
    m.on.set(V.messageReset, (x) => x.ret());
    expect(hexAt(m.rom, JBX_STAT_SITES.calcRecord, 4)).toBe('00480047');
    m.calls = [];
    m.run(rd32(m.rom, JBX_STAT_SITES.calcRecord + 4), { 2: 0x22222222, 3: 0x33333333, 4: SAVED[0], 5: SAVED[1], 6: SAVED[2], 7: enemy });
    expect(m.pc).toBe(V.calcRecordTail);
    expect([m.r[2], m.r[3], ...m.r.slice(4, 7), m.r[7], m.r[13]]).toEqual([0x22222222, 0x33333333, ...SAVED.slice(0, 3), enemy, 0x03007e00]);
    return m;
  }
  const OTHER = ENT + 0x84; // the next room slot

  it("CalcDamageToEnemy's record: his own for JB-X Julius (weak / resist), with his own name popup once; the table's for every other enemy", () => {
    const { m } = world(own, K);
    spawnJulius(m);
    m.wr32(GFLAGS, 0);
    calc(m, ENT);
    // the code after the site: record = table + (r1 << 2)
    expect(ENEMY_TABLE + m.r[1]! * 4).toBe(RECORD);
    expect([m.rd16(RECORD + JBX_REC.weak), m.rd16(RECORD + JBX_REC.resist)]).toEqual([roll(7).weak, roll(7).resist]);
    expect(m.calls.map((c) => c.fn)).toEqual([V.messageReset, V.calcRecordTail]);
    expect(callsTo(m, V.messageReset)[0]!.r[0]).toBe(0x02000060);
    expect([m.rd8(MSG_KIND), m.rd16(MSG_STRING), m.rd8(ENT + 0x3e) & 1]).toEqual([2, JBX_NAME_STRING, 1]);
    expect(rd32(m.rom, JBX_STAT_SITES.nameStr)).toBe(sym('jbx_name'));
    // once per Julius: the next hit leaves the message box alone
    m.wr16(MSG_STRING, 0);
    m.wr8(MSG_KIND, 0);
    calc(m, ENT);
    expect(ENEMY_TABLE + m.r[1]! * 4).toBe(RECORD);
    expect(m.calls.map((c) => c.fn)).toEqual([V.calcRecordTail]);
    expect([m.rd8(MSG_KIND), m.rd16(MSG_STRING)]).toEqual([0, 0]);
    // the Garden's Julius, Second Julius (his vanilla callback) and any other enemy: id * 9, no popup of ours
    for (const [id, cb] of [[JULIUS.id, JULIUS.onDamaged], [0x21, 0x0806c001], [0x00, 0]] as const) {
      for (let i = 0; i < 0x84; i += 4) m.wr32(OTHER + i, 0);
      m.wr8(OTHER + 0x36, id);
      m.wr32(OTHER + 0x80, cb);
      calc(m, OTHER);
      expect(m.r[1], H(id)).toBe(id * 9); // records are 9 words
      expect(m.calls.map((c) => c.fn), H(id)).toEqual([V.calcRecordTail]);
      expect(m.rd8(OTHER + 0x3e), H(id)).toBe(0);
    }
    expect(ENEMY_RECORD).toBe(9 * 4);
  });

  it("his name popup follows the game's rules: nothing over a running message (the three busy bits), the entity still counts as named", () => {
    for (const busy of [0x00000200, 0x01000000, 0x02000000]) {
      const { m } = world(own, K);
      spawnJulius(m);
      m.wr32(GFLAGS, busy);
      calc(m, ENT);
      expect(m.calls.map((c) => c.fn), H(busy)).toEqual([V.messageReset, V.calcRecordTail]);
      expect([m.rd8(MSG_KIND), m.rd16(MSG_STRING), m.rd8(ENT + 0x3e) & 1, m.rd32(GFLAGS)], H(busy)).toEqual([0, 0, 1, busy]);
    }
    // other flags do not hold it
    const { m } = world(own, K);
    spawnJulius(m);
    m.wr32(GFLAGS, ~0x03000200 >>> 0);
    calc(m, ENT);
    expect([m.rd8(MSG_KIND), m.rd16(MSG_STRING)]).toEqual([2, JBX_NAME_STRING]);
  });

  it("his Grand Cross line (a third of the record's HP): his own HP for JB-X Julius, the table's for the Garden's Julius", () => {
    const { m } = world(own, K);
    spawnJulius(m);
    m.on.set(V.grandCrossTail, (x) => {
      x.stopped = true;
    });
    expect(hexAt(m.rom, JBX_STAT_SITES.grandCross, 4)).toBe('004b1847');
    const gc = (julius: number) => {
      m.calls = [];
      m.run(rd32(m.rom, JBX_STAT_SITES.grandCross + 4), { 2: ENEMY_TABLE, 4: 1500, 5: julius, 6: SAVED[2], 7: SAVED[3] });
      expect([m.pc, m.r[4], m.r[5], m.r[6], m.r[7], m.r[13]]).toEqual([V.grandCrossTail, 1500, julius, SAVED[2], SAVED[3], 0x03007e00]);
      expect(m.calls.map((c) => c.fn)).toEqual([V.grandCrossTail]);
      // the code after the site reads the u16 at r2 + (r0 + r1) * 4 + 12
      return m.r[2]! + (m.r[0]! + m.r[1]!) * 4 + 12;
    };
    expect(gc(ENT)).toBe(RECORD + JBX_REC.hp);
    expect(m.rd16(gc(ENT))).toBe(roll(7).hp);
    for (let i = 0; i < 0x84; i += 4) m.wr32(OTHER + i, 0);
    m.wr8(OTHER + 0x36, JULIUS.id);
    m.wr32(OTHER + 0x80, JULIUS.onDamaged);
    expect(gc(OTHER)).toBe(ENEMY_TABLE + JULIUS.id * ENEMY_RECORD + JBX_REC.hp);
  });

  it("a kill of him with his own stats: saved as ever, but Julius's Enemy Data entry (the Garden's stats) is not filled", () => {
    const w = world(own, K);
    spawnJulius(w.m);
    w.m.wr16(ENT + 0x34, 30);
    w.m.wr8(BESTIARY, 0x01);
    hit(w.m);
    expect(w.m.calls.map((x) => x.fn)).toEqual([V.damageFormula, V.calcDamage, V.damageNumber]);
    expect([w.m.rd16(ENT + 0x34), w.m.rd32(ENT), w.m.rd8(killByte(K)), w.m.rd8(BESTIARY)]).toEqual([1, sym('jbx_pending') | 1, 1 << (K & 7), 0x01]);
    expect([ramU16(w.m, JBX_RAM.kills), JBX_STATUS[ramU8(w.m, JBX_RAM.status)]]).toEqual([1, 'lethal hit']);
  });
});

// ------------------------------------------------------------------------------------------------ compatibility
describe("JB-X: fusecv's JB-X IPS in the compatibility rules", () => {
  /** A file with the JB-X IPS's two records (its footprint), filled with our own bytes. */
  const footprintIps = (extra: number[][] = []) => {
    const rec = (off: number, data: number[]) => [(off >> 16) & 255, (off >> 8) & 255, off & 255, data.length >> 8, data.length & 255, ...data];
    return Uint8Array.from([
      ...Buffer.from('PATCH'),
      ...rec(0x00f71c, [1, 2, 3, 4, 5, 6, 7, 8]),
      ...rec(0x70a000, Array.from({ length: 0xb8 }, (_, i) => i & 255)),
      ...extra.flat(),
      ...Buffer.from('EOF'),
    ]);
  };
  const withIps = (diamond: DiamondSettings | null, where: 'before' | 'after' = 'after', file = footprintIps()): CombinedSettings => {
    const s = applyCombinedPreset('CopperSoul2026');
    s.diamond = diamond;
    s.patches = { mode: 'ips', before: where === 'before' ? [{ name: 'aos_jb-x.ips', bytes: file }] : [], after: where === 'after' ? [{ name: 'aos_jb-x.ips', bytes: file }] : [] };
    return s;
  };
  const ids = (s: CombinedSettings) => analyzeCompatibility(s).map((w) => w.id);

  it('the file is recognised by its footprint; other IPS files are not', () => {
    expect(JBX_IPS.footprint).toEqual([[0x00f71c, 0x00f724], [0x70a000, 0x70a0b8]]);
    expect(JBX_IPS.sha256).toMatch(/^84344a9b[0-9a-f]{50}c4c2bf$/);
    expect(JBX_IPS.size).toBe(210);
    expect(isJbxIps(footprintIps())).toBe(true);
    expect(isJbxIps(Uint8Array.from([...Buffer.from('PATCH'), 0x0b, 0xe9, 0x2e, 0, 2, 0x3f, 0x20, ...Buffer.from('EOF')]))).toBe(false);
    expect(isJbxIps(Uint8Array.from([...Buffer.from('PATCH'), 0x00, 0xf7, 0x1c, 0, 8, 1, 2, 3, 4, 5, 6, 7, 8, ...Buffer.from('EOF')]))).toBe(false); // the stub alone
    expect(isJbxIps(Uint8Array.from(Buffer.from('NOT AN IPS')))).toBe(false);
  });

  it("with DiamondSoul's JB-X on: an error (before or after Fuse), with fixes that work", () => {
    for (const where of ['before', 'after'] as const) {
      const s = withIps(jbxOn(), where);
      const w = analyzeCompatibility(s).find((x) => x.id === 'diamond-jbx-ips')!;
      expect(w.severity).toBe('error');
      expect(w.message).toContain('aos_jb-x.ips');
      expect(ids(s)).toContain('diamond-ips-site'); // the generic site rule names the site too
      expect(w.fixes.map((f) => f.label)).toEqual(['Remove the JB-X IPS', 'Turn JB-X off']);
      const removed = w.fixes[0]!.settings;
      expect(removed.patches).toEqual({ mode: 'none' });
      expect(ids(removed)).not.toContain('diamond-jbx-ips');
      expect(normalizeDiamondSettings(removed.diamond).mods.jbx.enabled).toBe(true);
      const turnedOff = w.fixes[1]!.settings;
      expect(ids(turnedOff)).not.toContain('diamond-jbx-ips');
      expect(ids(turnedOff)).toContain('diamond-jbx-ips-info');
    }
  });

  it('with it off (DiamondSoul off, or other mods on): an info that points to DiamondSoul\'s JB-X', () => {
    for (const d of [null, { enabled: false }, setDiamondModEnabled({ enabled: true }, 'scimitarCurse', true)] as (DiamondSettings | null)[]) {
      const s = withIps(d);
      const w = analyzeCompatibility(s).find((x) => x.id === 'diamond-jbx-ips-info')!;
      expect(w.severity).toBe('info');
      expect(ids(s)).not.toContain('diamond-jbx-ips');
      const use = w.fixes[0]!.settings;
      expect(use.patches).toEqual({ mode: 'none' });
      expect(use.diamond?.enabled).toBe(true);
      expect(normalizeDiamondSettings(use.diamond).mods.jbx.enabled).toBe(true);
      expect(ids(use).filter((x) => x.startsWith('diamond-jbx'))).toEqual([]);
    }
    // DiamondSoul off with other mods saved (the DiamondSoul preset, master switch off): the first fix turns on JB-X
    // alone (the saved mods keep their parameters), the second one turns DiamondSoul on with JB-X and the saved mods
    const savedOff = setDiamondEnabled(applyCombinedPreset('DiamondSoul').diamond, false);
    const saved = activeDiamondMods(setDiamondEnabled(savedOff, true));
    expect(saved.length).toBeGreaterThan(1);
    expect(activeDiamondMods(savedOff)).toEqual([]);
    const off = analyzeCompatibility(withIps(savedOff)).find((x) => x.id === 'diamond-jbx-ips-info')!;
    expect(off.severity).toBe('info');
    expect(off.fixes.map((f) => f.label)).toEqual(["Use DiamondSoul's JB-X instead", `Turn DiamondSoul on with JB-X (also turns on its ${saved.length} other mods)`]);
    expect(off.suggestion).toContain(`the ${saved.length} other mods saved in its settings`);
    const alone = off.fixes[0]!.settings;
    expect(alone.patches).toEqual({ mode: 'none' });
    expect(activeDiamondMods(alone.diamond)).toEqual(['jbx']);
    const nSaved = normalizeDiamondSettings(savedOff);
    const nAlone = normalizeDiamondSettings(alone.diamond);
    expect(nAlone.restampMarkers).toBe(nSaved.restampMarkers);
    for (const id of saved) expect(nAlone.mods[id].params).toEqual(nSaved.mods[id].params);
    const all = off.fixes[1]!.settings;
    expect(all.patches).toEqual({ mode: 'none' });
    expect(activeDiamondMods(all.diamond)).toEqual(expect.arrayContaining([...saved, 'jbx']));
    expect(activeDiamondMods(all.diamond)).toHaveLength(saved.length + 1);
    for (const f of off.fixes) expect(ids(f.settings).filter((x) => x.startsWith('diamond-jbx'))).toEqual([]);
    // another IPS file stays when the JB-X one is removed
    const s = withIps(jbxOn());
    const other = { name: 'other.ips', bytes: Uint8Array.from([...Buffer.from('PATCH'), 0x10, 0, 0, 0, 1, 7, ...Buffer.from('EOF')]) };
    s.patches = { mode: 'ips', before: [other], after: [{ name: 'aos_jb-x.ips', bytes: footprintIps() }] };
    const fix = analyzeCompatibility(s).find((x) => x.id === 'diamond-jbx-ips')!.fixes[0]!.settings;
    expect(fix.patches).toEqual({ mode: 'ips', before: [other], after: [] });
    // no IPS: neither note
    expect(ids({ ...applyCombinedPreset('CopperSoul2026'), diamond: jbxOn() }).filter((x) => x.startsWith('diamond-jbx'))).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ the user's ROM
describe.skipIf(!HAVE_ROM)('JB-X on the real ROM (AOS_ROM)', () => {
  let clean: Uint8Array;
  let identity: RomIdentity;
  let fuse: FuseEngine;
  let qol: QolEngine;
  const bases: { name: string; rom: Uint8Array; seed: number }[] = [];

  beforeAll(async () => {
    clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
    identity = identifyRom(clean);
    expect(identity.isCleanUsa).toBe(true);
    fuse = memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') }));
    qol = createQolEngine();
    const cases: [string, string, number, 'fuse-then-qol' | 'qol-then-fuse' | null][] = [
      ['CopperSoul2026 + QoL 424242, Fuse first', 'CopperSoul2026', 424242, 'fuse-then-qol'],
      ['CopperSoul2026 + QoL 777, QoL first', 'CopperSoul2026', 777, 'qol-then-fuse'],
      ['DiamondSoul base (IronSoul + weapon stats, QoL first) 31337', 'DiamondSoul', 31337, null],
      ['Fuse Area (boss shuffle, area randomizer) 4242', 'fuse:Area', 4242, null],
    ];
    for (const [name, preset, seed, order] of cases) {
      const s: CombinedSettings = applyCombinedPreset(preset);
      s.fuse.seed = seed;
      if (order) s.order = order;
      s.palette = 'vanilla';
      const r = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      bases.push({ name, rom: r.rom, seed });
    }
  }, 600_000);

  it("the EXPECT bytes are the clean ROM's; Julius's functions, callbacks, palette and on-damaged code are the ones the module expects", () => {
    for (const e of Object.values(T().expect)) expect(hexAt(clean, parseInt(e.site, 16), e.len), e.site).toBe(e.hex);
    const e = ENEMY_TABLE + JULIUS.id * ENEMY_RECORD;
    expect([rd32(clean, e), rd32(clean, e + 4), rd32(clean, JULIUS.onDamagedLiteral), rd32(clean, JBX_PALETTE_LITERAL), rd32(clean, RAMBASE_PTR)]).toEqual([JULIUS.create, JULIUS.update, JULIUS.onDamaged, JBX_PALETTE, 0x02000000]);
    expect(zlib.crc32(clean.subarray(JBX_HURT_TAIL.start - GBA, JBX_HURT_TAIL.start - GBA + JBX_HURT_TAIL.len)) >>> 0).toBe(JBX_HURT_TAIL.crc32);
  });

  it("his own stats start from the game's Julius (record 0x6E); the code after the two record sites takes what the hooks leave; string 0x68F is no enemy's name", () => {
    expect(tableStats(clean)).toEqual({ ...JBX_BASE_STATS });
    // CalcDamageToEnemy: lsls r1,r1,#2 (then the table is added); his update: adds r0,r0,r1; lsls r0,r0,#2; adds r0,r0,r2;
    // ldrh r0,[r0,#12]
    const u16 = (a: number) => clean[a - GBA]! | (clean[a - GBA + 1]! << 8);
    expect(u16(V.calcRecordTail)).toBe(0x0089);
    expect([0, 2, 4, 6].map((i) => u16(V.grandCrossTail + i))).toEqual([0x1840, 0x0080, 0x1880, 0x8980]);
    // the enemies' name strings are 605 + id; 0x68F is far behind them
    const ids = Array.from({ length: 0x71 }, (_, id) => u16(0x080ea628 + 2 * id));
    expect(ids).toEqual(ids.map((_, id) => 605 + id));
    expect(JBX_NAME_STRING).toBeGreaterThan(605 + 0x70);
  });

  it('the room tags of the clean ROM are the known lists; 323 rooms in every room, the eligible rooms per area', () => {
    const { list, rooms } = readJbxRooms(clean);
    expect(list).toBe(0x0850e9ac);
    expect(rooms).toHaveLength(343);
    const names = (f: (r: (typeof rooms)[number]) => boolean) => rooms.filter(f).map((r) => `${r.sector}:${r.room}`);
    expect(names((r) => r.boss)).toEqual(KNOWN.boss);
    expect(names((r) => r.warp)).toEqual(KNOWN.warp);
    expect(names((r) => r.event)).toEqual(KNOWN.event);
    expect(names((r) => r.transition)).toEqual(KNOWN.transition);
    expect(names((r) => r.save)).toEqual(KNOWN.save);
    expect(jbxEveryRoom(rooms)).toHaveLength(323);
    expect(jbxEligible(rooms).map((e) => e.length)).toEqual(ELIGIBLE_COUNTS);
    expect(jbxEligible(rooms)[12]!.map((k) => `${rooms[k]!.sector}:${rooms[k]!.room}`)).toEqual(['7:13', '7:16', '7:22', '7:34', '7:35', '7:36', '7:41', '7:51', '7:52', '7:53', '7:54', '7:55']);
  });

  it('the kill bits stand for map cells without a room (the game never marks them visited)', () => {
    const tile = (x: number, y: number) => clean[0x116650 + 2 * (64 * y + x)]! | (clean[0x116650 + 2 * (64 * y + x) + 1]! << 8);
    for (const o of JBX_KILL_OFFSETS) {
      const a = 0x02000000 + o;
      const rel = a - 0x020001f4;
      const y = rel >> 3;
      const x0 = 32 + 8 * (rel & 7);
      for (let x = x0; x < x0 + 8; x++) expect(tile(x, y), `${H(a)} cell ${x},${y}`).toBe(0xffff);
    }
  });

  it('on the clean ROM and on real pipeline outputs (both patch orders, Fuse Area) every mode changes only its ranges; the room tags are the same; the model finds its rooms', () => {
    for (const mode of JBX_MODES) {
      const r = diamondLayer.apply(clean, jbxOn(mode), { seed: 1, cleanRom: clean });
      for (const a of diff(clean, r.rom)) expect(inside(a, ALLOWED), `${mode} ${H(a)}`).toBe(true);
    }
    const tags = (rom: Uint8Array) => readJbxRooms(rom).rooms.map((r) => [r.ptr, r.boss, r.warp, r.event, r.transition, r.area].join());
    const want = tags(clean);
    for (const b of bases) {
      expect(hexAt(b.rom, JBX_SITE, 8), b.name).toBe(VANILLA_SITE);
      expect(tags(b.rom), b.name).toEqual(want);
      for (const cleanRom of [clean, undefined]) {
        for (const mode of JBX_MODES) {
          const r = diamondLayer.apply(b.rom, jbxOn(mode), { seed: b.seed, cleanRom });
          for (const a of diff(b.rom, r.rom)) expect(inside(a, ALLOWED), `${b.name} ${mode} ${H(a)}`).toBe(true);
        }
      }
      // the written code on the real room list: room 0:2 gets a spawner, Creaking Skull's room 0:10 none
      const r = diamondLayer.apply(b.rom, jbxOn(), { seed: b.seed, cleanRom: clean });
      const w = world(r.rom, flat('0:2'));
      load(w.m);
      expect([JBX_STATUS[ramU8(w.m, JBX_RAM.status)], ramU16(w.m, JBX_RAM.room)], b.name).toEqual(['spawner', flat('0:2')]);
      const boss = world(r.rom, flat('0:10'));
      load(boss.m);
      expect(JBX_STATUS[ramU8(boss.m, JBX_RAM.status)], b.name).toBe('not allowed');
    }
  });

  it("the real pipeline (CopperSoul2026 + QoL, both orders): only DiamondSoul ranges and the markers differ from the ROM without it; his own stats, the table's Julius untouched", async () => {
    for (const order of ['fuse-then-qol', 'qol-then-fuse'] as const) {
      const s = applyCombinedPreset('CopperSoul2026');
      s.fuse.seed = 424242;
      s.order = order;
      s.palette = 'vanilla';
      const plain = await generateCombined(clean, { ...s, diamond: null }, { fuse, qol }, { identity });
      const own = jbxStatsRoll(JBX_BASE_STATS, false, dsRng('jbx/stats', 424242));
      const garden = ENEMY_TABLE + JULIUS.id * ENEMY_RECORD;
      for (const mode of JBX_MODES) {
        const ds = await generateCombined(clean, { ...s, diamond: jbxOn(mode) }, { fuse, qol }, { identity });
        expect(ds.spoiler.split('\n').some((l) => l.startsWith('  JB-X (')), `${order} ${mode}`).toBe(true);
        expect(ds.filename).toMatch(/_\(ds\)\.gba$/);
        const markers = (a: number) => a >= 0x08701400 && a < 0x08701430;
        for (const a of diff(plain.rom, ds.rom)) expect(inside(a, ALLOWED_STATS) || markers(a), `${order} ${mode} ${H(a)}`).toBe(true);
        // CopperSoul 2026 rolls the enemy stats: JB-X Julius has his own roll (the mod's stream, the seed's), and the
        // enemy table, the Garden's Julius in it, is Fuse's as without DiamondSoul
        expect(optsOf(ds.rom)[JBX_OPT.flags]! & JBX_FLAG.ownStats, `${order} ${mode}`).toBe(JBX_FLAG.ownStats);
        expect(recordOf(ds.rom), `${order} ${mode}`).toEqual(statsOf(own));
        expect(ds.spoiler.split('\n'), `${order} ${mode}`).toContain('  ' + jbxStatsSpoiler(own));
        expect(hexAt(ds.rom, rd32(ds.rom, JBX_STAT_SITES.nameStr), JBX_NAME_BYTES)).toBe(Buffer.from(nameRecord(own.name)).toString('hex'));
        expect(hexAt(ds.rom, garden, ENEMY_RECORD), `${order} ${mode}`).toBe(hexAt(plain.rom, garden, ENEMY_RECORD));
        expect(tableStats(ds.rom), `${order} ${mode}`).not.toEqual(statsOf(own));
        expect(tableStats(ds.rom), `${order} ${mode}`).not.toEqual({ ...JBX_BASE_STATS });
      }
    }
  }, 600_000);
});

// ------------------------------------------------------------------------------------------------ the emulator
describe.skipIf(!HAVE_EMU)('JB-X in the headless emulator (tools/emu)', () => {
  it('every room, one room per area, one area; the kill, its saved bits through save / reset / new game; the opening, the QoL gear, Second Julius, the hook-off toggle', async () => {
    const lib = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/jbx-lib.mjs')).href)) as Any;
    const smoke = (await import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, 'tools/emu/scripts/jbx-smoke.mjs')).href)) as Any;
    // the harness's copies of the module's layout are checked without the emulator ('JB-X: module, templates, ...')
    const tmp = (base: string) => {
      try {
        return fs.mkdtempSync(path.join(base, 'aos-jbx-'));
      } catch {
        return null;
      }
    };
    const out = process.env.AOS_EMU_OUT;
    const dir = (out && fs.existsSync(out) ? tmp(out) : null) ?? tmp(os.tmpdir())!;
    try {
      const clean = new Uint8Array(fs.readFileSync(ROM_PATH!));
      let engines: { fuse: FuseEngine; qol: QolEngine } | null = null;
      const roms = path.join(dir, 'roms');
      const metas = await lib.buildJbxRoms({
        core,
        layer: diamondLayer,
        engines: async () => (engines ??= { fuse: memoFuse(await createFuseEngine({ bundleText: fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') })), qol: createQolEngine() }),
        clean,
        out: roms,
      });
      expect(metas.map((m: Any) => m.name)).toEqual(lib.JBX_BUILDS.map((b: Any) => b.name));
      // the Fuse builds roll the enemy stats: a second line, his own stats
      for (const m of metas) expect(m.spoiler.length, m.name).toBe(m.mode ? (m.base === 'vanilla' ? 1 : 2) : 0);
      const rep = await smoke.runJbxSmoke({ dir: roms, out: path.join(dir, 'smoke') });
      for (const [part, p] of Object.entries(rep.parts as Record<string, Any>)) expect(p.error, part).toBeUndefined();
      const failed = Object.entries(rep.checks as Record<string, boolean>).filter(([, v]) => !v).map(([k]) => k);
      expect(failed).toEqual([]);
      expect(Object.keys(rep.checks).length).toBeGreaterThanOrEqual(125);
      for (const part of smoke.JBX_PARTS) expect(rep.parts[part]?.emulator?.result, part).toBe('ok');
      const f = rep.facts;
      // 30 + 120 spawner updates after a teleport's room load (one frame less into a transition room: its load is seen
      // a frame later), on Soma's spot; the kill keeps exactly its room's bit, one area's kill every allowed room's
      for (const k of ['every.normal', 'every.save', 'every.transition', 'every.door.back', 'perArea.rolled', 'oneArea.first', 'cs26.visit', 'ruleset.visit']) {
        expect(f[k].frames, k).toBeGreaterThanOrEqual(148);
        expect(f[k].frames, k).toBeLessThanOrEqual(150);
        expect(f[k].julius.fx, k).toBe(f[k].sampled.spot.fx);
      }
      expect(f['every.kill'].newBits).toEqual([3]);
      expect(f['oneArea.kill'].newBits).toHaveLength(f['oneArea.area'].rooms);
      expect(f['every.pendingCross'].pendingFrames).toBeGreaterThan(100);
      expect(f['cs26.opening'].firstDiff).toBe(-1);
      expect(f['cs26.vanillaKill'].equip[0]).not.toBe(f['cs26.vanillaKill'].equip[1]);
      // his own stats on the two Fuse builds: the module's roll for the seed, not the enemy table's (Fuse's roll for
      // the Garden); his own name string and no Enemy Data bit at the kill; Grand Cross from a third of his own HP
      const own = statsOf(jbxStatsRoll(JBX_BASE_STATS, false, dsRng('jbx/stats', lib.JBX_BUILDS.find((b: Any) => b.name === 'jbx-cs26').seed)));
      const name = (id: number) => '0x' + id.toString(16).toUpperCase().padStart(4, '0');
      for (const k of ['cs26', 'ruleset']) {
        const st = f[`${k}.stats`];
        expect(st.own, k).toEqual(own);
        expect(st.table, k).not.toEqual(own);
        expect(st.entity, k).toEqual({ hp: own.hp, atk: own.atk, def: own.def });
        expect(f[`${k}.kill`].names, k).toContain(name(JBX_NAME_STRING));
        expect(f[`${k}.kill`].names, k).not.toContain(name(st.tableName));
        expect(f[`${k}.kill`].bestiary, k).toEqual(['0x00', '0x00']);
      }
      for (const k of ['every.kill', 'oneArea.kill', 'cs26.vanillaKill']) {
        expect(f[k].names, k).not.toContain(name(JBX_NAME_STRING));
        expect(f[k].bestiary, k).toEqual(['0x00', '0x40']);
      }
      const gc = f['cs26.grandCross'];
      expect(gc.ownThird).toBe(Math.floor(own.hp / 3));
      expect(gc.below.cast).not.toBeNull();
      expect(gc.idle.cast).toBeNull();
      if (gc.between) expect(gc.between.cast !== null).toBe(gc.between.hp < gc.ownThird);
      expect(gc.attacks).toContain(own.atk);
      expect(gc.attacks).not.toContain(f['cs26.stats'].table.atk);
      expect(rep.pass).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
