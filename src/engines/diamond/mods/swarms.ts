// Boss swarms (DiamondSoul list item 5; RETIRED as a switch 2026-10-22) and the shared swarm module behind the
// Creaking Skull, Manticore, Great Armor and Big Golem challenges (and the retired Legion challenge). Design: docs/DIAMONDSOUL-DESIGN.md 3.6, 3.7; research docs/re/diamond/bosses.md
// 2-4. Contract: docs/DIAMONDSOUL.md "Mod-author contract".
//
// Code: src-asm/diamond/swarms (frame hook 2, slot 0x087B3000, RAM 0x0203F240, spawn record uid 0x3F at
// 0x0203F2C4), our own work. Once a boss fight runs and the boss is up, the director places one vanilla spawner
// (Ghost 0x0E, Winged Skeleton 0x14, Medusa Head 0x39 blue / yellow, Zombie 0x01) with Load_Entity, keeps its children at most at
// the set number and the room's free entity slots above the reserve (the spawner's count +0x18 and var A +0x30, which
// the vanilla spawners compare every frame), and stops at the killing blow, deleting the swarm and freeing the room
// palette it took. Graphics safety: the kind's (palette, sub) must already be a room palette or an entry must be free
// (else no swarm: the Ghost and Medusa loaders do not check the palette result and would show wrong colors), enough
// room slots must be free, and its 1-slot graphics are loaded first with a high-to-low slot search so they never
// split the aligned 4-slot runs that large graphics need (the problem Fuse's GraphicsAllocFixes addresses for the
// player's attacks). The children share them by pointer.
//
// Patch time (here): applyModule runs whenever any applied mod uses the module (a challenge mod with a swarm), even
// though this mod is off (retired: its parameters are always their defaults). It writes one row per BossFlags bit for
// every boss of api.arena() with a swarm, the shared switches of this mod's parameters, the five kind records (enemy
// id, child parent link, the loader's graphics and palette, read from the final ROM and checked), and the one
// "Swarms:" spoiler line. "Random kind" is rolled per boss from this mod's stream "swarms/boss/<boss>", fixed per
// seed and independent of every other mod; with the test switch rollPerEntry the ROM picks one on every entry.
// When a row can use Zombies, the module also writes Zombie_Create's two GroundEntity calls (layout sites
// zombieGroundSpawner, zombieGroundChild) to its trampoline zombieGround and sw_ground: the game's grounding, bounded,
// so a Zombie placed inside a wall column is dropped instead of hanging the game (SW_ZOMBIE_GROUND_TEMPLATES).

import type { Bytes, DsBoss, DsModId } from '../../types';
import type { DsArenaBoss } from '../../../core/diamond/settings';
import { DS_SWARM_KINDS, dsBoss, type DsSwarmKind } from '../../../core/diamond/bosses';
import type { DsModApi, DsModImpl } from '../api';
import { DiamondError } from '../errors';
import type { DsRng } from '../rng';

const GBA = 0x08000000;

/** Option block sw_opts (src-asm/diamond/swarms/swarms.asm SWO_*). */
export const SW_OPT = {
  flags: 0x00,
  respawn: 0x01,
  warmup: 0x02,
  ghostDelay: 0x04,
  minHigh: 0x06,
  keepRuns: 0x07,
  downFrames: 0x08,
  rows: 0x10,
  rowSize: 4,
  rowCount: 16,
  kinds: 0x50,
  kindSize: 16,
  kindCount: 5,
  size: 0xa0,
} as const;
/** Row fields (SWW_*) and kind-record fields (SWK_*). */
export const SW_ROW = { kind: 0, max: 1, reserve: 2, mask: 3 } as const;
export const SW_KREC = { id: 0x00, parent: 0x01, wide: 0x02, palSub: 0x03, varB: 0x04, gfx: 0x08, pal: 0x0c } as const;
/** SWF_*. */
export const SW_FLAG = { on: 0x01, clear: 0x02, perEntry: 0x04, bossCheck: 0x08, releasePalette: 0x10, preload: 0x20 } as const;
/** The module's RAM block (SWR_*), for the emulator scripts and tests. */
export const SW_RAM = {
  base: 0x0203f240,
  state: 0x00,
  status: 0x01,
  epoch: 0x02,
  kind: 0x03,
  list: 0x04,
  spawner: 0x08,
  update: 0x0c,
  alive: 0x10,
  peak: 0x11,
  spawns: 0x12,
  free: 0x13,
  ready: 0x14,
  active: 0x16,
  pal: 0x18,
  gfx: 0x19,
  cleared: 0x1a,
  down: 0x1b,
  retry: 0x1c,
  preres: 0x1d,
  born: 0x1e,
  size: 0x20,
} as const;
/** SWS_* (SW_RAM.state). */
export const SW_STATES = ['idle', 'wait', 'active', 'done', 'off'] as const;
/** SWST_* (SW_RAM.status). */
export const SW_STATUS = ['none', 'warm-up', 'active', 'no palette', 'no VRAM', 'no slots', 'spawn failed', 'lost', 'stopped at the kill', 'stopped: boss defeated', 'gave up'] as const;
/** The swarm's spawn record (core RAM, uid 0x3F). */
export const SW_SPAWN_RECORD = 0x0203f2c4;
export const SW_SPAWN_UID = 0x3f;

/**
 * Fixed tuning (not registry parameters): spawns per visit, the graphics rules, the frames without a live boss
 * entity that end the swarm, and the boss check / pre-load / palette release switches.
 */
export const SW_TUNING = { respawn: 3, minHigh: 12, keepRuns: 1, downFrames: 8, bossCheck: true, preload: true, releasePalette: true } as const;

export interface SwarmKindSpec {
  /** Kind code in a row (1-5). */
  code: number;
  enemyId: number;
  /** Offset of the child's parent link. */
  parentOff: number;
  /** The spawner's child count +0x18 is a word (else a halfword). */
  wide: boolean;
  /** Spawner var B (0: the Ghost delay). */
  varB: number;
  /** The enemy's create / update functions (enemy table); the director relies on their spawner behaviour. */
  create: number;
  update: number;
  /** `ldr r0,[pc,#n]` loading the graphics header in the enemy's loader, then `movs r1,#0`. */
  gfxLoad: number;
  /** `ldr r0,[pc,#n]` loading the palette, then `movs r1,#sub` at `subLoad`. */
  palLoad: number;
  subLoad: number;
}

/**
 * The five swarm kinds (docs/re/diamond/bosses.md 3.1; loaders FUN_0808A1AC, FUN_080754E0, FUN_08093B68, FUN_0807B404).
 * The Zombie spawner (state 3, ZombieUpdate 0x0807AABE) grounds itself at create (GroundEntity 0x0806AF98), so the
 * director's camera-centre record lands it on the floor below; its children rise at a random screen x on that floor
 * line and the game drops one whose floor is 8 px or more higher (counted down again).
 */
export const SW_KIND_SPEC: Readonly<Record<DsSwarmKind, SwarmKindSpec>> = {
  ghost: { code: 1, enemyId: 0x0e, parentOff: 0x14, wide: false, varB: 0, create: 0x08089d55, update: 0x08089af9, gfxLoad: 0x0808a1b0, palLoad: 0x0808a1be, subLoad: 0x0808a1c0 },
  wingedSkeleton: { code: 2, enemyId: 0x14, parentOff: 0x18, wide: true, varB: 1, create: 0x08074b39, update: 0x08074911, gfxLoad: 0x080754e4, palLoad: 0x080754f2, subLoad: 0x080754f4 },
  medusaBlue: { code: 3, enemyId: 0x39, parentOff: 0x1c, wide: true, varB: 2, create: 0x080938e9, update: 0x08093715, gfxLoad: 0x08093b6c, palLoad: 0x08093b98, subLoad: 0x08093b9a },
  medusaYellow: { code: 4, enemyId: 0x39, parentOff: 0x1c, wide: true, varB: 3, create: 0x080938e9, update: 0x08093715, gfxLoad: 0x08093b6c, palLoad: 0x08093b8e, subLoad: 0x08093b90 },
  zombie: { code: 5, enemyId: 0x01, parentOff: 0x18, wide: true, varB: 1, create: 0x0807abed, update: 0x0807a9ed, gfxLoad: 0x0807b408, palLoad: 0x0807b416, subLoad: 0x0807b418 },
};
/** SWW_MASK with every kind (the per-entry test switch). */
export const SW_ALL_KINDS_MASK = (1 << SW_OPT.kindCount) - 1;
/**
 * The bounded grounding for Zombie swarms (swarms.asm sw_ground): the trampoline and Zombie_Create's two GroundEntity
 * calls (layout sites zombieGroundSpawner / zombieGroundChild), written only when a row can use the Zombie kind.
 */
export const SW_ZOMBIE_GROUND_TEMPLATES = ['sw_zground_tramp', 'sw_zground_spawner', 'sw_zground_child'] as const;
export const SW_KINDS: readonly DsSwarmKind[] = DS_SWARM_KINDS.map((k) => k.value);
export const ENEMY_TABLE = 0x080e9644;
export const ENEMY_RECORD = 0x24;

export interface SwarmKindRecord {
  kind: DsSwarmKind;
  enemyId: number;
  parentOff: number;
  wide: boolean;
  palSub: number;
  varB: number;
  gfx: number;
  pal: number;
}

const rd16 = (rom: Bytes, a: number) => rom[a - GBA]! | (rom[a - GBA + 1]! << 8);
const rd32 = (rom: Bytes, a: number) => (rd16(rom, a) | (rd16(rom, a + 2) << 16)) >>> 0;
const inRom = (rom: Bytes, a: number, len = 1) => a >= GBA && a - GBA + len <= rom.length;

/** The literal a Thumb `ldr rX,[pc,#imm]` at `insn` loads, or null when `insn` is not that instruction. */
function pcLiteral(rom: Bytes, insn: number): number | null {
  const hw = rd16(rom, insn);
  if ((hw & 0xf800) !== 0x4800) return null;
  return ((insn + 4) & ~3) + (hw & 0xff) * 4;
}

/**
 * Reads a swarm kind's record from a ROM (after Fuse, the QoL and the palette): its loader's graphics and palette
 * literals and sub-palette, after checking the enemy table entry and the loader's instruction shapes. Throws a
 * DiamondError (MOD_PRECHECK) naming what another patch changed.
 */
export function readSwarmKind(rom: Bytes, kind: DsSwarmKind): SwarmKindRecord {
  const s = SW_KIND_SPEC[kind];
  const label = DS_SWARM_KINDS.find((k) => k.value === kind)!.label;
  const refuse = (what: string): never => {
    throw new DiamondError('MOD_PRECHECK', `Boss swarms: ${what} (${label}); an IPS patch or another tool changed this enemy, so the swarm cannot use it.`, 'swarms');
  };
  const ent = ENEMY_TABLE + s.enemyId * ENEMY_RECORD;
  if (!inRom(rom, ent, 8) || rd32(rom, ent) !== s.create || rd32(rom, ent + 4) !== s.update) refuse(`enemy 0x${s.enemyId.toString(16).toUpperCase()} no longer has its original create / update functions`);
  const gl = pcLiteral(rom, s.gfxLoad);
  const pl = pcLiteral(rom, s.palLoad);
  const sub = rd16(rom, s.subLoad);
  if (gl === null || pl === null || (sub & 0xff00) !== 0x2100 || rd16(rom, s.gfxLoad + 2) !== 0x2100) refuse('its graphics loader is not the original code');
  const gfx = rd32(rom, gl!);
  const pal = rd32(rom, pl!);
  if (!inRom(rom, gfx, 4) || !inRom(rom, pal, 32)) refuse('its graphics or palette pointer is not in the ROM');
  const type = rom[gfx - GBA]!;
  if (type > 1 || rom[gfx - GBA + 3] !== 4) refuse('its graphics no longer fit one OBJ VRAM slot');
  return { kind, enemyId: s.enemyId, parentOff: s.parentOff, wide: s.wide, palSub: sub & 0xff, varB: s.varB, gfx, pal };
}

/** The 16-byte kind record of sw_opts. */
export function swarmKindBytes(r: SwarmKindRecord): Uint8Array {
  const b = new Uint8Array(SW_OPT.kindSize);
  const dv = new DataView(b.buffer);
  b[SW_KREC.id] = r.enemyId;
  b[SW_KREC.parent] = r.parentOff;
  b[SW_KREC.wide] = r.wide ? 1 : 0;
  b[SW_KREC.palSub] = r.palSub;
  dv.setUint16(SW_KREC.varB, r.varB, true);
  dv.setUint32(SW_KREC.gfx, r.gfx >>> 0, true);
  dv.setUint32(SW_KREC.pal, r.pal >>> 0, true);
  return b;
}

export interface SwarmRow {
  boss: DsBoss;
  /** The mod whose setting this is (swarms for Creaking Skull / Manticore, else the boss's challenge). */
  owner: DsModId;
  /** The setting: a kind or 'random'. */
  setting: string;
  /** The kind the ROM uses (null: picked by the ROM on every entry, test switch). */
  kind: DsSwarmKind | null;
  maxAlive: number;
  reserve: number;
  /** Rolled per seed ("random kind"). */
  rolled: boolean;
}

/** One row per boss with a swarm; "random" is rolled from `rngFor(boss)` (5 equally likely kinds since 2026-11-06, 4 before) unless `rollPerEntry`. */
export function resolveSwarms(arena: readonly DsArenaBoss[], rngFor: (boss: DsBoss) => DsRng, rollPerEntry: boolean): SwarmRow[] {
  const rows: SwarmRow[] = [];
  for (const a of arena) {
    if (!a.swarm || !a.swarmOwner || a.swarm.kind === 'off') continue;
    if (dsBoss(a.boss)?.noSwarm) continue;
    const setting = a.swarm.kind;
    let kind: DsSwarmKind | null;
    let rolled = false;
    if ((SW_KINDS as readonly string[]).includes(setting)) kind = setting as DsSwarmKind;
    else if (rollPerEntry) kind = null;
    else {
      kind = SW_KINDS[rngFor(a.boss).int(SW_KINDS.length)]!;
      rolled = true;
    }
    rows.push({ boss: a.boss, owner: a.swarmOwner, setting, kind, maxAlive: clamp(a.swarm.maxAlive, 1, 4), reserve: clamp(a.swarm.reserve, 0, 40), rolled });
  }
  return rows;
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

/** The 16 rows of sw_opts (index = BossFlags bit). */
export function swarmRowBytes(rows: readonly SwarmRow[]): Uint8Array {
  const out = new Uint8Array(SW_OPT.rowCount * SW_OPT.rowSize);
  for (const r of rows) {
    const o = dsBoss(r.boss)!.flagBit * SW_OPT.rowSize;
    out[o + SW_ROW.kind] = r.kind ? SW_KIND_SPEC[r.kind].code : SW_KIND_SPEC.ghost.code;
    out[o + SW_ROW.max] = r.maxAlive;
    out[o + SW_ROW.reserve] = r.reserve;
    out[o + SW_ROW.mask] = r.kind ? 0 : SW_ALL_KINDS_MASK;
  }
  return out;
}

export interface SwarmShared {
  warmupFrames: number;
  ghostDelay: number;
  clearOnDefeat: boolean;
  rollPerEntry: boolean;
}

export function swarmShared(params: Readonly<Record<string, unknown>>): SwarmShared {
  return {
    warmupFrames: clamp(Number(params.warmupFrames ?? 120), 0, 0xffff),
    ghostDelay: clamp(Number(params.ghostDelay ?? 90), 1, 0xffff),
    clearOnDefeat: params.clearOnDefeat !== false,
    rollPerEntry: params.rollPerEntry === true,
  };
}

/** The 16-byte head of sw_opts (flags, spawns per visit, warm-up, Ghost delay, graphics rules, boss-down frames). */
export function swarmHeadBytes(rows: readonly SwarmRow[], s: SwarmShared, tuning: typeof SW_TUNING = SW_TUNING): Uint8Array {
  const b = new Uint8Array(SW_OPT.rows);
  const dv = new DataView(b.buffer);
  let flags = rows.length ? SW_FLAG.on : 0;
  if (s.clearOnDefeat) flags |= SW_FLAG.clear | (tuning.releasePalette ? SW_FLAG.releasePalette : 0);
  if (rows.some((r) => r.kind === null)) flags |= SW_FLAG.perEntry;
  if (tuning.bossCheck) flags |= SW_FLAG.bossCheck;
  if (tuning.preload) flags |= SW_FLAG.preload;
  b[SW_OPT.flags] = flags;
  b[SW_OPT.respawn] = tuning.respawn;
  dv.setUint16(SW_OPT.warmup, s.warmupFrames, true);
  dv.setUint16(SW_OPT.ghostDelay, s.ghostDelay, true);
  b[SW_OPT.minHigh] = tuning.minHigh;
  b[SW_OPT.keepRuns] = tuning.keepRuns;
  b[SW_OPT.downFrames] = tuning.downFrames;
  return b;
}

const KIND_TEXT: Readonly<Record<DsSwarmKind, string>> = Object.fromEntries(DS_SWARM_KINDS.map((k) => [k.value, k.label])) as Record<DsSwarmKind, string>;

/** The spoiler line (every patch-time roll spelled out). */
export function swarmsSpoiler(rows: readonly SwarmRow[], s: SwarmShared): string {
  const bosses = rows
    .map((r) => {
      const kind = r.kind ? KIND_TEXT[r.kind] : 'a kind picked again on every entry (test)';
      return `${dsBoss(r.boss)!.name} ${kind}${r.rolled ? ' (rolled per seed)' : ''}, at most ${r.maxAlive} at once, ${r.reserve} room slots kept free`;
    })
    .join('; ');
  const opts = [`starts ${s.warmupFrames} frames after the fight starts and the boss is up`];
  if (rows.some((r) => r.kind === 'ghost' || r.kind === null)) opts.push(`a Ghost at most every ${s.ghostDelay} frames`);
  opts.push(s.clearOnDefeat ? 'stops and clears the swarm at the killing blow' : 'stops at the killing blow (the swarm already out stays)');
  return `Swarms: ${bosses}; ${opts.join('; ')}`;
}

function writeModule(api: DsModApi): void {
  const shared = swarmShared(api.params);
  const rows = resolveSwarms(api.arena(), (boss) => api.rng(`boss/${boss}`), shared.rollPerEntry);
  // the kind records the rows can use, read (and checked) from the final ROM
  const used = new Set<DsSwarmKind>();
  for (const r of rows) for (const k of r.kind ? [r.kind] : SW_KINDS) used.add(k);
  const kinds = new Uint8Array(SW_OPT.kindCount * SW_OPT.kindSize);
  for (const k of used) kinds.set(swarmKindBytes(readSwarmKind(api.rom, k)), (SW_KIND_SPEC[k].code - 1) * SW_OPT.kindSize);
  api.writeAt('swarms', 'sw_opts', 0, swarmHeadBytes(rows, shared));
  api.writeAt('swarms', 'sw_opts', SW_OPT.rows, swarmRowBytes(rows));
  api.writeAt('swarms', 'sw_opts', SW_OPT.kinds, kinds);
  // Zombies: Zombie_Create's two GroundEntity calls go through the bounded grounding (a child placed inside a wall
  // column would hang the game); written only when a row can be a Zombie swarm, so every other ROM keeps the code
  if (used.has('zombie')) for (const key of SW_ZOMBIE_GROUND_TEMPLATES) api.writeTemplate('swarms', key);
  if (rows.length) api.spoiler(swarmsSpoiler(rows, shared));
  else api.note('Boss swarms: no boss has a swarm (every boss is set to off), so no fight changes.');
}

export const swarms: DsModImpl = {
  id: 'swarms',
  implemented: true,
  applyModule(api) {
    writeModule(api);
  },
  apply() {
    // everything (this mod's bosses and the challenge mods' swarms) is written by applyModule, which the engine runs
    // before every apply whenever the module is in use
  },
};

/**
 * apply() of the configuration-only challenges (Creaking Skull, Manticore, Great Armor, Big Golem): their swarm is written by this
 * module's applyModule and their arena effect by the roomEffects module's (both through api.arena()), so they only
 * add a note when both parts are off.
 */
export function challengeApply(api: DsModApi): void {
  if (api.params.swarm === 'off' && api.params.roomEffect === 'off') {
    api.note(`${api.def.title}: the swarm and the arena effect are both off, so this fight is unchanged.`);
  }
}
