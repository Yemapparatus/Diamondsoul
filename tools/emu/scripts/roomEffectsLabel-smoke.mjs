#!/usr/bin/env node
// tools/emu/scripts/roomEffectsLabel-smoke.mjs - the arena effects' "Windy" / "Bouncy" text label (module
// roomEffectsLabel, src-asm/diamond/roomEffectsLabel) in the window-free emulator.
//
// --build makes the test ROMs (gym on; ROM-derived files go only to --out, the scratchpad):
//   windy    every challenge boss windy (Creaking Skull, Manticore, Great Armor, Big Golem, swarms off), the label
//            on (always since 2026-10-22: its switch belonged to the retired Windy / bouncy arenas)
//                                                            -> Great Armor: "Windy" (string 0x785)
//   bouncy   the same, bouncy                                -> Big Golem: "Bouncy" (string 0x786)
//   none     no arena effect at all (the gym only)           -> Great Armor: no label
//   (off, the label switched off, is no longer buildable)
//   ruleset  the combined preset "DiamondSoul" (QoL patch first, the default; Fuse IronSoul + weapon stats, QoL
//            IronSoul, the DiamondSoul ruleset with the gym and fusecv's bundled Kaizo Graham file), seed 424242,
//            built by ruleset-roms.mjs (rs-424242-gym.gba) -> Great Armor and Big Golem with their rolled effect and swarm
// For each ROM and target, from a new-game savestate: mailbox gym (god mode), walk through the door, follow the intro
// into the fight, then play on (Soma idle; towards the boss while it is asleep or in its intro) until the effect has
// run a while, pause 2.5 s (a new core epoch: the effect's warm-up runs again) and play 400 more frames. Every frame
// the label RAM, the room-effect RAM, the core gate and the game's item-name box ([0x02000420] u16 string id, u8
// timer, u8 kind) are sampled. Checks:
//   label    exactly one label in the fight, on the first frame the effect runs (RM_ACTIVE rises), with the string id
//            of the room's effect, shown in the item-name box (the box holds that id)
//   gating   at the label frame: the core's gate open (fight, boss room, no event, input not forced this or the last
//            frame), input not locked, GlobalFlags without 0x3000200 (cutscene / message suppression)
//   once     no second label after the pause or later, although the effect runs again after the pause
//   off      no effect: the label RAM stays zero, hook 14 is never called, the box never shows 0x785-0x787
//   no crash the runner's watchdog (crash, hang, reset)
// Screenshots per target (and a montage): arrival, the label frame +1 / +15 / +45 / +90, the box gone.
//
//   node tools/emu/scripts/roomEffectsLabel-smoke.mjs --out <dir> [--build] [--rom <clean ROM>] [--only windy,bouncy,...]
//        [--json <file>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cachedSmoke } from '../cache/verdict-cache.mjs';

/** label.asm LBR_* (src/engines/diamond/mods/roomEffectsLabel.ts LBL_RAM). */
export const LBL = { base: 0x0203f7e0, list: 0x00, shown: 0x04, mode: 0x05, count: 0x06, id: 0x08, defer: 0x0a, frame: 0x0c, size: 0x10 };
/** The label strings' ids (LBL_STRING_IDS). */
export const LBL_IDS = { windy: 0x785, bouncy: 0x786, both: 0x787 };
/** The game's item-name box (DisplayPickup / DisplayHudText): u16 string id, u8 timer, u8 kind (1 = pickup message). */
export const HUD_MSG = 0x02000420;
const HOOK_BIT = 1 << 14;
const NO_MSG = 0x3000200;

/** The ROM file (without .gba) of a configuration in --out. */
export const romFileOf = (name) => (name === 'ruleset' ? 'rs-424242-gym' : `lbl-${name}`);

export const ROM_CONFIGS = {
  windy: { targets: [{ id: 'greatArmor', expect: 'windy' }] },
  bouncy: { targets: [{ id: 'bigGolem', expect: 'bouncy' }] },
  none: { targets: [{ id: 'greatArmor', expect: null }] },
  ruleset: { targets: [{ id: 'greatArmor', expect: 'rolled' }, { id: 'bigGolem', expect: 'rolled' }] },
};

// ------------------------------------------------------------------------------------------------ ROMs
export async function buildLabelRoms({ out, rom = process.env.AOS_ROM, only = Object.keys(ROM_CONFIGS) }) {
  if (!rom) throw new Error('no ROM: pass --rom or set AOS_ROM');
  const { loadProject } = await import('./gym-roms.mjs');
  const { buildTestRoms, testSettings } = await import('./roomEffects-lib.mjs');
  const built = [];
  if (only.includes('ruleset')) {
    const { buildRulesetRoms } = await import('./ruleset-roms.mjs');
    built.push(...(await buildRulesetRoms({ rom, out, seeds: [424242], kaizo: false })).filter((m) => m.name === romFileOf('ruleset')));
  }
  const p = await loadProject();
  try {
    const { core } = p;
    const builds = [];
    for (const name of only.filter((n) => n !== 'ruleset')) {
      if (name === 'windy' || name === 'bouncy') builds.push({ name: `lbl-${name}`, base: 'vanilla', settings: testSettings(core, { effect: name }) });
      else if (name === 'none') builds.push({ name: 'lbl-none', base: 'vanilla', settings: testSettings(core, {}) });
      else throw new Error(`unknown ROM config ${name}`);
    }
    return [...built, ...(await buildTestRoms(p, rom, out, builds))];
  } finally {
    await p.close();
  }
}

// ------------------------------------------------------------------------------------------------ run
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;

/** The expected effect of a target in this ROM: from the sidecar's spoiler for rolled effects. */
function expectedEffect(meta, target) {
  if (target.expect !== 'rolled') return target.expect;
  const names = { greatArmor: 'Great Armor', bigGolem: 'Big Golem' };
  const line = meta.spoiler.find((l) => /Room effects:/.test(l)) ?? '';
  const m = line.match(new RegExp(`${names[target.id]} (windy|bouncy)`));
  return m ? m[1] : null;
}

export async function runLabelSmoke(opts) {
  // verdict reuse for byte-identical ROMs (tools/emu/cache/verdict-cache.mjs; docs/EMULATOR-TESTS.md 13.1)
  return cachedSmoke({ url: import.meta.url, fn: 'runLabelSmoke', args: opts }, () => runLabelSmokeLive(opts));
}

async function runLabelSmokeLive({ rom, out, meta: metaFile, targets: wanted }) {
  const { AosEmu } = await import('../run.mjs');
  const { inControl, newGameToControl } = await import('./aos-flow.mjs');
  const { BCG, enterFight, gymTo, hex, step, towardsBoss } = await import('./roomEffects-lib.mjs');
  const { montage } = await import('./chaosDvd-lib.mjs');
  const romFile = path.resolve(rom);
  const meta = JSON.parse(fs.readFileSync(metaFile ? path.resolve(metaFile) : romFile.replace(/\.gba$/i, '.json'), 'utf8'));
  const name = path.basename(romFile, '.gba');
  const outDir = path.resolve(out || path.join(path.dirname(romFile), `${name}-label`));
  fs.mkdirSync(outDir, { recursive: true });
  const emu = await AosEmu.start({ rom: romFile, outDir });
  const report = { rom: romFile, name, crc32: emu.ready.crc32, targets: [] };
  try {
    await newGameToControl(emu, { reuse: true });
    const state = `${name}-control.state`;
    await emu.saveState(state);
    for (const t of wanted) {
      const want = expectedEffect(meta, t);
      const rec = { id: t.id, expect: want, wantId: want ? LBL_IDS[want] : null, screenshots: [], checks: {}, facts: {} };
      report.targets.push(rec);
      const shot = async (label) => {
        const f = `${name}-${t.id}-${label}.png`;
        await emu.screenshot(f);
        rec.screenshots.push(emu.out(f));
      };
      const samples = [];
      /** One frame: step, then the label RAM and the item-name box. */
      const frame = async (keys, phase) => {
        const s = await step(emu, keys);
        const lb = await emu.readBytes(LBL.base, LBL.size);
        const box = await emu.readBytes(HUD_MSG, 4);
        const ran = s.ds.rm.lastFrame === s.f - 1 || s.ds.rm.lastFrame === s.f;
        const x = {
          f: s.f,
          phase,
          menu: s.menu,
          lock: s.lock,
          gf: s.gf,
          fight: s.fight,
          gates: s.ds.gates,
          armed: s.ds.armed,
          epoch: s.ds.epoch,
          hook14: (s.ds.hookMask & HOOK_BIT) !== 0,
          active: ran && s.ds.rm.active === 1,
          rmMode: s.ds.rm.mode,
          down: s.ds.rm.down,
          lbl: { list: u32(lb, LBL.list), shown: lb[LBL.shown], mode: lb[LBL.mode], count: u16(lb, LBL.count), id: u16(lb, LBL.id), defer: u16(lb, LBL.defer), frame: u32(lb, LBL.frame), zero: lb.every((v) => v === 0) },
          box: { id: u16(box, 0), timer: box[2], kind: box[3] },
        };
        samples.push(x);
        return x;
      };
      try {
        const g = await gymTo(emu, state, t.id, meta);
        await shot('1-arrived');
        const f = await enterFight(emu, g, t.id);
        rec.facts.enter = { fight: f.fight, frames: f.frames };
        if (!f.fight) throw new Error('the fight did not start');
        const dir = towardsBoss(g.target);
        // the fight until the effect has run 600 frames (at most 3000)
        let labelAt = -1;
        let gone = false;
        const shotsAt = new Map([[1, '2-label+1'], [15, '3-label+15'], [45, '4-label+45'], [90, '5-label+90']]);
        let activeFrames = 0;
        for (let i = 0; i < 3000 && activeFrames < 600; i++) {
          const st = emu.lastStatus.aos;
          let keys = 'none';
          if (st.menuState === 6) keys = i % 20 < 4 ? 'B' : 'none';
          else if (!inControl(st) && st.menuState === 1 && st.inputLock !== 0) keys = i % 12 < 2 ? 'A' : 'none';
          else if (!activeFrames && i > 120 && samples.length && samples[samples.length - 1].down !== 0) keys = dir;
          const x = await frame(keys, 'fight');
          if (x.active) activeFrames++;
          if (labelAt < 0 && x.lbl.count > 0) labelAt = samples.length - 1;
          if (labelAt >= 0) {
            const k = samples.length - 1 - labelAt;
            if (shotsAt.has(k)) await shot(shotsAt.get(k));
            if (!gone && k > 2 && x.box.timer === 0) {
              gone = true;
              rec.facts.boxGoneAfter = k; // the timer ran out; the box is cleared on the next HUD update
            }
            if (gone && k === rec.facts.boxGoneAfter + 4) await shot('6-gone');
          }
        }
        // pause 2.5 s (a new core epoch), back, 400 more frames
        const before = samples.length;
        await frame('START', 'pause');
        for (let i = 0; i < 150; i++) await frame('none', 'pause');
        for (let i = 0; i < 200 && emu.lastStatus.aos.menuState !== 1; i++) await frame(i % 20 < 4 ? 'B' : 'none', 'pause');
        for (let i = 0; i < 400; i++) await frame('none', 'after');
        const after = samples.slice(before).filter((x) => x.phase === 'after');
        rec.facts.pause = { epochBefore: samples[before - 1]?.epoch, epochAfter: after[after.length - 1]?.epoch, activeAfter: after.filter((x) => x.active).length };

        // ---- analysis
        const last = samples[samples.length - 1];
        const ids = Object.values(LBL_IDS);
        const ourBox = samples.filter((x) => ids.includes(x.box.id) && (x.box.timer > 0 || x.box.kind === 1));
        rec.facts.labels = last.lbl.count;
        rec.facts.deferred = last.lbl.defer;
        rec.facts.boxFrames = ourBox.length;
        rec.facts.activeFrames = samples.filter((x) => x.active).length;
        if (want) {
          const L = samples[labelAt];
          const firstActive = samples.findIndex((x) => x.active);
          rec.facts.label = L && { f: L.f, gates: hex(L.gates, 2), lock: L.lock, gf: hex(L.gf), armed: L.armed, id: hex(L.lbl.id, 3), mode: L.lbl.mode, rmMode: L.rmMode, firstActiveF: samples[firstActive]?.f };
          rec.checks.labelShownOnce = last.lbl.count === 1;
          rec.checks.labelAtEffectStart = !!L && firstActive === labelAt;
          rec.checks.labelId = !!L && L.lbl.id === LBL_IDS[want] && L.lbl.mode === (want === 'windy' ? 1 : 2) && (L.rmMode & 3) === L.lbl.mode;
          rec.checks.boxShowsIt = ourBox.length > 0 && ourBox.every((x) => x.box.id === LBL_IDS[want]);
          rec.checks.gateOpenAtLabel = !!L && (L.gates & BCG.eligible) !== 0 && (L.gates & (BCG.event | BCG.forced)) === 0 && L.lock === 0 && (L.gf & NO_MSG) === 0 && L.fight;
          rec.checks.noLabelBeforeFight = samples.slice(0, Math.max(0, labelAt)).every((x) => x.lbl.count === 0);
          rec.checks.notAgainAfterPause = rec.facts.pause.activeAfter > 0 && last.lbl.count === 1;
          rec.checks.boxGoes = gone;
        } else {
          rec.checks.labelRamUntouched = samples.every((x) => x.lbl.zero);
          rec.checks.hook14NeverCalled = samples.every((x) => !x.hook14);
          rec.checks.boxNeverShowsIt = ourBox.length === 0;
        }
        rec.pass = Object.values(rec.checks).every(Boolean);
      } catch (e) {
        rec.error = e.message;
        rec.pass = false;
        try {
          await shot('x-error');
        } catch {
          /* runner gone */
        }
      }
      if (rec.screenshots.length > 1) {
        const files = rec.screenshots.filter((p) => fs.existsSync(p));
        rec.montage = montage(path.join(outDir, `${name}-${t.id}-montage.png`), files, Math.min(files.length, 4));
      }
      rec.samples = samples.length;
    }
  } finally {
    report.emulator = await emu.close();
  }
  report.pass = report.targets.length > 0 && report.targets.every((t) => t.pass) && report.emulator?.result === 'ok';
  return report;
}

// ------------------------------------------------------------------------------------------------ CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--build') opt.build = true;
    else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i];
  }
  (async () => {
    if (!opt.out) throw new Error('usage: roomEffectsLabel-smoke.mjs --out <dir> [--build] [--rom <clean ROM>] [--only windy,bouncy,none,ruleset] [--json <file>]');
    const { safeOutDir } = await import('./roomEffects-lib.mjs');
    const out = safeOutDir(opt.out);
    const only = opt.only ? opt.only.split(',') : Object.keys(ROM_CONFIGS);
    if (opt.build) {
      const built = await buildLabelRoms({ out, rom: opt.rom, only });
      for (const b of built) console.log(JSON.stringify({ built: b.name, crc32: b.crc32, spoiler: b.spoiler.filter((l) => /Room effects/.test(l)) }));
    }
    const all = [];
    for (const name of only) {
      const r = await runLabelSmoke({ rom: path.join(out, `${romFileOf(name)}.gba`), out: path.join(out, `lbl-${name}-run`), targets: ROM_CONFIGS[name].targets });
      all.push(r);
      for (const t of r.targets) console.log(JSON.stringify({ rom: name, target: t.id, expect: t.expect, pass: t.pass, error: t.error, checks: t.checks, facts: t.facts }));
      console.log(JSON.stringify({ rom: name, emulator: r.emulator?.result, frames: r.emulator?.frames }));
    }
    const summary = { pass: all.every((r) => r.pass), roms: all.map((r) => ({ name: r.name, crc32: r.crc32, pass: r.pass, emulator: r.emulator?.result, targets: r.targets.map(({ samples, ...t }) => t) })) };
    if (opt.json) fs.writeFileSync(path.resolve(opt.json), JSON.stringify(summary, null, 1));
    console.log(summary.pass ? 'PASS' : 'FAIL');
    process.exitCode = summary.pass ? 0 : 1;
  })().catch((e) => {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  });
}
