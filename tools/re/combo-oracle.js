#!/usr/bin/env node
'use strict';
/*
 * combo-oracle.js - composes Fuse's randomizer ("Aria of Sorrow Randomizer 2", page version 20260913, the
 * https://aosrando.surge.sh/beta/ build; every minified name below belongs to it) and the
 * CopperSoul QoL patcher in BOTH orders and diffs the results (Gap G2).
 *
 * Documentation: docs/re/combo-order.md
 *
 *   order A  "fuse-first"  base --Fuse--> F --QoL--> A     (QoL treated as an "After" stage)
 *   order B  "qol-first"   base --QoL--> Q --Fuse--> B     (Fuse sees a non-clean ROM: the site shows
 *                                                           "CHECKSUM MISMATCH" and still randomizes)
 *
 * Both tools are executed from their ORIGINAL bundles:
 *   - QoL : tools/re/qol-headless.js patch()/patchTraced() (original QoL bundle in jsdom, the app's own
 *           click handler). A read observer is layered on the patcher's feature methods: while a feature
 *           runs, `this.bytes` is a Proxy over the same Uint8Array that records index reads and subarray()
 *           ranges (values are unchanged; observation only).
 *   - Fuse, engine 'synth' (default; there is NO ROM in this project): the fuse-rom-writes.js working copy
 *           (tools/re/fuse-rom-writes.js makeSession(): original bundle in node:vm + accessor hook, every
 *           tweak class method wrapped for attribution, Randomizer.randomize (ne) recompiled with per-statement
 *           try/catch = [DEBUG-CONTINUE], so later stages - including the last one, ChecksumDisplay - still run
 *           when a ROM-structure stage throws on synthetic data). This oracle supplies its own tracked ROM pair:
 *           the input En (ne's n.LF, read-tracked) and the working copy t = n.LF.V() (read- and
 *           write-tracked), so "original ROM" reads stay distinct from working-copy reads as in the site.
 *           The input checksum is not evaluated by this engine (it calls ne directly).
 *   - Fuse, engine 'real' (--rom clean.gba, for later): tools/re/fuse-headless.js generate() (engine 'direct'
 *           by default, or --fuse-engine ui). The clean-ROM checksum is enforced on the BASE (refuse unless
 *           --debug-skip-checksum); the QoL -> Fuse leg then runs with checksumPolicy 'warn' (site behaviour).
 *
 * [DEBUG-SYNTH] synthetic base ROM (engine 'synth' only; every step is optional, see --no-synth-*):
 *   fill P / Q    8 MiB xorshift32 fill with every vanilla ROM-pointer location of addrlist-b pointing into
 *                 the ROM (P == fuse-rom-writes.js fill 'P'; Q = other fill seed AND other pointer salt).
 *                 Fills A, B, 00, ff of fuse-rom-writes.js are accepted too.
 *   items         entity type byte (+5) of the 118 Fuse item locations := 4 (as fuse-headless.js
 *                 --debug-synth-item-entities) so the item write-back completes.
 *   names         qol-headless.js debugSynthNameTables(): AoS-style "01 00 <name> 06 0A" weapon / armor /
 *                 soul name tables at 0x080F2D20 / F30E4 / F3434 / F37C8 / F3954 (the QoL ban renamer needs them).
 *   strptr        string-table entries #123+k (0x08506B38 + 4*(123+k), the strings Fuse's weaponstat copies,
 *                 pretty/fuse.js 5194) := pointer to the k-th synthetic weapon name (k = 0..58). INFERRED to
 *                 match the real ROM (QoL renames entry k of 0x080F2D20, Fuse rebuilds string #123+k).
 *   icons         weapon record byte +2 (icon index, 0x08505D3C + 28*k + 2) forced non-zero so Fuse's icon
 *                 lookup gs() (pretty/fuse.js 9187) stays inside the ROM.
 *   songs         first byte (track count) of the song headers that the song-table entries 1..36 point to,
 *                 and of the QoL null song 0x0827DCB0, := 0 (zero tracks) so MusicPitchRando visits every song.
 *   rooms         the two room-graph roots 0x0850EF9C / 0x0852320C (pretty/fuse.js 8877) become minimal rooms
 *                 (+16 graphics list -> empty, +20 entity list, +24/+28 no doors); root 1's entity list starts
 *                 at 0x085211DC (the candle the QoL "All bosses" option turns into a Skula pickup) and ends with
 *                 a 7FFF/7FFF terminator at 0x085211F4; root 2's list is empty. This lets the room-walking
 *                 stages (PickupsEncode, PaletteRando, EnemyRandomizer ...) run on synthetic data.
 *   Nothing produced by engine 'synth' is a playable ROM; it shows WHICH ranges depend on the order.
 *
 * CLI
 *   node tools/re/combo-oracle.js run   [--fuse-preset NAME] [--fuse-query "k=v&..."] [--seed N]
 *        [--qol-preset CopperSoul|IronSoul|none] [--qol-json '{...}' | --qol-json file.json]
 *        [--fill P|Q|A|B|00|ff] [--engine synth|real] [--rom clean.gba] [--fuse-engine direct|ui]
 *        [--json out.json] [--out-dir dir] [--reuse-session] [--no-synth-items|names|strptr|icons|songs|rooms]
 *        [--debug-skip-checksum]
 *   node tools/re/combo-oracle.js matrix [--fills P,Q] [--json out.json] [--md out.md] [--filter REGEX]
 *        (the configurations used in docs/re/combo-order.md)
 *   node tools/re/combo-oracle.js selftest   (determinism + ChecksumDisplay re-implementation check)
 *   --out-dir writes base.gba, F.gba, Q.gba, A.gba (Fuse->QoL), B.gba (QoL->Fuse).
 *
 * Library
 *   const co = require('./tools/re/combo-oracle.js');
 *   const r = await co.runCombo({ fuse: {preset, values, seed}, qol: {...qol-headless options}, fill: 'P' });
 *   r.diff (A vs B ranges, annotated), r.checksumDisplay, r.crossReads, r.overlaps, r.shadowed, r.bytes{base,F,Q,A,B}
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const FW = require('./fuse-rom-writes.js');
const QH = require('./qol-headless.js');

const ROM_SIZE = 0x800000;
const G = 0x08000000;
const hex = (v, w = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(w, '0');
const gba = (off) => hex(G + off);

// ---- addresses (file offsets) -------------------------------------------------------------------------------
const CD_TABLE = 0x701400;          // ChecksumDisplay: 12 x (s16 x, s16 y)            pretty/fuse.js 11509-11519
const CD_TABLE_END = 0x701430;
const CD_CODE = 0x701430;           // ChecksumDisplay code (o = a + 48)                pretty/fuse.js 11510, 11520-11540
const CD_CODE_END = 0x701484;       // fuse-patches.md A22: code 0x08701430-0x08701483
const CD_HOOK = 0x0064E8;           // hook stub, 8 bytes (t.w(134243560))              pretty/fuse.js 11541-11544
const CD_KG = [[[6, 40], [198, 232]], [[-2, 40], [192, 232]]]; // Ko().YG (x ranges) pretty/fuse.js 8550
const CD_LG = [[7, 33], [-8, 24]];                              // Ko().ZG (y ranges)
const CD_LABEL = 'tweaks.ChecksumDisplay$.cc';                  // attribution label given by fuse-rom-writes.js
const STRING_TABLE = 0x506B38;      // Ba().Oz = 139488056                              pretty/fuse.js 8672
const WEAPON_STR_BASE = 123;        // As().QH                                          pretty/fuse.js 9144
const N_WEAPONS = 59;               // Ou().lV                                          pretty/fuse.js 9551
const WEAPON_TABLE = 0x505D3C;      // Ou().eI = 139484476, 28-byte records (dI)        pretty/fuse.js 9551
const WEAPONSTAT_BLOCK = 0x70E000;  // allocator start of the rebuilt names (o.w(141615104)) pretty/fuse.js 5161
const ICON_TABLE = 0x4F1060;        // gs(): qs(Vs(), 139399264, r)                     pretty/fuse.js 9187
const SONG_TABLE = 0x27CD38;        // MusicPitchRando / QoL $1.BASE_ADDRESS, 8-byte entries
const FUSE_SONGS = [...Array(28).keys()].map((i) => i + 1).concat([31, 32, 33, 35]); // La: this.zH pretty/fuse.js 8848-8853
const QOL_NULL_SONG = 0x27DCB0;     // QoL xA.NULL
const ROOM_ROOTS = [0x50EF9C, 0x52320C]; // gU / fU = 139521948 / 139604492             pretty/fuse.js 8877
const SKULA_ENTITY = 0x5211DC;      // QoL requireKillingAllPreGrahamBosses entity (writes +5..+11)
const SYN_SCRATCH = 0x7F0000;       // [DEBUG-SYNTH] scratch area for synthetic room data (unused by both tools)
const NAME_TABLE_WEAPONS = 0xF2D20; // QoL ti(994592, weapons)

// ---------------------------------------------------------------------------------------------------------------
// java.util.Random (exact) for the ChecksumDisplay re-implementation
// ---------------------------------------------------------------------------------------------------------------
class JRandom {
  constructor(seedInt) { this.s = (BigInt.asUintN(64, BigInt(seedInt | 0)) ^ 0x5DEECE66Dn) & ((1n << 48n) - 1n); }
  next(bits) { this.s = (this.s * 0x5DEECE66Dn + 0xBn) & ((1n << 48n) - 1n); return Number(BigInt.asIntN(32, this.s >> BigInt(48 - bits))); }
  nextInt(bound) {
    if ((bound & -bound) === bound) return this.next(31) >> Math.clz32(bound);
    for (;;) { const bits = this.next(31); const val = bits % bound; if (((bits - val + (bound - 1)) | 0) >= 0) return val; }
  }
}

/** ChecksumDisplay hash (Yo.prototype.cc, pretty/fuse.js 11509-11519): cs = 0x12345678 + sum(int8(b[i]) * (i+1)). */
function cdHash(bytes) {
  let h = 0x12345678 | 0;
  for (let i = 0; i < bytes.length; i++) h = (h + Math.imul((bytes[i] << 24) >> 24, i + 1)) | 0;
  return h;
}
function cdPairsFromHash(h) {
  const r = new JRandom(h); const out = [];
  for (let k = 0; k < 12; k++) {
    const g = k < 4 ? 0 : 1; const xr = CD_KG[g][k & 1]; const yr = CD_LG[g];
    const x = r.nextInt(1 + (xr[1] - xr[0])) + xr[0];
    const y = r.nextInt(1 + (yr[1] - yr[0])) + yr[0];
    out.push([x, y]);
  }
  return out;
}
function cdPairsFromRom(bytes) {
  const out = [];
  for (let k = 0; k < 12; k++) {
    const o = CD_TABLE + 4 * k;
    out.push([((bytes[o] | bytes[o + 1] << 8) << 16) >> 16, ((bytes[o + 2] | bytes[o + 3] << 8) << 16) >> 16]);
  }
  return out;
}
/**
 * Decode the table in `out` and check it against the re-implementation. `pre` = the ROM as it was when
 * ChecksumDisplay started = `out` with the ChecksumDisplay ranges restored from `restoreFrom` (the Fuse input),
 * valid because no other stage writes those ranges (checked by the caller from the write log when available).
 */
function checksumDisplayReport(out, restoreFrom) {
  const pre = Uint8Array.from(out);
  for (const [a, b] of [[CD_TABLE, CD_CODE_END], [CD_HOOK, CD_HOOK + 8]]) pre.set(restoreFrom.subarray(a, b), a);
  const h = cdHash(pre);
  const predicted = cdPairsFromHash(h);
  const inRom = cdPairsFromRom(out);
  return { hash: h, hashHex: hex(h), pairs: inRom, predicted, reimplementationMatches: JSON.stringify(predicted) === JSON.stringify(inRom) };
}

// ---------------------------------------------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------------------------------------------
const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
function setU32(b, o, v) { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; }
function sha1(u) { return crypto.createHash('sha1').update(u).digest('hex'); }
function ranges(offsets) { // sorted unique offsets -> [[s,e)...]
  const out = []; let cur = null;
  for (const o of offsets) { if (cur && o === cur[1]) cur[1]++; else { cur = [o, o + 1]; out.push(cur); } }
  return out;
}
function maskRanges(mask) { const out = []; let s = -1; for (let i = 0; i <= mask.length; i++) { const on = i < mask.length && mask[i]; if (on && s < 0) s = i; else if (!on && s >= 0) { out.push([s, i]); s = -1; } } return out; }
function fmtRanges(rs, max = 12) {
  const parts = rs.slice(0, max).map(([a, b]) => `${gba(a)}+${b - a}`);
  return parts.join(', ') + (rs.length > max ? `, ... (${rs.length - max} more)` : '');
}
function bytesHex(b, a, e, max = 24) { const s = Buffer.from(b.subarray(a, Math.min(e, a + max))).toString('hex'); return e - a > max ? s + '..' : s; }
function stringAt(b, off, max = 40) { // AoS text: skip the 01 00 marker if present, stop at 06 0A
  if (off < 0 || off >= b.length) return null;
  let p = off; if (b[p] === 1 && b[p + 1] === 0) p += 2;
  let s = '';
  for (let i = 0; i < max && p + i + 1 < b.length; i++) { const c = b[p + i]; if (c === 6 && b[p + i + 1] === 10) break; s += c >= 32 && c < 127 ? String.fromCharCode(c) : `\\x${c.toString(16).padStart(2, '0')}`; }
  return s;
}
function stringEnd(b, off, max = 256) { for (let p = off; p < Math.min(b.length - 1, off + max); p++) if (b[p] === 6 && b[p + 1] === 10) return p + 2; return Math.min(b.length, off + max); }

// ---------------------------------------------------------------------------------------------------------------
// [DEBUG-SYNTH] synthetic base ROM
// ---------------------------------------------------------------------------------------------------------------
let addrlistB = null;
function synthFill(seed, salt) {
  const b = new Uint8Array(ROM_SIZE);
  let x = seed;
  for (let i = 0; i < b.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; b[i] = x & 0xff; }
  if (!addrlistB) addrlistB = fs.readFileSync(path.join(ROOT, 'research', 'fuse-data', 'addrlist-b.txt'), 'utf8').split(/\r?\n/).filter(Boolean).map((v) => parseInt(v, 16));
  for (const a of addrlistB) {
    const o = a - G; const h = Math.imul(a ^ salt, 0x01000193) >>> 0;
    setU32(b, o, 0x08100000 + ((h % 0x400000) & ~3));
  }
  return b;
}
function baseFill(fill) {
  if (fill === 'P') return synthFill(0x12345678, 0x5bd1e995);   // byte-identical to fuse-rom-writes.js fill 'P'
  if (fill === 'Q') return synthFill(0x2545F491, 0x27d4eb2d);
  if (['A', 'B', 'PB', '00', 'ff'].includes(fill)) return FW.syntheticRom(fill);
  throw new Error('unknown fill ' + fill);
}

function synthBase(fill, R, opt = {}) {
  const want = (k) => opt[k] !== false;
  let b = baseFill(fill);
  const notes = [`fill ${fill}`];
  if (want('items')) {
    const pi = R('Xm().pi'); const aI = R('Vu().aI'); let n = 0;
    for (let it = pi.o(); it.j();) { const kv = it.i(); const loc = kv.D ? kv.D() : kv.K(); b[(loc.Fz & 0x1ffffff) + 5] = aI; n++; }
    notes.push(`items: ${n} item-location entity type bytes := ${aI}`);
  }
  if (want('names')) { b = QH.debugSynthNameTables(b); notes.push('names: QoL debugSynthNameTables (5 tables)'); }
  if (want('strptr')) {
    const marks = []; for (let p = NAME_TABLE_WEAPONS; p < NAME_TABLE_WEAPONS + 0xF000 && marks.length < N_WEAPONS; p++) if (b[p] === 1 && b[p + 1] === 0) marks.push(p);
    if (marks.length < N_WEAPONS) throw new Error('[DEBUG-SYNTH] strptr: weapon name table not found (enable names)');
    for (let k = 0; k < N_WEAPONS; k++) setU32(b, STRING_TABLE + 4 * (WEAPON_STR_BASE + k), G + marks[k]);
    notes.push(`strptr: string #${WEAPON_STR_BASE}..#${WEAPON_STR_BASE + N_WEAPONS - 1} -> synthetic weapon names at ${gba(marks[0])}..`);
  }
  if (want('icons')) { // gs() reads the icon index as a SIGNED byte (ps.Xf()); 0 or >= 0x80 leaves the ROM
    let n = 0; for (let k = 0; k < N_WEAPONS; k++) { const o = WEAPON_TABLE + 28 * k + 2; if (b[o] === 0 || b[o] >= 0x80) { b[o] = (b[o] & 0x7F) || 1; n++; } }
    notes.push(`icons: ${n} weapon icon bytes forced into 1..127`);
  }
  if (want('songs')) {
    const t = new Set([QOL_NULL_SONG]);
    for (let n = 1; n <= 36; n++) { const p = u32(b, SONG_TABLE + 8 * n) - G; if (p >= 0 && p < b.length) t.add(p); }
    for (const p of t) b[p] = 0;
    notes.push(`songs: track count := 0 at ${t.size} song headers (entries 1..36 + QoL null song)`);
  }
  if (want('rooms')) {
    const S = SYN_SCRATCH; b.fill(0, S, S + 0x40);
    setU32(b, S + 0x10, 0x7FFF7FFF);                 // empty entity list (terminator x=y=0x7FFF)
    for (const [i, root] of ROOM_ROOTS.entries()) {
      setU32(b, root + 16, G + S);                     // graphics list: first u32 = 0 -> empty (PaletteRando)
      setU32(b, root + 20, i === 0 ? G + SKULA_ENTITY : G + S + 0x10);
      setU32(b, root + 24, G + S + 0x20); b[root + 28] = 0; b[root + 29] = 0; // no doors
    }
    if (b[SKULA_ENTITY + 5] === 4 || b[SKULA_ENTITY + 5] === 1) b[SKULA_ENTITY + 5] = 2; // the vanilla candle: not a pickup, not an enemy
    if (b[SKULA_ENTITY] === 0xFF && b[SKULA_ENTITY + 1] === 0x7F) b[SKULA_ENTITY + 1] = 0;
    setU32(b, SKULA_ENTITY + 24, 0x7FFF7FFF);         // terminator after the item-location entity at 0x085211E8
    notes.push(`rooms: roots ${ROOM_ROOTS.map(gba).join(', ')} -> minimal rooms; entity list ${gba(SKULA_ENTITY)}, ${gba(SKULA_ENTITY + 12)}, terminator ${gba(SKULA_ENTITY + 24)}`);
  }
  return { bytes: b, notes };
}

// ---------------------------------------------------------------------------------------------------------------
// Fuse, engine 'synth' (fuse-rom-writes.js working copy)
// ---------------------------------------------------------------------------------------------------------------
let sharedSession = null;
function fuseSession(reuse) {
  if (!reuse) return FW.makeSession();
  if (!sharedSession) sharedSession = FW.makeSession();
  return sharedSession;
}

// Option definitions Ee().Do: Nb() key, $b() default index, Fc(s) value -> index, Ec(i) index -> value,
// Gc(settings) index read from settings, Dc(settings, i) apply (see fuse-headless.js directSettings).
function fuseSettings(R, { preset = null, values = {}, seed = 0 } = {}) {
  const defs = R('Ee().Do'); const opts = []; for (let it = defs.o(); it.j();) opts.push(it.i());
  let idx;
  if (preset) {
    let found = null;
    for (let it = R('jt().sz').o(); it.j();) { const kv = it.i(); if (kv.y() === preset) found = kv.D ? kv.D() : kv.K(); }
    if (!found) throw new Error('unknown Fuse preset ' + preset);
    idx = opts.map((o) => o.Gc(found)); // same as the preset <select> (pretty/fuse.js 6149-6169)
  } else idx = opts.map((o) => o.$b());
  for (const [k, v] of Object.entries(values)) {
    if (k === 'seed' || k === 'v') continue;
    const i = opts.findIndex((o) => o.Nb() === k);
    if (i < 0) throw new Error('unknown Fuse option ' + k);
    idx[i] = opts[i].Fc(String(v));
    if (opts[i].Ec(idx[i]) !== String(v)) throw new Error(`invalid value ${k}=${v}`);
  }
  const def = R('jt().yc');
  let s = Object.assign(Object.create(Object.getPrototypeOf(def)), def);
  s.Ga = seed | 0; // seed field of YS (RandoOptions)
  opts.forEach((o, i) => { s = o.Dc(s, idx[i]); });
  return { settings: s, effective: Object.fromEntries(opts.map((o, i) => [o.Nb(), o.Ec(idx[i])])) };
}

/** Tracked (input, working copy) pair. `watch`: Uint8Array mask of offsets whose reads are attributed. */
function makeTrackedPair(R, bytes, T, watch) {
  const En = R('En');
  const N = bytes.length;
  const reads = new Map(); // key -> Set(offset)
  const stat = { cdReads: 0, origWrites: 0, total: 0 };
  const note = (tag, i) => {
    // T.labels = ['<randomize>', 'Zt#<stmt>', <outermost tweak method>, ...]; ChecksumDisplay hashes inside its bc
    if (T.labels[2] === CD_LABEL) { stat.cdReads++; return; }
    if (!watch || !watch[i]) return;
    const key = (tag === 'orig' ? '[n.xF] ' : '') + T.label;
    let s = reads.get(key); if (!s) reads.set(key, s = new Set()); s.add(i);
  };
  const noteRange = (tag, a, e) => { for (let i = Math.max(0, a); i < Math.min(N, e); i++) note(tag, i); };
  const isIdx = (p) => typeof p === 'string' && p.length > 0 && p.charCodeAt(0) >= 48 && p.charCodeAt(0) <= 57;
  const mk = (tag) => {
    const ta = new Int8Array(N); ta.set(new Int8Array(bytes.buffer, bytes.byteOffset, N));
    const proxy = new Proxy(ta, {
      get(t, p) {
        if (isIdx(p)) { stat.total++; note(tag, +p); return t[p]; }
        if (p === 'set') {
          return (src, off = 0) => {
            const s = src instanceof Int8Array || src instanceof Uint8Array ? src : Int8Array.from(src);
            if (tag === 'orig') stat.origWrites += s.length;
            else { for (let i = 0; i < s.length; i++) T.write(off + i, s[i], t[off + i]); T.bulk.push({ off, len: s.length, label: T.label }); }
            return t.set(s, off);
          };
        }
        if (p === 'subarray') return (a = 0, e = t.length) => { noteRange(tag, a < 0 ? t.length + a : a, e < 0 ? t.length + e : e); return t.subarray(a, e); };
        if (p === 'slice') return (a = 0, e = t.length) => { noteRange(tag, a < 0 ? t.length + a : a, e < 0 ? t.length + e : e); return t.slice(a, e); };
        if (p === 'length') return t.length;
        const v = Reflect.get(t, p, t);
        return typeof v === 'function' ? v.bind(t) : v;
      },
      set(t, p, v) {
        if (isIdx(p)) { const i = +p; if (tag === 'orig') stat.origWrites++; else T.write(i, v, t[i]); t[i] = v; return true; }
        t[p] = v; return true;
      },
    });
    const a = new En(0); a.b = proxy;
    return { an: a, raw: ta };
  };
  const orig = mk('orig'); const work = mk('work');
  orig.an.V = function () { return work.an; }; // ne: t = n.LF.V() (clone) -> the tracked working copy
  return { orig, work, reads, stat };
}

function runFuseSynth(input, cfg, { watch = null, reuse = false } = {}) {
  const S = fuseSession(reuse);
  const { R, T } = S;
  T.reset(); T.labels = ['<setup>', '<setup>'];
  const { settings, effective } = fuseSettings(R, cfg);
  const pair = makeTrackedPair(R, input, T, watch);
  T.labels = ['<randomize>', 'Zt#?'];
  const nLog = S.consoleLines.length;
  let fatal = null; const t0 = Date.now();
  try {
    R('ne')(new (R('Zt'))(pair.orig.an, R('Qn().pD'), R('Qn().nD'), R('Qn().fD'), R('(Pt || (Pt = new Rt), Pt.CF)'), settings, R('Ps().Wz')));
  } catch (e) { fatal = String(e && (e.wu !== undefined ? e.wu : e.message) || e); }
  const out = new Uint8Array(pair.work.raw.buffer.slice(0));
  return { engine: 'synth', out, effective, fatal, ms: Date.now() - t0, writes: T.writes, errors: T.errors.slice(), reads: pair.reads, stat: pair.stat, console: S.consoleLines.slice(nLog) };
}

// ---------------------------------------------------------------------------------------------------------------
// Fuse, engine 'real' (fuse-headless.js)
// ---------------------------------------------------------------------------------------------------------------
async function runFuseReal(input, cfg, { policy, debugSkip, fuseEngine = 'direct' }) {
  const FH = require('./fuse-headless.js');
  const hasValues = cfg.values && Object.keys(cfg.values).length > 0;
  let query = cfg.query || '';
  if (hasValues && !cfg.preset) query = FH.buildQuery(cfg.values);
  if (hasValues && cfg.preset) { // preset + overrides: the preset's own share-link query, then the overrides
    const m = FH.parseQueryLikePage(await FH.presetQuery(cfg.preset));
    for (const [k, v] of Object.entries(cfg.values)) m.set(k, String(v));
    query = [...m.entries()].map(([k, v]) => `${k}=${v}`).join('&');
  }
  const usePreset = cfg.preset && !hasValues;
  const t0 = Date.now();
  const r = await FH.generate({ rom: input, query: usePreset ? '' : query, preset: usePreset ? cfg.preset : undefined, seed: cfg.seed, engine: fuseEngine, checksumPolicy: policy, debugSkipChecksum: debugSkip });
  return { engine: 'real', out: r.rom, effective: r.log.optionIndices || r.log.effectiveQuery, fatal: null, ms: Date.now() - t0, writes: null, errors: [], reads: new Map(), stat: {}, console: r.log.generationConsole, log: r.log };
}

// ---------------------------------------------------------------------------------------------------------------
// QoL (qol-headless.js) + read observer
// ---------------------------------------------------------------------------------------------------------------
let qolReadLog = null; // Map(feature -> Uint8Array mask) while a read-observed run is active
function installQolReadObserver() {
  const env = QH.getEnv();
  const P = env.Q.$M.prototype;
  if (P.__comboReadObserver === env) return;
  const isIdx = (p) => typeof p === 'string' && p.length > 0 && p.charCodeAt(0) >= 48 && p.charCodeAt(0) <= 57;
  let depth = 0;
  for (const name of env.featureMethods) {
    const inner = P[name];
    P[name] = function (...a) {
      if (!qolReadLog || depth > 0) return inner.apply(this, a);
      const raw = this.bytes;
      let mask = qolReadLog.get(name); if (!mask) qolReadLog.set(name, mask = new Uint8Array(raw.length));
      const mark = (s, e) => { for (let i = Math.max(0, s); i < Math.min(raw.length, e); i++) mask[i] = 1; };
      this.bytes = new Proxy(raw, {
        get(t, p) {
          if (isIdx(p)) { const i = +p; if (i < mask.length) mask[i] = 1; return t[p]; }
          if (p === 'subarray') return (s = 0, e = t.length) => { mark(s, e); return t.subarray(s, e); };
          if (p === 'slice') return (s = 0, e = t.length) => { mark(s, e); return t.slice(s, e); };
          if (p === 'length') return t.length;
          const v = Reflect.get(t, p, t); return typeof v === 'function' ? v.bind(t) : v;
        },
        set(t, p, v) { t[p] = v; return true; },
      });
      depth++;
      try { return inner.apply(this, a); } finally { depth--; this.bytes = raw; }
    };
  }
  P.__comboReadObserver = env;
}

function runQol(input, options) {
  const traced = QH.patchTraced(input, options);
  installQolReadObserver();
  qolReadLog = new Map();
  let plain;
  let reads;
  try { plain = QH.patch(input, options); } finally { reads = qolReadLog; qolReadLog = null; }
  for (const [k, m] of reads) if (!m.some((x) => x)) reads.delete(k); // keep only features that actually read
  if (Buffer.compare(Buffer.from(plain), Buffer.from(traced.bytes)) !== 0) throw new Error('QoL traced/untraced outputs differ');
  // write set: every write() range + every top-level feature diff (covers direct stores), with feature labels
  const writes = new Map();
  const add = (s, e, f) => { for (let i = s; i < e; i++) { let x = writes.get(i); if (!x) writes.set(i, x = new Set()); x.add(f); } };
  for (const w of traced.trace.writes) add(w.start, w.end, w.feature);
  for (const d of traced.trace.featureDiffs) for (const [s, e] of d.ranges) add(s, e, d.feature);
  return { out: traced.bytes, writes, reads, allocs: traced.trace.allocs, settings: traced.settings };
}

// ---------------------------------------------------------------------------------------------------------------
// analysis
// ---------------------------------------------------------------------------------------------------------------
function labelsAt(writes, s, e) { // fuse writes Map(off -> {labels}) | qol Map(off -> Set)
  const out = new Set();
  if (!writes) return out;
  for (let i = s; i < e; i++) { const w = writes.get(i); if (!w) continue; for (const l of (w.labels || w)) out.add(shortLabel(l)); }
  return out;
}
function shortLabel(l) { // "Zt#81@L5160 > tweaks.X$.cc > ..." -> keep stage + innermost class
  const parts = String(l).split(' > ');
  return parts.length > 1 ? `${parts[0]} > ${parts[parts.length - 1]}` : parts[0];
}

function classify(s, e, ctx) {
  if (s < CD_TABLE_END && e > CD_TABLE) return 'checksum-display';
  const fA = ctx.fuseAL.size > 0, fB = ctx.fuseBL.size > 0, q = ctx.qolAL.size + ctx.qolBL.size > 0;
  if (s >= STRING_TABLE && e <= STRING_TABLE + 4 * 2048) return q && (fA || fB) ? 'string-pointer (both tools)' : 'string-pointer';
  if (fA || fB) {
    if (q) return 'overlap (last writer wins)';
    return 'fuse-output-depends-on-qol-bytes';
  }
  if (q) return 'qol-output-depends-on-fuse-bytes';
  return 'unattributed';
}

function analyze({ base, F, Q, A, B, fuseA, fuseB, qolA, qolB }) {
  const diff = QH.diffRanges(A, B, 3).map(([s, e]) => {
    const ctx = { fuseAL: labelsAt(fuseA.writes, s, e), fuseBL: labelsAt(fuseB.writes, s, e), qolAL: labelsAt(qolA.writes, s, e), qolBL: labelsAt(qolB.writes, s, e) };
    let nd = 0; for (let i = s; i < e; i++) if (A[i] !== B[i]) nd++;
    return { start: gba(s), end: gba(e), len: e - s, differingBytes: nd, category: classify(s, e, ctx), base: bytesHex(base, s, e), A: bytesHex(A, s, e), B: bytesHex(B, s, e),
      fuseWritesOrderA: [...ctx.fuseAL], fuseWritesOrderB: [...ctx.fuseBL], qolWritesOrderA: [...ctx.qolAL], qolWritesOrderB: [...ctx.qolBL] };
  });
  // ChecksumDisplay (a): F and A vs B
  const cd = {
    fuseAlone: checksumDisplayReport(F, base),  // hash of Fuse's working ROM (Fuse input = clean base)
    orderA: { pairs: cdPairsFromRom(A) },       // the QoL runs after Fuse and never writes 0x08701400..2F
    orderB: checksumDisplayReport(B, Q),        // hash of Fuse's working ROM (Fuse input = QoL output)
  };
  cd.orderA.equalsFuseAlone = JSON.stringify(cd.orderA.pairs) === JSON.stringify(cd.fuseAlone.pairs);
  cd.orderB.equalsFuseAlone = JSON.stringify(cd.orderB.pairs) === JSON.stringify(cd.fuseAlone.pairs);
  cd.orderA.tableBytesEqualF = Buffer.compare(Buffer.from(A.subarray(CD_TABLE, CD_CODE_END)), Buffer.from(F.subarray(CD_TABLE, CD_CODE_END))) === 0;
  cd.orderB.codeAndHookEqualF = Buffer.compare(Buffer.from(B.subarray(CD_TABLE_END, CD_CODE_END)), Buffer.from(F.subarray(CD_TABLE_END, CD_CODE_END))) === 0 &&
    Buffer.compare(Buffer.from(B.subarray(CD_HOOK, CD_HOOK + 8)), Buffer.from(F.subarray(CD_HOOK, CD_HOOK + 8))) === 0;
  if (fuseA.writes) {
    const others = new Set(); for (const [o, w] of fuseA.writes) if ((o >= CD_TABLE && o < CD_CODE_END) || (o >= CD_HOOK && o < CD_HOOK + 8)) for (const l of w.labels) if (!l.includes('ChecksumDisplay')) others.add(l);
    cd.otherWritersOfCdRanges = [...others];
  }
  // cross reads
  const crossReads = { fuseReadsQolBytesOrderB: [], qolReadsFuseBytesOrderA: [] };
  for (const [lab, set] of fuseB.reads) {
    const offs = [...set].sort((a, b) => a - b); const rs = ranges(offs);
    const feats = new Set(); for (const o of offs) { const w = qolB.writes.get(o); if (w) for (const f of w) feats.add(f); }
    crossReads.fuseReadsQolBytesOrderB.push({ fuseStage: lab, bytes: offs.length, ranges: fmtRanges(rs), qolFeatures: [...feats] });
  }
  crossReads.fuseReadsQolBytesOrderB.sort((a, b) => b.bytes - a.bytes);
  crossReads.checksumDisplayReadsOrderB = fuseB.stat ? fuseB.stat.cdReads : null;
  const fuseAWritten = fuseA.writes ? new Set(fuseA.writes.keys()) : null;
  for (const [feat, mask] of qolA.reads) {
    const hit = []; const all = maskRanges(mask);
    for (let i = 0; i < mask.length; i++) if (mask[i] && (fuseAWritten ? fuseAWritten.has(i) : F[i] !== base[i])) hit.push(i);
    crossReads.qolReadsFuseBytesOrderA.push({ qolFeature: feat, readRanges: fmtRanges(all, 6), readBytes: all.reduce((n, [a, b]) => n + b - a, 0), fuseWrittenBytesRead: hit.length, ranges: fmtRanges(ranges(hit)) });
  }
  // write/write overlaps (same byte written by both tools)
  const overlaps = {};
  for (const [leg, fz, qz] of [['orderA', fuseA, qolA], ['orderB', fuseB, qolB]]) {
    if (!fz.writes) { overlaps[leg] = null; continue; }
    const offs = []; for (const o of qz.writes.keys()) if (fz.writes.has(o)) offs.push(o);
    offs.sort((a, b) => a - b);
    overlaps[leg] = ranges(offs).map(([s, e]) => ({ range: `${gba(s)}+${e - s}`, fuse: [...labelsAt(fz.writes, s, e)], qol: [...labelsAt(qz.writes, s, e)] }));
  }
  // pointer shadowing: string-table entries repointed by one tool whose OLD target the other tool edits
  const shadowed = [];
  for (let k = 0; k < 2048; k++) {
    const o = STRING_TABLE + 4 * k;
    const pb = u32(base, o), pf = u32(F, o), pq = u32(Q, o);
    if (pf !== pb) { // Fuse repointed entry k; in order A the QoL then edits ...
      const t = pb - G; if (t >= 0 && t < base.length) {
        const end = stringEnd(base, t); const hits = []; for (let i = t; i < end; i++) if (qolA.writes.has(i)) hits.push(i);
        if (hits.length) shadowed.push({ order: 'A (Fuse->QoL)', entry: k, oldPtr: hex(pb), newPtr: hex(pf), qolFeatures: [...labelsAt(qolA.writes, hits[0], hits[hits.length - 1] + 1)], qolEditsUnreferencedString: stringAt(A, t), stringShownInA: stringAt(A, pf - G), stringShownInB: stringAt(B, u32(B, o) - G) });
      }
    }
    if (pq !== pb) { // QoL repointed entry k; does Fuse edit the old target in order B?
      const t = pb - G; if (t >= 0 && t < base.length && fuseB.writes) {
        const end = stringEnd(base, t); const hits = []; for (let i = t; i < end; i++) if (fuseB.writes.has(i)) hits.push(i);
        if (hits.length) shadowed.push({ order: 'B (QoL->Fuse)', entry: k, oldPtr: hex(pb), newPtr: hex(pq), fuseStages: [...labelsAt(fuseB.writes, hits[0], hits[hits.length - 1] + 1)] });
      }
    }
  }
  // song table (d): entries Fuse dereferences, repointed by the QoL
  const songs = FUSE_SONGS.map((n) => ({ song: n, entry: gba(SONG_TABLE + 8 * n), base: hex(u32(base, SONG_TABLE + 8 * n)), afterQol: hex(u32(Q, SONG_TABLE + 8 * n)) })).filter((x) => x.base !== x.afterQol);
  const music = {
    fuseSongsRepointedByQol: songs.length, examples: songs.slice(0, 3),
    musicWritesOrderA: fuseA.writes ? [...fuseA.writes.values()].filter((w) => w.labels.some((l) => l.includes('MusicPitchRando'))).length : null,
    musicWritesOrderB: fuseB.writes ? [...fuseB.writes.values()].filter((w) => w.labels.some((l) => l.includes('MusicPitchRando'))).length : null,
  };
  // summary of which tool regions differ
  const summary = {
    differingRanges: diff.length, differingBytes: diff.reduce((n, d) => n + d.differingBytes, 0),
    byCategory: diff.reduce((m, d) => { m[d.category] = (m[d.category] || 0) + d.differingBytes; return m; }, {}),
    sha1: { base: sha1(base), F: sha1(F), Q: sha1(Q), A: sha1(A), B: sha1(B) },
  };
  return { summary, diff, checksumDisplay: cd, crossReads, overlaps, shadowed, music };
}

// ---------------------------------------------------------------------------------------------------------------
// one combination
// ---------------------------------------------------------------------------------------------------------------
async function runCombo(o) {
  const engine = o.engine || 'synth';
  const fuseCfg = { preset: (o.fuse && o.fuse.preset) || null, values: (o.fuse && o.fuse.values) || {}, seed: (o.fuse && o.fuse.seed) || 0, query: o.fuse && o.fuse.query };
  const qolOpts = { ...(o.qol || {}) }; delete qolOpts.debugSynthNameTables; // names are synthesised once, on the base
  const log = { engine, fill: o.fill || 'P', fuse: fuseCfg, qol: qolOpts, notes: [], warnings: [] };
  let base;
  if (engine === 'synth') {
    const S0 = fuseSession(true); // only used to read item-location tables for the [DEBUG-SYNTH] base
    const sb = synthBase(log.fill, S0.R, o.synth || {});
    base = sb.bytes; log.notes.push(...sb.notes.map((n) => '[DEBUG-SYNTH] ' + n));
  } else {
    if (!o.rom) throw new Error("engine 'real' needs a clean ROM (--rom)");
    const FH = require('./fuse-headless.js');
    base = FH.normalizeRom(o.rom);
    const c = FH.fuseChecksum(base);
    log.baseChecksum = { value: hex(c), ok: c === FH.EXPECTED_CHECKSUM, qolCrc32: QH.crc32hex(o.rom) };
    if (c !== FH.EXPECTED_CHECKSUM && !o.debugSkipChecksum) throw new Error(`base ROM checksum ${hex(c)} != ${hex(FH.EXPECTED_CHECKSUM)} (not a clean ROM); --debug-skip-checksum to override (DEBUG)`);
  }
  // order A: Fuse -> QoL
  const fuseRun = async (input, leg, watch) => engine === 'synth'
    ? runFuseSynth(input, fuseCfg, { watch, reuse: !!o.reuseSession })
    : runFuseReal(input, fuseCfg, { policy: leg === 'B' ? 'warn' : 'refuse', debugSkip: o.debugSkipChecksum, fuseEngine: o.fuseEngine });
  const fuseA = await fuseRun(base, 'A', null);
  const F = fuseA.out;
  const qolA = runQol(F, qolOpts);
  const A = qolA.out;
  // order B: QoL -> Fuse (watch every byte the QoL wrote, plus the first 16 bytes of every new pointer target
  // in the song and string tables, so that dereferences of QoL pointers are visible)
  const qolB = runQol(base, qolOpts);
  const Q = qolB.out;
  const watch = new Uint8Array(ROM_SIZE);
  for (const off of qolB.writes.keys()) if (off < ROM_SIZE) watch[off] = 1;
  for (let i = 0; i < ROM_SIZE; i++) if (Q[i] !== base[i]) watch[i] = 1;
  const tgt = (p) => { const t = p - G; if (t >= 0 && t + 16 <= ROM_SIZE) watch.fill(1, t, t + 16); };
  for (let n = 0; n < 512; n++) { const off = SONG_TABLE + 8 * n; if (u32(Q, off) !== u32(base, off)) tgt(u32(Q, off)); }
  for (let k = 0; k < 2048; k++) { const off = STRING_TABLE + 4 * k; if (u32(Q, off) !== u32(base, off)) tgt(u32(Q, off)); }
  const fuseB = await fuseRun(Q, 'B', watch);
  const B = fuseB.out;
  if (engine === 'real') { log.fuseLogA = { warnings: fuseA.log.warnings, checksum: fuseA.log.checksum }; log.fuseLogB = { warnings: fuseB.log.warnings, checksum: fuseB.log.checksum }; }
  const res = analyze({ base, F, Q, A, B, fuseA, fuseB, qolA, qolB });
  res.log = log;
  res.fuse = {
    orderA: { fatal: fuseA.fatal, ms: fuseA.ms, statementErrors: fuseA.errors, bytesWritten: fuseA.writes ? fuseA.writes.size : null, consoleLines: fuseA.console.length },
    orderB: { fatal: fuseB.fatal, ms: fuseB.ms, statementErrors: fuseB.errors, bytesWritten: fuseB.writes ? fuseB.writes.size : null, consoleLines: fuseB.console.length },
    sameConsole: JSON.stringify(fuseA.console) === JSON.stringify(fuseB.console),
    effective: fuseA.effective,
  };
  res.qol = { orderA: { bytesWritten: qolA.writes.size }, orderB: { bytesWritten: qolB.writes.size }, settings: qolB.settings };
  res.bytes = { base, F, Q, A, B };
  return res;
}

// ---------------------------------------------------------------------------------------------------------------
// matrix (configurations of docs/re/combo-order.md)
// ---------------------------------------------------------------------------------------------------------------
const MATRIX = [
  { id: 'defaults', fuse: { values: {}, seed: 12345 }, qol: {} },
  { id: 'CopperSoul2026+qol:CopperSoul', fuse: { preset: 'CopperSoul2026', seed: 12345 }, qol: { preset: 'CopperSoul' } },
  { id: 'CopperSoul2024+qol:CopperSoul', fuse: { preset: 'CopperSoul2024', seed: 12345 }, qol: { preset: 'CopperSoul' } },
  { id: 'IronSoul+qol:IronSoul', fuse: { preset: 'IronSoul', seed: 12345 }, qol: { preset: 'IronSoul' } },
  { id: 'CopperSoul2026+qol:IronSoul (weaponstat + weapon bans)', fuse: { preset: 'CopperSoul2026', seed: 12345 }, qol: { preset: 'IronSoul' } },
  { id: 'weaponstat=Random+qol:IronSoul', fuse: { values: { weaponstat: 'Random' }, seed: 12345 }, qol: { preset: 'IronSoul' } },
  { id: 'music=RandomSafe+qol:muteBGM', fuse: { values: { music: 'RandomSafe' }, seed: 12345 }, qol: { muteBGM: true } },
  { id: 'obfPickups+qol:CopperSoul (All bosses)', fuse: { values: { obfPickups: true }, seed: 12345 }, qol: { preset: 'CopperSoul' } },
  { id: 'palette=Mode1.5+qol:Shanoa+Doppelganger', fuse: { values: { palette: 'Mode1.5', music: 'RandomSafe' }, seed: 12345 }, qol: { character: 'SHANOA', enableDoppelganger: true } },
  { id: 'SGLive2025_StatSpiral+qol:CopperSoul', fuse: { preset: 'SGLive2025_StatSpiral', seed: 12345 }, qol: { preset: 'CopperSoul' } },
];

function compact(res) {
  const { bytes, ...rest } = res;
  return rest;
}

function mdTables(results) {
  const out = [];
  for (const r of results) {
    out.push(`\n#### ${r.id} (fill ${r.res.log.fill})\n`);
    const s = r.res.summary;
    out.push(`A (Fuse->QoL) vs B (QoL->Fuse): **${s.differingBytes} differing bytes in ${s.differingRanges} ranges**; by category: ${Object.entries(s.byCategory).map(([k, v]) => `${k} ${v}`).join(', ') || '-'}.`);
    const cd = r.res.checksumDisplay;
    out.push(`ChecksumDisplay: F hash ${cd.fuseAlone.hashHex} (re-impl ${cd.fuseAlone.reimplementationMatches ? 'matches' : 'MISMATCH'}); A table bytes == F: ${cd.orderA.tableBytesEqualF}; B hash ${cd.orderB.hashHex} (re-impl ${cd.orderB.reimplementationMatches ? 'matches' : 'MISMATCH'}), B pairs == F pairs: ${cd.orderB.equalsFuseAlone}, B code+hook == F: ${cd.orderB.codeAndHookEqualF}. Pairs F/A: \`${JSON.stringify(cd.fuseAlone.pairs)}\`; B: \`${JSON.stringify(cd.orderB.pairs)}\`.`);
    out.push(`Fuse statement errors (synthetic data) A: ${r.res.fuse.orderA.statementErrors.map((e) => 'L' + e.line).join(' ') || 'none'}; B: ${r.res.fuse.orderB.statementErrors.map((e) => 'L' + e.line).join(' ') || 'none'}; same generation log: ${r.res.fuse.sameConsole}.`);
    out.push('');
    out.push('| range (GBA) | len | differing | category | Fuse writer(s) A / B | QoL writer(s) | A bytes | B bytes |');
    out.push('|---|---|---|---|---|---|---|---|');
    for (const d of r.res.diff.slice(0, 40)) {
      const fz = [...new Set([...d.fuseWritesOrderA, ...d.fuseWritesOrderB])];
      const sameF = JSON.stringify(d.fuseWritesOrderA) === JSON.stringify(d.fuseWritesOrderB);
      out.push(`| ${d.start}..${d.end} | ${d.len} | ${d.differingBytes} | ${d.category} | ${sameF ? fz.join('; ') || '-' : 'A: ' + (d.fuseWritesOrderA.join('; ') || '-') + ' / B: ' + (d.fuseWritesOrderB.join('; ') || '-')} | ${[...new Set([...d.qolWritesOrderA, ...d.qolWritesOrderB])].join('; ') || '-'} | \`${d.A}\` | \`${d.B}\` |`);
    }
    if (r.res.diff.length > 40) out.push(`| ... ${r.res.diff.length - 40} more ranges | | | | | | | |`);
    const cr = r.res.crossReads.fuseReadsQolBytesOrderB.filter((x) => x.bytes);
    if (cr.length) {
      out.push('\nFuse reads of QoL-written bytes in order B (excluding ChecksumDisplay, which reads all ' + r.res.crossReads.checksumDisplayReadsOrderB + ' bytes):\n');
      out.push('| Fuse stage | bytes | ranges | QoL feature(s) |'); out.push('|---|---|---|---|');
      for (const x of cr.slice(0, 25)) out.push(`| ${x.fuseStage} | ${x.bytes} | ${x.ranges} | ${x.qolFeatures.join(', ') || '(pointer target)'} |`);
    }
    const qr = r.res.crossReads.qolReadsFuseBytesOrderA;
    if (qr.length) { out.push('\nQoL reads in order A: ' + qr.map((x) => `${x.qolFeature}: read ${x.readBytes} B (${x.readRanges}), of which Fuse-written ${x.fuseWrittenBytesRead}`).join('; ')); }
    const ov = r.res.overlaps;
    out.push(`\nSame byte written by both tools: order A ${ov.orderA ? ov.orderA.length + ' ranges' + (ov.orderA.length ? ' (' + ov.orderA.slice(0, 6).map((x) => x.range + ' ' + x.fuse.join('/') + ' vs ' + x.qol.join('/')).join('; ') + ')' : '') : 'n/a'}; order B ${ov.orderB ? ov.orderB.length + ' ranges' : 'n/a'}.`);
    if (r.res.shadowed.length) {
      out.push('\nPointer shadowing (one tool edits a string that the other tool un-referenced):\n');
      out.push('| order | string # | old -> new pointer | edited by | unreferenced text after edit | text shown in A | text shown in B |'); out.push('|---|---|---|---|---|---|---|');
      for (const x of r.res.shadowed.slice(0, 20)) out.push(`| ${x.order} | ${x.entry} | ${x.oldPtr} -> ${x.newPtr} | ${(x.qolFeatures || x.fuseStages || []).join(', ')} | ${x.qolEditsUnreferencedString !== undefined ? '`' + x.qolEditsUnreferencedString + '`' : '-'} | ${x.stringShownInA !== undefined ? '`' + x.stringShownInA + '`' : '-'} | ${x.stringShownInB !== undefined ? '`' + x.stringShownInB + '`' : '-'} |`);
    }
    if (r.res.music.fuseSongsRepointedByQol) out.push(`\nSong table: ${r.res.music.fuseSongsRepointedByQol} of the ${FUSE_SONGS.length} songs Fuse's MusicPitchRando parses are repointed by the QoL (e.g. ${r.res.music.examples.map((x) => `#${x.song} ${x.base} -> ${x.afterQol}`).join(', ')}); MusicPitchRando writes: A ${r.res.music.musicWritesOrderA}, B ${r.res.music.musicWritesOrderB}.`);
  }
  return out.join('\n');
}

function matrixMd(results) {
  const fixed = fixedAcrossFills(results);
  const head = ['| configuration | fill | differing bytes / ranges | by category | ChecksumDisplay A==F / B==F | Fuse log same in both orders |', '|---|---|---|---|---|---|'];
  for (const r of results) {
    const s = r.res.summary; const cd = r.res.checksumDisplay;
    head.push(`| ${r.id} | ${r.fill} | ${s.differingBytes} / ${s.differingRanges} | ${Object.entries(s.byCategory).map(([k, v]) => `${k} ${v}`).join(', ')} | ${cd.orderA.tableBytesEqualF} / ${cd.orderB.equalsFuseAlone} | ${r.res.fuse.sameConsole} |`);
  }
  return head.join('\n') + '\n' + mdTables(results) + (Object.keys(fixed).length ? '\n\n#### Differing ranges present (overlapping) under every fill\n\n' +
    Object.entries(fixed).map(([id, x]) => `* ${id}: ${x.overlappingInAllFills} of ${x.rangesPerFill.join('/')} ranges (${x.fills.join(',')}): ${x.fixedRanges.join(', ')}`).join('\n') : '');
}

async function runMatrix({ fills = ['P'], filter = null, reuseSession = false, onResult } = {}) {
  const results = [];
  for (const fill of fills) {
    for (const c of MATRIX) {
      if (filter && !new RegExp(filter).test(c.id)) continue;
      const t0 = Date.now();
      const res = await runCombo({ fuse: c.fuse, qol: c.qol, fill, reuseSession });
      results.push({ id: c.id, fill, res });
      if (onResult) onResult(c, fill, res, Date.now() - t0);
    }
  }
  return results;
}

/**
 * Robustness across fills: a differing range of the first fill counts as "fixed" when it overlaps a differing
 * range in every other fill (endpoints may move by a byte when a value happens to be equal in both orders).
 */
function fixedAcrossFills(results) {
  const byId = new Map();
  for (const r of results) { if (!byId.has(r.id)) byId.set(r.id, []); byId.get(r.id).push(r); }
  const out = {};
  const span = (d) => [parseInt(d.start, 16), parseInt(d.end, 16)];
  for (const [id, rs] of byId) {
    if (rs.length < 2) continue;
    const lists = rs.map((r) => r.res.diff.map(span));
    const fixed = lists[0].filter(([a, b]) => lists.slice(1).every((l) => l.some(([c, e]) => c < b && a < e)));
    out[id] = { fills: rs.map((r) => r.fill), rangesPerFill: lists.map((l) => l.length), overlappingInAllFills: fixed.length, fixedRanges: fixed.slice(0, 30).map(([a, b]) => `${hex(a)}..${hex(b)}`) };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// selftest
// ---------------------------------------------------------------------------------------------------------------
async function selftest() {
  const lines = [];
  const say = (s) => { lines.push(s); console.log(s); };
  // 1) java.util.Random re-implementation against the bundle's own RNG (Ov / Ly)
  const S = fuseSession(true);
  let rngOk = true;
  for (const seed of [0, 12345, -1, 2147483647, -1899898863]) {
    const r = S.R(`Ov(${seed})`); const j = new JRandom(seed);
    for (const b of [35, 43, 27, 33, 41, 12, 256]) if (S.R('Ly')(r.N, b) !== j.nextInt(b)) rngOk = false;
  }
  say(`[1] JRandom.nextInt == bundle Ly(Ov(seed).N, bound) for 5 seeds x 7 bounds: ${rngOk}`);
  // 2) determinism: the same Fuse input twice (fresh sessions) and with a reused session
  const sb = synthBase('P', S.R);
  const a1 = runFuseSynth(sb.bytes, { preset: 'CopperSoul2026', seed: 12345 });
  const a2 = runFuseSynth(sb.bytes, { preset: 'CopperSoul2026', seed: 12345 });
  const a3 = runFuseSynth(sb.bytes, { preset: 'CopperSoul2026', seed: 12345 }, { reuse: true });
  say(`[2] Fuse synth determinism (CopperSoul2026, seed 12345, fill P): fresh==fresh ${sha1(a1.out) === sha1(a2.out)}, fresh==reused ${sha1(a1.out) === sha1(a3.out)}; statement errors: ${a1.errors.map((e) => 'L' + e.line + ' ' + e.error).join(' | ') || 'none'}`);
  // 3) ChecksumDisplay re-implementation on Fuse's own output
  const cd = checksumDisplayReport(a1.out, sb.bytes);
  say(`[3] ChecksumDisplay re-implementation matches the table written by Fuse: ${cd.reimplementationMatches} (hash ${cd.hashHex}, pairs ${JSON.stringify(cd.pairs)})`);
  // 4) QoL read observer does not change the output
  const q1 = QH.patch(sb.bytes, { preset: 'IronSoul' });
  const q2 = runQol(sb.bytes, { preset: 'IronSoul' });
  say(`[4] QoL output identical with and without the read observer: ${Buffer.compare(Buffer.from(q1), Buffer.from(q2.out)) === 0}; features with reads: ${[...q2.reads.keys()].join(', ')}`);
  QH.closeEnv();
  return lines;
}

// ---------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------
function parseQuery(q) {
  const o = {}; if (!q) return o;
  for (const p of String(q).replace(/^.*\?/, '').split('&')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i)] = p.slice(i + 1); }
  return o;
}

async function main(argv) {
  const cmd = argv[0];
  const f = {};
  for (let i = 1; i < argv.length; i++) if (argv[i].startsWith('--')) { const k = argv[i].slice(2); f[k] = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true; }
  const synth = {}; for (const k of ['items', 'names', 'strptr', 'icons', 'songs', 'rooms']) if (f['no-synth-' + k]) synth[k] = false;
  if (cmd === 'selftest') { await selftest(); return 0; }
  if (cmd === 'run') {
    const values = parseQuery(f['fuse-query']);
    const seed = f.seed !== undefined ? Number(f.seed) : values.seed !== undefined ? Number(values.seed) : 0;
    delete values.seed; delete values.v;
    let qol = {};
    if (f['qol-json']) qol = String(f['qol-json']).trim().startsWith('{') ? JSON.parse(f['qol-json']) : JSON.parse(fs.readFileSync(f['qol-json'], 'utf8'));
    if (f['qol-preset']) qol.preset = f['qol-preset'];
    const res = await runCombo({ fuse: { preset: f['fuse-preset'] || null, values, seed }, qol, fill: f.fill || 'P', engine: f.engine || 'synth', rom: f.rom ? new Uint8Array(fs.readFileSync(f.rom)) : null, fuseEngine: f['fuse-engine'] || 'direct', reuseSession: !!f['reuse-session'], debugSkipChecksum: !!f['debug-skip-checksum'], synth });
    if (f['out-dir']) { fs.mkdirSync(f['out-dir'], { recursive: true }); for (const [k, v] of Object.entries(res.bytes)) fs.writeFileSync(path.join(f['out-dir'], k + '.gba'), v); }
    if (f.json) fs.writeFileSync(f.json, JSON.stringify(compact(res), null, 1));
    console.log(mdTables([{ id: 'run', fill: f.fill || 'P', res }]));
    return 0;
  }
  if (cmd === 'matrix') {
    const fills = String(f.fills || 'P').split(',');
    const results = await runMatrix({ fills, filter: f.filter || null, reuseSession: !!f['reuse-session'], onResult: (c, fill, res, ms) => console.error(`${c.id} [${fill}] ${res.summary.differingBytes} B / ${res.summary.differingRanges} ranges ${ms} ms`) });
    if (f.json) fs.writeFileSync(f.json, JSON.stringify({ results: results.map((r) => ({ id: r.id, fill: r.fill, ...compact(r.res) })), fixedAcrossFills: fixedAcrossFills(results) }, null, 1));
    const md = matrixMd(results);
    if (f.md) fs.writeFileSync(f.md, md); else console.log(md);
    return 0;
  }
  if (cmd === 'report') { // re-render the Markdown of a saved matrix JSON without re-running
    const j = JSON.parse(fs.readFileSync(f.from, 'utf8'));
    const results = j.results.map((r) => ({ id: r.id, fill: r.fill, res: r }));
    const md = matrixMd(results);
    if (f.md) fs.writeFileSync(f.md, md); else console.log(md);
    return 0;
  }
  const lines = fs.readFileSync(__filename, 'utf8').split('\n');
  console.log(lines.slice(2, lines.findIndex((l, i) => i > 2 && l.trim() === '*/')).join('\n'));
  return 2;
}

module.exports = { runCombo, runMatrix, analyze, synthBase, runFuseSynth, runQol, fuseSettings, checksumDisplayReport, cdHash, cdPairsFromHash, cdPairsFromRom, JRandom, MATRIX, fixedAcrossFills, mdTables };

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => { try { QH.closeEnv(); } catch (_) { /* ignore */ } process.exit(c); }, (e) => { console.error(e && e.stack || e); process.exit(1); });
}
