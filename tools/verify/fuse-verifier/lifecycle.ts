// Throwaway verifier script: engine lifecycle / call-history independence of our Fuse adapter.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createFuseEngine, type FuseCoreEngine } from '../../../src/engines/fuse/index';
import { relink } from '../../../src/engines/fuse/relink/index';
import type { FuseGenerateRequest } from '../../../src/engines/types';

const ROOT = process.cwd();
const SP = process.env.SP as string;
const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM as string));
const sha1 = (b: Uint8Array): string => createHash('sha1').update(b).digest('hex');
const sdk = (p: string) => ({ name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, p))) });

const X: FuseGenerateRequest = { rom, settings: { seed: 123, options: { area: 'AreaRandom', music: 'RandomSafe', palette: 'Mode2', boss: 'Dead-endShuffle' } } };
const Y: FuseGenerateRequest = { rom, settings: { seed: -9, options: { logic: 'VeryRandomHard' } }, patches: { mode: 'relink', objects: [sdk('research/sdk/obj/game_uptime.o'), sdk('research/sdk/sound_hook_t1.tar')] } };
const FAIL_ZERO: FuseGenerateRequest = { rom: new Uint8Array(0x800000), settings: { seed: 1, options: {} } };
const FAIL_IPS: FuseGenerateRequest = { rom, settings: { seed: 1007, options: {} }, patches: { mode: 'ips', before: [{ name: 't.ips', bytes: new Uint8Array(fs.readFileSync(path.join(SP, 'ips/eof_truncate_7m.ips'))) }], after: [] } };
const FAIL_RELINK: FuseGenerateRequest = { rom, settings: { seed: 1, options: {} }, patches: { mode: 'relink', objects: [{ name: 'm.o', bytes: new Uint8Array(fs.readFileSync(fs.readdirSync(path.join(SP, 'relink-cases/malformed')).map((d) => path.join(SP, 'relink-cases/malformed', d)).find((d) => { try { return fs.readdirSync(d).some((f) => f.endsWith('_m.o')); } catch { return false; } }) + '/0_m.o')) }] } };
const BAD: FuseGenerateRequest = { rom, settings: { seed: 2 ** 40, options: {} } };

async function run(e: FuseCoreEngine, r: FuseGenerateRequest): Promise<string> {
  try {
    const out = await e.generate(r);
    return `${sha1(out.rom)}|${out.rom.length}|${sha1(out.spoiler.join('\n'))}|${out.filename}`;
  } catch (err) {
    const x = err as { code?: string; message?: string; spoiler?: string[] };
    return `ERR ${x.code} ${x.message} |${sha1((x.spoiler ?? []).join('\n'))}`;
  }
}

async function main(): Promise<void> {
  const fresh = (): Promise<FuseCoreEngine> => createFuseEngine({ bundleText, relink });
  const ref: Record<string, string> = {};
  // reference: each request on a brand-new engine (base instance)
  for (const [k, r] of Object.entries({ X, Y, FAIL_ZERO, FAIL_IPS, FAIL_RELINK, BAD })) ref[k] = await run(await fresh(), r);
  console.log('reference', ref);
  const histories: Array<[string, Array<[string, FuseGenerateRequest]>]> = [
    ['fail-zero first', [['FAIL_ZERO', FAIL_ZERO], ['X', X], ['Y', Y], ['X', X]]],
    ['fail-ips first (RangeError mid-randomize in base instance)', [['FAIL_IPS', FAIL_IPS], ['X', X], ['FAIL_IPS', FAIL_IPS], ['Y', Y]]],
    ['relink-fail first', [['FAIL_RELINK', FAIL_RELINK], ['X', X], ['Y', Y]]],
    ['bad request first', [['BAD', BAD], ['X', X], ['BAD', BAD], ['Y', Y]]],
    ['describe+checksum first', [['X', X]]],
    ['Y then X x3', [['Y', Y], ['X', X], ['X', X], ['X', X], ['Y', Y]]],
  ];
  let bad = 0;
  for (const [label, seq] of histories) {
    const e = await fresh();
    if (label.startsWith('describe')) {
      e.describe();
      e.checksum(rom);
      e.checksum(new Uint8Array(100));
    }
    for (const [k, r] of seq) {
      const got = await run(e, r);
      const ok = got === ref[k];
      if (!ok) bad++;
      console.log(`${ok ? 'same' : 'DIFF'} [${label}] ${k}${ok ? '' : `\n   got ${got}\n   ref ${ref[k]}`}`);
    }
  }
  // concurrency: 6 parallel calls on one engine, mixed relink / plain / failing
  const e = await fresh();
  const reqs: Array<[string, FuseGenerateRequest]> = [['Y', Y], ['X', X], ['FAIL_ZERO', FAIL_ZERO], ['Y', Y], ['FAIL_RELINK', FAIL_RELINK], ['X', X]];
  const got = await Promise.all(reqs.map(([, r]) => run(e, r)));
  reqs.forEach(([k], i) => {
    const ok = got[i] === ref[k];
    if (!ok) bad++;
    console.log(`${ok ? 'same' : 'DIFF'} [concurrent] ${k}${ok ? '' : `\n   got ${got[i]}\n   ref ${ref[k]}`}`);
  });
  // caller buffers untouched
  const before = sha1(rom);
  await run(e, X);
  console.log(`caller ROM unchanged: ${sha1(rom) === before}`);
  console.log(`DIFFS: ${bad}`);
}
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
