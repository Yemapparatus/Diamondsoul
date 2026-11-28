// Verifier (Double Balore (both at once)): ROM bytes across Fuse presets, QoL on/off/order and the palette mod.
// For each base configuration:
//   A. DiamondSoul off == DS on with the mod off (random parameters) == DS on with nothing on (byte identity);
//   B. the mod on (random parameters): every byte that differs from the DS-off ROM lies in an independently typed
//      allowed set (header, credits, markers, core slot + its two sites, the module's slot, the nine BL sites and the
//      two trampolines); the nine sites and the trampolines held the clean-ROM bytes before; the BLs decode to the
//      trampolines and the trampolines to code inside the module slot; the option block equals what the parameters
//      and this ROM's Balore (HP from the enemy table, spot from the room data) give; spoiler line present;
//   C. both double-Balore switches on == the second round alone, byte for byte (the together mod writes nothing);
//   D. the mod together with the other boss mods (Balore challenge windy, Double Headhunter, all mods): no refusal,
//      its own bytes identical to B's.
// Usage: AOS_ROM=... node tools/verify/doubleBaloreTogether/run.mjs bytes-matrix.ts [seedsPerPreset=1] [quick]

import fs from 'node:fs';
import path from 'node:path';
import type { CombinedSettings, DiamondSettings } from '../../../src/engines/types';
import * as core from '../../../src/core';
import { makeEnv, mulberry32, sha1, type Any } from '../diamond/common';
import { applyDiamond } from '../../../src/engines/diamond/index';

const GBA = 0x08000000;
const T = 'doubleBaloreTogether' as Any;
const R = 'doubleBalore' as Any;
const H = (n: number) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

// independently typed from the asm (.create targets) and docs/DIAMONDSOUL.md "Allocation map"
const SLOT = 0x087bd000;
const SLOT_LEN = 0x1000;
// the module's code length, from its checked-in template (holes count 4 bytes each)
const CODE_LEN = (() => {
  const t = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'src/engines/diamond/templates/doubleBaloreTogether.json'), 'utf8'));
  return t.templates.doublebaloretogether_code.hex.replace(/\{[^}]*\}/g, '00000000').length / 2;
})();
const PAL_SITES = [0x080b4600, 0x080b4d22, 0x080b511a, 0x080b524c, 0x080b5482];
const FADE_SITES = [0x080b4764, 0x080b4ec8, 0x080b575a, 0x080b5bb0];
const TR_PAL = 0x08107580;
const TR_FADE = 0x08107588;
const ALLOWED: [string, number, number][] = [
  ['header', 0x087b0000, 0x100],
  ['core', 0x087b0100, 0xf00],
  ['credits', 0x087bc000, 0x400],
  ['markers', 0x08701400, 0x30],
  ['frameHook', 0x08043104, 4],
  ['inputStamp', 0x080009a0, 8],
  ['dbtSlot', SLOT, SLOT_LEN],
  ...PAL_SITES.map((a, i) => [`pal${i}`, a, 4] as [string, number, number]),
  ...FADE_SITES.map((a, i) => [`fade${i}`, a, 4] as [string, number, number]),
  ['trPal', TR_PAL, 8],
  ['trFade', TR_FADE, 16],
];
const GYM: [string, number, number] = ['gym', 0x087b8000, 0x1000];

const rd16 = (b: Uint8Array, a: number) => b[a - GBA]! | (b[a - GBA + 1]! << 8);
const rd32 = (b: Uint8Array, a: number) => (rd16(b, a) | (rd16(b, a + 2) << 16)) >>> 0;
const s16 = (v: number) => (v << 16) >> 16;

function blTarget(b: Uint8Array, site: number): number | null {
  const h1 = rd16(b, site);
  const h2 = rd16(b, site + 2);
  if ((h1 & 0xf800) !== 0xf000 || (h2 & 0xf800) !== 0xf800) return null;
  const hi = ((h1 & 0x7ff) << 21) >> 9; // sign-extended << 12
  return (site + 4 + hi + ((h2 & 0x7ff) << 1)) >>> 0;
}

interface Base {
  label: string;
  s: CombinedSettings;
}

export async function main(args: string[]): Promise<number> {
  const perPreset = Number(args[0] ?? 1);
  const quick = args.includes('quick');
  const env = await makeEnv();
  const clean = env.clean;
  const rnd = mulberry32(0xdb7_0001);
  const fails: string[] = [];
  const info: string[] = [];
  const fail = (m: string) => {
    fails.push(m);
    console.log('FAIL ' + m);
  };

  // the clean-ROM pre-images (independent of the engine): BLs to LoadPalette / FUN_0803C7B4
  for (const a of PAL_SITES) if (blTarget(clean, a) !== 0x08068264) fail(`clean ${H(a)}: not bl 0x08068264`);
  for (const a of FADE_SITES) if (blTarget(clean, a) !== 0x0803c7b4) fail(`clean ${H(a)}: not bl 0x0803C7B4`);
  info.push(`clean Balore HP ${rd16(clean, 0x080e9644 + 0x6d * 0x24 + 0x0c)}`);

  const fusePresets = quick
    ? ['fuse:Normal', 'CopperSoul2026', 'fuse:AreaExpert', 'fuse:SpicyNormal']
    : ['fuse:Normal', 'CopperSoul2026', 'CopperSoul2024', 'IronSoul', 'fuse:SpicyNormal', 'fuse:Area', 'fuse:AreaSpicy', 'fuse:AreaExpert', 'fuse:AreaRequireAllSouls', 'fuse:DoorAllBosses', 'fuse:DoorAllBossesEasy', 'fuse:SGLive2022', 'fuse:Tournament2023', 'fuse:SGLive2024_Dracula', 'fuse:SGLive2025_StatSpiral'];
  const bases: Base[] = [];
  for (const id of fusePresets) {
    for (let k = 0; k < perPreset; k++) {
      const s = core.applyCombinedPreset(id);
      s.fuse.seed = [424242, 777, 4242, 31337, 123456][k % 5]! + (k >= 5 ? k : 0);
      const variants: [string, (x: CombinedSettings) => CombinedSettings][] = [
        ['as preset', (x) => x],
        ['no QoL', (x) => ({ ...x, qol: null })],
        ['QoL first', (x) => ({ ...x, qol: x.qol ?? core.defaultQolSettings(), order: 'qol-then-fuse' as const })],
        ['palette', (x) => ({ ...x, palette: 'symphony' as const })],
      ];
      const pickV = quick ? variants : k === 0 ? variants : [variants[Math.floor(rnd() * variants.length)]!];
      for (const [vl, f] of pickV) bases.push({ label: `${id} seed ${s.fuse.seed} ${vl}`, s: f(structuredClone(s)) });
    }
  }

  const randomParams = () => ({
    copyHpPercent: 10 + 5 * Math.floor(rnd() * 19),
    placement: rnd() < 0.5 ? 'mirrored' : 'offset',
    mirror: rnd() < 0.5,
    throttle: ['normal', 'light', 'strict', 'off'][Math.floor(rnd() * 4)]!,
  });
  const withMods = (mods: Record<string, Any>): DiamondSettings => ({ enabled: true, mods } as Any);

  let runs = 0;
  const hpSeen = new Map<number, number>();
  for (const b of bases) {
    const off = await env.gen({ ...b.s, diamond: null }, false);
    runs++;
    const romOff: Uint8Array = off.rom;
    // A: off-equivalents
    const offEq: [string, DiamondSettings, boolean][] = [
      ['DS on, nothing on', { enabled: true }, false],
      ['DS on, together off with random params', withMods({ [T]: { enabled: false, params: randomParams() } }), false],
      ['DS off, together on', { ...withMods({ [T]: { enabled: true, params: randomParams() } }), enabled: false }, true],
    ];
    for (const [l, d, test] of offEq) {
      const r = await env.gen({ ...b.s, diamond: d }, test);
      runs++;
      if (sha1(r.rom) !== sha1(romOff)) fail(`${b.label} [${l}]: ROM differs from DS off`);
      if (r.filename !== off.filename) fail(`${b.label} [${l}]: file name ${r.filename} != ${off.filename}`);
    }
    // pre-images in the DS-off ROM
    for (const a of [...PAL_SITES, ...FADE_SITES]) for (let i = 0; i < 4; i++) if (romOff[a - GBA + i] !== clean[a - GBA + i]) fail(`${b.label}: site ${H(a)} changed before DiamondSoul`);
    for (let a = TR_PAL; a < TR_FADE + 16; a++) if (romOff[a - GBA] !== clean[a - GBA]) fail(`${b.label}: trampoline byte ${H(a)} changed before DiamondSoul`);
    const maxHp = rd16(romOff, 0x080e9644 + 0x6d * 0x24 + 0x0c);
    hpSeen.set(maxHp, (hpSeen.get(maxHp) ?? 0) + 1);

    // B: the mod on, random params (production run) + default params (test run with the gym)
    const cases: [string, Record<string, Any>, boolean][] = [
      ['defaults, production', { [T]: { enabled: true } }, false],
      ['random params, production', { [T]: { enabled: true, params: randomParams() } }, false],
      ['random params + gym, test build', { [T]: { enabled: true, params: randomParams() }, gym: { enabled: true, params: { autoTarget: 'balore', loadout: 'mid' } } }, true],
    ];
    let ownBytes: string | null = null;
    for (const [l, mods, test] of cases) {
      const d = withMods(mods);
      let r: Any;
      try {
        r = await env.gen({ ...b.s, diamond: d }, test);
      } catch (e) {
        fail(`${b.label} [${l}]: threw ${(e as Error).message}`);
        continue;
      }
      runs++;
      const on: Uint8Array = r.rom;
      const allowed = test ? [...ALLOWED, GYM] : ALLOWED;
      const hit = new Set<string>();
      for (let i = 0; i < on.length; i++) {
        if (on[i] === romOff[i]) continue;
        const a = i + GBA;
        const reg = allowed.find(([, s, n]) => a >= s && a < s + n);
        if (!reg) {
          fail(`${b.label} [${l}]: byte ${H(a)} changed outside the allowed set`);
          break;
        }
        hit.add(reg[0]);
      }
      // the engine's own write log, on the same input the pipeline gives it (the DS-off ROM), with and without the clean ROM
      const ctxBase = { seed: b.s.fuse.seed, fuse: b.s.fuse, qol: b.s.qol ?? null, order: b.s.order, test };
      const eng = applyDiamond(romOff, d, { ...ctxBase, cleanRom: clean });
      const engNoClean = applyDiamond(romOff, d, ctxBase);
      if (sha1(eng.rom) !== sha1(engNoClean.rom)) fail(`${b.label} [${l}]: engine with / without the clean ROM differ`);
      // the log merges adjacent writes (the two trampolines are adjacent): check byte by byte
      const modOk = (a: number) => (a >= SLOT && a < SLOT + CODE_LEN) || PAL_SITES.concat(FADE_SITES).some((s) => a >= s && a < s + 4) || (a >= TR_PAL && a < TR_FADE + 16);
      for (const w of eng.writes) {
        for (let a = w.start; a < w.endExclusive; a++) {
          if (!allowed.some(([, s, n]) => a >= s && a < s + n)) {
            fail(`${b.label} [${l}]: engine write ${H(w.start)}..${H(w.endExclusive)} (${w.owner}) outside the allowed set at ${H(a)}`);
            break;
          }
          if (w.owner === T && !modOk(a)) {
            fail(`${b.label} [${l}]: module write ${H(w.start)}..${H(w.endExclusive)} not in slot code / sites / trampolines at ${H(a)}`);
            break;
          }
        }
      }
      const owners = new Set(eng.writes.map((w: Any) => w.owner));
      for (const ow of owners) if (![T, 'core', 'header', 'credits', 'gym'].includes(ow)) fail(`${b.label} [${l}]: unexpected writer ${ow}`);
      // the BLs and trampolines
      for (const a of PAL_SITES) if (blTarget(on, a) !== TR_PAL) fail(`${b.label} [${l}]: ${H(a)} is not bl ${H(TR_PAL)}`);
      for (const a of FADE_SITES) if (blTarget(on, a) !== TR_FADE) fail(`${b.label} [${l}]: ${H(a)} is not bl ${H(TR_FADE)}`);
      // pal tramp: ldr r3,[pc,#0] (0x4B00); bx r3 (0x4718); .word
      if (rd16(on, TR_PAL) !== 0x4b00 || rd16(on, TR_PAL + 2) !== 0x4718) fail(`${b.label} [${l}]: pal trampoline opcodes ${H(rd32(on, TR_PAL))}`);
      const palTarget = rd32(on, TR_PAL + 4);
      // fade tramp: push {r0} (0xB401); ldr r0,[pc,#8] (0x4802); mov r12,r0 (0x4684); pop {r0} (0xBC01); bx r12 (0x4760); 0; .word
      const fo = [0xb401, 0x4802, 0x4684, 0xbc01, 0x4760, 0x0000].map((v, i) => rd16(on, TR_FADE + 2 * i) === v);
      if (fo.some((x) => !x)) fail(`${b.label} [${l}]: fade trampoline opcodes ${[0, 1, 2, 3, 4, 5].map((i) => rd16(on, TR_FADE + 2 * i).toString(16)).join(' ')}`);
      const fadeTarget = rd32(on, TR_FADE + 12);
      for (const [n, t] of [['pal', palTarget], ['fade', fadeTarget]] as const) {
        if (!(t & 1) || t - 1 < SLOT || t - 1 >= SLOT + CODE_LEN) fail(`${b.label} [${l}]: ${n} trampoline target ${H(t)} not a Thumb address in the module code`);
      }
      // option block (DBTO_* of the asm)
      const P = core.normalizeDiamondSettings(d).mods[T as 'doubleBaloreTogether'].params as Any;
      const o = SLOT;
      const flags = on[o - GBA]!;
      const wantFlags = 0x01 | (P.mirror ? 0x02 : 0) | (P.placement === 'mirrored' ? 0x04 : 0) | 0x08 | 0x10 | (P.throttle !== 'off' ? 0x20 : 0) | (P.throttle === 'strict' ? 0x40 : 0);
      if (flags !== wantFlags) fail(`${b.label} [${l}]: flags ${flags.toString(16)} != ${wantFlags.toString(16)} for ${JSON.stringify(P)}`);
      if (on[o + 1 - GBA] !== P.copyHpPercent) fail(`${b.label} [${l}]: pct byte`);
      const copyHp = rd16(on, o + 8);
      const wantHp = Math.max(1, Math.floor((maxHp * P.copyHpPercent) / 100));
      if (copyHp !== wantHp) fail(`${b.label} [${l}]: copy HP ${copyHp} != ${wantHp} (max ${maxHp}, ${P.copyHpPercent}%)`);
      if (rd16(on, o + 0x0a) !== maxHp) fail(`${b.label} [${l}]: max HP ${rd16(on, o + 0x0a)} != ${maxHp}`);
      const copyX = s16(rd16(on, o + 2));
      const copyY = s16(rd16(on, o + 4));
      const origX = s16(rd16(on, o + 6));
      const anchors = [0x0c, 0x0e, 0x10, 0x12].map((k) => s16(rd16(on, o + k)));
      // the spot: vanilla 256,128; check consistency with placement
      const sx = P.placement === 'mirrored' ? (origX + copyX) / 2 : origX;
      if (copyX !== sx + 96 || copyY !== 128 || (P.placement === 'mirrored' && origX !== sx - 96)) fail(`${b.label} [${l}]: positions orig ${origX} copy ${copyX},${copyY} (placement ${P.placement})`);
      const cl = (v: number) => Math.max(sx - 192, Math.min(sx + 192, v));
      const wantA = [cl(origX - 192), cl(origX + 192), cl(copyX - 192), cl(copyX + 192)];
      // two fists of one side never share an anchor: the one of the body farther from that wall comes in by 96 (F3)
      if (wantA[1] === wantA[3]) wantA[origX <= copyX ? 1 : 3] -= 96;
      if (wantA[0] === wantA[2]) wantA[origX >= copyX ? 0 : 2] += 96;
      if (anchors.join() !== wantA.join()) fail(`${b.label} [${l}]: anchors ${anchors} != ${wantA}`);
      const res = { normal: 18, light: 1, strict: 18, off: 0 }[P.throttle as 'off']!;
      if (on[o + 0x14 - GBA] !== res) fail(`${b.label} [${l}]: reserve ${on[o + 0x14 - GBA]} != ${res}`);
      const tun = [60, 8, 5, 6, 7, 15, 0, 8, 2, 240].join();
      if (Array.from(on.subarray(o + 0x15 - GBA, o + 0x1f - GBA)).join() !== tun) fail(`${b.label} [${l}]: tuning bytes ${Array.from(on.subarray(o + 0x15 - GBA, o + 0x1f - GBA))}`);
      if (rd32(on, o + 0x20) !== 0x080b5dc1 || rd32(on, o + 0x24) !== 0x0820b92c) fail(`${b.label} [${l}]: update / palette words ${H(rd32(on, o + 0x20))} ${H(rd32(on, o + 0x24))}`);
      // the module slot: nothing written past its code
      for (let a = SLOT + CODE_LEN; a < SLOT + SLOT_LEN; a++) if (on[a - GBA] !== 0) {
        fail(`${b.label} [${l}]: slot byte ${H(a)} beyond the ${CODE_LEN}-byte code is not zero`);
        break;
      }
      const sp = (r.spoiler as string).split('\n').filter((x) => /Double Balore \(both at once, experimental\)/.test(x));
      if (sp.length !== 1 || !sp[0]!.includes(`(${wantHp} of ${maxHp})`)) fail(`${b.label} [${l}]: spoiler lines ${JSON.stringify(sp)}`);
      if ((r.warnings as string[]).some((w) => /no room of this ROM holds Balore/.test(w))) info.push(`${b.label}: spot not found (fallback 256,128)`);
      if (sx !== 256) info.push(`${b.label}: Balore spot x ${sx}`);
      // the module's code bytes are the same in every ROM (option block aside)
      const code = sha1(on.subarray(SLOT + 0x28 - GBA, SLOT + CODE_LEN - GBA));
      if (ownBytes === null) ownBytes = code;
      else if (code !== ownBytes) fail(`${b.label} [${l}]: module code bytes differ between runs`);
      if (!hit.has('dbtSlot') || !hit.has('trPal') || !hit.has('trFade')) fail(`${b.label} [${l}]: expected changes missing (${[...hit].join(',')})`);
    }

    // C: both switches on == the second round alone
    const rOnly = await env.gen({ ...b.s, diamond: withMods({ [R]: { enabled: true } }) }, false);
    const rBoth = await env.gen({ ...b.s, diamond: withMods({ [R]: { enabled: true }, [T]: { enabled: true, params: randomParams() } }) }, false);
    runs += 2;
    if (sha1(rOnly.rom) !== sha1(rBoth.rom)) fail(`${b.label}: both switches on differs from the second round alone`);
    if ((rBoth.spoiler as string).split('\n').some((x) => /both at once/.test(x))) fail(`${b.label}: spoiler with both switches names both at once`);
    if (rOnly.filename !== rBoth.filename) fail(`${b.label}: file name differs with both switches`);
    for (const a of [...PAL_SITES, ...FADE_SITES]) if (rd32(rBoth.rom, a) !== rd32(clean, a)) fail(`${b.label}: both switches: site ${H(a)} written`);

    // D: with the other boss mods
    const combos: [string, Record<string, Any>][] = [
      ['+ Balore challenge windy', { [T]: { enabled: true }, balore: { enabled: true, params: { roomEffect: 'windy' } } }],
      ['+ Double Headhunter', { [T]: { enabled: true }, doubleHeadhunter: { enabled: true } }],
    ];
    if (!quick) {
      let all: DiamondSettings = { enabled: true };
      for (const m of core.DS_MODS) if (!m.testOnly && m.id !== R) all = core.setDiamondModEnabled(all, m.id, true);
      combos.push(['+ every other non-test mod', (all as Any).mods]);
    }
    for (const [l, mods] of combos) {
      try {
        const r = await env.gen({ ...b.s, diamond: withMods(mods) }, false);
        runs++;
        const s1 = sha1(r.rom.subarray(SLOT + 0x28 - GBA, SLOT + CODE_LEN - GBA));
        const sites = [...PAL_SITES, ...FADE_SITES].every((a) => blTarget(r.rom, a) === (PAL_SITES.includes(a) ? TR_PAL : TR_FADE));
        if (!sites) fail(`${b.label} [${l}]: sites not patched`);
        if (s1 !== ownBytes) fail(`${b.label} [${l}]: module code bytes differ from the mod-alone run`);
        if (!(r.spoiler as string).includes('Double Balore (both at once')) fail(`${b.label} [${l}]: spoiler line missing`);
      } catch (e) {
        fail(`${b.label} [${l}]: threw ${(e as Error).message}`);
      }
    }
    console.log(`ok-ish: ${b.label} (Balore HP ${maxHp})`);
  }
  console.log(`\nbases ${bases.length}, generator runs ${runs}, Fuse runs ${env.fuseRuns()}`);
  console.log('Balore HP seen: ' + [...hpSeen].map(([h, c]) => `${h} x${c}`).join(', '));
  console.log('info:\n  ' + [...new Set(info)].join('\n  '));
  console.log(`FAIL (${fails.length})`);
  return fails.length ? 1 : 0;
}
