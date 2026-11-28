// Throwaway verifier script: compare oracle jsonl files with ours jsonl.
// usage: node compare.cjs <ours.jsonl> <oracle.jsonl>...
'use strict';
const fs = require('fs');
const read = (p) => fs.readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const [oursP, ...orP] = process.argv.slice(2);
const ours = new Map(read(oursP).map((r) => [r.id, r]));
const ref = new Map(orP.flatMap(read).map((r) => [r.id, r]));
let same = 0, diff = 0, missing = 0, errSame = 0;
const problems = [];
for (const [id, o] of ref) {
  const u = ours.get(id);
  if (!u) { missing++; continue; }
  const p = [];
  if (o.ok !== u.ok) p.push(`ok ${u.ok} vs ${o.ok} (${u.error || ''} | ${o.error || ''})`);
  else if (o.ok) {
    if (u.sha1 !== o.sha1) p.push(`sha1 ${u.sha1} vs ${o.sha1}`);
    if (u.size !== o.size) p.push(`size ${u.size} vs ${o.size}`);
    if (u.filename !== o.filename) p.push(`filename ${u.filename} vs ${o.filename}`);
  } else {
    const ue = (u.error || '').replace(/^Fuse randomizer failed: /, '');
    if (ue !== o.error) p.push(`error "${ue}" vs "${o.error}"`);
  }
  const ul = u.lines || [], ol = o.lines || [];
  if (ul.length !== ol.length || ul.some((l, i) => l !== ol[i])) {
    const i = ul.findIndex((l, k) => l !== ol[k]);
    p.push(`console lines ${ul.length} vs ${ol.length}, first diff @${i}: ${JSON.stringify(ul[i])} vs ${JSON.stringify(ol[i])}`);
  }
  if (u.warnings && u.warnings.length) p.push(`warnings: ${JSON.stringify(u.warnings)}`);
  if (p.length) { diff++; problems.push(`${id}: ${p.join('; ')}`); } else { same++; if (!o.ok) errSame++; }
}
console.log(`compared ${ref.size}: identical ${same} (of which identical errors ${errSame}), different ${diff}, missing in ours ${missing}`);
for (const p of problems) console.log('  ' + p);
