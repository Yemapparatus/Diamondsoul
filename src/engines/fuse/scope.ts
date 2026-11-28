// Typed access to the internals of ONE Fuse bundle instance. Every minified identifier the adapter
// depends on is referenced in this file only (listed in docs/FUSE-ENGINE.md). The names are valid
// for the pinned bundle (sha256 FUSE_BUNDLE_SHA256, Qn().Hv "20260913"); bindFuseScope() checks the
// Scala class names behind them at runtime so a different bundle fails loudly instead of silently.
// Symbol map: docs/re/fuse-pipeline.md §2 and §12. The 20260913 build renamed nearly every short name
// of 20260531 (Jn() -> Qn(), IS -> YS, Zt -> ne, ...; an option's Gc was "apply" and is now the
// read-back), so names from older notes must never be reused without checking them here.

import { FuseEngineError } from './errors';
import type { FuseInstance, FuseScopeEval } from './bundle';

/** Scala Array[Byte] (`En`): the Int8Array is in field `b`. */
export interface ScalaByteArray {
  readonly b: Int8Array;
}

interface ScalaIterator<T> {
  j(): boolean; // hasNext
  i(): T; // next
}
interface ScalaIterable<T> {
  o(): ScalaIterator<T>; // iterator
}
interface ScalaTuple2<A, B> {
  y(): A; // _1
  D(): B; // _2
}
interface ScalaOption<T> {
  e(): boolean; // isEmpty
  A(): T; // get
}
interface ScalaClassData {
  readonly name: string;
}
interface ScalaObject {
  readonly $classData?: ScalaClassData;
}

/** aosrando.RandoOptions (YS): seed in Ga plus the 41 option fields. Opaque to the adapter. */
export type RandoOptions = ScalaObject & { readonly Ga: number };

/** One entry of aosrando.gui.InterfaceOptions$.Do (docs/re/fuse-pipeline.md §12). */
export interface FuseOptionDef {
  Nb(): string; // share-link key
  Fc(value: string): number; // value string -> index (unknown -> default index)
  $b(): number; // default index
  Ec(index: number): string; // index -> value string
  Dc(settings: RandoOptions, index: number): RandoOptions; // apply
  Gc(settings: RandoOptions): number; // index of this option in a RandoOptions (preset dropdown)
}

/** aosrando.IPSFile (mt). */
export type IpsFile = ScalaObject;

/** aosrando.util.RebaseConfig: w = rebase address, wB = Option-returning variant, Xn = AddrConverter. */
export interface FuseRebase extends ScalaObject {
  w(addr: number): number;
  wB(addr: number): ScalaOption<number>;
  Xn(): FuseAddrConverter;
}

/** armthumb.elf32.AddrConverter: Yc = convert (throws when unmapped), $A = Option-returning variant. */
export interface FuseAddrConverter extends ScalaObject {
  Yc(addr: number): number;
  $A(addr: number): ScalaOption<number>;
}

/** Field order of the RandoOptions constructor YS (pretty/fuse.js 22893; order of 6961). */
const RANDO_OPTIONS_FIELDS = ['Ga', 'na', 'xa', 'ha', 'wa', 'Va', 'nb', 'Wa', 'mb', 'Fa', 'Ja', 'Ea', 'Pa', 'jb', 'Sa', 'Xa', 'lb', 'ob', 'Za', 'cb', 'ib', 'kb', 'eb', 'Ia', 'Ma', 'Na', 'La', 'Ba', 'Ta', 'Ra', 'hb', 'bb', 'ua', 'Aa', 'Qa', 'Ha', 'Ka', 'Oa', 'gb', 'db', 'Ya', 'Ca'] as const;

/**
 * Expected Scala class behind each binding, read from prototypes so the check creates no lazy
 * singleton early (object-creation order stays exactly as in the original click path). A Fuse
 * update that renames the minified identifiers trips this check before anything runs.
 */
const EXPECTED_CLASSES: ReadonlyArray<[expr: string, scalaClass: string]> = [
  ['Jn.prototype', 'aosrando.AoSRandoInterface$'], // Qn()
  ['Ae.prototype', 'aosrando.gui.InterfaceOptions$'], // Ee()
  ['Tt.prototype', 'aosrando.OptionPresets$'], // jt()
  ['se.prototype', 'aosrando.SimpleChecksum$'], // Ce()
  ['Rs.prototype', 'aosrando.util.RebaseConfig$'], // Ps()
  ['Id.prototype', 'aosrando.util.ShiftRebaseConfig'], // Ps().Wz
  ['Rt.prototype', 'aosrando.PatchLoadJS$'], // Pt
  ['YS.prototype', 'aosrando.RandoOptions'],
  ['Zt.prototype', 'aosrando.Randomizer'],
  ['mt.prototype', 'aosrando.IPSFile'],
  ['Pd.prototype', 'aosrando.util.RelinkRebaseConfig'],
  ['Bb.prototype', 'armthumb.elf32.ReplaceLink$$anon$1'],
  ['En.prototype', '[B'], // Array[Byte]
  ['HK.prototype', 'scala.Some'],
  ['LK.prototype', 'scala.None$'], // NK()
  ['y_.prototype', 'java.lang.RuntimeException'], // b_()
];

/** Lazy accessors `function X(){return V||(V=new C),V}` and the class each must construct. */
const EXPECTED_ACCESSORS: ReadonlyArray<[accessor: string, ctor: string]> = [
  ['Qn', 'Jn'], ['Ee', 'Ae'], ['jt', 'Tt'], ['Ce', 'se'], ['Ps', 'Rs'], ['NK', 'LK'],
];

/**
 * Module-scope functions the adapter calls: arity and a fragment of the minified body. Class checks
 * cannot catch these (20260913 reuses `se`, the old checksum function, as the SimpleChecksum$ class).
 */
const EXPECTED_FUNCTIONS: ReadonlyArray<[name: string, arity: number, fragment: string]> = [
  ['ne', 1, '"Seed: "'], // Randomizer.randomize
  ['$t', 2, 'new En('], // IPSFile.applyTo
  ['ue', 2, 'n=305419896'], // SimpleChecksum over an Array[Byte] (seed 0x12345678)
  ['b_', 1, 'new y_'], // new RuntimeException(message)
];

type Ctor<T> = new (...args: unknown[]) => T;

export interface FuseScope {
  readonly R: FuseScopeEval;
  /** Qn().Hv */
  version(): string;
  /** ue(Ce(), rom): SimpleChecksum over the bytes as given (callers pass the 8 MiB buffer). */
  checksum(bytes: Uint8Array): number;
  /** The 41 option definitions in share-link order (Ee().Do). */
  options(): FuseOptionDef[];
  /** The 30 presets (jt().sz) in dropdown order. */
  presets(): Array<{ name: string; settings: RandoOptions }>;
  /**
   * RandoOptions built like the "Randomize" click handler (pretty/fuse.js 6959-6961): a new YS with
   * the seed and default fields, then opt.Dc folded over the 41 options in order.
   */
  buildSettings(seed: number, indices: readonly number[]): RandoOptions;
  byteArray(bytes: Uint8Array): ScalaByteArray;
  /** new IPSFile(bytes) (mt); throws Fuse's IPSFile exceptions for malformed patches. */
  parseIps(bytes: Uint8Array): IpsFile;
  /** IPSFile.applyTo ($t): returns a NEW array (may be resized). */
  applyIps(ips: IpsFile, rom: ScalaByteArray): ScalaByteArray;
  /** Ps().Wz: the default ShiftRebaseConfig(0x080000C0, 0x086511E8, 0x080000C0) = identity. */
  defaultRebase(): FuseRebase;
  /** A RelinkRebaseConfig (Pd) around a converter backed by `convert` (see relinkRebase below). */
  relinkRebase(convert: (addr: number) => number | undefined): FuseRebase;
  /** ne(new Zt(rom, Qn().pD, Qn().nD, Qn().fD, Pt.CF, settings, rebase)) = Randomizer.randomize. */
  randomize(rom: ScalaByteArray, settings: RandoOptions, rebase: FuseRebase): ScalaByteArray;
}

function scalaIterate<T>(it: ScalaIterable<T>): T[] {
  const out: T[] = [];
  for (const iter = it.o(); iter.j(); ) out.push(iter.i());
  return out;
}

export function bindFuseScope(instance: FuseInstance): FuseScope {
  const R = instance.R;
  const problems: string[] = [];
  for (const [expr, cls] of EXPECTED_CLASSES) {
    let actual = '?';
    try {
      const v = R(expr) as ScalaObject | undefined;
      actual = v && v.$classData ? v.$classData.name : String(v);
    } catch (e) {
      actual = `error: ${(e as Error).message}`;
    }
    if (actual !== cls) problems.push(`${expr} -> ${actual} (expected ${cls})`);
  }
  for (const [acc, ctor] of EXPECTED_ACCESSORS) {
    let src = '';
    try {
      src = String(R(acc));
    } catch {
      /* reported below */
    }
    if (!new RegExp(`new ${ctor.replace(/\$/g, '\\$')}\\b`).test(src)) problems.push(`${acc}() does not construct ${ctor}`);
  }
  for (const [name, arity, fragment] of EXPECTED_FUNCTIONS) {
    let fn: unknown;
    try {
      fn = R(name);
    } catch {
      /* reported below */
    }
    if (typeof fn !== 'function' || fn.length !== arity || !String(fn).includes(fragment)) problems.push(`${name} is not the expected function`);
  }
  if (problems.length) {
    throw new FuseEngineError('BUNDLE_INIT', `Fuse bundle internals differ from the adapter's expectations: ${problems.join('; ')}`);
  }

  const En = R('En') as Ctor<ScalaByteArray>;
  const YS = R('YS') as Ctor<RandoOptions>;
  const Zt = R('Zt') as Ctor<ScalaObject>;
  const ne = R('ne') as (randomizer: ScalaObject) => ScalaByteArray;
  const mt = R('mt') as Ctor<IpsFile>;
  const $t = R('$t') as (ips: IpsFile, rom: ScalaByteArray) => ScalaByteArray;
  const ue = R('ue') as (self: unknown, rom: ScalaByteArray) => number;

  const byteArray = (bytes: Uint8Array): ScalaByteArray => {
    const a = new En(bytes.length);
    a.b.set(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length));
    return a;
  };

  return {
    R,
    version: () => R('Qn().Hv') as string,
    checksum: (bytes) => ue(R('Ce()'), byteArray(bytes)),
    options: () => scalaIterate(R('Ee().Do') as ScalaIterable<FuseOptionDef>),
    presets: () =>
      scalaIterate(R('jt().sz') as ScalaIterable<ScalaTuple2<string, RandoOptions>>).map((kv) => ({ name: kv.y(), settings: kv.D() })),
    buildSettings(seed, indices) {
      const options = this.options();
      if (indices.length !== options.length) throw new Error(`expected ${options.length} option indices, got ${indices.length}`);
      const def = R('jt().yc') as unknown as Record<string, unknown>;
      let settings = new YS(seed | 0, ...RANDO_OPTIONS_FIELDS.slice(1).map((f) => def[f]));
      options.forEach((opt, i) => {
        settings = opt.Dc(settings, indices[i]);
      });
      return settings;
    },
    byteArray,
    parseIps: (bytes) => new mt(byteArray(bytes)),
    applyIps: (ips, rom) => $t(ips, rom),
    defaultRebase: () => R('Ps().Wz') as FuseRebase,
    relinkRebase: (convert) => relinkRebase(R, convert),
    randomize(rom, settings, rebase) {
      const qn = R('Qn()') as Record<string, unknown>;
      const builtinObjects = R('(Pt || (Pt = new Rt), Pt.CF)');
      return ne(new Zt(rom, qn.pD, qn.nD, qn.fD, builtinObjects, settings, rebase));
    },
  };
}

/**
 * Scala-compatible equivalent of `new RelinkRebaseConfig(converter)` (pretty/fuse.js 6957, class Pd
 * at 17037/17691). RelinkRebaseConfig forwards w -> converter.Yc, wB -> converter.$A, Xn -> converter.
 * The original converter is ReplaceLink$$anon$1 (Bb, 17917): Yc throws RuntimeException
 * "Converter cannot find address %X" for an unmapped address (QC, 10258), $A returns None instead
 * (JC, 10248); MimicLagFix relies on the None to skip itself (12494).
 * The wrapper object is created from Bb's prototype so its Scala class, identity hashCode/equals and
 * toString behave like the original converter; only Yc/$A are replaced by `convert`.
 */
function relinkRebase(R: FuseScopeEval, convert: (addr: number) => number | undefined): FuseRebase {
  const Pd = R('Pd') as Ctor<FuseRebase>;
  const Some = R('HK') as Ctor<ScalaOption<number>>;
  const none = R('NK()') as ScalaOption<number>;
  // The exception exactly as QC builds it (same formatter, same RuntimeException class).
  const notFound = R('(function (t) { return QF(ZF(), b_($E(xE(), "Converter cannot find address %X", E2(new D2, [t])))) })') as (
    addr: number,
  ) => unknown;
  const converter = Object.create((R('Bb') as { prototype: object }).prototype) as FuseAddrConverter & Record<string, unknown>;
  const lookup = (addr: number): number | undefined => {
    const r = convert(addr | 0);
    return r === undefined ? undefined : r | 0;
  };
  converter.Yc = (addr: number): number => {
    const r = lookup(addr);
    if (r === undefined) throw notFound(addr | 0);
    return r;
  };
  converter.$A = (addr: number): ScalaOption<number> => {
    const r = lookup(addr);
    return r === undefined ? none : new Some(r);
  };
  return new Pd(converter);
}
