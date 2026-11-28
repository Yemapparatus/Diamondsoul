// Compares small binary/base64 blobs in docs/ against the user's ROM (prints only match statistics, no bytes).
import fs from 'node:fs'; import path from 'node:path';
const rom = fs.readFileSync(process.env.AOS_ROM);
const dir = 'tools/re/out-qol-blobs'; // node tools/re/qol-blobs.js writes it
function substrIndex(hay, needle){ if(needle.length<16) return -2; return hay.indexOf(needle); }
let n=0, hits=0;
function check(p){ const b=fs.readFileSync(p); n++;
  const m = path.basename(p).match(/0x([0-9A-F]{8})/i); let eq=-1;
  if(m){ const off=parseInt(m[1],16)-0x08000000; let same=0; for(let i=0;i<b.length;i++) if(rom[off+i]===b[i]) same++; eq=same/b.length; }
  const idx = substrIndex(rom,b);
  if (idx>=0 || eq>0.5) { hits++; console.log('ROM-MATCH', p, b.length, 'sameAtAddr', eq.toFixed(3), 'foundAt', idx); }
}
for (const f of fs.readdirSync(dir)) if (f.endsWith('.bin')) check(path.join(dir,f));
for (const f of fs.readdirSync(dir+'/s2')) check(path.join(dir,'s2',f));
console.log('checked', n, 'hits', hits);
// qol-writes.json base64 / hex strings (only present in a --bytes run of tools/re/qol-diffmap.js)
const w = fs.readFileSync(fs.existsSync('tools/re/out-qol-diffmap/qol-writes.json') ? 'tools/re/out-qol-diffmap/qol-writes.json' : 'docs/re/qol-writes.json','utf8');
const b64s = w.match(/[A-Za-z0-9+\/]{200,}={0,2}/g)||[];
let wh=0; for (const s of b64s){ const b=Buffer.from(s,'base64'); const i=rom.indexOf(b.subarray(0,Math.min(64,b.length))); if(i>=0){wh++; console.log('qol-writes b64 matches ROM at', i.toString(16), 'len', b.length);} }
console.log('qol-writes b64 strings', b64s.length, 'romHits', wh);
const hx = w.match(/[0-9a-fA-F]{100,}/g)||[]; let hh=0; for (const s of hx){ const b=Buffer.from(s,'hex'); if(b.length>=16 && rom.indexOf(b)>=0){hh++;} }
console.log('qol-writes hex strings', hx.length, 'romHits', hh);
