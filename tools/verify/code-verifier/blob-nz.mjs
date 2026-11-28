import fs from 'node:fs'; import path from 'node:path';
const rom = fs.readFileSync(process.env.AOS_ROM);
// tools/re/out-qol-blobs/s2 is written by node tools/re/qol-blobs.js
const dir='tools/re/out-qol-blobs/s2'; let tot=0, nzEq=0, nz=0, eqFull=0, files100=0, bytes100=0;
for (const f of fs.readdirSync(dir)) { const b=fs.readFileSync(path.join(dir,f)); const off=parseInt(f.slice(2,10),16)-0x08000000;
  let allEq=true; for(let i=0;i<b.length;i++){ tot++; if(b[i]!==0){ nz++; if(rom[off+i]===b[i]) nzEq++; } if(rom[off+i]===b[i]) eqFull++; else allEq=false; }
  if(allEq){files100++; bytes100+=b.length;} }
console.log({tot, eqFull, nz, nzEq, nzEqFrac:(nzEq/nz).toFixed(3), files100, bytes100});
