#!/usr/bin/env node
// tools/verify/dbt2/fists.mjs - verifier side probe: phase-1 fists per body. From mech.mjs's <name>-s0.state, `--mode`
//   both    both Balores in phase 1 (HP held >= 2100)
//   mixed   the original in phase 2 (1900, held 300-1999), the copy in phase 1 (held >= 2100): the phase-2 body's hidden
//           fists must be retired, the phase-1 body's must keep punching
//   lone    (a gym-only ROM) the lone Balore in phase 1
// for --frames frames with the chase-and-hit bot; every 2 frames: hands / arms per owner, entries into each hand state
// (a punch cycle), the arms' hitbox flag (+0x72 bit 0) while drawn, hits taken by Soma (god mode off, HP refilled).
//   node tools/verify/dbt2/fists.mjs --rom <x.gba> --out <dir> --mode both|mixed|lone [--frames 3600]
import fs from 'node:fs';
import path from 'node:path';
import { AosEmu } from '../../emu/run.mjs';
import { inControl } from '../../emu/scripts/aos-flow.mjs';
import { must, parseArgs, toughen } from '../../emu/scripts/juliusTwin-lib.mjs';
import { GAME, census, hex } from './lib.mjs';

const a = parseArgs(process.argv.slice(2));
const rom = path.resolve(a.rom);
const name = path.basename(rom, '.gba');
const out = path.resolve(a.out);
const frames = Number(a.frames ?? 3600);
const mode = String(a.mode ?? 'both');
const emu = await AosEmu.start({ rom, outDir: out });
const rep = { name, mode, frames };
try {
  await emu.loadState(path.join(out, `${name}-s0.state`));
  await toughen(emu);
  await emu.write(GAME.gymGod, 8, 0);
  let cen = await census(emu);
  const bodies = cen.filter((e) => e.role === 'body');
  const orig = bodies.find((b) => b.uid !== 0x3c);
  const copy = bodies.find((b) => b.uid === 0x3c);
  const who = (addr) => (orig && addr === orig.addr ? 'orig' : copy && addr === copy.addr ? 'copy' : hex(addr));
  if (mode === 'mixed') await emu.write(orig.addr + 0x34, 16, 1900);
  const per = {};
  const prevState = new Map();
  let lastHp = null;
  let hits = 0;
  const hitRoles = {};
  for (let n = 0; n < frames; n += 2) {
    cen = await census(emu);
    const st = emu.lastStatus?.aos ?? (await emu.status()).aos;
    for (const b of cen.filter((e) => e.role === 'body')) {
      const p2 = mode === 'mixed' && b.addr === orig.addr;
      if (p2 && (b.hp < 300 || b.hp > 1999)) await emu.write(b.addr + 0x34, 16, 1900);
      if (!p2 && b.hp < 2100) await emu.write(b.addr + 0x34, 16, 3900);
    }
    for (const e of cen.filter((x) => x.role === 'hand' || x.role === 'arm')) {
      const k = who(e.w18); // hands and arms: +0x18 = their body
      const r = (per[k] ??= { hands: 0, arms: 0, samples: 0, entries: {}, armArmedDrawn: 0, armDrawn: 0 });
      if (e.role === 'hand') {
        const ps = prevState.get(e.addr);
        if (ps !== e.state) r.entries[e.state] = (r.entries[e.state] ?? 0) + 1;
        prevState.set(e.addr, e.state);
      } else if (!(e.f58 & 0x20)) {
        r.armDrawn++;
        if (e.f72 & 1) r.armArmedDrawn++;
      }
    }
    for (const [k, r] of Object.entries(per)) {
      r.samples++;
      const hs = cen.filter((x) => x.role === 'hand' && who(x.w18) === k).length;
      r.hands = Math.max(r.hands, hs);
    }
    if (lastHp !== null && st.hp < lastHp) {
      hits++;
      const near = cen.filter((e) => ['hand', 'arm', 'body', 'flame'].includes(e.role) && Math.abs(e.x - st.player.x) <= 48 && Math.abs(e.y - st.player.y) <= 64).map((e) => e.role);
      for (const r of new Set(near)) hitRoles[r] = (hitRoles[r] ?? 0) + 1;
    }
    if (st.hp < 3000) {
      await emu.write(GAME.playerHp, 16, 9999);
      lastHp = 9999;
    } else lastHp = st.hp;
    // the bot: the nearer body in phase 1
    let keys = 'none';
    if (st.menuState === 6) keys = n % 20 < 4 ? 'B' : 'none';
    else if (!inControl(st)) keys = n % 12 < 2 ? 'A' : 'none';
    else {
      const bs = cen.filter((e) => e.role === 'body').sort((x, y) => Math.abs(x.x - st.player.x) - Math.abs(y.x - st.player.x));
      const t = bs[0];
      if (t) {
        const dx = t.x - st.player.x;
        const k = [];
        if (Math.abs(dx) > 28) k.push(dx > 0 ? 'RIGHT' : 'LEFT');
        if (Math.abs(dx) <= 56 && n % 14 < 3) k.push('B');
        if (n % 64 >= 40 && n % 64 < 52) k.push('A');
        keys = k.length ? k.join('+') : 'none';
      }
    }
    await emu.keys(keys);
    must(await emu.run(2), 'fists');
  }
  rep.per = per;
  rep.hits = hits;
  rep.hitRoles = hitRoles;
  rep.end = (await census(emu)).filter((e) => e.role === 'hand' || e.role === 'arm').map((e) => `${e.role}:${e.state} owner ${who(e.w18)}`);
} finally {
  await emu.close();
}
fs.writeFileSync(path.join(out, `${name}-fists-${mode}.json`), JSON.stringify(rep, null, 1));
console.log(JSON.stringify(rep, null, 1));
