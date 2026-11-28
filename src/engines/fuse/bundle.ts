// Loading the ORIGINAL Fuse bundle: identity check, the one-line scope accessor, evaluation in an
// isolated global. Environment-agnostic (Node tests, browser main thread, module Web Worker).

import { FuseEngineError } from './errors';
import { sha256Hex } from './sha256';
import { XmlLiteParser } from './xml-lite';

/**
 * sha256 of vendor/fuse/aosrando-opt-bundle.js: the unmodified beta bundle of aosrando.surge.sh/beta/, page version
 * 20260913 (1,945,925 bytes). It replaced the 20260531 release bundle (sha256 5f0ece88...de7d), which is no longer
 * shipped (research/fuse-20260531/ keeps a copy).
 */
export const FUSE_BUNDLE_SHA256 = '91937f9711b60d2c1a1d1ff901e20f6f4c89c5b16391c5b7a2283ffd7fbb51bf';

/** Qn().Hv of that bundle. */
export const FUSE_VERSION = '20260913';

/**
 * Start of webpack module 3 (Scala.js core + UI). The accessor is inserted right after its
 * "use strict" prologue, byte-for-byte like tools/re/fuse-headless.js engine 'direct'
 * (docs/re/fuse-pipeline.md §12). It only exposes module scope; no behaviour changes.
 */
export const FUSE_HOOK_ANCHOR = 'function(n,t,e){"use strict";var r,i,o=e(4),a=e(5)';
export const FUSE_HOOK_REPLACEMENT =
  'function(n,t,e){"use strict";window.__fuseRE=function(__s){return eval(__s)};var r,i,o=e(4),a=e(5)';

/** Marker carried by vendor-stub/fuse/aosrando-opt-bundle.js (public builds without the engine). */
export const FUSE_STUB_MARKER = 'aos-vendor-stub:fuse';
export const FUSE_NOT_INCLUDED_MESSAGE = 'Fuse engine not included in this build (see docs/PUBLIC-RELEASE.md)';

/** Anything usable as `new DOMParser().parseFromString(xml, "text/xml")` by Fuse's graphml loader. */
export type DOMParserLike = new () => { parseFromString(text: string, mimeType: string): unknown };

/** SHA-256 of bytes as lowercase hex. */
export type Sha256Fn = (data: Uint8Array) => Promise<string>;

/** WebCrypto when available (browsers in secure contexts, workers, Node 18+), else node:crypto, else plain JS. */
export const defaultSha256: Sha256Fn = async (data) => {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (subtle) {
    const view = new Uint8Array(data.byteLength);
    view.set(data);
    return toHex(new Uint8Array(await subtle.digest('SHA-256', view.buffer)));
  }
  if ((globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node) {
    // The specifier is hidden from bundlers on purpose (this branch never runs in a browser).
    const spec = 'node:crypto';
    const nodeCrypto = (await import(/* @vite-ignore */ spec)) as {
      createHash(alg: string): { update(d: Uint8Array): { digest(enc: 'hex'): string } };
    };
    return nodeCrypto.createHash('sha256').update(data).digest('hex');
  }
  return sha256Hex(data); // e.g. a page served over plain http from a LAN address (no crypto.subtle)
};

function toHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export function isFuseStub(bundleText: string): boolean {
  return bundleText.length < 65536 && bundleText.includes(FUSE_STUB_MARKER);
}

/** Throws the documented errors for a stub or for a bundle that is not the pinned one. Returns its sha256. */
export async function verifyFuseBundle(bundleText: string, sha256: Sha256Fn, allowUnknown = false): Promise<string> {
  if (isFuseStub(bundleText)) throw new FuseEngineError('NOT_INCLUDED', FUSE_NOT_INCLUDED_MESSAGE);
  const sha = await sha256(new TextEncoder().encode(bundleText));
  if (sha !== FUSE_BUNDLE_SHA256 && !allowUnknown) {
    throw new FuseEngineError(
      'BUNDLE_MISMATCH',
      `Unexpected Fuse bundle (sha256 ${sha}, expected ${FUSE_BUNDLE_SHA256}). ` +
        'A changed bundle must be re-verified against the golden data before use (docs/FUSE-ENGINE.md).',
    );
  }
  return sha;
}

// Free identifiers of the bundle that are not ECMAScript built-ins (static scope analysis of the
// bundle; docs/FUSE-ENGINE.md). Every one is shadowed by a parameter of the wrapper function, so
// the bundle sees the same environment as the 'direct' oracle's bare node:vm context: `window` is
// the isolated global, console is captured, there is no document, and React therefore treats the
// environment as non-DOM. `self`/`globalThis` are shadowed too (the bundle does not use them).
const SHADOWED = [
  'window', 'self', 'globalThis', 'document', 'console', 'DOMParser',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'requestAnimationFrame', 'cancelAnimationFrame', 'MessageChannel', 'performance',
  'Blob', 'FileReader', 'URL', 'MSApp', '__REACT_DEVTOOLS_GLOBAL_HOOK__',
] as const;

/** Evaluate an expression inside webpack module 3's scope (the injected accessor). */
export type FuseScopeEval = (expr: string) => unknown;

/** Bundle text with the accessor line injected, ready to be instantiated any number of times. */
export interface PreparedFuseBundle {
  readonly text: string;
}

export interface FuseInstance {
  readonly R: FuseScopeEval;
  /** Console lines in fuse-headless format ("" prefix for log, "ERROR: " for error, ...). */
  readonly console: string[];
  /** What the entry tail threw (expected: no document -> TypeError after full initialisation). */
  readonly entryError: unknown;
  /** Compiling the wrapper plus evaluating the bundle (webpack, Scala.js init, Qn() graphml data). */
  readonly evalMs: number;
}

export function prepareFuseBundle(bundleText: string): PreparedFuseBundle {
  const first = bundleText.indexOf(FUSE_HOOK_ANCHOR);
  if (first < 0 || bundleText.indexOf(FUSE_HOOK_ANCHOR, first + 1) >= 0) {
    throw new FuseEngineError('BUNDLE_INIT', 'Fuse bundle: the scope-accessor anchor must occur exactly once');
  }
  return { text: bundleText.slice(0, first) + FUSE_HOOK_REPLACEMENT + bundleText.slice(first + FUSE_HOOK_ANCHOR.length) };
}

let instanceCounter = 0;

/** The compiled wrapper: the bundle text as the body of a function whose parameters are the SHADOWED names. */
export type FuseFactory = (...globals: unknown[]) => void;

/**
 * Compiles the prepared bundle text into a FuseFactory. `params` are the SHADOWED names; `instance` (1, 2, ...) is
 * unique per instance in this realm, and every instance must get a NEW compilation (see instantiateFuse).
 */
export type FuseCompiler = (text: string, params: readonly string[], instance: number) => FuseFactory;

/** `new Function` on the text plus a unique trailing comment: the browser, its worker and plain Node use this. */
export const defaultFuseCompiler: FuseCompiler = (text, params, instance) =>
  // Sloppy-mode wrapper on purpose: webpack's global helper (module 37) relies on sloppy `this`.
  new Function(...params, `${text}\n//# fuse-instance-${instance}`) as FuseFactory;

let fuseCompiler: FuseCompiler = defaultFuseCompiler;

/**
 * NODE ONLY: replaces the compiler (null restores the default) and returns the previous one. Used by
 * src/engines/fuse/node-code-cache.ts (a V8 code cache for tests and ROM-build scripts, docs/FUSE-ENGINE.md §9);
 * the app never calls it, so the browser path is always defaultFuseCompiler.
 */
export function setFuseCompiler(compiler: FuseCompiler | null): FuseCompiler {
  const prev = fuseCompiler;
  fuseCompiler = compiler ?? defaultFuseCompiler;
  return prev;
}

export function getFuseCompiler(): FuseCompiler {
  return fuseCompiler;
}

function compileWrapper(text: string, instance: number): FuseFactory {
  try {
    return fuseCompiler(text, SHADOWED, instance);
  } catch (e) {
    throw new FuseEngineError('BUNDLE_INIT', `Fuse bundle could not be compiled: ${(e as Error).message}`, { cause: e });
  }
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function instantiateFuse(prepared: PreparedFuseBundle, domParser: DOMParserLike = XmlLiteParser): FuseInstance {
  const lines: string[] = [];
  const push = (prefix: string) => (...args: unknown[]) => {
    lines.push(prefix + args.map((x) => (typeof x === 'string' ? x : String(x))).join(' '));
  };
  const sandbox: Record<string, unknown> = {};
  const sandboxConsole = {
    log: push(''), info: push('INFO: '), warn: push('WARN: '), error: push('ERROR: '), debug: push('DEBUG: '), trace: push('TRACE: '),
  };
  const g = globalThis as unknown as Record<string, (...a: unknown[]) => unknown>;
  const bindTimer = (name: string) => (typeof g[name] === 'function' ? g[name].bind(globalThis) : undefined);
  const values: Record<(typeof SHADOWED)[number], unknown> = {
    window: sandbox,
    self: sandbox,
    globalThis: sandbox,
    document: undefined,
    console: sandboxConsole,
    DOMParser: domParser,
    setTimeout: bindTimer('setTimeout'),
    clearTimeout: bindTimer('clearTimeout'),
    setInterval: bindTimer('setInterval'),
    clearInterval: bindTimer('clearInterval'),
    requestAnimationFrame: undefined,
    cancelAnimationFrame: undefined,
    MessageChannel: undefined,
    performance: undefined,
    Blob: undefined,
    FileReader: undefined,
    URL: undefined,
    MSApp: undefined,
    __REACT_DEVTOOLS_GLOBAL_HOOK__: undefined,
  };
  Object.assign(sandbox, { window: sandbox, self: sandbox, console: sandboxConsole, DOMParser: domParser });
  const t0 = now();
  // A unique trailing comment makes V8 compile a NEW top-level function instead of reusing the
  // cached one. Reusing it would share the inner functions' feedback (inline caches) between
  // instances, and since every instance creates its own Scala.js classes, the caches turn
  // megamorphic: measured music-randomizer time grew from 1.4 s to 4.5 s over six runs
  // (docs/FUSE-ENGINE.md, Performance). The comment has no effect on behaviour. (A Node-only compiler set with
  // setFuseCompiler must keep this property: one new compilation per instance.)
  const factory = compileWrapper(prepared.text, ++instanceCounter);
  let entryError: unknown = null;
  try {
    factory.apply(sandbox, SHADOWED.map((k) => values[k]));
  } catch (e) {
    // Expected: module 3's entry tail calls document.getElementById() AFTER every class,
    // singleton and Qn() (data init) exist (docs/re/fuse-pipeline.md §12).
    entryError = e;
  }
  const R = sandbox.__fuseRE;
  if (typeof R !== 'function') {
    const why = entryError instanceof Error ? entryError.message : String(entryError);
    throw new FuseEngineError('BUNDLE_INIT', `Fuse bundle did not initialise (no scope accessor): ${why}`, { cause: entryError });
  }
  return { R: R as FuseScopeEval, console: lines, entryError, evalMs: now() - t0 };
}
