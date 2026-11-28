'use strict';
// tools/re/cache/relink-oracle.cjs - tools/re/relink-oracle.js with relinkOracle() served from the oracle cache
// (oracle-cache.cjs; docs/re/oracle-cache.md). internals() and the other exports are the original's own.
//
// Cached: every result relinkOracle() returns, including the ones that describe a failure of the page's relinker
// (`error`, `loadErrors`: they are part of the returned value). Not cached: a thrown error (a timeout, a broken page).
// The relinked image is stored as a diff against the input ROM; the converter samples are part of the key.
const RO = require('../relink-oracle.js');
const { wrapOracle } = require('./oracle-cache.cjs');

const relinkOracle = wrapOracle({
  id: 'relink-oracle.relinkOracle',
  roots: [__filename],
  async: true,
  live: (o) => RO.relinkOracle(o),
  prepare: (o) => (o && o.rom instanceof Uint8Array ? { request: o, bases: () => [o.rom] } : { bypass: 'no ROM' }),
});

module.exports = { ...RO, relinkOracle: (o) => relinkOracle.call(o), oracleCache: relinkOracle };
