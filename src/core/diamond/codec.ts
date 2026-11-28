// DiamondSoul share-link codec (docs/SHARE-LINKS.md "DiamondSoul", docs/DIAMONDSOUL.md "Links").
//
//   ds=1      master switch (unchanged: a ds=1 link without dso still gives the unchanged ROM)
//   dso=...   every mod's switch and parameters (QoL byte codec: "0" + base64url or "1" + run-length)
//   dsdbg=... the test-only mods (the boss gym); dev builds read all of it, production builds the gym (practice) alone
//
// Binary layout (both keys): byte 0 = DSO_VERSION, byte 1 = flags (bit 0: marker re-stamp off), then one record per
// mod that is on or has a non-default parameter: [mod code u8][payload length varint][payload], payload =
// [flags u8 (bit 0 = on)] + every parameter in registry order: bool u8, int zigzag varint, choice u8 index,
// multi varint bitmask, bossMap one u8 choice index per boss. A record of an unknown mod is skipped; missing trailing
// parameters take their defaults, so params appended later stay readable by both sides.

import type { DiamondSettings, DsBoss, DsModId, DsParamValue } from '../../engines/types';
import { decodeQolBytes, encodeQolBytes } from '../qol/codec';
import { DS_MODS, dsMod, dsModByCode, paramDefault, type DsModDef, type DsParamDef } from './registry';
import { compactDiamondSettings, modIsDefault, normalizeDiamondSettings, normalizeParam, type NormalizedDiamondSettings } from './settings';

export const DSO_VERSION = 1;
const FLAG_NO_RESTAMP = 1;

// ------------------------------------------------------------------------------------------------ bytes
function pushVarint(out: number[], v: number): void {
  let x = v >>> 0;
  while (x >= 0x80) {
    out.push((x & 0x7f) | 0x80);
    x >>>= 7;
  }
  out.push(x);
}
const zigzag = (n: number) => ((n << 1) ^ (n >> 31)) >>> 0;
const unzigzag = (z: number) => (z >>> 1) ^ -(z & 1);

class Reader {
  pos = 0;
  constructor(
    readonly b: Uint8Array,
    readonly end = b.length,
  ) {}
  get left(): number {
    return this.end - this.pos;
  }
  u8(): number {
    if (this.pos >= this.end) throw new Error('truncated');
    return this.b[this.pos++]!;
  }
  varint(): number {
    let v = 0;
    let shift = 0;
    for (;;) {
      const c = this.u8();
      v |= (c & 0x7f) << shift;
      if (!(c & 0x80)) return v >>> 0;
      shift += 7;
      if (shift > 28) throw new Error('varint too long');
    }
  }
}

function encodeParam(out: number[], p: DsParamDef, v: DsParamValue): void {
  switch (p.kind) {
    case 'bool':
      out.push(v ? 1 : 0);
      return;
    case 'int':
      pushVarint(out, zigzag(v as number));
      return;
    case 'choice':
      out.push(Math.max(0, p.choices.findIndex((c) => c.value === v)));
      return;
    case 'multi': {
      let mask = 0;
      for (const x of v as string[]) {
        const i = p.choices.findIndex((c) => c.value === x);
        if (i >= 0) mask |= 1 << i;
      }
      pushVarint(out, mask);
      return;
    }
    case 'bossMap':
      for (const b of p.bosses) out.push(Math.max(0, p.choices.findIndex((c) => c.value === (v as Record<string, string>)[b])));
      return;
  }
}

function decodeParam(r: Reader, p: DsParamDef, bad: () => void): DsParamValue {
  const pick = (i: number) => {
    const c = p.kind === 'choice' || p.kind === 'multi' || p.kind === 'bossMap' ? p.choices[i] : undefined;
    if (!c) bad();
    return c?.value;
  };
  switch (p.kind) {
    case 'bool':
      return r.u8() !== 0;
    case 'int':
      return unzigzag(r.varint());
    case 'choice':
      return pick(r.u8()) ?? p.default;
    case 'multi': {
      const mask = r.varint();
      return p.choices.filter((_, i) => mask & (1 << i)).map((c) => c.value);
    }
    case 'bossMap': {
      const out: Partial<Record<DsBoss, string>> = {};
      for (const b of p.bosses) out[b] = pick(r.u8()) ?? p.default[b]!;
      return out;
    }
  }
}

function encodeRecords(n: NormalizedDiamondSettings, mods: readonly DsModDef[]): number[] {
  const out: number[] = [];
  for (const def of mods) {
    const m = n.mods[def.id];
    if (modIsDefault(def, m)) continue;
    const payload: number[] = [m.enabled ? 1 : 0];
    for (const p of def.params) encodeParam(payload, p, m.params[p.id]!);
    out.push(def.code);
    pushVarint(out, payload.length);
    out.push(...payload);
  }
  return out;
}

const NON_TEST = DS_MODS.filter((m) => !m.testOnly);
const TEST = DS_MODS.filter((m) => m.testOnly);
/** The test-only mods production builds read too (the boss gym, for practice). */
const PRACTICE = TEST.filter((m) => m.practice);

/** The binary form of the non-test part (dso) and of the test part (dsdbg); null when that part is all default. */
export function diamondLinkBytes(s: DiamondSettings | null | undefined): { dso: Uint8Array | null; dsdbg: Uint8Array | null } {
  const n = normalizeDiamondSettings(s);
  const head = [DSO_VERSION, n.restampMarkers ? 0 : FLAG_NO_RESTAMP];
  const main = encodeRecords(n, NON_TEST);
  const test = encodeRecords(n, TEST);
  return {
    dso: main.length || !n.restampMarkers ? Uint8Array.from([...head, ...main]) : null,
    dsdbg: test.length ? Uint8Array.from([DSO_VERSION, 0, ...test]) : null,
  };
}

/** `dso` and `dsdbg` values for a share link (null = leave the key out). */
export function encodeDiamondLink(s: DiamondSettings | null | undefined): { dso: string | null; dsdbg: string | null } {
  const b = diamondLinkBytes(s);
  return { dso: b.dso ? encodeQolBytes(b.dso) : null, dsdbg: b.dsdbg ? encodeQolBytes(b.dsdbg) : null };
}

/** Canonical bytes of everything that changes the ROM (the header's settings hash). */
export function canonicalDiamondBytes(s: DiamondSettings | null | undefined): Uint8Array {
  const b = diamondLinkBytes(s);
  const dso = b.dso ?? Uint8Array.from([DSO_VERSION, 0]);
  const dsdbg = b.dsdbg ?? new Uint8Array(0);
  const out = new Uint8Array(dso.length + dsdbg.length);
  out.set(dso, 0);
  out.set(dsdbg, dso.length);
  return out;
}

function fnv1a(bytes: Iterable<number>): number {
  let h = 0x811c9dc5;
  for (const c of bytes) {
    h ^= c;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** FNV-1a 32 of the canonical bytes of the whole settings (the link's identity; not what the header carries). */
export function diamondSettingsHash(s: DiamondSettings | null | undefined): number {
  return fnv1a(canonicalDiamondBytes(s));
}

/** One mod in the applied-settings hash: its parameters were read by the engine; `applied` = its own effect ran. */
export interface DsHashedMod {
  readonly id: DsModId;
  readonly applied: boolean;
}

/**
 * Canonical bytes of what the engine applied (the header's settings hash; docs/DIAMONDSOUL.md "Output"):
 * [DSO_VERSION, flags (bit 0: marker re-stamp off)], then one record per mod whose parameters the engine read, in
 * registry order: [code u8][payload length varint][applied u8][parameters, as in the link]. An applied mod
 * contributes every parameter; the owner of a shared module that is in use but itself off contributes only its
 * module-wide parameters (DsParamDef.moduleWide: what its module reads). Parameters of every other mod, and test-only
 * records a production run ignored, are not part of it, so two runs with the same effect get the same header and the
 * same naming-screen markers.
 */
export function appliedDiamondBytes(n: NormalizedDiamondSettings, mods: readonly DsHashedMod[]): Uint8Array {
  const out: number[] = [DSO_VERSION, n.restampMarkers ? 0 : FLAG_NO_RESTAMP];
  for (const def of DS_MODS) {
    const m = mods.find((x) => x.id === def.id);
    if (!m) continue;
    const payload: number[] = [m.applied ? 1 : 0];
    for (const p of def.params) if (m.applied || p.moduleWide) encodeParam(payload, p, n.mods[def.id].params[p.id]!);
    out.push(def.code);
    pushVarint(out, payload.length);
    out.push(...payload);
  }
  return Uint8Array.from(out);
}

/** FNV-1a 32 of appliedDiamondBytes: the settings hash the engine writes into the DiamondSoul header. */
export function diamondAppliedHash(n: NormalizedDiamondSettings, mods: readonly DsHashedMod[]): number {
  return fnv1a(appliedDiamondBytes(n, mods));
}

function decodeBytes(text: string, key: string, warnings: string[]): Uint8Array | null {
  try {
    const v = decodeQolBytes(text);
    if (typeof v === 'string') throw new Error('bad prefix');
    return v;
  } catch {
    warnings.push(`The link's ${key}= value cannot be read; DiamondSoul mods from it are left off.`);
    return null;
  }
}

function decodeRecords(bytes: Uint8Array, key: string, into: NormalizedDiamondSettings, allowed: readonly DsModDef[], warnings: string[]): boolean {
  const r = new Reader(bytes);
  const version = r.u8();
  if (version !== DSO_VERSION) {
    warnings.push(`The link's ${key}= uses DiamondSoul layout ${version}, this tool reads layout ${DSO_VERSION}; DiamondSoul mods from it are left off.`);
    return false;
  }
  const flags = r.u8();
  if (key === 'dso') into.restampMarkers = !(flags & FLAG_NO_RESTAMP);
  let newer = false;
  let badValue = false;
  /** Reasons of retired mods / parameters the link still sets (one warning each). */
  const retired = new Set<string>();
  while (r.left > 0) {
    const code = r.u8();
    const len = r.varint();
    if (len > r.left) throw new Error('truncated');
    const end = r.pos + len;
    const def = dsModByCode(code);
    if (!def || !allowed.includes(def)) {
      newer = true;
      r.pos = end;
      continue;
    }
    const sub = new Reader(bytes, end);
    sub.pos = r.pos;
    const enabled = (sub.u8() & 1) === 1;
    const params: Record<string, DsParamValue> = { ...into.mods[def.id].params };
    /** A module-wide parameter away from its default (it changed the ROM even while the mod was off). */
    let wideSet = false;
    for (const p of def.params) {
      if (sub.left <= 0) break;
      const raw = decodeParam(sub, p, () => (badValue = true));
      if (p.moduleWide && JSON.stringify(raw) !== JSON.stringify(paramDefault(p))) wideSet = true;
      // a retired parameter keeps its default (normalization); a link made before, with the mod on, is told so
      if (p.retired && enabled && !def.retired && JSON.stringify(raw) !== JSON.stringify(paramDefault(p))) retired.add(p.retired);
      // a retired choice (the speed tag's arrow glyphs) becomes the default (normalization); told likewise
      if (p.kind === 'choice' && enabled && !def.retired && !p.retired) {
        const why = p.choices.find((c) => c.value === raw)?.retired;
        if (why) retired.add(why);
      }
      params[p.id] = normalizeParam(p, raw);
    }
    if (sub.left > 0) newer = true;
    if (def.retired) {
      // a retired mod stays off with its defaults (normalization); a link that switches it on is told so, and so is
      // one that kept it off but changed a module-wide parameter (the retired owner of a shared module: Windy / bouncy
      // arenas' "Shared:" settings applied to the boss challenges' arena effects)
      if (enabled || wideSet) retired.add(def.retired);
      r.pos = end;
      continue;
    }
    into.mods[def.id] = { enabled, params };
    r.pos = end;
  }
  if (newer) warnings.push(`The link's ${key}= holds DiamondSoul settings this version does not know (a newer tool?); they are ignored.`);
  if (badValue) warnings.push(`The link's ${key}= holds an unknown DiamondSoul choice; the default is used for it.`);
  for (const why of retired) warnings.push(`This link was made before a DiamondSoul change: ${why}`);
  return true;
}

export interface DiamondLinkInput {
  ds: string | null;
  dso: string | null;
  dsdbg: string | null;
}

/**
 * Reads ds / dso / dsdbg. Returns null when the link has none of them (DiamondSoul off). `allowTest` = dev build:
 * otherwise only the practice mods of dsdbg (the boss gym) are read, without their dev-only parameters.
 */
export function decodeDiamondLink(input: DiamondLinkInput, opts: { allowTest?: boolean } = {}): { settings: DiamondSettings | null; warnings: string[] } {
  const warnings: string[] = [];
  const { ds, dso, dsdbg } = input;
  if (ds === null && dso === null && dsdbg === null) return { settings: null, warnings };
  if (ds !== null && ds !== '1' && ds !== '0') warnings.push(`Unknown ds=${ds}; expected 1 (DiamondSoul on) or 0 (off).`);
  const enabled = ds === '1';
  if (dso === null && dsdbg === null) return { settings: enabled ? { enabled: true } : null, warnings };
  const n = normalizeDiamondSettings({ enabled });
  const read = (text: string, key: 'dso' | 'dsdbg', allowed: readonly DsModDef[]) => {
    const bytes = decodeBytes(text, key, warnings);
    if (!bytes) return;
    try {
      decodeRecords(bytes, key, n, allowed, warnings);
    } catch {
      warnings.push(`The link's ${key}= value is damaged; the DiamondSoul settings read so far are kept.`);
    }
  };
  if (dso !== null) read(dso, 'dso', NON_TEST);
  if (dsdbg !== null) {
    if (opts.allowTest) read(dsdbg, 'dsdbg', TEST);
    else if (PRACTICE.length) read(dsdbg, 'dsdbg', PRACTICE); // the boss gym; its dev-only parameters are dropped below
    else warnings.push('This is a test-build link (dsdbg=): its DiamondSoul test options are ignored in this build.');
  }
  // a mod another one excludes is off while that one is on (Graham always faster with Kaizo Graham): a hand-made link
  // with both gets the excluding mod alone, said as such (not as a "test variant" of a production build)
  for (const def of DS_MODS) {
    const by = def.excludedBy?.find((x) => n.mods[x.by].enabled);
    if (!by || !n.mods[def.id].enabled) continue;
    n.mods[def.id] = { ...n.mods[def.id], enabled: false };
    warnings.push(`The link switches on both ${dsMod(by.by)?.title ?? by.by} and ${def.title}; they are never combined, so ${def.title} is off.`);
  }
  const settings = compactDiamondSettings(n);
  if (!opts.allowTest) {
    // test variants of normal mods (choices and parameters marked test-only) are dev-build options too
    const stripped = compactDiamondSettings(normalizeDiamondSettings(settings, { allowTest: false }));
    if (JSON.stringify(stripped) !== JSON.stringify(settings)) {
      warnings.push('The link sets DiamondSoul test variants; this build uses the normal values instead.');
      return { settings: stripped, warnings };
    }
  }
  return { settings, warnings };
}

/** For tests and the UI: mods of a decoded settings object that are on. */
export function enabledModIds(s: DiamondSettings | null | undefined): DsModId[] {
  const n = normalizeDiamondSettings(s);
  return DS_MODS.filter((d) => n.mods[d.id].enabled).map((d) => d.id);
}
