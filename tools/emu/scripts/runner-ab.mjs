#!/usr/bin/env node
// tools/emu/scripts/runner-ab.mjs - one-time equivalence proof for a runner rebuild (docs/speedup/PLAN.md rank 3,
// guardrail G7): the OLD and the NEW aos-runner.exe get the same command script and must print byte-identical replies.
//
// The script is the new-game flow as recorded on the old runner (aos-flow.mjs newGameToControl, replayed as a fixed
// command list: the emulator is deterministic), then readbytes / read / dump over every memory region (BIOS, EWRAM,
// IWRAM, IO, palette, VRAM and its mirror, OAM, ROM, SRAM, unmapped space, ranges that cross block ends, the 32-bit
// wrap), some walking, and the same reads again. Every reply line must be identical; the final report may differ only
// in runnerVersion, seconds and fps. The dumps must be byte-identical files. Both runners run in render mode
// "always" (the 1.0.0 behaviour); nothing new is switched on.
//
//   node tools/emu/scripts/runner-ab.mjs --old <aos-runner.exe> --new <aos-runner-x.exe> --out <dir> [--rom <file>]
//   prints one JSON line { pass, lines, diffs, dumps, ms }
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu, DEFAULT_RUNNER, LEGACY_RUNNER } from '../run.mjs';
import { newGameToControl } from './aos-flow.mjs';

const hex = (v) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0');

/** Every region, the block ends and the wrap (readbytes is limited to 0x40000 bytes per command). */
export const AB_REGIONS = [
  [0x00000000, 0x4000], // BIOS (HLE; bus: "Bad BIOS Load8" outside the BIOS, counted in the report)
  [0x00004000, 0x40], // unmapped after the BIOS
  [0x02000000, 0x40000], // EWRAM
  [0x0203fff0, 0x20], // EWRAM end -> its mirror (bus)
  [0x02040000, 0x100], // EWRAM mirror
  [0x03000000, 0x8000], // IWRAM
  [0x03007ff0, 0x20], // IWRAM end -> mirror
  [0x03ffff00, 0x100], // IWRAM high mirror
  [0x04000000, 0x400], // IO
  [0x04000400, 0x40], // IO beyond the registers
  [0x05000000, 0x400], // palette
  [0x050003f0, 0x20], // palette end -> mirror
  [0x06000000, 0x18000], // VRAM
  [0x06017ff0, 0x20], // VRAM end -> the 0x18000 mirror
  [0x06018000, 0x8000], // VRAM mirror
  [0x07000000, 0x400], // OAM
  [0x070003f0, 0x20], // OAM end -> mirror
  [0x08000000, 0x40000], // ROM
  [0x087b0000, 0x9000], // ROM, the DiamondSoul area
  [0x09fffff0, 0x20], // beyond the ROM
  [0x0e000000, 0x100], // SRAM
  [0x10000000, 0x40], // unmapped
  [0xfffffff0, 0x20], // the 32-bit wrap
];

function readScript(lines) {
  for (const [a, n] of AB_REGIONS) lines.push(`readbytes ${hex(a)} ${n}`);
  for (const [a, n] of AB_REGIONS.filter(([, n]) => n <= 0x8000)) for (const size of [8, 16, 32]) lines.push(`read ${hex(a + 1)} ${size}`, `read ${hex(a + 2)} ${size}`, `read ${hex(a + 4)} ${size}`);
}

function runScript(exe, rom, scriptFile) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['--rom', rom, '--script', scriptFile], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const out = [];
    let err = '';
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: err }));
  });
}

const normReport = (line) => line.replace(/"runnerVersion":"[^"]*"/, '"runnerVersion":"*"').replace(/"seconds":[\d.]+,"fps":[\d.]+/, '"seconds":*,"fps":*');

export async function runnerAb({ oldExe, newExe, rom, out }) {
  const t0 = Date.now();
  fs.mkdirSync(out, { recursive: true });
  // 1. record the new-game flow on the old runner (render always: the recording itself is the 1.0.0 behaviour)
  const emu = await AosEmu.start({ rom, outDir: out, runner: oldExe, render: 'always', sampling: 'legacy' });
  let flow;
  try {
    flow = await newGameToControl(emu);
  } finally {
    await emu.close();
  }
  const lines = emu.transcript.map((t) => t.cmd).filter((c) => !/^config render /.test(c));
  // 2. the read battery, walking, the battery again, dumps, status, report
  readScript(lines);
  lines.push('keys RIGHT', 'run 120', 'keys none', 'press A 4 20', 'run 61', 'status');
  readScript(lines);
  const dumps = [];
  for (const [a, n] of AB_REGIONS) {
    const name = `dump-${hex(a)}-${n}`;
    dumps.push(name);
    lines.push(`dump ${hex(a)} ${n} "${path.join(out, '%RUNNER%', name + '.bin')}"`);
  }
  lines.push('status', 'report');
  const results = {};
  for (const [tag, exe] of [['old', oldExe], ['new', newExe]]) {
    fs.mkdirSync(path.join(out, tag), { recursive: true });
    const scriptFile = path.join(out, `ab-${tag}.script`);
    fs.writeFileSync(scriptFile, lines.map((l) => l.replace('%RUNNER%', tag)).join('\n') + '\nquit\n');
    results[tag] = await runScript(exe, path.resolve(rom), scriptFile);
  }
  const a = results.old.stdout.split('\n').filter(Boolean).map((l) => l.replace(/\\\\(old|new)\\\\/g, '\\\\X\\\\'));
  const b = results.new.stdout.split('\n').filter(Boolean).map((l) => l.replace(/\\\\(old|new)\\\\/g, '\\\\X\\\\'));
  const diffs = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    let x = a[i] ?? '';
    let y = b[i] ?? '';
    if (x.startsWith('{"type":"report"') || x.startsWith('{"type":"ready"')) {
      x = normReport(x);
      y = normReport(y);
    }
    if (x !== y) diffs.push({ line: i, old: x.slice(0, 300), new: y.slice(0, 300) });
  }
  const dumpDiffs = dumps.filter((d) => !fs.readFileSync(path.join(out, 'old', d + '.bin')).equals(fs.readFileSync(path.join(out, 'new', d + '.bin'))));
  const readbytesBytes = a.filter((l) => l.includes('"cmd":"readbytes"')).reduce((s, l) => s + l.length, 0);
  for (const tag of ['old', 'new']) fs.rmSync(path.join(out, tag), { recursive: true, force: true });
  return {
    pass: diffs.length === 0 && dumpDiffs.length === 0 && a.length === b.length && results.old.code === results.new.code,
    commands: lines.length,
    lines: [a.length, b.length],
    exitCodes: [results.old.code, results.new.code],
    controlFrame: flow.controlFrame,
    readbytesReplyBytes: readbytesBytes,
    diffs: diffs.slice(0, 10),
    diffCount: diffs.length,
    dumps: dumps.length,
    dumpDiffs,
    ms: Date.now() - t0,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const out = opt('--out');
  if (!out) {
    console.error('usage: runner-ab.mjs --out <dir> [--old <exe>] [--new <exe>] [--rom <file>]');
    process.exit(1);
  }
  runnerAb({ oldExe: path.resolve(opt('--old', LEGACY_RUNNER)), newExe: path.resolve(opt('--new', DEFAULT_RUNNER)), rom: opt('--rom', process.env.AOS_ROM), out: path.resolve(out) })
    .then((r) => {
      console.log(JSON.stringify(r));
      process.exitCode = r.pass ? 0 : 2;
    })
    .catch((e) => {
      console.error(e.stack || e.message);
      process.exitCode = 1;
    });
}
