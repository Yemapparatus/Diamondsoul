// Throwaway verifier script: run configs through the ORIGINAL bundle via fuse-headless engine 'ui'.
// usage: node oracle-ui.cjs <configs.json> <out.jsonl> <shard> <nShards>
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const fh = require(path.join(ROOT, 'tools/re/fuse-headless.js'));
const [cfgPath, outPath, shardS, nS] = process.argv.slice(2);
const shard = Number(shardS || 0), n = Number(nS || 1);
const configs = JSON.parse(fs.readFileSync(cfgPath, 'utf8')).filter((_, i) => i % n === shard);
const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM));
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const done = new Set();
if (fs.existsSync(outPath)) for (const l of fs.readFileSync(outPath, 'utf8').split('\n')) if (l.trim()) done.add(JSON.parse(l).id);
(async () => {
  for (const c of configs) {
    if (done.has(c.id)) continue;
    const query = ['seed=' + c.seed].concat(Object.entries(c.options).map(([k, v]) => `${k}=${v}`)).join('&');
    const t0 = Date.now();
    let rec;
    try {
      const r = await fh.generate({ rom, query, engine: c.engine || 'ui', userPatches: c.userPatches ? c.userPatches.map((p) => ({ name: p.name, data: new Uint8Array(fs.readFileSync(p.path)), when: p.when })) : undefined });
      rec = { id: c.id, ok: true, sha1: sha1(r.rom), size: r.rom.length, filename: r.filename, lines: r.log.generationConsole, seen: r.log.effectiveSeed, ms: Date.now() - t0, loadConsole: r.log.patches ? r.log.patches.consoleDuringLoad : undefined, listed: r.log.patches ? r.log.patches.listed : undefined };
    } catch (e) {
      const rep = e.report || {};
      rec = { id: c.id, ok: false, code: e.code, error: rep.error ? `${rep.error.name}: ${rep.error.message}` : e.message, lines: rep.generationConsole || [], ms: Date.now() - t0 };
    }
    fs.appendFileSync(outPath, JSON.stringify(rec) + '\n');
    console.log(`${c.id} ${rec.ok ? rec.sha1.slice(0, 12) : 'ERR ' + rec.error} ${rec.ms}ms`);
  }
})().catch((e) => { console.error(e); process.exit(1); });
