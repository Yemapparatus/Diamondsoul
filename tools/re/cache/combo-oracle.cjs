'use strict';
// tools/re/cache/combo-oracle.cjs - tools/re/combo-oracle.js with runCombo() served from the oracle cache
// (oracle-cache.cjs; docs/re/oracle-cache.md). Every other export is the original's own.
//
// Cached: runCombo() with engine 'real' (both originals on a real ROM; the five ROMs base, F, Q, A, B are stored as
// diffs against the input and each other). Run live every time: engine 'synth' (no ROM; its synthetic base is
// 8 MiB of random bytes that would be stored whole) and any thrown error. Not compared on a spot check: the `ms`
// timings.
const CO = require('../combo-oracle.js');
const { wrapOracle } = require('./oracle-cache.cjs');

const runCombo = wrapOracle({
  id: 'combo-oracle.runCombo',
  roots: [__filename],
  async: true,
  live: (o) => CO.runCombo(o),
  prepare: (o) => (o && (o.engine || 'synth') === 'real' && o.rom instanceof Uint8Array ? { request: o, bases: () => [o.rom] } : { bypass: "engine 'synth' or no ROM" }),
  volatile: ['ms'],
});

module.exports = { ...CO, runCombo: (o) => runCombo.call(o), oracleCache: runCombo };
