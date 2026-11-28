#!/usr/bin/env node
// tools/emu/run.mjs - Node driver for the window-free headless mGBA runner (tools/emu/aos-runner.c).
//
// Library:
//   import { AosEmu, AOS } from './tools/emu/run.mjs';
//   const emu = await AosEmu.start({ rom, outDir });
//   await emu.run(60); await emu.press('START'); await emu.until(AOS.gameState, 8, '==', 4, 3000);
//   await emu.screenshot('title.png'); const report = await emu.close();
//
// CLI (every scenario prints one JSON summary; exit code 0 = pass, 2 = fail, 1 = usage/setup error):
//   node tools/emu/run.mjs <scenario> [--rom <file>] [--out <dir>] [--hang-frames N] [--report <file.json>] [...]
//   scenarios: boot-to-title | new-game | control-check | timeline <file.json> | gym <boss> | hello-hook |
//              watchdog-selftest | render-selftest | list
//   --rom defaults to $AOS_ROM; --out defaults to $AOS_EMU_OUT or <os tmpdir>/aos-emu.
//
// Speed-ups (docs/speedup/PLAN.md; docs/EMULATOR-TESTS.md section 12). None changes what the emulator computes:
//   * runner RUNNER_BUILD (1.1.0): lookup-table hex, readmulti / step / traces, runnerstate (rank 3, 5, 10);
//   * rendering (rank 6): AOS_EMU_RENDER=always|lazy|off; the default is lazy once render-selftest passed for this
//     runner build (tools/emu/render-selftest.json), else always. Lazy draws only frames a screenshot can see;
//     screenshot() refuses a frame that was not drawn;
//   * batched sampling (rank 10): AOS_EMU_SAMPLING=batched|legacy (default batched): after each frame-running command
//     the regions the script read after the previous frames are fetched in the same round trip (readmulti), and
//     reads of them are answered from that copy until the next command that can change the machine. Same bytes,
//     same frames, fewer round trips;
//   * the emu slot (rank 2/4): every runner takes a machine-wide slot (emu-slot.mjs, AOS_EMU_SLOTS, default 1);
//   * AosEmu.hooks / sideCmd (ranks 14-15): tools/emu/cache observes runners for verdict reuse, repro checkpoints and
//     the ROM index (docs/EMULATOR-TESTS.md section 13); with no hook registered nothing changes.
// AOS_REFERENCE=1 switches every optional speed-up off (render always, legacy sampling, no boot reuse, no cache): today's
// work.
//
// Nothing here opens a window: the runner is a console program started with windowsHide, without a frontend.
// Documentation: docs/EMULATOR-TESTS.md.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { acquireEmuSlot } from './emu-slot.mjs';
import { DEFAULT_RUNNER, LEGACY_RUNNER, MGBA_VERSION, RUNNER_BUILD } from '../tool-paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
// The runner build this driver uses (RUNNER_BUILD) and where each platform keeps it: tools/tool-paths.mjs.
export { DEFAULT_RUNNER, LEGACY_RUNNER, MGBA_VERSION, RUNNER_BUILD };
export const RENDER_SELFTEST_FILE = path.join(HERE, 'render-selftest.json');

// Aria of Sorrow (USA) RAM map used by the scenarios (docs/re/diamond/aos-kb.md; docs/DIAMONDSOUL-DESIGN.md 2.5/4.3).
export const AOS = Object.freeze({
  frameCounter: 0x02000000,
  gameState: 0x02000010, // u8: 4 = in game
  keysHeld: 0x02000014,
  inputLock: 0x0200001b,
  menuState: 0x02000064, // u8: 1 in game, 3 transition, 6 pause, 8 teleport
  menuSub: 0x02000065,
  room: 0x02000088,
  area: 0x0200009e,
  roomIdx: 0x0200009f,
  gameTime: 0x020000ac,
  bossFlags: 0x0200037e,
  globalFlags: 0x0200042c,
  langWord: 0x020004d0,
  player: 0x020004e4, // entity slot 0
  playerState: 0x020004ee,
  playerX: 0x02000526, // +0x42 screen px
  playerY: 0x0200052a, // +0x46 screen px
  hp: 0x0201327a,
  maxHp: 0x0201327e,
  level: 0x02013279,
  dsRam: 0x0203f000,
  dsMailbox: 0x0203f0f0, // u8 cmd, u8 arg0, u16 arg1, u32 arg2 (DIAMONDSOUL-DESIGN 4.3)
  dsCanary: 0x0203f7f0,
});

// DiamondSoul mailbox commands, as the DEBUG boss gym defines them (src-asm/diamond/gym/gym.asm, GYM_MAILBOX in
// src/engines/diamond/mods/gym.ts; tests/diamond-gym.test.ts keeps the three equal). Only a DiamondSoul TEST BUILD has
// the mailbox; every command is consumed (the command byte cleared) and its result code is at 0x0203F0F9.
export const DS_MAILBOX_COMMANDS = Object.freeze({
  gym: 0x01, // arg0 = target index (DS_BOSSES order), arg1 = loadout tier (0 early, 1 mid, 2 late, 3 weak, 4 the target's stage)
  bossHp: 0x02, // arg1 = HP for every entity of the room's boss (0 = the target's test HP)
  toggle: 0x03, // arg0 = 0: every hook but the gym's off / on; 1-15: that hook index (the core's hook-off mask)
  dvdSpeed: 0x04, // arg2 = 16.16 px/frame (Spiral DVD Chaos in a test build; 0 = the option block's speed)
  fakeKill: 0x05, // the weapon-per-kill module grants its next weapon without touching BossFlags
  god: 0x06, // arg0 = 0/1
  refill: 0x07, // HP/MP refill
  bossFlags: 0x08, // arg1 = BossFlags, written as is (then a new core epoch)
  warp: 0x09, // teleport without loadout or flags (see gym.asm)
});
export const DS_BOSSES = Object.freeze(['creakingSkull', 'manticore', 'greatArmor', 'bigGolem', 'headhunter', 'julius',
  'death', 'legion', 'balore', 'graham', 'chaos', 'chaosCore']);

const hex = (v, d = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(d, '0');

// ------------------------------------------------------------------------------------------------ settings

const RENDER_MODES = ['always', 'lazy', 'off'];
const runnerShaCache = new Map();

/** SHA-256 of a runner executable (cached per process). */
export function runnerSha256(exe) {
  const key = path.resolve(exe);
  if (!runnerShaCache.has(key)) runnerShaCache.set(key, createHash('sha256').update(readFileSync(key)).digest('hex'));
  return runnerShaCache.get(key);
}

let selftestCache = null;
/** The render self-test record (tools/emu/render-selftest.json): passes by runner SHA-256. */
export function renderSelftestRecord() {
  if (selftestCache) return selftestCache;
  try {
    selftestCache = JSON.parse(readFileSync(RENDER_SELFTEST_FILE, 'utf8'));
  } catch {
    selftestCache = { passes: {} };
  }
  return selftestCache;
}

export const isReference = () => process.env.AOS_REFERENCE === '1';

/**
 * Effective settings for a runner: render mode, sampling, and why. AOS_REFERENCE=1 wins over everything; then the
 * explicit option, then AOS_EMU_RENDER / AOS_EMU_SAMPLING, then the defaults (lazy only for a runner whose SHA-256
 * passed render-selftest).
 */
export function emuSettings(runner = DEFAULT_RUNNER, opts = {}) {
  const reference = isReference();
  let render;
  let renderWhy;
  if (reference) [render, renderWhy] = ['always', 'AOS_REFERENCE=1'];
  else if (opts.render) [render, renderWhy] = [opts.render, 'option'];
  else if (process.env.AOS_EMU_RENDER) [render, renderWhy] = [process.env.AOS_EMU_RENDER, 'AOS_EMU_RENDER'];
  else {
    let pass = false;
    try {
      pass = !!renderSelftestRecord().passes?.[runnerSha256(runner)]?.pass;
    } catch {
      pass = false;
    }
    [render, renderWhy] = pass ? ['lazy', 'render-selftest passed for this runner'] : ['always', 'no render-selftest pass for this runner'];
  }
  if (!RENDER_MODES.includes(render)) throw new EmuError(`render mode ${render}: one of ${RENDER_MODES.join(', ')}`);
  let sampling;
  if (reference) sampling = 'legacy';
  else sampling = opts.sampling || process.env.AOS_EMU_SAMPLING || 'batched';
  if (!['batched', 'legacy'].includes(sampling)) throw new EmuError(`sampling ${sampling}: batched or legacy`);
  return { reference, render, renderWhy, sampling };
}

// ------------------------------------------------------------------------------------------------ PNG states

// Converts an mGBA PNG savestate (as saved by the mGBA GUI: core state in a zlib "gbAs" chunk, extra data in "gbAx"
// chunks) into mGBA's raw state layout (state, extdata headers {u32 tag, s32 size, s64 offset}, extdata blobs), which
// the runner's libmgba (built without libpng) can load. Returns null when the input is not a PNG.
export function pngStateToRaw(buf) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 8 || sig.some((b, i) => buf[i] !== b)) return null;
  let state = null;
  const extdata = new Map();
  for (let o = 8; o + 12 <= buf.length;) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString('latin1', o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + len);
    if (type === 'gbAs') state = zlib.inflateSync(data);
    else if (type === 'gbAx' && data.length >= 8) extdata.set(data.readUInt32LE(0), zlib.inflateSync(data.subarray(8)));
    o += 12 + len;
    if (type === 'IEND') break;
  }
  if (!state) throw new Error('PNG has no mGBA savestate chunk (gbAs)');
  const tags = [...extdata.keys()].filter((t) => t !== 1).sort((a, b) => a - b); // 1 = screenshot: not needed
  if (!tags.length) return state;
  const headerSize = 16 * (tags.length + 1);
  let offset = state.length + headerSize;
  const header = Buffer.alloc(headerSize);
  tags.forEach((tag, i) => {
    header.writeUInt32LE(tag, i * 16);
    header.writeInt32LE(extdata.get(tag).length, i * 16 + 4);
    header.writeBigInt64LE(BigInt(offset), i * 16 + 8);
    offset += extdata.get(tag).length;
  });
  return Buffer.concat([state, header, ...tags.map((t) => extdata.get(t))]);
}

export class EmuError extends Error {
  constructor(message, reply) {
    super(message);
    this.reply = reply;
  }
}

// ------------------------------------------------------------------------------------------------ batched sampling

// Memory without read side effects that a prefetch may copy (EWRAM, IWRAM, palette, VRAM, OAM: plain array reads in
// GBALoad8; their mirrors, IO, BIOS and ROM stay on the runner).
const PREFETCH_SPACES = [[0x02000000, 0x40000], [0x03000000, 0x8000], [0x05000000, 0x400], [0x06000000, 0x18000], [0x07000000, 0x400]];
const spaceOf = (addr, len) => PREFETCH_SPACES.find(([b, n]) => addr >= b && addr + len <= b + n) || null;
// commands that change neither memory nor anything a status reports: a prefetched copy stays valid across them
const KEEPS_STATE = new Set(['read', 'readbytes', 'readmulti', 'status', 'screenshot', 'savestate', 'dump', 'report', 'echo', 'watch', 'uncanary', 'shotat', 'trace']);
// commands that only read (a runner that got nothing else is still "fresh" for boot reuse; watch, shotat, trace and
// canary change what later frames record)
const PURE_READS = new Set(['read', 'readbytes', 'readmulti', 'status', 'screenshot', 'savestate', 'dump', 'report', 'echo']);
// commands that run frames: a prefetch follows them
const RUNS_FRAMES = new Set(['run', 'frames', 'press', 'tap', 'until', 'mailbox', 'step']);
const PREFETCH_MAX_BYTES = 256 * 1024;
const PREFETCH_MAX_REGIONS = 100;
const PREFETCH_EPOCHS = 3; // regions read after any of the last 3 frame commands

export class AosEmu {
  constructor(child, opts) {
    this.child = child;
    this.opts = opts;
    this.lines = [];
    this.waiters = [];
    this.stderr = '';
    this.exited = null;
    this.ready = null;
    this.lastStatus = null;
    this.transcript = [];
    this.features = new Set();
    this.render = 'always';
    this.sampling = 'legacy';
    this.rendered = true; // the video buffer holds the frame that ran last
    this.lastFail = null;
    this.touched = false; // a command that changes the machine or the runner's settings was sent
    this.stats = { commands: 0, roundTrips: 0, served: 0, prefetches: 0, prefetchBytes: 0, prefetchRegions: 0 };
    this.pf = null; // prefetched regions: [{ addr, len, buf }]
    this.pfStatus = null; // the status of the last frame reply, while nothing changed since
    this.pfPending = null;
    this.learned = new Map(); // 'addr:len' -> { addr, len, epoch }
    this.epoch = 0;
    // the sampling-equivalence log (AOS_EMU_READLOG=1 or opts.readLog): what every read returned, in order
    this.readLog = opts.readLog || process.env.AOS_EMU_READLOG === '1' ? [] : null;
    if (this.readLog) AosEmu.logged.push(this);
    let pending = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      pending += chunk;
      let nl;
      while ((nl = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, nl).replace(/\r$/, '');
        pending = pending.slice(nl + 1);
        if (line.trim()) this.#deliver(line);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { this.stderr += chunk; });
    child.on('exit', (code) => {
      this.exited = { code };
      for (const w of this.waiters.splice(0)) w.reject(new EmuError(`aos-runner exited (${code}): ${this.stderr.trim()}`));
    });
    child.on('error', (e) => {
      // e.g. CreateProcess failing (the path is too long or not executable): no 'exit' follows
      this.exited ??= { code: null, error: e.message };
      this.stderr += e.message;
      for (const w of this.waiters.splice(0)) w.reject(new EmuError(`aos-runner did not start: ${e.message}`));
    });
  }

  /** Runners started with a read log (sampling-equivalence.mjs collects them). */
  static logged = [];

  /**
   * Observers of every runner (tools/emu/cache: verdict reuse, repro checkpoints, ROM index; PLAN ranks 14-15). Each
   * is an object with optional async methods: started(emu) once the runner is ready; afterFrames(emu, reply) after a
   * command that ran frames (it may send side commands, see sideCmd); closed(emu, report) after close(). A hook never
   * changes what the script sends or reads; its errors are logged and ignored.
   */
  static hooks = [];

  async #callHooks(name, ...args) {
    for (const h of AosEmu.hooks) {
      if (typeof h[name] !== 'function') continue;
      try {
        await h[name](this, ...args);
      } catch (e) {
        console.error(`[aos-emu] ${name} hook: ${e.message}`);
      }
    }
  }

  #log(kind, addr, len, value) {
    if (!this.readLog) return;
    const h = Buffer.isBuffer(value) ? createHash('sha1').update(value).digest('hex').slice(0, 16) : typeof value === 'object' ? createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 16) : String(value);
    this.readLog.push(`${kind} ${hex(addr)} ${len} ${h}`);
  }

  #deliver(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      msg = { type: 'garbage', line };
    }
    const w = this.waiters.shift();
    if (w) w.resolve(msg);
    else this.lines.push(msg);
  }

  #next() {
    if (this.lines.length) return Promise.resolve(this.lines.shift());
    if (this.exited) return Promise.reject(new EmuError(`aos-runner exited (${this.exited.code}): ${this.stderr.trim()}`));
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  /**
   * Starts the runner on a ROM. Options: rom, runner, bios, hangFrames, logAll, outDir, aos (default true),
   * render ('always' | 'lazy' | 'off'), sampling ('batched' | 'legacy'); see emuSettings().
   */
  static async start(opts = {}) {
    const runner = opts.runner || process.env.AOS_RUNNER || DEFAULT_RUNNER;
    if (!existsSync(runner)) throw new EmuError(`runner not built: ${runner} (run: node tools/emu/build.mjs; docs/EMULATOR-TESTS.md 1)`);
    const rom = opts.rom || process.env.AOS_ROM;
    if (!rom) throw new EmuError('no ROM: pass rom or set AOS_ROM');
    const settings = emuSettings(runner, opts);
    const args = ['--rom', path.resolve(rom), '--stdin'];
    if (opts.bios) args.push('--bios', path.resolve(opts.bios));
    if (opts.hangFrames != null) args.push('--hang-frames', String(opts.hangFrames));
    if (opts.aos === false) args.push('--no-aos');
    if (opts.logAll) args.push('--log', 'all');
    const slot = await acquireEmuSlot({ label: `${path.basename(process.argv[1] || 'node')} ${path.basename(rom)}` });
    let child;
    try {
      child = spawn(runner, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      // The emulator is the heaviest process: always run it at low priority (also when vitest is started directly,
      // without tools/check), so the PC stays responsive. AOS_PRIORITY=normal opts out.
      if (process.env.AOS_PRIORITY !== 'normal' && child.pid) {
        try {
          os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW);
        } catch {
          // Not permitted: keep the inherited priority.
        }
      }
    } catch (e) {
      slot.release();
      throw e;
    }
    child.on('exit', () => slot.release());
    child.on('error', () => slot.release());
    const emu = new AosEmu(child, { ...opts, rom: path.resolve(rom), runner });
    emu.slot = { waitedMs: slot.waitedMs, shared: slot.shared, backend: slot.backend };
    emu.outDir = path.resolve(opts.outDir || process.env.AOS_EMU_OUT || path.join(os.tmpdir(), 'aos-emu'));
    mkdirSync(emu.outDir, { recursive: true });
    emu.ready = await emu.#next();
    if (emu.ready.type !== 'ready') throw new EmuError(`unexpected first line from runner: ${JSON.stringify(emu.ready)}`);
    const [maj, min] = String(emu.ready.runnerVersion || '0.0').split('.').map(Number);
    if (maj > 1 || (maj === 1 && min >= 1)) for (const f of ['render', 'readmulti', 'step', 'nostatus', 'trace', 'runnerstate']) emu.features.add(f);
    emu.settings = settings;
    if (emu.features.has('render') && settings.render !== 'always') {
      await emu.cmd(`config render ${settings.render}`);
      emu.render = settings.render;
    }
    emu.sampling = settings.sampling === 'batched' && emu.features.has('readmulti') ? 'batched' : 'legacy';
    emu.touched = false;
    if (AosEmu.hooks.length) await emu.#callHooks('started');
    return emu;
  }

  // -------------------------------------------------------------------------------- the command channel

  #noteReply(reply) {
    if (reply.status) this.lastStatus = reply.status;
    if (reply.type === 'reply') {
      this.rendered = reply.rendered !== false;
      this.lastFail = reply.fail || null;
    }
  }

  #invalidate() {
    this.pf = null;
    this.pfStatus = null;
  }

  /** Regions read since the last PREFETCH_EPOCHS frame commands, coalesced, within the size caps. */
  #prefetchRegions() {
    const min = this.epoch - PREFETCH_EPOCHS + 1;
    for (const [k, v] of this.learned) if (v.epoch < min - 8) this.learned.delete(k);
    let list = [...this.learned.values()].filter((v) => v.epoch >= min);
    if (!list.length) return [];
    const merge = (items, gap) => {
      const out = [];
      for (const r of [...items].sort((a, b) => a.addr - b.addr)) {
        const last = out.at(-1);
        if (last && spaceOf(last.addr, 1) === spaceOf(r.addr, 1) && r.addr <= last.addr + last.len + gap) {
          last.len = Math.max(last.len, r.addr + r.len - last.addr);
          last.epoch = Math.max(last.epoch, r.epoch);
        } else out.push({ addr: r.addr, len: r.len, epoch: r.epoch });
      }
      return out;
    };
    let gap = 256;
    let regions = merge(list, gap);
    while (regions.length > PREFETCH_MAX_REGIONS && gap < 0x10000) regions = merge(regions, (gap *= 4));
    let total = regions.reduce((s, r) => s + r.len, 0);
    if (total > PREFETCH_MAX_BYTES) {
      // keep the most recently read regions
      list = list.filter((v) => v.epoch >= this.epoch);
      regions = merge(list, 256);
      total = regions.reduce((s, r) => s + r.len, 0);
      if (total > PREFETCH_MAX_BYTES || regions.length > PREFETCH_MAX_REGIONS) return [];
    }
    return regions;
  }

  #learn(addr, len) {
    if (this.sampling !== 'batched' || !spaceOf(addr, len)) return;
    const k = `${addr}:${len}`;
    const e = this.learned.get(k);
    if (e) e.epoch = this.epoch;
    else this.learned.set(k, { addr, len, epoch: this.epoch });
  }

  /** The prefetched copy of [addr, addr + len), or null. */
  #cached(addr, len) {
    if (!this.pf) return null;
    for (const r of this.pf) if (addr >= r.addr && addr + len <= r.addr + r.len) return r.buf.subarray(addr - r.addr, addr - r.addr + len);
    return null;
  }

  /** Sends one raw command line; resolves with the parsed reply. Throws on {ok:false} unless allowError. */
  async cmd(line, opts = {}) {
    const reply = await this.#cmd(line, opts);
    if (AosEmu.hooks.length && RUNS_FRAMES.has(line.trimStart().split(/\s+/, 1)[0])) await this.#callHooks('afterFrames', reply);
    return reply;
  }

  /**
   * A command outside the script's own command stream (the caches' checkpoints: savestate / runnerstate save): it is
   * not in the transcript or the statistics and leaves the prefetched copy and the reuse eligibility alone, so only a
   * command that changes nothing in the machine belongs here. Resolves with the raw reply (null after exit).
   */
  async sideCmd(line) {
    if (this.exited) return null;
    if (this.pfPending) await this.pfPending;
    this.child.stdin.write(line.replace(/[\r\n]+/g, ' ') + '\n');
    return this.#next();
  }

  async #cmd(line, { allowError = false } = {}) {
    if (this.exited) throw new EmuError('aos-runner is not running');
    if (this.pfPending) await this.pfPending;
    const text = line.replace(/[\r\n]+/g, ' ');
    const verb = text.trimStart().split(/\s+/, 1)[0];
    if (!KEEPS_STATE.has(verb)) this.#invalidate();
    // anything but a pure read (or the render mode) makes this runner's boot different from a fresh one
    if (!PURE_READS.has(verb) && !/^config\s+render\s/.test(text.trimStart())) this.touched = true;
    const prefetch = this.sampling === 'batched' && RUNS_FRAMES.has(verb) && verb !== 'step' ? this.#prefetchRegions() : [];
    this.stats.commands++;
    this.stats.roundTrips++;
    if (!prefetch.length) {
      this.child.stdin.write(text + '\n');
      const reply = await this.#next();
      return this.#finish(line, reply, allowError);
    }
    // the frame command and a readmulti of the learned regions in one write: one round trip, two replies
    const pfLine = `readmulti ${prefetch.map((r) => `${hex(r.addr)} ${r.len}`).join(' ')}`;
    this.child.stdin.write(text + '\n' + pfLine + '\n');
    const p1 = this.#next();
    const p2 = this.#next();
    let release;
    this.pfPending = new Promise((r) => (release = r));
    try {
      const reply = await p1;
      const pfReply = await p2;
      this.epoch++;
      if (pfReply.type === 'reply' && pfReply.ok && Array.isArray(pfReply.regions) && pfReply.regions.length === prefetch.length) {
        this.pf = prefetch.map((r, i) => ({ addr: r.addr, len: r.len, buf: Buffer.from(pfReply.regions[i], 'hex') }));
        this.stats.prefetches++;
        this.stats.prefetchRegions += prefetch.length;
        this.stats.prefetchBytes += prefetch.reduce((s, r) => s + r.len, 0);
      }
      const out = this.#finish(line, reply, allowError);
      if (reply.status && this.pf) this.pfStatus = reply.status;
      return out;
    } finally {
      this.pfPending = null;
      release();
    }
  }

  #finish(line, reply, allowError) {
    this.transcript.push({ cmd: line, ok: reply.ok, frame: reply.frame, fail: reply.fail || null });
    this.#noteReply(reply);
    const verb = line.trimStart().split(/\s+/, 1)[0];
    if (this.sampling === 'batched' && RUNS_FRAMES.has(verb) && !this.pf) {
      this.epoch++;
      if (reply.status) this.pfStatus = reply.status;
    }
    if (reply.type === 'reply' && reply.ok === false && !allowError) {
      throw new EmuError(`${line}: ${reply.error}`, reply);
    }
    return reply;
  }

  /** Sends several command lines in one write; resolves with their replies (no prefetch). */
  async batch(lines, { allowError = false } = {}) {
    if (this.exited) throw new EmuError('aos-runner is not running');
    if (this.pfPending) await this.pfPending;
    const texts = lines.map((l) => l.replace(/[\r\n]+/g, ' '));
    for (const t of texts) {
      const verb = t.trimStart().split(/\s+/, 1)[0];
      if (!KEEPS_STATE.has(verb)) this.#invalidate();
      if (!PURE_READS.has(verb)) this.touched = true;
    }
    this.stats.commands += texts.length;
    this.stats.roundTrips++;
    this.child.stdin.write(texts.join('\n') + '\n');
    const ps = texts.map(() => this.#next());
    const replies = [];
    for (let i = 0; i < ps.length; i++) {
      const reply = await ps[i];
      this.transcript.push({ cmd: lines[i], ok: reply.ok, frame: reply.frame, fail: reply.fail || null });
      this.#noteReply(reply);
      replies.push(reply);
    }
    const ranFrames = texts.some((t) => RUNS_FRAMES.has(t.trimStart().split(/\s+/, 1)[0]));
    if (ranFrames) this.epoch++;
    const bad = replies.findIndex((r) => r.type === 'reply' && r.ok === false);
    if (bad >= 0 && !allowError) throw new EmuError(`${lines[bad]}: ${replies[bad].error}`, replies[bad]);
    if (ranFrames && AosEmu.hooks.length) await this.#callHooks('afterFrames', replies.at(-1));
    return replies;
  }

  /** Path inside the output directory (absolute paths pass through). */
  out(name) {
    return path.isAbsolute(name) ? name : path.join(this.outDir, name);
  }

  // -------------------------------------------------------------------------------- commands

  run(frames) { return this.cmd(`run ${frames >>> 0}`); }
  /** run N without the status block (and, with { render: false }, without drawing its last frame). */
  runNoStatus(frames, { render = true } = {}) {
    if (!this.features.has('nostatus')) return this.run(frames);
    return this.cmd(`run ${frames >>> 0} nostatus${render ? '' : ' norender'}`);
  }
  keys(keys) { return this.cmd(`keys ${keyArg(keys)}`); }
  press(keys, hold = 6, release = 6) { return this.cmd(`press ${keyArg(keys)} ${hold} ${release}`); }
  timeline(frame, keys) { return this.cmd(`timeline ${frame >>> 0} ${keyArg(keys)}`); }
  async until(addr, size, op, value, maxFrames) {
    return this.cmd(`until ${maxFrames >>> 0} ${hex(addr)} ${size} ${op} ${hex(value)}`);
  }

  async read(addr, size = 32) {
    const n = size / 8;
    if (this.pfPending) await this.pfPending;
    // the runner reads EWRAM as plain bytes and other memory over the bus, which rotates unaligned 16/32-bit reads:
    // only EWRAM or aligned reads are answered from the prefetched copy
    if (this.pf && (n === 1 || (addr >>> 24) === 0x02 || addr % n === 0)) {
      const b = this.#cached(addr, n);
      if (b) {
        this.#learn(addr, n);
        this.stats.served++;
        const v = n === 1 ? b[0] : n === 2 ? b.readUInt16LE(0) : b.readUInt32LE(0);
        this.#log('read', addr, n, v);
        return v;
      }
    }
    this.#learn(addr, n);
    const v = (await this.cmd(`read ${hex(addr)} ${size}`)).value;
    this.#log('read', addr, n, v);
    return v;
  }

  async readBytes(addr, len) {
    if (this.pfPending) await this.pfPending;
    const b = this.#cached(addr, len);
    this.#learn(addr, len);
    if (b) {
      this.stats.served++;
      this.#log('bytes', addr, len, b);
      return Buffer.from(b);
    }
    const out = Buffer.from((await this.cmd(`readbytes ${hex(addr)} ${len}`)).hex, 'hex');
    this.#log('bytes', addr, len, out);
    return out;
  }

  async readS16(addr) { const v = await this.read(addr, 16); return v >= 0x8000 ? v - 0x10000 : v; }

  /** Several regions [[addr, len], ...] in one round trip (readmulti); an array of Buffers. */
  async readMulti(regions) {
    if (this.pfPending) await this.pfPending;
    const cached = regions.map(([a, n]) => this.#cached(a, n));
    for (const [a, n] of regions) this.#learn(a, n);
    let out;
    if (cached.every(Boolean)) {
      this.stats.served += regions.length;
      out = cached.map((b) => Buffer.from(b));
    } else if (!this.features.has('readmulti')) {
      out = [];
      for (const [a, n] of regions) out.push(Buffer.from((await this.cmd(`readbytes ${hex(a)} ${n}`)).hex, 'hex'));
    } else {
      const r = await this.cmd(`readmulti ${regions.map(([a, n]) => `${hex(a)} ${n}`).join(' ')}`);
      out = r.regions.map((h) => Buffer.from(h, 'hex'));
    }
    regions.forEach(([a, n], i) => this.#log('bytes', a, n, out[i]));
    return out;
  }

  /**
   * Holds keys (null / '=' keeps the held keys), runs n frames, then reads regions: one round trip on runner 1.1.0
   * (`step`), else keys + run + readbytes. Resolves { reply, regions: Buffer[], status }. status: true adds the
   * status block (and updates lastStatus); render: false leaves the last frame undrawn in lazy mode. With batched
   * sampling the step also fetches the regions the script read after the previous frames (as a prefetch does).
   */
  async step(keys, frames, regions = [], { status = false, render = true } = {}) {
    if (!this.features.has('step') || this.sampling === 'legacy') {
      if (keys != null && keys !== '=') await this.keys(keys);
      const reply = await this.run(frames);
      const bufs = [];
      for (const [a, n] of regions) bufs.push(await this.readBytes(a, n));
      return { reply, regions: bufs, status: reply.status };
    }
    if (this.pfPending) await this.pfPending;
    const extra = this.#prefetchRegions().filter((r) => !regions.some(([a, n]) => r.addr >= a && r.addr + r.len <= a + n));
    const all = [...regions.map(([a, n]) => ({ addr: a, len: n })), ...extra];
    const k = keys == null || keys === '=' ? '=' : keyArg(keys);
    const flags = `${status ? ' status' : ''}${render ? '' : ' norender'}`;
    const reply = await this.cmd(`step ${k} ${frames >>> 0}${flags}${all.map((r) => ` ${hex(r.addr)} ${r.len}`).join('')}`);
    const bufs = reply.regions.map((h) => Buffer.from(h, 'hex'));
    // what the step read is as good as a prefetch until the next command
    this.pf = all.map((r, i) => ({ addr: r.addr, len: r.len, buf: bufs[i] })).filter((r) => spaceOf(r.addr, r.len));
    this.pfStatus = reply.status || null;
    const mine = bufs.slice(0, regions.length).map((b) => Buffer.from(b));
    regions.forEach(([a, n], i) => this.#log('bytes', a, n, mine[i]));
    return { reply, regions: mine, status: reply.status };
  }

  write(addr, size, value) { return this.cmd(`write ${hex(addr)} ${size} ${hex(value)}`); }
  writeBytes(addr, bytes) { return this.cmd(`writebytes ${hex(addr)} ${Buffer.from(bytes).toString('hex')}`); }
  fill(addr, len, byte) { return this.cmd(`fill ${hex(addr)} ${len} ${byte & 0xff}`); }
  dump(addr, len, file) { return this.cmd(`dump ${hex(addr)} ${len} "${this.out(file)}"`); }

  /**
   * PNG of the current frame. With lazy / off rendering a frame that was not drawn is refused (EmuError), unless
   * allowStale - or the runner has recorded a failure (the run stopped early; the picture is then marked stale).
   */
  async screenshot(file, { allowStale = false } = {}) {
    if (this.pfPending) await this.pfPending;
    if (!this.rendered && !allowStale && !this.lastFail) {
      throw new EmuError(`screenshot ${file}: the current frame was not drawn (render ${this.render}); run a drawn frame first or pass { allowStale: true }`);
    }
    const r = await this.cmd(`screenshot "${this.out(file)}"${this.rendered ? '' : ' force'}`);
    if (r.stale) console.error(`[aos-emu] screenshot ${file} shows an older frame (render ${this.render}, the run stopped at a failure)`);
    return r;
  }
  shotAt(frame, file) { return this.cmd(`shotat ${frame >>> 0} "${this.out(file)}"`); }
  watch(name, addr, size = 32) { return this.cmd(`watch ${name} ${hex(addr)} ${size}`); }
  canary(name, addr, len, patternHex, mode = 'fail') {
    return this.cmd(`canary ${name} ${hex(addr)} ${len} ${patternHex} ${mode}`);
  }
  uncanary(name = 'all') { return this.cmd(`uncanary ${name}`); }
  config(key, value) { return this.cmd(`config ${key} ${typeof value === 'boolean' ? (value ? 1 : 0) : value}`); }

  async status() {
    if (this.pfPending) await this.pfPending;
    if (this.pfStatus) {
      // nothing changed since the frame reply that carried this status: a status command would print the same
      this.stats.served++;
      this.lastStatus = structuredClone(this.pfStatus);
      this.#log('status', 0, 0, this.lastStatus);
      return this.lastStatus;
    }
    const s = (await this.cmd('status')).status;
    this.#log('status', 0, 0, s);
    return s;
  }
  clearFail() { return this.cmd('clearfail'); }
  reset() { return this.cmd('reset'); }
  saveState(file) { return this.cmd(`savestate "${this.out(file)}"`); }

  /** Loads a raw state (runner or GUI "raw") or a PNG state made by the mGBA GUI (converted on the fly). */
  async loadState(file) {
    const src = this.out(file);
    const raw = pngStateToRaw(readFileSync(src));
    if (!raw) return this.cmd(`loadstate "${src}"`);
    const tmp = path.join(this.outDir, `.converted-${path.basename(src)}.raw`);
    writeFileSync(tmp, raw);
    return this.cmd(`loadstate "${tmp}"`);
  }

  /** Render mode for the following frames ('always' | 'lazy' | 'off'); a no-op on the 1.0.0 runner. */
  async setRender(mode) {
    if (!RENDER_MODES.includes(mode)) throw new EmuError(`render mode ${mode}`);
    if (!this.features.has('render') || isReference()) return;
    if (mode === this.render) return;
    await this.cmd(`config render ${mode}`);
    this.render = mode;
  }

  /** Runs fn with another render mode (e.g. 'off' around a per-frame loop that takes no screenshots), then restores. */
  async withRender(mode, fn) {
    const prev = this.render;
    await this.setRender(mode);
    try {
      return await fn();
    } finally {
      if (!this.exited) await this.setRender(prev);
    }
  }

  // -------------------------------------------------------------------------------- traces (runner 1.1.0)

  /** Starts a trace file; records of the sample traces are appended after the frames they sample. */
  async traceStart(file) {
    if (!this.features.has('trace')) throw new EmuError('traces need runner 1.1.0');
    this.traceFile = this.out(file);
    this.traceLens = [];
    return this.cmd(`trace file "${this.traceFile}"`);
  }
  /** Samples len bytes at addr after every `every`-th frame. Resolves with the trace id. */
  async traceAdd(name, addr, len, { every = 1 } = {}) {
    const r = await this.cmd(`trace add ${name} ${hex(addr)} ${len}${every !== 1 ? ` every ${every}` : ''}`);
    (this.traceLens ??= [])[r.id] = len;
    return r.id;
  }
  /** Counts the frames in which [addr] op value holds (in the runner, no records). Resolves with the trace id. */
  async traceCount(name, addr, size, op, value) {
    const r = await this.cmd(`trace count ${name} ${hex(addr)} ${size} ${op} ${hex(value)}`);
    (this.traceLens ??= [])[r.id] = 0;
    return r.id;
  }
  /** Counters and record totals ({ traces: [...] }). */
  async traceReport() { return this.cmd('trace report'); }
  /** Flushes the trace file and decodes it: [{ frame, id, bytes }]. */
  async readTrace() {
    await this.cmd('trace flush');
    const b = readFileSync(this.traceFile);
    const out = [];
    for (let o = 0; o + 12 <= b.length;) {
      const frame = b.readUInt32LE(o);
      const id = b.readUInt16LE(o + 4);
      const len = b.readUInt32LE(o + 8);
      out.push({ frame, id, bytes: b.subarray(o + 12, o + 12 + len) });
      o += 12 + len;
    }
    return out;
  }
  async traceClear() { return this.cmd('trace clear'); }

  // -------------------------------------------------------------------------------- runner bookkeeping (1.1.0)

  /** Saves the runner's own counters next to a savestate (runnerstate save). */
  saveRunnerState(file) { return this.cmd(`runnerstate save "${this.out(file)}"`); }
  /** Restores them (after loadState of the matching savestate). */
  loadRunnerState(file) { return this.cmd(`runnerstate load "${this.out(file)}"`); }

  /**
   * Writes the DiamondSoul debug mailbox (DIAMONDSOUL-DESIGN 4.3) and optionally waits until the ROM consumes it
   * (clears the command byte). cmd may be a name from DS_MAILBOX_COMMANDS or a number.
   */
  async mailbox({ cmd, arg0 = 0, arg1 = 0, arg2 = 0, waitFrames = 0 }) {
    const code = typeof cmd === 'string' ? DS_MAILBOX_COMMANDS[cmd] : cmd;
    if (code == null) throw new EmuError(`unknown mailbox command ${cmd}`);
    return this.cmd(`mailbox ${code} ${arg0} ${arg1} ${hex(arg2)} ${waitFrames}`);
  }

  async report() { return this.cmd('report'); }

  /** Ends the runner; resolves with the final report. */
  async close() {
    if (this.exited) return this.finalReport || null;
    if (this.pfPending) await this.pfPending.catch(() => {});
    this.child.stdin.write('quit\n');
    this.child.stdin.end();
    let report = null;
    for (;;) {
      let msg;
      try {
        msg = await this.#next();
      } catch {
        break;
      }
      if (msg.type === 'report') {
        report = msg;
        break;
      }
    }
    await new Promise((resolve) => (this.exited ? resolve() : this.child.once('exit', resolve)));
    this.finalReport = report;
    if (AosEmu.hooks.length) await this.#callHooks('closed', report);
    return report;
  }

  kill() {
    if (!this.exited) this.child.kill();
  }
}

function keyArg(keys) {
  if (keys == null || keys === '' || keys === 0) return 'none';
  if (Array.isArray(keys)) return keys.length ? keys.join('+') : 'none';
  if (typeof keys === 'number') return hex(keys, 4);
  return String(keys).replace(/\s+/g, '');
}

// AoS flow helpers (boot, new game, control check, teleport, canaries) live in ./scripts/aos-flow.mjs.

// ------------------------------------------------------------------------------------------------ CLI

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else {
        out[key] = next;
        i++;
      }
    } else out._.push(a);
  }
  return out;
}

const SCENARIOS = {
  'boot-to-title': './scripts/boot-to-title.mjs',
  'new-game': './scripts/new-game.mjs',
  'control-check': './scripts/control-check.mjs',
  timeline: './scripts/timeline.mjs',
  gym: './scripts/gym.mjs',
  'hello-hook': './scripts/hello-hook.mjs',
  'watchdog-selftest': './scripts/watchdog-selftest.mjs',
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const scenario = args._[0];
  if (!scenario || scenario === 'list' || args.help) {
    console.log(JSON.stringify({ scenarios: [...Object.keys(SCENARIOS), 'render-selftest'], usage:
      'node tools/emu/run.mjs <scenario> [--rom <file>] [--out <dir>] [--hang-frames N] [--report <file.json>]',
    settings: emuSettings() }));
    return scenario ? 0 : 1;
  }
  if (scenario === 'render-selftest') {
    const mod = await import(pathToFileURL(path.join(HERE, 'scripts', 'render-selftest.mjs')).href);
    return mod.main(process.argv.slice(3));
  }
  const modPath = SCENARIOS[scenario];
  if (!modPath) {
    console.error(`unknown scenario ${scenario}; try: ${Object.keys(SCENARIOS).join(', ')}`);
    return 1;
  }
  const mod = await import(pathToFileURL(path.join(HERE, modPath)).href);
  const emu = await AosEmu.start({
    rom: args.rom,
    outDir: args.out,
    hangFrames: args['hang-frames'] != null ? Number(args['hang-frames']) : undefined,
    bios: args.bios,
    logAll: !!args['log-all'],
  });
  let result;
  const started = Date.now();
  try {
    result = await mod.run(emu, { ...args, positional: args._.slice(1) });
  } catch (e) {
    result = { pass: false, error: e.message, reply: e.reply || undefined };
  }
  if (args['save-state']) {
    try {
      await emu.saveState(args['save-state']);
      result.savedState = emu.out(args['save-state']);
    } catch (e) {
      result.saveStateError = e.message;
    }
  }
  const report = await emu.close();
  const pass = !!result.pass && report?.result === 'ok';
  const summary = {
    scenario, pass, ms: Date.now() - started, rom: emu.opts.rom, outDir: emu.outDir, ...result,
    emulator: report && {
      result: report.result, fail: report.fail, frames: report.frames, fps: report.fps, crc32: report.rom.crc32,
      title: report.rom.title, events: report.events, slots: report.slots, watchdog: report.watchdog,
      logKinds: report.logs.kinds.map((k) => `${k.level} ${k.category}: ${k.example} x${k.count}`),
      screenshots: report.screenshots.filter((s) => s.written).map((s) => s.path),
    },
  };
  if (args.report) writeFileSync(path.resolve(args.report), JSON.stringify({ summary, report, transcript: emu.transcript }, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  return pass ? 0 : 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }, (e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
