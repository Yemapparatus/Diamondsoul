// DiamondSoul link keys (ds / dso / dsdbg) against the originals: Fuse's real page and the QoL app (both in jsdom,
// tools/re harnesses) read a link carrying every DiamondSoul key exactly like the same link without them.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { CombinedSettings } from '../src/engines/types';
import { DIAMOND_PRESETS, DS_LINK_VERSION, encodeFuseShareUrl, encodeShareQuery, parseShareUrl, setDiamondModEnabled, setDiamondParam } from '../src/core';
import { encodeQolBytes } from '../src/core/qol/codec';
import { plainPreset } from './helpers/plain-preset';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const HAVE_ORIGINALS = fs.existsSync(path.join(ROOT, 'research/qol')) && fs.existsSync(path.join(ROOT, 'research/fuse'));

describe('share links: ds / dso / dsdbg and the originals', () => {
  it.skipIf(!HAVE_ORIGINALS)("Fuse's real page and the QoL app read a link with every DiamondSoul key like the same link without them", async () => {
    const UI = require('../tools/re/fuse-ui-harness.js') as Any;
    const QH = require('../tools/re/qol-headless.js') as Any;
    const s: CombinedSettings = plainPreset('CopperSoul2026');
    s.fuse.seed = 4242;
    s.diamond = setDiamondModEnabled(DIAMOND_PRESETS.find((p) => p.id === 'test')!.settings(), 'gym', true);
    const q = encodeShareQuery(s);
    expect(q).toMatch(/&ds=1&dso=[01][\w-]+&dsdbg=[01][\w-]+&/);
    const ctx = UI.createFuse({ url: 'http://aosrando.surge.sh/?' + q });
    try {
      await UI.loadRom(ctx);
      expect(UI.readShareLink(ctx)).toBe(encodeFuseShareUrl(ctx.w.location.href, s.fuse));
      expect(UI.readSeed(ctx).disabled).toBe(true);
      expect(ctx.doc.body.textContent.includes('Share Link Version Mismatch')).toBe(false);
    } finally {
      ctx.dom.window.close();
    }
    const read = async (search: string) => {
      const env = QH.createEnv({ search });
      try {
        const t0 = Date.now();
        let st: Any = null;
        while (!(st = QH.readAppState(env))) {
          if (Date.now() - t0 > 15000) throw new Error('timeout: QoL app state');
          await new Promise((r) => setTimeout(r, 5));
        }
        await new Promise((r) => setTimeout(r, 20));
        return { st: JSON.stringify(st), errors: env.logs.filter((l: [string, string]) => l[0] === 'error') };
      } finally {
        env.close();
      }
    };
    const a = await read(q);
    const b = await read(encodeShareQuery({ ...s, diamond: null }));
    expect(a).toEqual(b);
    QH.closeEnv?.();
  });
});

describe('share links: the link version (dv=) since the DiamondSoul mods write', () => {
  it('dv=${DS_LINK_VERSION} is current; a dv=1 to dv=9 link without DiamondSoul settings gives the same ROM (no warning), one with dso= warns', () => {
    // 3 since 2026-10-20: the same dso= gives a different ROM for ruleset mods (speed tiers, Kaizo final form, Julius);
    // 4 (2026-10-20, second play-test): the arena effects' text label (an appended parameter, on by default);
    // 5 (2026-10-21, third play-test): the speed roll also applies to four bosses in their fight (no parameter changed);
    // 6 (2026-10-22, fourth round): faster rolls at 125-150 % (allplus 150 %) and the second Julius without Grand Cross
    // (no parameter changed); 7 (2026-10-23, first public release): the speed module's fast path (same speeds, other code
    // bytes) and the credit lines of the speed roll, Spiral DVD Chaos and Kaizo Graham in the ROM (no parameter changed);
    // 8 (2026-10-24): the weapon module's second consumer (the armor per kill: other code bytes) and the weapon's order
    // by boss by default (a link with the mod on carries its order, so an older one keeps by kill number);
    // 9 (2026-11-06): Zombie swarms (a fifth kind record in the swarm module, "Random kind" rolls one of five);
    // 10 (2026-11-07): the speed wrapper's stack rule (other code bytes whenever the speed roll or Kaizo Graham is on:
    // every entity update entered at the game's own stack depth; no parameter changed)
    expect(DS_LINK_VERSION).toBe('10');
    const s: CombinedSettings = plainPreset('CopperSoul2026');
    const plain = encodeShareQuery(s);
    expect(plain).toMatch(/&dv=10$/);
    expect(parseShareUrl(plain).warnings).toEqual([]);
    for (const old of ['1', '2', '3', '4', '5', '6', '7', '8', '9']) {
      const v = plain.replace('&dv=10', `&dv=${old}`);
      expect(parseShareUrl(v).warnings, old).toEqual([]);
      expect(parseShareUrl(v.replace(`&dv=${old}`, `&ds=1&dv=${old}`)).warnings, old).toEqual([]); // ds=1 alone never changed the ROM
      const d = { ...s, diamond: setDiamondModEnabled({ enabled: true }, 'deathSickles', true) };
      const withDso = encodeShareQuery(d).replace('&dv=10', `&dv=${old}`);
      expect(withDso).toContain('&dso=');
      expect(parseShareUrl(withDso).warnings.some((w) => w.includes(`different version of this tool (dv=${old}, this is dv=10)`)), old).toBe(true);
    }
    // an old link with the speed roll on still decodes to the same settings (the profile is stored by index; the tiers
    // changed in place); it only gets the version warning
    for (const profile of ['mild', 'wild']) {
      const sp = { ...s, diamond: setDiamondParam(setDiamondModEnabled({ enabled: true }, 'enemySpeed', true), 'enemySpeed', 'profile', profile) };
      const spLink = encodeShareQuery(sp);
      const spOld = parseShareUrl(spLink.replace('&dv=10', '&dv=6'));
      expect(spOld.warnings, profile).toEqual([expect.stringContaining('different version of this tool (dv=6, this is dv=10)')]);
      expect(spOld.settings.diamond?.mods?.enemySpeed?.params?.profile, profile).toBe(profile);
      expect(encodeShareQuery(spOld.settings), profile).toBe(spLink);
    }
    // a dv=9 link (before the speed wrapper's stack rule) with the speed roll or Kaizo Graham: the same settings, the
    // version warning (its ROM's wrapper code differs; the speeds do not)
    const speedRoll = setDiamondParam(setDiamondModEnabled({ enabled: true }, 'enemySpeed', true), 'enemySpeed', 'profile', 'mild');
    const kaizoGraham = setDiamondModEnabled({ enabled: true }, 'kaizoGraham', true);
    for (const d of [speedRoll, kaizoGraham, setDiamondModEnabled(speedRoll, 'kaizoGraham', true)]) {
      const link = encodeShareQuery({ ...s, diamond: d });
      const old = parseShareUrl(link.replace('&dv=10', '&dv=9'));
      expect(old.warnings, link).toEqual([expect.stringContaining('different version of this tool (dv=9, this is dv=10)')]);
      expect(encodeShareQuery(old.settings), link).toBe(link);
    }
    expect(parseShareUrl(plain.replace('&dv=10', '&dv=11')).warnings.some((w) => w.includes('dv=11'))).toBe(true);
  });

  it('a dv=8 link with a random or fixed swarm decodes to the same settings (the Zombie kind is appended) and gets the version notice', () => {
    // the dso= a dv=8 page wrote for Great Armor (code 6) at its defaults but the swarm: [layout 1, flags 0], record
    // [code 6, length 5, on, swarm index, swarmMax zigzag(3), swarmReserve zigzag(8), roomEffect 3 = random]; the swarm
    // index as the dv=8 list had it (0 off, 1 random, 2 ghost, 3 wingedSkeleton, 4 medusaBlue, 5 medusaYellow)
    const record = (swarmIndex: number) => encodeQolBytes(Uint8Array.from([1, 0, 6, 5, 1, swarmIndex, 6, 16, 3]));
    const s: CombinedSettings = plainPreset('CopperSoul2026');
    const base = encodeShareQuery(s).replace(/&dv=10$/, '');
    // today's encoder writes the same bytes for the same settings (the hand-made record is the real layout)
    const today = setDiamondParam(setDiamondModEnabled({ enabled: true }, 'greatArmor', true), 'greatArmor', 'swarm', 'ghost');
    expect(encodeShareQuery({ ...s, diamond: today })).toBe(`${base}&ds=1&dso=${record(2)}&dv=10`);
    const DV8 = ['off', 'random', 'ghost', 'wingedSkeleton', 'medusaBlue', 'medusaYellow'];
    for (const [i, kind] of DV8.entries()) {
      const link = `${base}&ds=1&dso=${record(i)}&dv=8`;
      const r = parseShareUrl(link);
      expect(r.warnings, kind).toEqual([expect.stringContaining('different version of this tool (dv=8, this is dv=10)')]);
      const ga = r.settings.diamond?.mods?.greatArmor;
      expect(ga?.params?.swarm ?? (ga?.enabled ? 'random' : undefined), kind).toBe(kind);
      // written again by this version: the same record, now dv=10
      expect(encodeShareQuery(r.settings), kind).toBe(link.replace('&dv=8', '&dv=10'));
    }
    // the new kind is the next index and round-trips
    const z = setDiamondParam(setDiamondModEnabled({ enabled: true }, 'manticore', true), 'manticore', 'swarm', 'zombie');
    const zl = encodeShareQuery({ ...s, diamond: z });
    expect(parseShareUrl(zl).warnings).toEqual([]);
    expect(parseShareUrl(zl).settings.diamond?.mods?.manticore?.params?.swarm).toBe('zombie');
    expect(encodeShareQuery({ ...s, diamond: setDiamondParam(today, 'greatArmor', 'swarm', 'zombie') })).toBe(`${base}&ds=1&dso=${record(6)}&dv=10`);
  });

  it('a dv=7 link with the weapon per kill on keeps its explicit "by kill number" (the default before dv=8) and gets the version notice', () => {
    // the dso= a dv=7 page wrote for the weapon at its then defaults: [layout 1, flags 0], record [code 14, length 11,
    // on, order 0 = byKill, pool 0 = starter, atkFloorPercent zigzag(50), mirror, countJulius, showName, sound, own,
    // excludeOp 0 = auto, countGraham]
    const dso = encodeQolBytes(Uint8Array.from([1, 0, 14, 11, 1, 0, 0, 100, 1, 1, 1, 1, 1, 0, 1]));
    const s: CombinedSettings = plainPreset('CopperSoul2026');
    const link = `${encodeShareQuery(s).replace(/&dv=10$/, '')}&ds=1&dso=${dso}&dv=7`;
    const r = parseShareUrl(link);
    expect(r.warnings).toEqual([expect.stringContaining('different version of this tool (dv=7, this is dv=10)')]);
    expect(r.settings.diamond?.mods?.weaponPerKill).toMatchObject({ enabled: true, params: expect.objectContaining({ order: 'byKill' }) });
    // the armor per kill did not exist: off
    expect(r.settings.diamond?.mods?.armorPerKill?.enabled ?? false).toBe(false);
    // written again by this version: the same record (every parameter of a mod that is on is in the link), now dv=10
    expect(encodeShareQuery(r.settings)).toBe(link.replace('&dv=7', '&dv=10'));
    // the same link without an order record (the weapon off): today's default
    const off = parseShareUrl(`${encodeShareQuery(s).replace(/&dv=10$/, '')}&ds=1&dv=7`);
    expect(off.warnings).toEqual([]);
  });
});
