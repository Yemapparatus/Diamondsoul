#!/usr/bin/env node
'use strict';
/*
 * fuse-static-addrs.js - static companion to fuse-rom-writes.js: lists every GBA ROM address constant
 * (0x08000000-0x09FFFFFF, written as decimal literals by Scala.js) that appears inside each
 * aosrando.tweaks.* class body (and inside Randomizer.randomize = ne) of research/pretty/fuse.js
 * (the pretty copy of the 20260913 bundle; the minified names below are that bundle's), with the way it is used:
 *   org      Zu(n, t.w(N))            -> origin of an assembled patch (hook site or free-space block)
 *   target   rC(n, 1 | t.w(N)) / FC   -> literal / branch target (return address into vanilla code)
 *   write    qs(Vs(), N, rebase)      -> direct byte/half/word write offset
 *   rebased  t.w(N) / e.w(N) (other)  -> any other rebased address (free-space base, table base)
 *   literal  bare constant
 * Usage: node tools/re/fuse-static-addrs.js [--class REGEX] [--json out.json]
 */
const fs = require('fs');
const path = require('path');
const PRETTY = path.join(__dirname, '..', '..', 'research', 'pretty', 'fuse.js');
const hex = (v) => '0x' + v.toString(16).toUpperCase().padStart(8, '0');

function scan() {
  const L = fs.readFileSync(PRETTY, 'utf8').split('\n');
  const out = [];
  // tweak classes: region = from previous "$classData" line to this one
  let prev = 0;
  for (let i = 91; i < 50122; i++) {
    const m = /!1, "(aosrando\.[^"]+)"/.exec(L[i]);
    if (!m) continue;
    const name = m[1];
    if (/^aosrando\.tweaks\./.test(name)) out.push(...scanRegion(L, prev, i, name));
    prev = i;
  }
  // Randomizer.randomize: ne in 20260913 (in 20260531 it was Zt, a name that now belongs to the Randomizer class)
  const zs = L.findIndex((l) => /^\s*function ne\(n\) \{/.test(l));
  if (zs < 0) throw new Error('function ne(n) not found in ' + PRETTY + ' (research/pretty/fuse.js must be the pretty copy of the 20260913 bundle)');
  let d = 0, ze = zs;
  for (let i = zs; i < L.length; i++) { for (const ch of L[i]) { if (ch === '{') d++; else if (ch === '}') d--; } if (d === 0 && i > zs) { ze = i; break; } }
  out.push(...scanRegion(L, zs, ze + 1, 'Randomizer.randomize (ne)'));
  return out;
}

function scanRegion(L, a, b, name) {
  const res = [];
  for (let i = a; i < b; i++) {
    const line = L[i];
    const re = /\b(1[34]\d{7}|1[34]\d{2,6}e\d)\b/g; let m; // Closure also emits e.g. 141568e3
    while ((m = re.exec(line))) {
      const v = +m[1];
      if (v < 0x08000000 || v >= 0x0A000000) continue;
      const pre = line.slice(Math.max(0, m.index - 24), m.index);
      let use = 'literal';
      if (/Zu\(n, (?:[a-z]\.)?w\($/.test(pre) || /= [a-z]\.w\($/.test(pre) && /Zu\(n, [a-z]\)/.test(line.slice(m.index, m.index + 40))) use = 'org';
      else if (/qs\(Vs\(\), $/.test(pre)) use = 'write';
      else if (/rC\(n, [a-z] = 1 \| [a-z]\.w\($/.test(pre) || /FC\(n, [a-z] = [a-z]\.w\($/.test(pre) || /1 \| [a-z]\.w\($/.test(pre)) use = 'target';
      else if (/\.w\($/.test(pre)) use = 'rebased';
      res.push({ cls: name.replace(/^aosrando\./, ''), addr: hex(v), file: '0x' + (v - 0x08000000).toString(16).toUpperCase(), use, line: i + 1 });
    }
  }
  return res;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const ci = args.indexOf('--class');
  const filt = ci >= 0 ? new RegExp(args[ci + 1]) : null;
  let r = scan();
  if (filt) r = r.filter((x) => filt.test(x.cls));
  const ji = args.indexOf('--json');
  if (ji >= 0) fs.writeFileSync(args[ji + 1], JSON.stringify(r, null, 1));
  else for (const x of r) console.log(`${x.cls.padEnd(34)} ${x.addr} (file ${x.file.padEnd(8)}) ${x.use.padEnd(8)} L${x.line}`);
}
module.exports = { scan };
