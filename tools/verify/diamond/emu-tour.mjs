#!/usr/bin/env node
// tools/verify/diamond/emu-tour.mjs - VERIFIER: a room tour for the enemy-speed stress ROMs (and any DS ROM).
// Teleports Soma (Fuse's telestart RAM recipe) next to the first enemy of every room that has enemies, then plays
// random input with god mode for --frames frames per room. Fails on watchdog events, DS magic / canary damage, slot
// exhaustion, DS-spawned entities or an active room effect outside boss rooms. Screenshots -> montages.
//   node tools/verify/diamond/emu-tour.mjs --rom <gba> --out <dir> [--frames 400] [--max 400] [--seed 1]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl, inControl, waitForControl } from '../../emu/scripts/aos-flow.mjs';
import { mailbox } from '../../emu/scripts/gym-matrix.mjs';
import { montage } from '../../emu/scripts/chaosDvd-lib.mjs';
import { loadProject } from '../../emu/scripts/gym-roms.mjs';
import { dsSnap, roomEntities, dsSpawned, mulberry32, randomKeys, hex, status } from './emu-lib.mjs';

const a = { frames: '400', max: '400', seed: '1' };
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) a[process.argv[i].slice(2)] = process.argv[i + 1] === undefined || process.argv[i + 1].startsWith('--') ? true : process.argv[++i];
const rom = path.resolve(a.rom);
const out = path.resolve(a.out);
fs.mkdirSync(out, { recursive: true });
const name = path.basename(rom, '.gba');
const bytes = new Uint8Array(fs.readFileSync(rom));
const p = await loadProject();
const rooms = p.gym.readRooms(bytes);
const entries = new Map();
for (const r of rooms) for (const d of r.doors) entries.set(d.dest, [...(entries.get(d.dest) ?? []), { camX: d.camX, camY: d.camY }]);
const place = (r, x, y) => p.gym.gymPlacement(r, x, y, entries.get(r.ptr) ?? []);
const placements = new Map(rooms.map((r) => { const e = r.entities?.find((x) => x.type === 1); return [r.ptr, e ? place(r, e.x, e.y) : null]; }));
await p.close();
const BOSS_IDS = new Set([0x21, 0x36, 0x3c, 0x45, 0x6a, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f, 0x70]);
const cand = rooms.filter((r) => r.entities?.some((e) => e.type === 1) && !r.entities.some((e) => e.type === 1 && BOSS_IDS.has(e.sub)) && r.sector <= 10);
const only = a.rooms ? new Set(String(a.rooms).split(',')) : null;
if (only) cand.splice(0, cand.length, ...cand.filter((r) => only.has(`${r.sector}:${r.room}`)));
const rnd = mulberry32(Number(a.seed));
const emu = await AosEmu.start({ rom, outDir: out });
const results = { rom: name, rooms: 0, visited: [], problems: [], maxSlots: 0, maxParticles: 0, shots: [] };
const prob = (s) => { if (results.problems.length < 60) results.problems.push(s); };
try {
  await newGameToControl(emu);
  await emu.saveState(`${name}-tour.state`);
  try { await mailbox(emu, 'god', { arg0: 1 }); } catch { /* no gym */ }
  let n = 0;
  for (const r of cand.slice(0, Number(a.max))) {
    n++;
    const e = r.entities.find((x) => x.type === 1);
    const rec = { room: `${r.sector}:${r.room}`, enemy: hex(e.sub, 2), x: e.x, y: e.y };
    try {
      let st = await status(emu);
      if (!inControl(st) || st.bossFight || st.gameState !== 4 || rec.prevFail) {
        await emu.loadState(`${name}-tour.state`);
        await emu.clearFail();
        try { await mailbox(emu, 'god', { arg0: 1 }); } catch { /* */ }
      }
      await emu.keys('none');
      await emu.write(0x020003f8, 32, r.ptr);
      const pl = placements.get(r.ptr);
      rec.place = pl;
      await emu.write(0x020003fc, 16, pl.camX);
      await emu.write(0x020003fe, 16, pl.camY);
      await emu.write(0x02000400, 16, pl.screenX);
      await emu.write(0x02000402, 16, pl.screenY);
      // the vanilla SetTeleportState (0x08011AD0): blend regs, DISPCNT mirror bit 13 off, freeze entities, MenuState 8/0
      await emu.write(0x03002ca8, 16, 0xff);
      await emu.write(0x03002cac, 16, 0x10);
      await emu.write(0x03002cb0, 16, (await emu.read(0x03002cb0, 16)) & 0xdfff);
      const fz = (await emu.read(0x084f0b14, 32)) + 0xa074;
      await emu.write(fz, 8, ((await emu.read(fz, 8)) & ~2 & 0xff) | 1);
      await emu.write(0x02000065, 8, 0);
      await emu.write(0x02000064, 8, 8);
      const u = await emu.until(0x02000088, 32, '==', r.ptr, 300);
      if (!u.met) { rec.skip = 'no room change'; results.visited.push(rec); continue; }
      try { await waitForControl(emu, { maxFrames: 600, stableFrames: 10 }); } catch { rec.noControl = true; }
      const s0 = await dsSnap(emu);
      let lastTicks = s0.ticks;
      let stall = 0;
      for (let f = 0; f < Number(a.frames); ) {
        st = emu.lastStatus.aos;
        let keys;
        let len = 6 + Math.floor(rnd() * 12);
        if (st.gameState === 4 && st.menuState === 6) keys = 'B';
        else if (!inControl(st) || stall >= 2) keys = f % 30 < 6 ? 'A' : 'none';
        else keys = a.idle ? 'none' : randomKeys(rnd, { allowStart: false }).keys;
        await emu.keys(keys);
        const rr = await emu.run(len);
        f += len;
        if (rr.fail) { prob(`${rec.room}: watchdog ${rr.fail.kind}: ${rr.fail.detail}`); rec.fail = rr.fail; await emu.screenshot(`${name}-tour-fail-${r.sector}-${r.room}.png`); await emu.loadState(`${name}-tour.state`); await emu.clearFail(); try { await mailbox(emu, 'god', { arg0: 1 }); } catch { /* */ } break; }
        if (rr.status.aos.hp < rr.status.aos.maxHp && rr.status.aos.hp > 0) await emu.write(0x0201327a, 16, rr.status.aos.maxHp);
        results.maxSlots = Math.max(results.maxSlots, rr.status.aos.slots.room);
        results.maxParticles = Math.max(results.maxParticles, rr.status.aos.slots.particles);
        rec.part = Math.max(rec.part ?? 0, rr.status.aos.slots.particles);
        if (f % 60 < len) {
          const d = await dsSnap(emu);
          stall = d.ticks === lastTicks && rr.status.aos.menuState === 1 ? stall + 1 : 0;
          lastTicks = d.ticks;
          if (d.magic !== 'DSOL' && rr.status.aos.gameState === 4) prob(`${rec.room}: DS magic ${d.magic}`);
          if (!d.canaryOk && rr.status.aos.gameState === 4) prob(`${rec.room}: canary`);
          const ents = await roomEntities(emu);
          const sp = dsSpawned(ents);
          if (sp.length && !rr.status.aos.bossFight) prob(`${rec.room}: DS-spawned entity ${sp.map((x) => hex(x.uid, 2)).join(',')}`);
          if (d.rm.active && !rr.status.aos.bossFight) prob(`${rec.room}: room effect active`);
          rec.ents = Math.max(rec.ents ?? 0, ents.length);
          if (a.trace) (rec.trace ??= []).push(`${f}:${ents.length}:${rr.status.aos.slots.room}`);
          if (a.trace && ents.length >= 40 && !rec.dumped) { rec.dumped = ents.map((x) => `${x.update.toString(16)}/${x.id.toString(16)}`).join(' '); }
        }
      }
      if (a.hist) { const h = {}; for (const x of await roomEntities(emu)) { const k = `${x.update.toString(16)}/${x.id.toString(16)}`; h[k] = (h[k] ?? 0) + 1; } rec.hist = h; rec.player = [emu.lastStatus.aos.player.roomX, emu.lastStatus.aos.player.roomY]; }
      const s1 = await dsSnap(emu);
      rec.extra = s1.speed.extra - s0.speed.extra;
      rec.skip2 = s1.speed.skip - s0.speed.skip;
      if (n % 3 === 0) {
        const f = `${name}-tour-${String(n).padStart(3, '0')}-${r.sector}-${r.room}.png`;
        await emu.screenshot(f);
        results.shots.push(emu.out(f));
      }
    } catch (err) {
      rec.error = err.message;
      prob(`${rec.room}: ${err.message}`);
    }
    results.visited.push(rec);
    results.rooms = n;
  }
} finally {
  results.report = await emu.close();
}
for (let i = 0; i < results.shots.length; i += 20) {
  try { montage(path.join(out, `${name}-tour-montage-${i / 20}.png`), results.shots.slice(i, i + 20), 5); } catch { /* */ }
}
fs.writeFileSync(path.join(out, `${name}-tour.json`), JSON.stringify(results, null, 1));
console.log(JSON.stringify({ rom: name, rooms: results.rooms, candidates: cand.length, problems: results.problems, maxSlots: results.maxSlots, maxParticles: results.maxParticles, report: { result: results.report?.result, fail: results.report?.fail, events: results.report?.events?.slice(0, 5) }, extra: results.visited.reduce((s, v) => s + (v.extra ?? 0), 0), skip: results.visited.reduce((s, v) => s + (v.skip2 ?? 0), 0), skipped: results.visited.filter((v) => v.skip).length }));
