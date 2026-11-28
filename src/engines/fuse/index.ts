// Fuse randomizer adapter: runs the ORIGINAL aosrando.surge.sh bundle (vendor/fuse, the 20260913 beta) without a DOM.
// Environment-agnostic core used by the Node tests and by the Web Worker (fuse.worker.ts).
// How it works, the injected accessor line and every minified name it uses: docs/FUSE-ENGINE.md.

import { FUSE_CHECKSUM_WARNING_PREFIX, type Bytes, type FuseEngine, type FuseGenerateRequest, type FuseGenerateResult, type FuseSettings, type NamedFile } from '../types';
import {
  prepareFuseBundle,
  defaultSha256,
  FUSE_BUNDLE_SHA256,
  FUSE_VERSION,
  instantiateFuse,
  verifyFuseBundle,
  type DOMParserLike,
  type FuseInstance,
  type Sha256Fn,
} from './bundle';
import { FUSE_CLEAN_CHECKSUM, hex32, normalizeFuseRom } from './checksum';
import { describeFuseException, FuseEngineError } from './errors';
import { bindFuseScope, type FuseRebase, type FuseScope, type IpsFile, type ScalaByteArray } from './scope';

export { FUSE_BUNDLE_SHA256, FUSE_VERSION, FUSE_NOT_INCLUDED_MESSAGE, FUSE_STUB_MARKER } from './bundle';
export type { DOMParserLike, Sha256Fn } from './bundle';
export { FUSE_CLEAN_CHECKSUM, FUSE_ROM_SIZE, fuseChecksumOf, normalizeFuseRom } from './checksum';
export { FuseEngineError, type FuseErrorCode } from './errors';
export { XmlLiteParser } from './xml-lite';

/** Result of the injected relinker (our port of Fuse's ReplaceLink, src/engines/fuse/relink). */
export interface FuseRelinkResult {
  /** Relinked image (8, 16 or 32 MiB). */
  rom: Uint8Array;
  /**
   * ReplaceLink's address converter (ReplaceLink$$anon$1): vanilla address -> address in the relinked
   * image, or undefined when the address was deleted. Fuse's RelinkRebaseConfig is built around it.
   */
  convert(addr: number): number | undefined;
  /**
   * Console lines the relinker printed during the Randomize click ("Dropping duplicate share", "Duplicate
   * retarget", "Mapping ...", "%s - %08X"); they precede Fuse's own in the spoiler. Lines the page prints when the
   * files are added (rejected files) are NOT part of the click's console: the relinker reports them in `warnings`.
   */
  log: string[];
  /**
   * false = the page would not have relinked (no object survived loading): Fuse then gets the default
   * rebase Ps().Wz and `rom` unchanged. Missing = true.
   */
  relinked?: boolean;
  /** Notes from the relinker, copied into the result's warnings. */
  warnings?: string[];
  /**
   * End of everything the relinker placed (null/missing when not relinked). Used only to warn about the
   * original's latent overlap of relinked data with Fuse's free space (docs/RELINK.md "Latent bug"); the bytes
   * are unaffected.
   */
  imageEnd?: number | null;
}

/** Receives the 8 MiB-normalised input and the relink objects exactly as given in FuseUserPatches. */
export type FuseRelinkFn = (rom: Uint8Array, objects: NamedFile[]) => Promise<FuseRelinkResult>;

export interface CreateFuseEngineOptions {
  /** Text of vendor/fuse/aosrando-opt-bundle.js (UTF-8 decoded). */
  bundleText: string;
  /** XML parser given to the bundle as `DOMParser`. Default: our XmlLiteParser (no DOM needed). */
  domParser?: DOMParserLike;
  /** Relinker for patches.mode === 'relink'. Without it, relink requests fail with RELINK_UNAVAILABLE. */
  relink?: FuseRelinkFn;
  /** Default: WebCrypto (browser, worker, Node 18+), else node:crypto. */
  sha256?: Sha256Fn;
  /**
   * DEVELOPMENT ONLY: accept a bundle whose sha256 is not FUSE_BUNDLE_SHA256 (e.g. to try a Fuse
   * update against the golden data). The scope checks still apply; every result carries a warning.
   */
  allowUnknownBundle?: boolean;
}

export interface FuseOptionDescription {
  key: string;
  values: string[];
  default: string;
}

export interface FuseBundleDescription {
  version: string;
  /** The 41 options in share-link order, with every value name as Fuse spells it. */
  options: FuseOptionDescription[];
  /** The 30 presets in dropdown order; options holds all 41 keys (value names as in share links). */
  presets: Array<{ name: string; options: Record<string, string> }>;
}

export interface FuseRunTimings {
  /** Evaluating the bundle (webpack + Scala.js init + Qn() graphml data) for this run. 0 when the pre-built instance was used. */
  instanceMs: number;
  /** Settings, IPS and Randomizer.randomize. */
  generateMs: number;
}

export interface FuseCoreEngine extends FuseEngine {
  /** Options and presets read from the bundle itself (for cross-checking our own tables). */
  describe(): FuseBundleDescription;
  /** Timings of the last generate() call (for docs/FUSE-ENGINE.md performance notes). */
  readonly lastTimings: FuseRunTimings | null;
}

/** Prefix of the warning added when the input fails Fuse's checksum (shared contract, src/engines/types.ts). */
export { FUSE_CHECKSUM_WARNING_PREFIX };

/**
 * Lowest address of Fuse's free space (docs/re/fuse-patches.md §3): DoubleChaos copies its chaos-room lists to
 * rebased 0x08651200, 0x18 bytes after the point where the relinker appends its data; every other fixed slot and
 * the RomAllocator lie above it (always written: 0x08701400 ChecksumDisplay and up). docs/RELINK.md "Latent bug".
 */
const FUSE_FREE_SPACE_BASE = 0x08651200;
const ROM_BASE = 0x08000000;
/** How many overwritten ranges a warning lists by address. */
const MAX_LISTED_RANGES = 6;

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export async function createFuseEngine(opts: CreateFuseEngineOptions): Promise<FuseCoreEngine> {
  if (typeof opts?.bundleText !== 'string') throw new TypeError('createFuseEngine: bundleText must be a string');
  const sha = await verifyFuseBundle(opts.bundleText, opts.sha256 ?? defaultSha256, !!opts.allowUnknownBundle);
  const prepared = prepareFuseBundle(opts.bundleText);
  const domParser = opts.domParser;
  const fresh = (): { inst: FuseInstance; S: FuseScope } => {
    const inst = instantiateFuse(prepared, domParser);
    return { inst, S: bindFuseScope(inst) };
  };
  // The base instance answers version/checksum/describe and serves the FIRST generation; every
  // later generate() evaluates a fresh instance (see generate()).
  const base = fresh();
  const version = base.S.version();
  if (version !== FUSE_VERSION && !opts.allowUnknownBundle) {
    throw new FuseEngineError('BUNDLE_MISMATCH', `Fuse bundle reports version ${version}, expected ${FUSE_VERSION}`);
  }
  const unknownBundleWarning =
    sha !== FUSE_BUNDLE_SHA256 ? `DEVELOPMENT: unverified Fuse bundle (sha256 ${sha}, version ${version}); output is not proven identical to the original site` : null;
  let baseUnused = true;
  let lastTimings: FuseRunTimings | null = null;

  return {
    version,
    bundleSha256: sha,
    get lastTimings() {
      return lastTimings;
    },
    checksum(rom: Bytes): number {
      return base.S.checksum(normalizeFuseRom(rom));
    },
    describe(): FuseBundleDescription {
      return describeBundle(base.S);
    },
    async generate(req: FuseGenerateRequest): Promise<FuseGenerateResult> {
      const seed = validateRequest(req);
      const rom8 = normalizeFuseRom(req.rom);
      const patches = req.patches ?? { mode: 'none' };
      const warnings: string[] = unknownBundleWarning ? [unknownBundleWarning] : [];

      // Relink runs before randomization, like the click handler (pretty/fuse.js 6426-6957). With an
      // empty object list the page keeps the default rebase (6958), so the relinker is not called.
      let relinked: FuseRelinkResult | null = null;
      if (patches.mode === 'relink' && patches.objects.length > 0) {
        if (!opts.relink) throw new FuseEngineError('RELINK_UNAVAILABLE', 'Relink patches need the relinker, which is not available in this build');
        try {
          relinked = await opts.relink(rom8.slice(), patches.objects);
        } catch (e) {
          if (e instanceof FuseEngineError) throw e;
          // The relinker port attaches the lines printed before the failure as `log`.
          const log = (e as { log?: unknown }).log;
          throw new FuseEngineError('RELINK_FAILED', `Relink failed: ${e instanceof Error ? e.message : String(e)}`, {
            cause: e,
            ...(Array.isArray(log) ? { spoiler: log.map(String) } : {}),
          });
        }
        warnings.push(...(relinked.warnings ?? []));
      }
      const relinkLog = relinked?.log ?? [];
      // relinked === false: the page would not have relinked (nothing survived loading) -> default rebase.
      const useRelink = relinked !== null && relinked.relinked !== false;

      // A bundle instance that has never run a generation: Scala.js singletons, the identity-hash
      // counter and Qn() data are per instance (docs/re/fuse-pipeline.md §13).
      const t0 = now();
      const { inst, S } = baseUnused ? base : fresh();
      const instanceMs = baseUnused ? 0 : now() - t0;
      baseUnused = false;
      const t1 = now();

      const indices = optionIndices(S, req.settings, warnings);
      const settings = S.buildSettings(seed, indices);
      // Same verdict the page renders after loading the file (pretty/fuse.js 6012, 6037).
      const sum = S.checksum(rom8);
      if (sum !== FUSE_CLEAN_CHECKSUM) {
        warnings.push(`${FUSE_CHECKSUM_WARNING_PREFIX}: input ${hex32(sum)}, clean USA ROM ${hex32(FUSE_CLEAN_CHECKSUM)} (the original page only warns)`);
      }

      let rom: ScalaByteArray = S.byteArray(useRelink && relinked ? relinked.rom : rom8);
      let after: IpsFile[] = [];
      if (patches.mode === 'ips') {
        // The page parses each file when it is added and drops the ones IPSFile rejects (5586-5606).
        const before = parseIpsList(S, patches.before, 'Before', warnings);
        after = parseIpsList(S, patches.after, 'After', warnings);
        for (const ips of before) rom = S.applyIps(ips, rom);
      }
      const rebase: FuseRebase = useRelink && relinked ? S.relinkRebase(relinked.convert) : S.defaultRebase();

      const logStart = inst.console.length;
      let out: ScalaByteArray;
      try {
        out = withShortStackTraces(() => S.randomize(rom, settings, rebase));
      } catch (e) {
        const { fuseClass, message } = describeFuseException(e);
        throw new FuseEngineError('GENERATION_FAILED', `Fuse randomizer failed: ${fuseClass}: ${message}`, {
          fuseClass,
          spoiler: [...relinkLog, ...inst.console.slice(logStart)],
          cause: e,
        });
      }
      const spoiler = [...relinkLog, ...inst.console.slice(logStart)];
      if (useRelink && relinked) warnings.push(...relinkOverlapWarnings(S, indices, relinked, out.b));
      for (const ips of after) out = S.applyIps(ips, out);
      lastTimings = { instanceMs, generateMs: now() - t1 };
      return {
        rom: toBytes(out),
        filename: 'aosrand_' + seed + '.gba', // pretty/fuse.js 6991
        spoiler,
        warnings,
      };
    },
  };
}

/**
 * Fuse's music randomizer throws (and catches) many Scala exceptions, and V8 captures up to
 * Error.stackTraceLimit frames for each. Browsers and the oracle's node:vm realm use 10; hosts may
 * raise it (at 100 the music randomizer took 5.2 s instead of 1.9 s). Fuse never reads stack traces (no stack lines in
 * any of the 918 golden logs), so the limit is clamped to 10 for the synchronous randomizer call
 * and restored right after; nothing else can observe it in between.
 */
function withShortStackTraces<T>(fn: () => T): T {
  const E = Error as { stackTraceLimit?: number };
  const prev = E.stackTraceLimit;
  const clamp = typeof prev === 'number' && prev > 10;
  if (clamp) {
    try {
      E.stackTraceLimit = 10;
    } catch {
      /* not writable: run as is */
    }
  }
  try {
    return fn();
  } finally {
    if (clamp) {
      try {
        E.stackTraceLimit = prev;
      } catch {
        /* ignore */
      }
    }
  }
}

function validateRequest(req: FuseGenerateRequest): number {
  if (!req || !(req.rom instanceof Uint8Array)) throw new FuseEngineError('BAD_REQUEST', 'generate: rom must be a Uint8Array');
  const seed = req.settings?.seed;
  if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < -2147483648 || seed > 2147483647) {
    throw new FuseEngineError('BAD_REQUEST', `generate: seed must be a signed 32-bit integer, got ${String(seed)}`);
  }
  const p = req.patches;
  if (p && p.mode !== 'none' && p.mode !== 'ips' && p.mode !== 'relink') throw new FuseEngineError('BAD_REQUEST', 'generate: unknown patches.mode');
  return seed | 0;
}

/** Share-link semantics (docs/re/fuse-pipeline.md §5.1): present key -> opt.Fc(value), else opt.$b(). */
function optionIndices(S: FuseScope, settings: FuseSettings, warnings: string[]): number[] {
  const given = settings.options ?? {};
  const defs = S.options();
  const known = new Set(defs.map((d) => d.Nb()));
  for (const k of Object.keys(given)) {
    if (!known.has(k) && k !== 'v' && k !== 'seed') warnings.push(`Unknown Fuse option "${k}" ignored`);
  }
  return defs.map((d) => {
    const key = d.Nb();
    if (!Object.prototype.hasOwnProperty.call(given, key)) return d.$b();
    const value = String(given[key]);
    const index = d.Fc(value);
    // Fuse silently falls back to the default for unknown values (and reads booleans case-insensitively).
    if (d.Ec(index).toLowerCase() !== value.toLowerCase()) warnings.push(`Fuse option ${key}: unknown value "${value}", Fuse uses "${d.Ec(index)}"`);
    return index;
  });
}

/**
 * Runs [start, end) of offsets in [from, to) where a and b differ. Runs separated by at most `gap` equal bytes are
 * merged: a byte Fuse wrote with the value already there splits its block otherwise.
 */
function changedRanges(a: ArrayLike<number>, b: ArrayLike<number>, from: number, to: number, gap = 0): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const end = Math.min(to, a.length, b.length);
  for (let i = Math.max(0, from); i < end; i++) {
    if (a[i] === b[i]) continue;
    const start = i;
    while (i < end && a[i] !== b[i]) i++;
    const last = out[out.length - 1];
    if (last && start - last[1] <= gap) last[1] = i;
    else out.push([start, i]);
  }
  return out;
}

/** Equal bytes inside one overwritten block that still count as part of it (relinkOverlapWarnings). */
const OVERWRITE_GAP = 16;

/**
 * The original's overlap of relinked data with Fuse's free space, reproduced byte for byte; we only tell the user.
 * Fuse rebases its free space to convert(0x08651200) and up, right behind the relinker's appended data, and writes
 * there on every seed (ChecksumDisplay, the vanilla fixes and the allocator from rebased 0x08701400; DoubleChaos,
 * StartTeleport, ShopSouls, ... from lower slots depending on the options). Any relinked byte at or above that point
 * that the randomizer changed was overwritten. chaos=Double is reported whenever the data reaches its base, as it
 * writes from the very first byte of the free space.
 */
function relinkOverlapWarnings(S: FuseScope, indices: number[], r: FuseRelinkResult, out: ArrayLike<number>): string[] {
  if (r.imageEnd == null) return [];
  const base = r.convert(FUSE_FREE_SPACE_BASE);
  if (base === undefined || r.imageEnd <= base) return [];
  const defs = S.options();
  const i = defs.findIndex((d) => d.Nb() === 'chaos');
  const doubleChaos = i >= 0 && defs[i]!.Ec(indices[i]!) === 'Double';
  // Image index = address - 0x08000000 (Int8 vs Uint8 views: compare the low bytes).
  const relinkedBytes = new Int8Array(r.rom.buffer, r.rom.byteOffset, r.rom.length);
  const ranges = changedRanges(relinkedBytes, out, (base - ROM_BASE) | 0, (r.imageEnd - ROM_BASE) | 0, OVERWRITE_GAP);
  if (!doubleChaos && ranges.length === 0) return [];
  const bytes = ranges.reduce((n, [s, e]) => n + e - s, 0);
  const listed = ranges.slice(0, MAX_LISTED_RANGES).map(([s, e]) => `${hex32(ROM_BASE + s)}-${hex32(ROM_BASE + e - 1)}`);
  const more = ranges.length > MAX_LISTED_RANGES ? ` and ${ranges.length - MAX_LISTED_RANGES} more` : '';
  const overwritten = ranges.length
    ? ` Fuse's own patches overwrite ${ranges.length} range${ranges.length === 1 ? '' : 's'} of it (${bytes} byte${bytes === 1 ? '' : 's'}): ${listed.join(', ')}${more}.`
    : '';
  const moved = base === FUSE_FREE_SPACE_BASE ? '' : `, Fuse's ${hex32(FUSE_FREE_SPACE_BASE)} after relinking`;
  const where = doubleChaos ? `past where Double Chaos writes its room lists (${hex32(base)})` : `past the start of Fuse's free space (${hex32(base)}${moved})`;
  return [
    `Relink data ends at ${hex32(r.imageEnd)}, ${where}.${overwritten} ` +
      'The original randomizer overlaps them the same way; the output matches it, but ' +
      (doubleChaos ? 'the relinked code or data there, or the chaos rooms, may misbehave.' : 'the relinked code or data there is broken and may crash the game.'),
  ];
}

function parseIpsList(S: FuseScope, files: NamedFile[], slot: string, warnings: string[]): IpsFile[] {
  const out: IpsFile[] = [];
  for (const f of files) {
    try {
      out.push(S.parseIps(f.bytes));
    } catch (e) {
      const { fuseClass } = describeFuseException(e);
      warnings.push(`IPS patch "${f.name}" (${slot}) rejected by Fuse's IPS reader (${fuseClass}); skipped like on the original page`);
    }
  }
  return out;
}

function toBytes(a: ScalaByteArray): Uint8Array {
  const v = a.b;
  // Hand out a Uint8Array that owns its whole buffer, so it can be transferred from a worker.
  if (v.byteOffset === 0 && v.byteLength === v.buffer.byteLength) return new Uint8Array(v.buffer as ArrayBuffer);
  return new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice();
}

function describeBundle(S: FuseScope): FuseBundleDescription {
  const defs = S.options();
  const valuesOf = (d: (typeof defs)[number]): string[] => {
    // Ec(i) is defined for 0..n-1; probe until the name repeats or the call fails.
    const vals: string[] = [];
    for (let i = 0; i < 64; i++) {
      let name: string;
      try {
        name = d.Ec(i);
      } catch {
        break;
      }
      if (typeof name !== 'string' || d.Fc(name) !== i) break;
      vals.push(name);
    }
    return vals;
  };
  return {
    version: S.version(),
    options: defs.map((d) => ({ key: d.Nb(), values: valuesOf(d), default: d.Ec(d.$b()) })),
    presets: S.presets().map(({ name, settings }) => ({
      name,
      options: Object.fromEntries(defs.map((d) => [d.Nb(), d.Ec(d.Gc(settings))])),
    })),
  };
}
