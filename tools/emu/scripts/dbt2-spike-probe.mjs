#!/usr/bin/env node
// tools/emu/scripts/dbt2-spike-probe.mjs - side probes of the phase-2 spike (research only;
// docs/re/diamond/double-balore-phase2.md), window-free emulator, scratch ROMs from dbt2-spike-roms.mjs:
//   arms    both Balores in phase 2: where their hidden fists (hand state 9) and arms are, whether the arms' contact
//           hitboxes are still armed (+0x72 bit 0) and the hitbox table entry (0x03001A58 + slot * 8), against Soma's
//           position: can a hidden arm still touch him (then retiring them would change the fight)?
//   node tools/emu/scripts/dbt2-spike-probe.mjs --rom <off-*.gba> --out <dir> [--frames 900]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AosEmu } from '../run.mjs';
import { hex, must, parseArgs, safeOutDir, toughen } from './juliusTwin-lib.mjs';
import { slotCensus } from './dbt2-spike-lib.mjs';
import { bodies, setup } from './dbt2-spike.mjs';

const HAND = 0x080b4c7d;
const ARM = 0x080b4a29;

async function probeArms(emu, frames) {
  const rows = [];
  const range = {};
  for (let n = 0; n < frames; n += 10) {
    const cen = await slotCensus(emu);
    const { bs } = await bodies(emu);
    for (const b of bs) if (b.hp < 900) await emu.write(b.addr + 0x34, 16, 999);
    const st = (await emu.status()).aos;
    for (const e of cen.filter((x) => x.update === HAND || x.update === ARM)) {
      const idx = await emu.read(e.addr + 0x73, 8);
      const hb = await emu.readBytes(0x03001a58 + idx * 8, 8);
      const key = `${e.update === HAND ? 'hand' : 'arm'}@${hex(e.addr)}`;
      const r = (range[key] ??= { states: new Set(), hidden: new Set(), x: [1e9, -1e9], y: [1e9, -1e9], hit72: new Set(), hb: new Set() });
      r.states.add(e.state);
      r.hidden.add(!!(e.f58 & 0x20));
      r.x = [Math.min(r.x[0], e.x), Math.max(r.x[1], e.x)];
      r.y = [Math.min(r.y[0], e.y), Math.max(r.y[1], e.y)];
      r.hit72.add(hex(e.hit72, 2));
      r.hb.add(hb.toString('hex'));
    }
    rows.push({ n, player: { x: st.player.x, y: st.player.y } });
    await toughen(emu);
    must(await emu.run(10), 'probe');
  }
  const out = {};
  for (const [k, r] of Object.entries(range)) out[k] = { states: [...r.states], hidden: [...r.hidden], x: r.x, y: r.y, hit72: [...r.hit72], hitboxTable: [...r.hb].slice(0, 4) };
  const px = rows.map((r) => r.player.x);
  const py = rows.map((r) => r.player.y);
  return { parts: out, player: { x: [Math.min(...px), Math.max(...px)], y: [Math.min(...py), Math.max(...py)] } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  const rom = path.resolve(a.rom);
  const outDir = safeOutDir(path.join(a.out, `${path.basename(rom, '.gba')}-probe`));
  const emu = await AosEmu.start({ rom, outDir });
  const rep = {};
  try {
    const su = await setup(emu, rom, outDir, ['lo'], true);
    await emu.loadState(su.states.lo);
    rep.arms = await probeArms(emu, Number(a.frames ?? 900));
  } catch (e) {
    rep.error = e.stack || e.message;
  } finally {
    rep.emulator = (await emu.close())?.result;
    for (const f of fs.readdirSync(outDir)) if (/\.(state|raw)$/.test(f)) fs.rmSync(path.join(outDir, f), { force: true });
  }
  fs.writeFileSync(path.join(outDir, 'probe.json'), JSON.stringify(rep, null, 1));
  console.log(JSON.stringify(rep, null, 1));
}
