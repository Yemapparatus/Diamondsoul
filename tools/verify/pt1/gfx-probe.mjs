#!/usr/bin/env node
// tools/verify/pt1/gfx-probe.mjs - shared PAGED graphics between two copies of a boss (Death phase-2 double, stacked
// Balore): the gfx entry of the boss's body (type 2: byte 2 = units per page, byte 3 = resident pages = sub-slots,
// page pointers at +4 with 4-byte headers), its gfx record (VRAM slot), and every frame: which ROM page each sub-slot
// of VRAM really holds (all its rows compared with the pages), and for every entity drawing from that slot the page its
// current frame needs (part 0 byte +9; state sampled after the previous frame = the logic frame of this display).
// "Missing" = an entity on screen whose page is in no sub-slot (it is drawn from another page's tiles).
//   node tools/verify/pt1/gfx-probe.mjs --rom <file.gba> --target death|balore --entry 0x08119498 --out <dir> [--frames 1800]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { newGameToControl } from '../../emu/scripts/aos-flow.mjs';
import { chaseAndHit, enterBossRoom, gymTo, montage, must, parseArgs, readMeta, toughen, waitUntil } from '../../emu/scripts/juliusTwin-lib.mjs';
import { decodeOam, room, scratchDir, writeJson } from './pt1-lib.mjs';

const args = parseArgs(process.argv.slice(2));
const romFile = path.resolve(args.rom);
const out = scratchDir(path.join(args.out, `${path.basename(romFile, '.gba')}-${args.target}${args.mode ? '-' + args.mode : ''}`));
const ENTRY = parseInt(args.entry, 16);
const R = fs.readFileSync(romFile);
const u8 = (a) => R[a - 0x08000000];
const u16 = (a) => R.readUInt16LE(a - 0x08000000);
const u32 = (a) => R.readUInt32LE(a - 0x08000000);
const unitsPerPage = u8(ENTRY + 2);
const resident = u8(ENTRY + 3);
const pageBytes = unitsPerPage * 0x800;
const ptrs = [];
for (let i = 0; i < 8; i++) {
  const p = u32(ENTRY + 4 + 4 * i);
  if (p < 0x08100000 || p >= 0x08800000) break;
  ptrs.push(p);
}
const pages = ptrs.map((p) => R.subarray(p + 4 - 0x08000000, p + 4 - 0x08000000 + pageBytes));
const ID = { death: 0x6b, balore: 0x6d }[args.target];
const meta = readMeta(romFile);
const rep = { rom: path.basename(romFile), target: args.target, entry: args.entry, entryBytes: [...R.subarray(ENTRY - 0x08000000, ENTRY - 0x08000000 + 4)], unitsPerPage, resident, pages: ptrs.map((p) => '0x' + p.toString(16)), shots: [] };
const emu = await AosEmu.start({ rom: romFile, outDir: out });

async function slot() {
  const g = await emu.readBytes(0x0200fec4, 16 * 20);
  for (let i = 0; i < 16; i++) if (g.readInt32LE(i * 20 + 4) >= 0 && g.readUInt32LE(i * 20 + 16) === ENTRY) return { vslot: g.readInt32LE(i * 20 + 4), rec: g.subarray(i * 20, i * 20 + 20).toString('hex') };
  return null;
}
async function tileBase(s) {
  const mode = await emu.read(0x02012fec, 16);
  const table = mode & 2 ? 0x080e2b24 : 0x080e2b04;
  return ((mode & 1 ? u16(table + s * 2) : (mode & 2 ? 0x80 : 0x40) * s) + (mode & 4 ? 0x200 : 0)) & 0x3ff;
}
/** Page held by each sub-slot: compare every row of its units with every page (exact). */
async function held(vslot) {
  const out = [];
  for (let s = 0; s < resident; s++) {
    const rows = [];
    for (let u = 0; u < unitsPerPage; u++) {
      const base = await tileBase(vslot + s * unitsPerPage + u);
      for (let r = 0; r < 4; r++) rows.push({ off: u * 0x800 + r * 0x200, data: await emu.readBytes(0x06010000 + (base + r * 32) * 32, 0x200) });
    }
    let h = -1;
    for (let p = 0; p < pages.length && h < 0; p++) if (rows.every((row) => row.data.equals(pages[p].subarray(row.off, row.off + 0x200)))) h = p;
    out.push(h);
  }
  return out;
}
async function users(vslot) {
  const sp = await emu.readBytes(0x02010170, 0xf0 * 16);
  const b = await emu.readBytes(0x020004e4, 0xd0 * 0x84);
  const list = [];
  for (let i = 0; i < 0xd0; i++) {
    const o = i * 0x84;
    if (!b.readUInt32LE(o)) continue;
    const spr = b[o + 0x64];
    if (spr > 0xef || sp.readInt32LE(spr * 16 + 8) !== vslot) continue;
    const sd = sp.readUInt32LE(spr * 16 + 12);
    if (sd < 0x08000000 || sd >= 0x09000000) continue;
    const f = b[o + 0x65];
    const n = u16(sd);
    const fr = u32(sd + 4) + (f < n ? f : 0) * 16;
    const np = u8(fr + 5);
    const pp = u32(fr + 12);
    const partBytes = np ? [...R.subarray(pp - 0x08000000, pp - 0x08000000 + 12)] : [];
    const pagesNeeded = [];
    for (let k = 0; k < np; k++) pagesNeeded.push(u8(pp + k * 12 + 9));
    list.push({ slot: i, update: b.readUInt32LE(o), id: b[o + 0x36], uid: b[o + 0x37], x: b.readInt16LE(o + 0x42), y: b.readInt16LE(o + 0x46), hidden: (b[o + 0x58] & 0x20) !== 0, f, page: np ? u8(pp + 9) : -1, partPages: [...new Set(pagesNeeded)], part0: partBytes });
  }
  return list;
}

try {
  await newGameToControl(emu);
  const a = await gymTo(emu, { target: args.target, tier: 'mid', meta });
  const d = await enterBossRoom(emu, a.target);
  const w = await waitUntil(emu, async (es, st) => st.bossFight && es.some((e) => e.id === ID && e.hp > 0) && st.inputLock === 0, { dir: d, maxFrames: 8000 });
  if (!w.ok) throw new Error('no fight');
  if (args.target === 'death') {
    // to the second form: the first-form body at 1 HP, the bot hits it; then until every Death is in state >= 3
    const es0 = await room(emu);
    const robe = es0.find((e) => e.update === 0x080bd359);
    await emu.write(robe.addr + 0x34, 16, 1);
    await chaseAndHit(emu, { pick: (x) => x.find((e) => e.update === 0x080bd359) ?? null, done: async (x) => x.some((e) => e.update === 0x080bf5fd && e.state === 2), maxFrames: 3000 });
    for (let i = 0; i < 900; i++) {
      must(await emu.run(1), 'trans');
      const b = (await room(emu)).filter((e) => e.update === 0x080bf5fd);
      if (b.length && b.every((e) => e.state >= 3) && i > 60) break;
    }
  }
  const s0 = await slot();
  rep.slot = s0;
  const st = { frames: 0, missingFrames: 0, onScreenFrames: 0, heldChanges: 0, pageSets: {}, distinctNeeded: {}, multiPagePartFrames: 0, samples: [] };
  let prevUsers = null;
  let prevHeld = null;
  let shots = 0;
  await chaseAndHit(emu, {
    pick: (es) => es.filter((e) => e.id === ID && e.hp > 0)[0] ?? null,
    maxFrames: Number(args.frames ?? 1800),
    step: 1,
    done: async (es) => {
      for (const e of es) {
        if (e.id !== ID || e.hp <= 0 || e.update === 0x080b5dc1 && e.state === 4) continue;
        if (args.target === 'balore' && args.mode === 'p2') { if (e.hp < 1200 || e.hp > 1999) await emu.write(e.addr + 0x34, 16, 1700); }
        else if (args.target === 'balore' && args.mode === 'mixed' && e.update === 0x080b5dc1) { const want = e.uid === 0x3c ? 1700 : 3900; if (Math.abs(e.hp - want) > 400) await emu.write(e.addr + 0x34, 16, want); }
        else if (args.target === 'balore' && args.mode === 'trans') { if (!st.armed) { const bb = es.filter((x) => x.update === 0x080b5dc1 && x.state === 2); if (bb.length === 2) { st.armed = true; st.armedAt = emu.lastStatus.aos.fc; for (const b of bb) await emu.write(b.addr + 0x34, 16, 2060); } } else if (e.hp < 1200) await emu.write(e.addr + 0x34, 16, 1700); }
        else if (e.hp < 1200) await emu.write(e.addr + 0x34, 16, args.target === 'balore' ? 3900 : 2444);
      }
      return false;
    },
    onStep: async (es0, s, n) => {
      const sl = await slot();
      if (!sl) return;
      const h = await held(sl.vslot);
      if (prevHeld && h.join() !== prevHeld.join()) st.heldChanges++;
      prevHeld = h;
      st.pageSets[h.join(',')] = (st.pageSets[h.join(',')] ?? 0) + 1;
      if (args.target === 'balore') {
        const bs = (await room(emu)).filter((e) => e.update === 0x080b5dc1);
        if (bs.length === 2 && bs[0].state !== bs[1].state) { st.statesDiffer = (st.statesDiffer ?? 0) + 1; st.firstDiffer ??= n; st.lastDiffer = n; }
        for (const b of bs) if (b.state === 3 && st[`p2at_${b.uid}`] === undefined) st[`p2at_${b.uid}`] = n;
      }
      if (prevUsers) {
        st.frames++;
        const on = prevUsers.filter((u) => !u.hidden && u.page >= 0 && u.x > -64 && u.x < 304 && u.y > -64 && u.y < 224);
        if (on.length) st.onScreenFrames++;
        for (const u of on) st.distinctNeeded[`${u.update.toString(16)}:p${u.page}`] = (st.distinctNeeded[`${u.update.toString(16)}:p${u.page}`] ?? 0) + 1;
        if (on.some((u) => u.partPages.length > 1)) st.multiPagePartFrames++;
        const bodies = on.filter((u) => u.id === ID && u.update === (args.target === 'death' ? 0x080bf5fd : 0x080b5dc1));
        if (bodies.length === 2 && bodies[0].page !== bodies[1].page && bodies[0].page !== 0 && bodies[1].page !== 0) st.bodyConflict = (st.bodyConflict ?? 0) + 1;
        const missing = on.filter((u) => !u.partPages.every((p) => h.includes(p)));
        if (missing.some((u) => u.update === 0x080bf5fd || u.update === 0x080b5dc1)) st.bodyMissing = (st.bodyMissing ?? 0) + 1;
        if (missing.some((u) => u.update === 0x080bc82d)) st.scytheMissing = (st.scytheMissing ?? 0) + 1;
        if (missing.some((u) => u.update === 0x08045749)) st.afterimageMissing = (st.afterimageMissing ?? 0) + 1;
        if (missing.length) {
          st.missingFrames++;
          if (st.samples.length < 10) st.samples.push({ n, held: h, missing: missing.map((u) => `${u.update.toString(16)} uid${u.uid} f${u.f} pages${u.partPages.join('/')} @${u.x},${u.y}`) });
          if (shots < 8 && missing.some((u) => u.update !== 0x08045749)) {
            shots++;
            const f = `missing-${n}.png`;
            await emu.screenshot(f);
            rep.shots.push(path.join(out, f));
          }
        }
      }
      prevUsers = await users(sl.vslot);
      if (n === 1) rep.firstUsers = prevUsers.map((u) => ({ ...u, update: '0x' + u.update.toString(16) }));
      if (n % 300 === 0) {
        const f = `frame-${n}.png`;
        await emu.screenshot(f);
        rep.shots.push(path.join(out, f));
      }
    },
  });
  rep.stats = st;
} catch (e) {
  rep.error = e.stack || String(e);
} finally {
  rep.watchdog = (await emu.close().catch(() => null))?.result;
  const shots = rep.shots.filter((f) => fs.existsSync(f));
  if (shots.length) montage(path.join(out, 'gfx-montage.png'), shots, 4);
  writeJson(path.join(out, 'gfx-probe.json'), rep);
  console.log(JSON.stringify({ ...rep, firstUsers: rep.firstUsers?.slice(0, 6) }).slice(0, 5000));
}
