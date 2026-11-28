'use strict';
// tools/re/cache/qol-headless.cjs - tools/re/qol-headless.js with patchViaUI() served from the oracle cache
// (oracle-cache.cjs; docs/re/oracle-cache.md). Every other export is the original's own function, patch() included.
//
// patchViaUI() renders the original page in a new jsdom window per call (about a second): cached. patch(), the
// direct mode, stays live: with its input CRC32 memoized (PLAN rank 1) a live call costs about what a cache hit costs
// (hashing the 8 MiB input for the key and rebuilding plus re-hashing the output), see docs/re/oracle-cache.md. It is
// available as patchCached() for callers with a slower path. Not cached: a thrown error.
const QH = require('../qol-headless.js');
const { wrapOracle } = require('./oracle-cache.cjs');

const prepare = (rom, options = {}) => (rom instanceof Uint8Array ? { request: { rom, options }, bases: () => [rom] } : { bypass: 'input is not a Uint8Array' });

const patchViaUI = wrapOracle({ id: 'qol-headless.patchViaUI', roots: [__filename], async: true, live: (rom, options) => QH.patchViaUI(rom, options), prepare });
const patch = wrapOracle({ id: 'qol-headless.patch', roots: [__filename], async: false, live: (rom, options) => QH.patch(rom, options), prepare });

module.exports = {
  ...QH,
  patchViaUI: (rom, options) => patchViaUI.call(rom, options),
  patchCached: (rom, options) => patch.call(rom, options),
  oracleCache: { patchViaUI, patch },
};
