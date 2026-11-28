#!/usr/bin/env node
// tools/verify/doubleBaloreTogether/summarize.mjs - VERIFIER: prints a stress report (<name>-stress.jsonl) per plan:
// problems (minus the known false positive of the first lib version: the eye beam's +0x2C in its state 1), counts,
// peaks, attacks, rewards, results. node summarize.mjs <file.jsonl> [--full]
import fs from 'node:fs';
const f = process.argv[2];
const full = process.argv.includes('--full');
const lines = fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
for (const p of lines) {
  const probs = (p.problems ?? []).filter((x) => !/p2Orb@\S+ s\d+(\/\d+)? (entry 0x00|sprite palette 13 != entry 0x00)/.test(x));
  console.log(`== ${p.plan}: ${p.frames} frames ${p.seconds}s; problems ${probs.length}/${(p.problems ?? []).length}`);
  for (const x of probs.slice(0, full ? 80 : 12)) console.log('   ! ' + x);
  console.log('   counts ' + JSON.stringify(p.counts));
  console.log('   peaks ' + JSON.stringify(p.peaks));
  console.log('   attacks ' + JSON.stringify(p.attacks) + ' rewards ' + JSON.stringify(p.rewards));
  if (p.notes?.length) console.log('   notes ' + JSON.stringify(p.notes));
  if (p.result) console.log('   result ' + JSON.stringify(p.result).slice(0, full ? 20000 : 1800));
}
