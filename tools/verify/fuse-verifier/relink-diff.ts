// Throwaway verifier script: our relinker port vs the ORIGINAL relinker (tools/re/relink-oracle.js).
// usage: vite-node relink-diff.ts -- <group: sdk|malformed|large|all> <out.jsonl> [shard nShards]
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { relink, RelinkError, type RelinkResult } from '../../../src/engines/fuse/relink/index';
import { buildElf, buildTar, le32, THUMB_BL_PLACEHOLDER, type BuildElf } from '../../../src/engines/fuse/relink/elf-builder';
import { normalizeFuseRom } from '../../../src/engines/fuse/checksum';
import type { NamedFile } from '../../../src/engines/types';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const oracle = require(path.join(ROOT, 'tools/re/relink-oracle.js'));
const args = process.argv.slice(2).filter((a) => a !== '--');
const [group, outPath, shardS, nS] = args;
const shard = Number(shardS ?? 0);
const nShards = Number(nS ?? 1);
const SP = process.env.SP as string;
const romFile = new Uint8Array(fs.readFileSync(process.env.AOS_ROM as string));
const rom = normalizeFuseRom(romFile);
const sha1 = (b: Uint8Array): string => createHash('sha1').update(b).digest('hex');
const read = (p: string): NamedFile => ({ name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, p))) });
function rng(seed: number): () => number {
  let x = seed | 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

const SDK = [
  ...['sound_filter_hit', 'sound_grunt_heal', 'sound_hook_t1', 'sound_hook_t2', 'sound_play_rotate'].map((n) => `research/sdk/${n}.tar`),
  ...['game_uptime', 'sound_filter_hit', 'sound_grunt_heal', 'sound_hook_t1', 'sound_hook_t2', 'sound_play_rotate'].map((n) => `research/sdk/obj/${n}.o`),
].map(read);

function thumb(len: number, bls: number[] = [], words: Array<[number, number]> = []): Uint8Array {
  const b = new Uint8Array(len);
  for (let i = 0; i + 1 < len; i += 2) b.set([0xc0, 0x46], i);
  if (len >= 2) b.set([0x70, 0x47], len - 2 - (len % 2));
  for (const o of bls) b.set(THUMB_BL_PLACEHOLDER, o);
  for (const [o, w] of words) b.set(le32(w), o);
  return b;
}
const obj = (name: string, spec: BuildElf): NamedFile => ({ name, bytes: buildElf({ file: name.replace(/\.o$/, '.c'), ...spec }) });
const fnSym = (name: string, value = 1, section = '.text', bind: 'global' | 'weak' | 'local' = 'global') => ({ name, value, type: 2, section, bind });
const THM = 10;
const ABS = 2;
/** A caller with a BL to callee and a pointer to ptr. */
const caller = (file: string, fn: string, callee: string, ptr: string, extra: Partial<BuildElf> = {}, bind: 'global' | 'weak' = 'global', relType = THM): NamedFile =>
  obj(file, {
    sections: [{ name: '.text', data: thumb(16, [4], [[12, 0]]), align: 2 }, ...(extra.sections ?? [])],
    symbols: [fnSym(fn, 1, '.text', bind), { name: callee }, ...(ptr !== callee ? [{ name: ptr }] : []), ...(extra.symbols ?? [])],
    relocs: [{ section: '.text', offset: 4, type: relType, symbol: callee }, { section: '.text', offset: 12, type: ABS, symbol: ptr }, ...(extra.relocs ?? [])],
    comments: extra.comments ?? [],
  });
const big = (file: string, size: number, align = 4, sec = '.rodata'): NamedFile =>
  obj(file, {
    sections: [{ name: sec, data: new Uint8Array(size).map((_, i) => (i * 7 + 3) & 255), align }],
    symbols: [{ name: 'big_' + file.replace(/\W/g, '_'), value: 0, type: 1, section: sec, bind: 'global' }],
    comments: ['data append'],
  });

interface Case {
  name: string;
  files: NamedFile[];
}
const cases: Case[] = [];
if (group === 'sdk' || group === 'all') {
  SDK.forEach((f) => cases.push({ name: `sdk1 ${f.name}${f.name.endsWith('.o') ? ' (obj)' : ''}`, files: [f] }));
  for (let i = 0; i < SDK.length; i++) for (let j = i + 1; j < SDK.length; j++) cases.push({ name: `sdk2 ${i},${j}`, files: [SDK[i], SDK[j]] });
  const r = rng(777);
  for (let k = 0; k < 40; k++) {
    const n = 3 + Math.floor(r() * 9);
    const idx = [...SDK.keys()].sort(() => r() - 0.5).slice(0, n);
    cases.push({ name: `sdkN ${idx.join(',')}`, files: idx.map((i) => SDK[i]) });
  }
  for (const i of [0, 2, 4, 5, 8, 10]) cases.push({ name: `sdk dup ${i}`, files: [SDK[i], SDK[i]] });
  cases.push({ name: 'sdk dup tar+objs mix', files: [SDK[4], SDK[5], SDK[4], SDK[10]] });
  cases.push({ name: 'sdk renamed game_uptime zzz', files: [{ ...SDK[5], name: 'zzz.o' }, SDK[4]] });
  cases.push({ name: 'sdk renamed game_uptime aaa', files: [{ ...SDK[5], name: 'aaa.o' }, SDK[4]] });
  cases.push({ name: 'sdk uppercase name sort', files: [{ ...SDK[2], name: 'Sound_hook_t1.tar' }, SDK[3], { ...SDK[0], name: '_x.tar' }] });
}
if (group === 'subsets') {
  // every subset (size >= 3) of the 5 tars and of the 6 objects, in reversed upload order
  for (const [base, n] of [[0, 5], [5, 6]] as const) {
    for (let mask = 1; mask < 1 << n; mask++) {
      const idx = [...Array(n).keys()].filter((i) => mask & (1 << i)).map((i) => base + i);
      if (idx.length < 3) continue;
      cases.push({ name: `subset ${idx.join(',')}`, files: idx.map((i) => SDK[i]).reverse() });
    }
  }
  // tars + objects mixed: every tar subset combined with game_uptime.o and sound_play_rotate.o
  for (let mask = 1; mask < 32; mask++) {
    const idx = [...Array(5).keys()].filter((i) => mask & (1 << i));
    cases.push({ name: `mix tars ${idx.join(',')} + shared objs`, files: [SDK[10], ...idx.map((i) => SDK[i]), SDK[5]] });
  }
}
if (group === 'malformed' || group === 'all') {
  const gu = SDK[5];
  const spr = SDK[10];
  const t1 = SDK[2];
  for (const n of [0, 3, 4, 20, 51, 52, 53, 100, 300, 500, 700, 800, 807]) cases.push({ name: `trunc elf game_uptime ${n} + t2.tar`, files: [{ name: 'game_uptime.o', bytes: gu.bytes.slice(0, n) }, SDK[3]] });
  for (const n of [1000, 1400, 1600, 1647]) cases.push({ name: `trunc elf sound_play_rotate ${n}`, files: [{ name: 'sound_play_rotate.o', bytes: spr.bytes.slice(0, n) }] });
  for (const n of [0, 100, 511, 512, 1024, 1536, 2048, 2560, 3072, 3584, 4095]) cases.push({ name: `trunc tar t1 ${n} + game_uptime`, files: [{ name: 'sound_hook_t1.tar', bytes: t1.bytes.slice(0, n) }, gu] });
  cases.push({ name: 'tar size overflow 17777777777', files: [{ name: 'ovf.tar', bytes: buildTar([{ name: 'a.o', data: gu.bytes, sizeField: '17777777777\0' }]) }] });
  cases.push({ name: 'tar size overflow 2nd member + t2', files: [{ name: 'ovf.tar', bytes: buildTar([{ name: 'z.o', data: SDK[9].bytes }, { name: 'a.o', data: gu.bytes, sizeField: '17777777000\0' }]) }, SDK[3]] });
  cases.push({ name: 'dup global', files: [caller('a.o', 'foo', '_thumb_08000A90', '_rom_080E0334'), caller('b.o', 'foo', '_thumb_08000A90', '_rom_080E0334')] });
  cases.push({ name: 'dup weak then global', files: [caller('a.o', 'foo', '_thumb_08000A90', '_rom_080E0334', {}, 'weak'), caller('b.o', 'foo', '_thumb_08000A90', 'foo')] });
  cases.push({ name: 'dup global then weak', files: [caller('a.o', 'foo', '_thumb_08000A90', 'foo'), caller('b.o', 'foo', '_thumb_08000A90', '_rom_080E0334', {}, 'weak')] });
  cases.push({ name: 'dup weak weak', files: [caller('a.o', 'foo', '_thumb_08000A90', 'foo', {}, 'weak'), caller('b.o', 'foo', '_thumb_08000A90', 'foo', {}, 'weak')] });
  cases.push({ name: 'dup global vs list name', files: [caller('a.o', 'lst', '_thumb_08000A90', 'lst', { comments: ['list create lst'] })] });
  for (const t of [0, 1, 3, 28, 30, 255]) cases.push({ name: `reloc type ${t}`, files: [caller('r.o', 'fn_r', '_thumb_08000A90', '_rom_080E0334', {}, 'global', t)] });
  cases.push({ name: 'missing symbol', files: [caller('m.o', 'fn_m', 'nosuch_fn', '_rom_080E0334')] });
  cases.push({ name: 'missing pointer symbol', files: [caller('m.o', 'fn_m', '_thumb_08000A90', 'nosuch_data')] });
  cases.push({ name: 'list add unresolvable', files: [caller('l.o', 'fn_l', '_thumb_08000A90', '_rom_080E0334', { comments: ['list create L1', 'list add L1 nosuch'] })] });
  cases.push({ name: 'vanilla name deleted', files: [caller('d.o', 'fn_d', '_thumb_08000A91', '_rom_080E0334', { comments: ['delete 08000A90 08000AA0'] })] });
  cases.push({ name: 'bad hex in command', files: [caller('h.o', 'fn_h', '_thumb_08000A90', '_rom_080E0334', { comments: ['code insert 0800ZZZZ'] })] });
  cases.push({ name: 'rom name above 7FFFFFFF', files: [caller('h.o', 'fn_h', '_thumb_08000A90', '_rom_88000000')] });
  cases.push({ name: 'garbage .o', files: [{ name: 'g.o', bytes: new Uint8Array(100).fill(0x41) }, gu] });
  cases.push({ name: 'zero-length .o', files: [{ name: 'z.o', bytes: new Uint8Array(0) }, gu] });
  cases.push({ name: 'zero-length tar', files: [{ name: 'z.tar', bytes: new Uint8Array(0) }] });
  cases.push({ name: 'only zero blocks tar', files: [{ name: 'z.tar', bytes: new Uint8Array(1024) }] });
  cases.push({ name: 'tar of non-.o members', files: [{ name: 'n.tar', bytes: buildTar([{ name: 'readme.txt', data: new Uint8Array(10).fill(65) }]) }] });
}
if (group === 'large' || group === 'all') {
  const free = 0x800000 - 0x6511e8;
  for (const d of [-8, -4, -1, 0, 1, 4, 0x10000]) cases.push({ name: `large append free${d >= 0 ? '+' : ''}${d}`, files: [big('big.o', free + d, d % 4 === 0 ? 4 : 1)] });
  cases.push({ name: 'large append 16->32 crossing', files: [big('big.o', 0x1000000 - 0x6511e8 + 16)] });
  cases.push({ name: 'large append exactly 16 MiB end', files: [big('big.o', 0x1000000 - 0x6511e8)] });
  cases.push({ name: 'large append 2 objs crossing + sdk tars', files: [big('b1.o', free - 0x100), big('b2.o', 0x400), SDK[2], SDK[10]] });
  cases.push({ name: 'large .text append crossing', files: [obj('bt.o', { sections: [{ name: '.text', data: thumb(free + 0x200), align: 2 }], symbols: [fnSym('big_text')] })] });
}
const selected = cases.filter((_, i) => i % nShards === shard);

async function main(): Promise<void> {
  fs.writeFileSync(outPath, '');
  let same = 0;
  let diff = 0;
  for (const c of selected) {
    let ours: RelinkResult | null = null;
    let ourErr: RelinkError | null = null;
    let crash: unknown = null;
    try {
      ours = await relink(rom.slice(), c.files);
    } catch (e) {
      if (e instanceof RelinkError) ourErr = e;
      else crash = e;
    }
    const addrs = new Set<number>([0x080000c0, 0x080e0334, 0x086511e7, 0x086511e8, 0x08651200, 0x08700000, 0x08800000, 0x09000000]);
    for (const m of ours?.mappings ?? []) for (const d of [-1, 0, 1, m.size - 1, m.size]) addrs.add((m.so + d) | 0);
    const r = rng(c.name.length * 97 + 1);
    for (let i = 0; i < 1500; i++) addrs.add((0x08000000 + Math.floor(r() * 0x700000)) | 0);
    const samples = [...addrs];
    const t0 = Date.now();
    const o = await oracle.relinkOracle({ rom, files: c.files.map((f) => ({ name: f.name, data: f.bytes })), samples });
    const p: string[] = [];
    if (crash) p.push(`ours crashed with non-RelinkError: ${(crash as Error).message}`);
    if (o.error) {
      if ((ourErr?.message ?? null) !== o.error.message) p.push(`error: ours ${JSON.stringify(ourErr?.message ?? (ours ? 'relinked=' + ours.relinked : null))} vs original ${JSON.stringify(o.error.message)} (${o.error.cls})`);
      else if (JSON.stringify(ourErr!.log) !== JSON.stringify(o.log)) p.push(`pre-error log differs: ${ourErr!.log.length} vs ${o.log.length}`);
    } else if (ourErr || crash) {
      p.push(`ours threw ${ourErr?.message} but original did not (relinked=${o.relinked}, reached=${o.reachedRandomizer})`);
    } else if (ours) {
      if (ours.relinked !== o.relinked) p.push(`relinked ${ours.relinked} vs ${o.relinked}`);
      if (JSON.stringify(ours.log) !== JSON.stringify(o.log)) {
        const i = ours.log.findIndex((l, k) => l !== o.log[k]);
        p.push(`log ${ours.log.length} vs ${o.log.length} lines, first diff @${i}: ${JSON.stringify(ours.log[i])} vs ${JSON.stringify(o.log[i])}`);
      }
      if (!o.rom) p.push('original produced no image');
      else if (sha1(ours.rom) !== sha1(o.rom)) p.push(`image ${ours.rom.length}/${sha1(ours.rom).slice(0, 10)} vs ${o.rom.length}/${sha1(o.rom).slice(0, 10)}`);
      if (o.relinked) {
        if (JSON.stringify(ours.mappings.map((m) => [m.so, m.size, m.ln])) !== JSON.stringify(o.mappings)) p.push('converter table differs');
        if (ours.newDataEnd !== o.newDataEnd) p.push(`newDataEnd ${ours.newDataEnd} vs ${o.newDataEnd}`);
      }
      const conv = samples.map((a) => [a | 0, ours!.convert(a) ?? null]);
      if (JSON.stringify(conv) !== JSON.stringify(o.convertSamples)) p.push('converter samples differ');
    }
    const outcome = o.error ? 'error' : o.relinked ? 'relinked' : 'not-relinked';
    if (p.length) diff++;
    else same++;
    const rec = { name: c.name, outcome, same: !p.length, problems: p, origError: o.error, size: o.rom ? o.rom.length : null, loadLog: o.loadLog, ms: Date.now() - t0 };
    fs.appendFileSync(outPath, JSON.stringify(rec) + '\n');
    console.log(`${p.length ? 'DIFF' : 'same'} [${outcome}${o.rom ? ' ' + (o.rom.length >> 20) + 'MiB' : ''}] ${c.name}${p.length ? '\n    ' + p.join('\n    ') : ''}`);
  }
  console.log(`TOTAL ${selected.length}: same ${same}, diff ${diff}`);
}

if (process.env.DUMP_CASES) {
  const dir = path.join(SP, 'relink-cases', group);
  fs.mkdirSync(dir, { recursive: true });
  const index: Array<{ name: string; files: Array<{ path: string; name: string }> }> = [];
  cases.forEach((c, i) => {
    const d = path.join(dir, String(i));
    fs.mkdirSync(d, { recursive: true });
    const files = c.files.map((f, j) => {
      const p = path.join(d, `${j}_${f.name}`);
      fs.writeFileSync(p, f.bytes);
      return { path: p, name: f.name };
    });
    index.push({ name: c.name, files });
  });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index, null, 1));
  console.log(`dumped ${cases.length} cases`);
} else {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
