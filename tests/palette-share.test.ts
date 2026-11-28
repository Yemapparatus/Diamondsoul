// The palette mod in share links, presets, the UI state and the compatibility checks (no ROM needed).
// Our key is `pal` (`pal=soc` = Symphony of the Colors); Fuse's own `palette` key is its room-palette shuffle.
// Both originals must read a link with `pal=soc` exactly as without it (Fuse's real page and the QoL app in jsdom).

import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import type { CombinedSettings } from '../src/engines/types';
import {
  DS_LINK_VERSION,
  DS_QUERY_KEYS,
  FUSE_QUERY_KEYS,
  FUSE_VERSION,
  PALETTES,
  QOL_QUERY_KEYS,
  analyzeCompatibility,
  applyCombinedPreset,
  encodeFuseShareUrl,
  encodeShareQuery,
  encodeShareUrl,
  matchCombinedPreset,
  matchingCombinedPresets,
  parseFuseQuery,
  parseQolQuery,
  parseShareUrl,
} from '../src/core';
import { appReducer, initialState, linkNoticesFor, toCombined, type Action, type AppState } from '../src/app/state';
import { plainPreset } from './helpers/plain-preset';

const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const run = (s: AppState, ...actions: Action[]) => actions.reduce(appReducer, s);
const sym = (id: string, seed = 77): CombinedSettings => {
  const s = { ...applyCombinedPreset(id), palette: 'symphony' as const };
  s.fuse.seed = seed;
  return s;
};

describe('share links: pal=soc', () => {
  it('is our own key and collides with nothing (Fuse keeps "palette" for its shuffle)', () => {
    expect(DS_QUERY_KEYS).toContain('pal');
    const all = [...FUSE_QUERY_KEYS, ...QOL_QUERY_KEYS, ...DS_QUERY_KEYS];
    expect(new Set(all).size).toBe(all.length);
    expect(FUSE_QUERY_KEYS).toContain('palette');
  });

  it('round-trips, is left out for the vanilla palette, and leaves the Fuse and QoL parts unchanged', () => {
    for (const id of ['CopperSoul2026', 'IronSoul', 'fuse:SGLive2022']) {
      const s = sym(id);
      const q = encodeShareQuery(s);
      expect(q).toMatch(new RegExp(`&order=qf&pal=soc&dv=${DS_LINK_VERSION}$`));
      const back = parseShareUrl('https://example.test/?' + q);
      expect(back.kind).toBe('combined');
      expect(back.warnings).toEqual([]);
      expect(back.settings.palette).toBe('symphony');
      expect(encodeShareQuery(back.settings)).toBe(q);
      // the originals' parsers read the same settings with and without our key
      const plain = encodeShareQuery({ ...s, palette: undefined });
      expect(q).toBe(plain.replace(`&dv=${DS_LINK_VERSION}`, `&pal=soc&dv=${DS_LINK_VERSION}`));
      expect(parseFuseQuery('?' + q)).toEqual(parseFuseQuery('?' + plain));
      expect(parseQolQuery('?' + q)).toEqual(parseQolQuery('?' + plain));
      // vanilla: no key at all, and nothing in the parsed settings
      expect(encodeShareQuery({ ...s, palette: 'vanilla' })).toBe(plain);
      expect('palette' in parseShareUrl(plain).settings).toBe(false);
    }
  });

  it('pal=soa is the alternate, with the same round trip', () => {
    const s = { ...sym('IronSoul'), palette: 'symphonyAlt' as const };
    const q = encodeShareQuery(s);
    expect(q).toMatch(new RegExp(`&order=qf&pal=soa&dv=${DS_LINK_VERSION}$`));
    const back = parseShareUrl('https://example.test/?' + q);
    expect(back.warnings).toEqual([]);
    expect(back.settings.palette).toBe('symphonyAlt');
    expect(encodeShareQuery(back.settings)).toBe(q);
    // the share codes are distinct, and a link from before the alternate (pal=soc) still means Symphony of the Colors
    expect(new Set(PALETTES.map((m) => m.shareCode)).size).toBe(PALETTES.length);
    expect(parseShareUrl('?' + encodeShareQuery(sym('IronSoul'))).settings.palette).toBe('symphony');
  });

  it('an unknown value warns and falls back to vanilla; pal alone makes our link', () => {
    const s = plainPreset('CopperSoul2026');
    for (const v of ['xyz', '', 'SOC', 'symphony', 'SOA', 'symphonyAlt']) {
      const p = parseShareUrl('?' + encodeShareQuery(s) + `&pal=${v}`);
      expect(p.settings.palette, v).toBeUndefined();
      expect(p.warnings, v).toContain(`Unknown pal=${v}; the vanilla palette is used.`);
    }
    const only = parseShareUrl('?pal=soc');
    expect(only.kind).toBe('combined');
    expect(only.settings.palette).toBe('symphony');
  });

  it("Fuse's real page and the QoL app read a link with pal=soc like the same link without it", async () => {
    const UI = require('../tools/re/fuse-ui-harness.js') as Any;
    const QH = require('../tools/re/qol-headless.js') as Any;
    const s = sym('CopperSoul2026', 4242);
    const withPal = 'http://aosrando.surge.sh/?' + encodeShareQuery(s);
    const ctx = UI.createFuse({ url: withPal });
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
        await new Promise((r) => setTimeout(r, 20)); // the URL-sync effect
        return { st: JSON.stringify(st), errors: env.logs.filter((l: [string, string]) => l[0] === 'error') };
      } finally {
        env.close();
      }
    };
    const plainQuery = encodeShareQuery({ ...s, palette: undefined });
    const a = await read(encodeShareQuery(s));
    const b = await read(plainQuery);
    expect(a).toEqual(b);
    QH.closeEnv?.();
  });
});

describe('presets keep the palette choice and ignore it when matching', () => {
  it('applyCombinedPreset: the Fuse-only presets keep it like Mute BGM, the soul presets set theirs; matching ignores it', () => {
    const base = sym('fuse:Normal');
    const p = applyCombinedPreset('fuse:IronSoul', base);
    expect(p.palette).toBe('symphony');
    expect(matchCombinedPreset(p)?.id).toBe('fuse:IronSoul');
    expect(applyCombinedPreset('IronSoul', base).palette).toBe('symphonyAlt'); // since 2026-11-08
    expect(matchingCombinedPresets(sym('CopperSoul2026')).map((x) => x.id)).toEqual(['CopperSoul2026']);
    expect('palette' in applyCombinedPreset('fuse:IronSoul')).toBe(false);
  });
});

describe('UI state', () => {
  it('starts with the palette of the DiamondSoul preset; a chosen palette survives Fuse-only presets and reaches the settings, the link and back', () => {
    let s = initialState();
    expect(s.palette).toBe('symphonyAlt'); // the default preset sets Symphony of the Colors (Masked Dedede’s version)
    expect(toCombined(s).palette).toBe('symphonyAlt');
    s = run(s, { type: 'applyPreset', id: 'CopperSoul2026' }); // so does every soul preset (2026-11-08)
    expect(s.palette).toBe('symphonyAlt');
    s = run(s, { type: 'applyPreset', id: 'fuse:IronSoul' }); // a Fuse-only preset drops the palette the replaced one set
    expect(s.palette).toBe('vanilla');
    expect('palette' in toCombined(s)).toBe(false); // vanilla settings look exactly as before
    s = run(s, { type: 'setPalette', palette: 'symphony' }, { type: 'applyPreset', id: 'fuse:Normal' });
    expect(s.palette).toBe('symphony');
    expect(toCombined(s).palette).toBe('symphony');
    expect(matchCombinedPreset(toCombined(s), s.presetId)?.id).toBe('fuse:Normal');
    const url = encodeShareUrl(toCombined(s), 'https://example.invalid/');
    const back = initialState(url.slice(url.indexOf('?')));
    expect(back.palette).toBe('symphony');
    expect(back.lock).not.toBeNull();
    expect(back.linkNotices.filter((n) => n.tone === 'warning')).toEqual([]);
  });

  it('a locked page keeps the palette of its link but still takes a palette file', () => {
    const s = initialState('?' + encodeShareQuery(sym('CopperSoul2026', 5)));
    expect(s.lock).not.toBeNull();
    expect(run(s, { type: 'setPalette', palette: 'vanilla' })).toBe(s);
    const file = { name: 'soc.bps', bytes: new Uint8Array(4) };
    expect(run(s, { type: 'setPaletteFile', file }).paletteFile).toBe(file);
    expect(run(s, { type: 'setPaletteFile', file }, { type: 'setPaletteFile', file: null }).paletteFile).toBeNull();
  });

  it('links: ours set it (vanilla when absent), plain Fuse links turn it off, plain QoL links keep it', () => {
    const on = run(initialState(), { type: 'setPalette', palette: 'symphony' });
    const ours = parseShareUrl('?' + encodeShareQuery(plainPreset('CopperSoul2026')));
    expect(run(on, { type: 'applyLink', link: ours, source: 'import' }).palette).toBe('vanilla');
    const fuse = parseShareUrl(`https://aosrando.surge.sh/?seed=1&v=${FUSE_VERSION}&logic=VeryRandom`);
    expect(run(on, { type: 'applyLink', link: fuse, source: 'import' }).palette).toBe('vanilla');
    const qol = parseShareUrl('https://coppersoulqol.surge.sh/?flags=0PwMAAA&m=1&h=1');
    expect(qol.kind).toBe('qol');
    expect(run(on, { type: 'applyLink', link: qol, source: 'import' }).palette).toBe('symphony');
    // compatibility fixes load complete settings, the palette included
    expect(run(on, { type: 'loadSettings', settings: plainPreset('IronSoul') }).palette).toBe('vanilla');
    expect(run(initialState(), { type: 'loadSettings', settings: sym('IronSoul') }).palette).toBe('symphony');
  });

  it('a plain Fuse link that turns the palette mod off says so (and says nothing about it when it was off)', () => {
    const fuse = parseShareUrl(`https://aosrando.surge.sh/?seed=7&v=${FUSE_VERSION}&logic=AreaTechTiers2&palette=Mode1.5`);
    const plainText = linkNoticesFor(fuse, 'import')[0]!.text;
    // unchanged wording without a palette mod
    expect(plainText).toBe(
      'Plain Fuse randomizer link: the seed and randomizer options were loaded and the QoL patch was switched off, so the ROM matches what Fuse alone makes. Your QoL choices are kept if you switch it back on.',
    );
    expect(linkNoticesFor(fuse, 'import', { palette: 'vanilla' })[0]!.text).toBe(plainText);
    const withMod = linkNoticesFor(fuse, 'import', { palette: 'symphony' })[0]!.text;
    expect(withMod).toBe(
      'Plain Fuse randomizer link: the seed and randomizer options were loaded and the QoL patch and the Symphony of the Colors palette mod were switched off (the palette is Vanilla now), so the ROM matches what Fuse alone makes. Your QoL choices are kept if you switch it back on; choose Symphony of the Colors in the Palette section again to recolor the ROM.',
    );
    // the reducer passes what the page had before the link (shown for a link the page was opened with)
    const on = run(initialState(), { type: 'applyPreset', id: 'CopperSoul2026' }, { type: 'setPalette', palette: 'symphony' });
    const after = run(on, { type: 'applyLink', link: fuse, source: 'page' });
    expect(after.palette).toBe('vanilla');
    expect(after.linkNotices[0]!.text).toBe(withMod);
    // on the default page (the DiamondSoul preset) it also says that the DiamondSoul mods went off
    const fromDefault = initialState(fuse.kind === 'fuse' ? `?seed=7&v=${FUSE_VERSION}&logic=AreaTechTiers2&palette=Mode1.5` : '');
    expect(fromDefault.diamond).toBeNull();
    expect(fromDefault.palette).toBe('vanilla');
    expect(fromDefault.linkNotices[0]!.text).toBe(
      'Plain Fuse randomizer link: the seed and randomizer options were loaded and the QoL patch, the DiamondSoul mods and the Symphony of the Colors palette mod were switched off (the palette is Vanilla now), so the ROM matches what Fuse alone makes. Your QoL choices are kept if you switch it back on; choose Symphony of the Colors in the Palette section again to recolor the ROM.',
    );
    // a QoL link keeps the palette, so it says nothing about it
    const qol = parseShareUrl('https://coppersoulqol.surge.sh/?flags=0PwMAAA&m=1&h=1');
    expect(linkNoticesFor(qol, 'import', { palette: 'symphony' }).map((x) => x.text).join(' ')).not.toMatch(/palette/i);
  });
});

describe('compatibility checks', () => {
  const ids = (s: CombinedSettings) => analyzeCompatibility(s).map((w) => w.id);

  it('the presets with the palette have no notes; relink objects are blocked with working fixes', () => {
    for (const id of ['CopperSoul2026', 'CopperSoul2024', 'IronSoul']) expect(ids(sym(id))).toEqual([]);
    const relink = { ...sym('fuse:Normal'), patches: { mode: 'relink' as const, objects: [{ name: 'a.o', bytes: new Uint8Array(1) }] } };
    const w = analyzeCompatibility(relink).find((x) => x.id === 'palette-relink')!;
    expect(w.severity).toBe('error');
    expect(w.message).toMatch(/Symphony of the Colors/);
    for (const f of w.fixes) expect(ids(f.settings)).not.toContain('palette-relink');
    expect(w.fixes[0]!.settings.palette).toBe('vanilla');
    // with QoL on, both errors are listed
    const both = { ...sym('CopperSoul2026'), patches: relink.patches };
    expect(ids(both)).toEqual(expect.arrayContaining(['qol-relink', 'palette-relink']));
  });

  it("notes Fuse's palette shuffle (with a fix) and the QoL graphics that take precedence", () => {
    const shuffle = sym('fuse:SGLive2022');
    const n = analyzeCompatibility(shuffle).find((x) => x.id === 'palette-fuse-shuffle')!;
    expect(n.severity).toBe('info');
    expect(n.message).toMatch(/Mode1\.5/);
    expect(n.fixes[0]!.settings.fuse.options.palette).toBe('Vanilla');
    expect(n.fixes[0]!.settings.palette).toBe('symphony');
    expect(ids(n.fixes[0]!.settings)).not.toContain('palette-fuse-shuffle');
    expect(ids({ ...shuffle, palette: undefined })).not.toContain('palette-fuse-shuffle');

    const sh = sym('CopperSoul2026');
    sh.qol = { ...sh.qol!, character: 'shanoa', enableDoppelganger: true };
    const g = analyzeCompatibility(sh).find((x) => x.id === 'palette-qol-graphics')!;
    expect(g.severity).toBe('info');
    expect(g.message).toContain('"Play as: Shanoa" and "Doppelganger soul sets"');
    expect(ids({ ...sh, palette: 'vanilla' })).not.toContain('palette-qol-graphics');
    // fixes of other checks keep the palette
    const ws = sym('IronSoul');
    ws.fuse.options.weaponstat = 'Random';
    ws.order = 'fuse-then-qol';
    const fix = analyzeCompatibility(ws).find((x) => x.id === 'weaponstat-equipment-bans')!.fixes[0]!.settings;
    expect(fix.palette).toBe('symphony');
  });

  it('notes that IPS patches take precedence over the palette mod (in every order, with or without QoL)', () => {
    const ipsFile = { name: 'recolor.ips', bytes: Uint8Array.from([...Buffer.from('PATCH'), 0, 0, 0x10, 0, 1, 7, ...Buffer.from('EOF')]) };
    for (const id of ['fuse:Normal', 'CopperSoul2026']) {
      for (const where of ['before', 'after'] as const) {
        const s = { ...sym(id), patches: { mode: 'ips' as const, before: where === 'before' ? [ipsFile] : [], after: where === 'after' ? [ipsFile] : [] } };
        const n = analyzeCompatibility(s).find((x) => x.id === 'palette-ips')!;
        expect(n, `${id} ${where}`).toBeTruthy();
        expect(n.severity).toBe('info');
        expect(n.message).toMatch(/every byte an IPS patch writes keeps the patch's value/);
        expect(ids({ ...s, palette: undefined })).not.toContain('palette-ips');
      }
    }
    expect(ids({ ...sym('fuse:Normal'), patches: { mode: 'ips', before: [], after: [] } })).not.toContain('palette-ips');
  });
});
