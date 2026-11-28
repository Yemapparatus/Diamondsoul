#!/usr/bin/env node
// tools/emu/cache/repro.mjs - repro bundles for emulator failures (docs/speedup/PLAN.md rank 14; process.md Q6;
// docs/EMULATOR-TESTS.md section 13.3).
//
// While a cached scenario runs live (tools/emu/cache/verdict-cache.mjs cachedSmoke), every runner it starts keeps a
// ring of checkpoints: every AOS_EMU_REPRO_INTERVAL emulated frames (default 300) a savestate plus the runnerstate,
// the last 3 kept, and one more savestate at the frame a watchdog failure was recorded. They are side commands
// (AosEmu.sideCmd): not in the transcript, nothing in the machine changes (the determinism gate and
// emu-cache-check.mjs compare runs with and without them). When the run passes they are deleted; when it fails (the
// scenario's own pass flags, an exception, or - under vitest - the test failing) a bundle is written:
//
//   <cache root>/emu-repro/<time>-<scenario>-<id>/
//     bundle.json           the scenario (script, export, arguments as given and with paths re-mapped), the
//                           environment switches, the failure (report or error), per runner: ROM, frames, last
//                           failure, checkpoints with their frame numbers
//     files/<anchor>/...    the scenario's input files as it read them: ROMs, sidecars, other files in its folders
//     states/rN-ckK-fF.*    runner N's checkpoints (savestate .state + runnerstate .rs) and fail state
//     rN-transcript.jsonl   runner N's commands with their replies' frame / ok / fail (the last 4000)
//     rN-replay-ckK.txt     the commands runner N got after checkpoint K: replayed from that state they reach the
//                           failure again (the emulator is deterministic)
//
//   node tools/emu/cache/repro.mjs --list                       the bundles, newest first
//   node tools/emu/cache/repro.mjs <bundle> --info              what failed, runners, checkpoints
//   node tools/emu/cache/repro.mjs <bundle> --rerun [--out D]   the exact scenario again, live, on the bundle's files
//   node tools/emu/cache/repro.mjs <bundle> --load rNckK [--replay] [--frames N] [--shot F.png] [--out D]
//                                                               a runner at that checkpoint (runnerstate included);
//                                                               --replay sends the recorded commands after it and
//                                                               prints where the failure shows up again
//
// The bundles hold ROM-derived data, so they live in the cache root (outside the project), count towards its size
// cap, and only the newest AOS_EMU_REPRO_KEEP (default 10) are kept. AOS_EMU_REPRO=0 turns checkpoints and bundles off;
// they are off whenever the verdict cache is off (AOS_REFERENCE=1, AOS_CACHE=off): the reference run sends exactly
// today's commands.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { REPO, cacheDirs, log, rmQuiet, stats } from './common.mjs';

export const REPRO_SCHEMA = 1;
const RING = 3;
const TRANSCRIPT_TAIL = 4000;

const G = (globalThis[Symbol.for('aos.emuCache.repro')] ??= { runDir: null, seq: 0, exitHooked: false });

export const reproEnabled = (env = process.env) => env.AOS_EMU_REPRO !== '0';
export const checkpointInterval = (env = process.env) => Math.max(30, Number(env.AOS_EMU_REPRO_INTERVAL) || 300);
const keepBundles = (env = process.env) => Math.max(1, Number(env.AOS_EMU_REPRO_KEEP) || 10);

/** This process's checkpoint folder (removed at exit; leftovers of dead processes at the next start). */
function runDir() {
  if (G.runDir) return G.runDir;
  const parent = cacheDirs().reproRun;
  try {
    for (const d of fs.readdirSync(parent)) {
      const pid = Number(d.split('-')[0]);
      let alive = false;
      try {
        process.kill(pid, 0);
        alive = true;
      } catch (e) {
        alive = e.code === 'EPERM';
      }
      if (!alive) rmQuiet(path.join(parent, d));
    }
  } catch {
    /* no parent yet */
  }
  G.runDir = path.join(parent, `${process.pid}-${randomBytes(4).toString('hex')}`);
  fs.mkdirSync(G.runDir, { recursive: true });
  if (!G.exitHooked) {
    G.exitHooked = true;
    process.on('exit', () => rmQuiet(G.runDir));
  }
  return G.runDir;
}

/** The checkpoint ring of one runner. */
export class Checkpointer {
  constructor(emu) {
    this.emu = emu;
    this.seq = ++G.seq;
    this.dir = path.join(runDir(), `r${this.seq}`);
    fs.mkdirSync(this.dir, { recursive: true });
    this.interval = checkpointInterval();
    this.ring = [];
    this.taken = 0;
    this.lastFrame = null;
    this.fail = null;
    this.busy = false;
  }

  /** After a command that ran frames: a checkpoint every `interval` frames; one more at the first recorded failure. */
  async afterFrames(reply) {
    if (this.busy || !reply || reply.type !== 'reply' || this.emu.exited) return;
    const frame = Number(reply.frame);
    if (!Number.isFinite(frame)) return;
    this.busy = true;
    try {
      if (reply.fail) {
        if (this.fail) return;
        const state = path.join(this.dir, `fail-f${frame}.state`);
        const r = await this.emu.sideCmd(`savestate "${state}"`);
        this.fail = { frame, kind: reply.fail.kind, detail: reply.fail.detail, state: r?.ok ? state : null, transcriptAt: this.emu.transcript.length };
        return;
      }
      if (this.fail || (this.lastFrame !== null && frame - this.lastFrame < this.interval)) return;
      const slot = this.taken % RING;
      const state = path.join(this.dir, `ck${slot}.state`);
      const rs = path.join(this.dir, `ck${slot}.rs`);
      const r1 = await this.emu.sideCmd(`savestate "${state}"`);
      if (!r1?.ok) return;
      const r2 = await this.emu.sideCmd(`runnerstate save "${rs}"`);
      this.ring[slot] = { n: this.taken, frame, state, rs: r2?.ok ? rs : null, transcriptAt: this.emu.transcript.length };
      this.taken++;
      this.lastFrame = frame;
    } finally {
      this.busy = false;
    }
  }

  /** The checkpoints, oldest first. */
  checkpoints() {
    return this.ring.filter(Boolean).sort((a, b) => a.n - b.n);
  }

  /** Deletes this runner's files. */
  dispose() {
    rmQuiet(this.dir);
  }
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');

/**
 * Copies input files (absolute paths) into this process's run folder, for after the caller deleted them (a vitest
 * test removes its folder in `finally`, before its outcome is known). Returns { dir, files: Map(abs -> copy) }.
 */
export function stashFiles(absList) {
  const dir = path.join(runDir(), `stash-${++G.seq}`);
  const files = new Map();
  for (const abs of new Set(absList.filter(Boolean))) {
    try {
      if (!fs.statSync(abs).isFile()) continue;
      const copy = path.join(dir, String(files.size), path.basename(abs));
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.copyFileSync(abs, copy);
      files.set(abs, copy);
    } catch {
      /* gone already */
    }
  }
  return { dir, files };
}

/**
 * Puts stashed files back where they were when they are missing; returns a function that removes what it recreated
 * (the files, and the folders that did not exist).
 */
export function restoreFiles(stash) {
  const created = [];
  for (const [abs, copy] of stash?.files ?? []) {
    if (fs.existsSync(abs)) continue;
    let d = path.dirname(abs);
    const missing = [];
    while (!fs.existsSync(d) && path.dirname(d) !== d) {
      missing.push(d);
      d = path.dirname(d);
    }
    try {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.copyFileSync(copy, abs);
      created.push(abs, ...missing);
    } catch {
      /* the re-run will say what is missing */
    }
  }
  return () => {
    // folders deepest first; a recreated folder goes with everything the re-run wrote into it
    for (const p of created.sort((a, b) => b.length - a.length)) rmQuiet(p);
  };
}

/**
 * Writes a repro bundle. `run`: { entryId, script, fn, args, anchors: [[name, absPath]], inputs: [{ kind, path,
 * abs }], runners: [{ emu, ck }], report, error, why, env, stash? }. Returns the bundle folder, or null.
 */
export function writeBundle(run) {
  try {
    const dirs = cacheDirs();
    const name = `${stamp()}-${run.entryId.replace(/^scripts\//, '').replace(/[^\w.-]+/g, '_').slice(0, 60)}-${randomBytes(3).toString('hex')}`;
    const dir = path.join(dirs.repro, name);
    fs.mkdirSync(path.join(dir, 'states'), { recursive: true });
    // the inputs as the scenario read them, below their anchors (the call's own folders)
    const anchorOf = new Map(run.anchors);
    const copied = new Map(); // file (lower case) -> its path below files/ (each file copied once)
    const copyInput = (abs, rel) => {
      const k = path.resolve(abs).toLowerCase();
      if (copied.has(k)) return copied.get(k);
      // (the stash: inputs copied before a test deleted its folder)
      const src = fs.existsSync(abs) ? abs : run.stash?.files.get(abs);
      if (!src || !fs.statSync(src).isFile()) return null;
      const dst = path.join(dir, 'files', rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      copied.set(k, rel);
      return rel;
    };
    for (const inp of run.inputs) {
      const m = /^<<([^>|]+)(?:\|\/)?>>[\\/]?(.*)$/.exec(inp.path || '');
      if (!m || m[1] === 'REPO' || m[1] === 'AOS_ROM' || !anchorOf.has(m[1]) || inp.kind === 'exists' || inp.kind === 'dir') continue;
      copyInput(inp.abs, path.join(m[1].replace(/[^\w.-]+/g, '_'), m[2]));
    }
    const runners = [];
    for (const { emu, ck } of run.runners) {
      const n = ck?.seq ?? runners.length + 1;
      const rom = emu.opts?.rom;
      let romRel = null;
      if (rom) {
        romRel = copyInput(rom, path.join('roms', path.basename(rom)));
        const side = rom.replace(/\.gba$/i, '.json');
        if (side !== rom) copyInput(side, path.join(romRel ? path.dirname(romRel) : 'roms', path.basename(side)));
      }
      const cps = [];
      for (const c of ck?.checkpoints() ?? []) {
        const base = path.join(dir, 'states', `r${n}-ck${c.n}-f${c.frame}`);
        try {
          fs.copyFileSync(c.state, `${base}.state`);
          if (c.rs) fs.copyFileSync(c.rs, `${base}.rs`);
        } catch {
          continue;
        }
        const after = emu.transcript.slice(c.transcriptAt).map((t) => t.cmd);
        fs.writeFileSync(path.join(dir, `r${n}-replay-ck${c.n}.txt`), after.join('\n') + '\n');
        cps.push({ id: `r${n}ck${c.n}`, frame: c.frame, state: path.relative(dir, `${base}.state`), rs: c.rs ? path.relative(dir, `${base}.rs`) : null, replay: `r${n}-replay-ck${c.n}.txt`, commandsAfter: after.length });
      }
      let failState = null;
      if (ck?.fail?.state) {
        failState = path.join('states', `r${n}-fail-f${ck.fail.frame}.state`);
        try {
          fs.copyFileSync(ck.fail.state, path.join(dir, failState));
        } catch {
          failState = null;
        }
      }
      const tail = emu.transcript.slice(-TRANSCRIPT_TAIL);
      fs.writeFileSync(path.join(dir, `r${n}-transcript.jsonl`), tail.map((t) => JSON.stringify(t)).join('\n') + '\n');
      runners.push({
        runner: n, rom: rom ? path.basename(rom) : null, romCopy: romRel ? path.join('files', romRel) : null, exe: emu.opts?.runner ? path.basename(emu.opts.runner) : null,
        bios: emu.opts?.bios ?? null, frames: emu.finalReport?.frames ?? null, result: emu.finalReport?.result ?? null, lastFail: emu.lastFail ?? null,
        failure: ck?.fail ? { frame: ck.fail.frame, kind: ck.fail.kind, detail: ck.fail.detail, state: failState } : null,
        checkpoints: cps, commands: emu.transcript.length, transcript: `r${n}-transcript.jsonl`,
      });
    }
    const report = (() => {
      try {
        return JSON.parse(JSON.stringify(run.report ?? null));
      } catch {
        return String(run.report);
      }
    })();
    fs.writeFileSync(path.join(dir, 'bundle.json'), JSON.stringify({
      schema: REPRO_SCHEMA, created: new Date().toISOString(), why: run.why, entry: run.entryId, script: run.script, fn: run.fn,
      args: safeJson(run.args), anchors: run.anchors.map(([n, p]) => ({ name: n, original: p, copy: path.join('files', n.replace(/[^\w.-]+/g, '_')) })),
      env: run.env, error: run.error ?? null, report, runners, files: [...copied.values()],
      howTo: {
        info: `node tools/emu/cache/repro.mjs "${dir}" --info`,
        rerun: `node tools/emu/cache/repro.mjs "${dir}" --rerun`,
        load: runners.flatMap((r) => r.checkpoints.map((c) => `node tools/emu/cache/repro.mjs "${dir}" --load ${c.id} --replay`)).slice(-1)[0] ?? null,
      },
    }, null, 1));
    stats.repro.bundles++;
    pruneBundles(dirs.repro);
    log(`repro bundle: ${dir}`);
    return dir;
  } catch (e) {
    log(`repro bundle not written: ${e.message}`);
    return null;
  }
}

function safeJson(v) {
  try {
    return JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'function' ? '[function]' : typeof x === 'bigint' ? String(x) : x)));
  } catch {
    return null;
  }
}

function pruneBundles(root) {
  let names;
  try {
    names = fs.readdirSync(root).filter((n) => fs.existsSync(path.join(root, n, 'bundle.json'))).sort();
  } catch {
    return;
  }
  for (const n of names.slice(0, Math.max(0, names.length - keepBundles()))) rmQuiet(path.join(root, n));
}

// ------------------------------------------------------------------------------------------------ CLI

function listBundles() {
  const root = cacheDirs().repro;
  let names = [];
  try {
    names = fs.readdirSync(root).filter((n) => fs.existsSync(path.join(root, n, 'bundle.json'))).sort().reverse();
  } catch {
    /* none */
  }
  for (const n of names) {
    const b = JSON.parse(fs.readFileSync(path.join(root, n, 'bundle.json'), 'utf8'));
    console.log(`${path.join(root, n)}\n  ${b.entry}: ${b.why}; ${b.runners.length} runner(s), ${b.runners.reduce((s, r) => s + r.checkpoints.length, 0)} checkpoint(s)`);
  }
  if (!names.length) console.log(`no repro bundles in ${root}`);
  return 0;
}

/** The bundle's arguments with each anchor re-mapped to the bundle's copy of that folder (out: a new folder). */
function remapArgs(b, dir, out) {
  let text = JSON.stringify(b.args);
  const anchors = [...b.anchors].sort((x, y) => y.original.length - x.original.length);
  for (const a of anchors) {
    const target = /(^|\.)out$|shots$/.test(a.name) ? out : path.join(dir, a.copy);
    fs.mkdirSync(target, { recursive: true });
    for (const form of [a.original, a.original.replace(/\\/g, '/')]) text = text.split(JSON.stringify(form).slice(1, -1)).join(JSON.stringify(target).slice(1, -1));
  }
  return JSON.parse(text);
}

async function main(argv) {
  if (argv.includes('--list') || !argv.length) return listBundles();
  const dir = path.resolve(argv[0]);
  const b = JSON.parse(fs.readFileSync(path.join(dir, 'bundle.json'), 'utf8'));
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const out = path.resolve(opt('--out', path.join(dir, 'out')));
  fs.mkdirSync(out, { recursive: true });
  if (argv.includes('--info')) {
    console.log(JSON.stringify({ entry: b.entry, why: b.why, error: b.error, env: b.env, args: b.args, runners: b.runners }, null, 1));
    return 0;
  }
  if (argv.includes('--rerun')) {
    // live, never from the cache
    process.env.AOS_EMU_VERDICT_CACHE = 'off';
    const mod = await import(pathToFileURL(path.join(REPO, 'tools', 'emu', b.script)).href);
    const args = remapArgs(b, dir, out);
    const fnName = b.fn.startsWith('part:') ? null : b.fn;
    if (!fnName || typeof mod[fnName] !== 'function') {
      console.error(`${b.entry}: no exported function to call; use --load`);
      return 1;
    }
    console.log(`[repro] ${b.script} ${fnName}(${JSON.stringify(args)})`);
    const r = await mod[fnName](args);
    console.log(JSON.stringify(r, null, 1).slice(0, 20000));
    return 0;
  }
  const id = opt('--load', null);
  if (id) {
    const { AosEmu } = await import('../run.mjs');
    const runner = b.runners.find((r) => r.checkpoints.some((c) => c.id === id));
    const c = runner?.checkpoints.find((x) => x.id === id);
    if (!c) {
      console.error(`no checkpoint ${id}; one of ${b.runners.flatMap((r) => r.checkpoints.map((x) => x.id)).join(', ')}`);
      return 1;
    }
    const emu = await AosEmu.start({ rom: path.join(dir, runner.romCopy), outDir: out });
    await emu.cmd(`loadstate "${path.join(dir, c.state)}"`);
    if (c.rs) await emu.cmd(`runnerstate load "${path.join(dir, c.rs)}"`);
    console.log(JSON.stringify({ loaded: id, frame: c.frame, status: await emu.status() }));
    if (argv.includes('--replay')) {
      const lines = fs.readFileSync(path.join(dir, c.replay), 'utf8').split('\n').filter(Boolean);
      let n = 0;
      for (const raw of lines) {
        // files the scenario wrote go to the output folder; a state it loads must still exist
        const line = raw.replace(/"([^"]+)"/g, (m, p) => (/^(loadstate|runnerstate load)/.test(raw) ? m : `"${path.join(out, path.basename(p))}"`));
        const r = await emu.cmd(line, { allowError: true });
        n++;
        if (r.fail || r.ok === false) {
          console.log(JSON.stringify({ after: n, of: lines.length, line: raw, frame: r.frame, ok: r.ok, fail: r.fail ?? null, error: r.error ?? null }));
          if (r.fail) break;
        }
      }
      console.log(JSON.stringify({ replayed: n, frame: (await emu.status()).frame }));
    }
    const frames = Number(opt('--frames', 0));
    if (frames) console.log(JSON.stringify({ ran: frames, frame: (await emu.run(frames)).frame }));
    const shot = opt('--shot', null);
    if (shot) console.log(JSON.stringify(await emu.screenshot(path.resolve(out, shot), { allowStale: true })));
    const report = await emu.close();
    console.log(JSON.stringify({ result: report?.result, fail: report?.fail ?? null, frames: report?.frames }));
    return 0;
  }
  console.error('usage: repro.mjs --list | <bundle> (--info | --rerun | --load rNckK [--replay] [--frames N] [--shot F]) [--out D]');
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
