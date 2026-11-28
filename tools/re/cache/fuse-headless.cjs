'use strict';
// tools/re/cache/fuse-headless.cjs - tools/re/fuse-headless.js with generate() served from the oracle cache
// (oracle-cache.cjs; docs/re/oracle-cache.md). Every other export is the original's own function.
//
// Cached: generate() in both engines ('ui' and 'direct'), for a successful run and for the page's own failure
// (code GENERATION_FAILED: the randomizer threw; the error is rebuilt as a FuseHeadlessError with the same code,
// message and report). Run live every time: rollNew (a Date.now() seed), trace, the debug checksum skip (option or
// FUSE_DEBUG_SKIP_CHECKSUM), a custom bundlePath, an onConsole callback, and every other failure (checksum refusal,
// argument errors, timeouts). Not compared on a spot check: log.timings and error stack traces.
const FH = require('../fuse-headless.js');
const { wrapOracle } = require('./oracle-cache.cjs');

function envFlag(name) {
  const v = process.env[name];
  return v !== undefined && v !== '' && v !== '0' && v.toLowerCase() !== 'false';
}

function prepare(o) {
  if (!o || !(o.rom instanceof Uint8Array)) return { bypass: 'no ROM (the original reports the error)' };
  if (o.rollNew) return { bypass: 'rollNew (Date.now() seed)' };
  if (o.trace) return { bypass: 'trace' };
  if (o.debugSkipChecksum || (o.debugSkipChecksum === undefined && envFlag('FUSE_DEBUG_SKIP_CHECKSUM'))) return { bypass: 'debug checksum skip' };
  if (o.bundlePath !== undefined) return { bypass: 'custom bundlePath' };
  // Both engines start from the input normalised to 8 MiB; the output is that plus Fuse's (and relink's) changes.
  return { request: o, bases: () => [FH.normalizeRom(o.rom)] };
}

const generate = wrapOracle({
  id: 'fuse-headless.generate',
  roots: [__filename],
  async: true,
  live: (o) => FH.generate(o),
  prepare,
  fromError: (e) => (e instanceof FH.FuseHeadlessError && e.code === 'GENERATION_FAILED' && e.report ? { code: e.code, message: e.message, report: e.report } : null),
  toError: (v) => new FH.FuseHeadlessError(v.code, v.message, v.report),
  volatile: ['timings', 'stack'],
});

module.exports = { ...FH, generate: (o) => generate.call(o), oracleCache: generate };
