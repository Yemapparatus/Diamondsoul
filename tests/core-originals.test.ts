// Core share links, presets and codecs against the ORIGINAL bundles running in jsdom:
// - Fuse's real React UI (tools/re/fuse-ui-harness.js): the share link it shows for every preset, and how it
//   re-emits crafted / legacy / our own links after parsing them;
// - the QoL app (tools/re/qol-headless.js): its byte codec, CRC32, preset block, URL parser and URL encoder.
// No ROM needed (synthetic ROM for Fuse's page, which only warns about the checksum).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { QolSettings } from '../src/engines/types';
import {
  FUSE_PRESETS,
  FUSE_OPTIONS,
  FUSE_VERSION,
  QOL_OPTIONS,
  QOL_PRESETS,
  QOL_ENUMS,
  QOL_FLAG_ORDER,
  COMBINED_PRESETS,
  applyCombinedPreset,
  encodeFuseShareUrl,
  encodeShareQuery,
  parseShareUrl,
  shareSearchOf,
  encodeQolQuery,
  parseQolQuery,
  encodeQolBytes,
  decodeQolBytes,
  crc32,
  analyzeCompatibility,
} from '../src/core';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const UI = require('../tools/re/fuse-ui-harness.js') as Any;
const QH = require('../tools/re/qol-headless.js') as Any;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T, what: string, ms = 15000): Promise<NonNullable<T>> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() - t0 > ms) throw new Error('timeout: ' + what);
    await sleep(5);
  }
}

function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------------------
describe("Fuse's real UI", () => {
  it('shows exactly our share link for every preset (seeds 0 and -12345)', async () => {
    const ctx = UI.createFuse();
    try {
      await UI.loadRom(ctx);
      for (const seed of [0, -12345]) {
        await UI.setSeed(ctx, seed);
        for (const p of FUSE_PRESETS) {
          await UI.choosePreset(ctx, p.name);
          expect(UI.readShareLink(ctx)).toBe(encodeFuseShareUrl('http://aosrando.surge.sh/', { seed, options: p.options }));
        }
      }
    } finally {
      ctx.dom.window.close();
    }
  });

  const ours = applyCombinedPreset('CopperSoul2026');
  ours.fuse.seed = 99;
  const EDGE_URLS = [
    // tools/re/fuse-ui-harness.js EDGE_URLS (fusecv 2024 link, legacy keys, quirks)
    'http://aosrando.surge.sh/?logic=AreaTechTiers2&nodupes=false&panther=Vanilla&backdash=true&area=AreaRandom&boss=Dead-endShuffle&enemy=RandomPM20&enemystat=Random&itempool=Standard&weight=0&grahm=BookSouls&kicker=false&startshop=Vanilla&shopprice=Vanilla&shopSouls=Vanilla&soulPrice=15k&startweap=RandLowMid&startarm=RandLow&startacc=None&levelexp=Lvl1&telestart=false&mapassist=false&majctr=true&doublechaos=false&bigtoss=false&reqallsouls=false&soulGuaren=false&noww=false&obfPickups=false&palette=Vanilla',
    'http://aosrando.surge.sh/?seed=123&v=20260531&logic=VeryRandom&itempool=NoSouls',
    'http://aosrando.surge.sh/?seed=-77&v=20250101',
    'http://aosrando.surge.sh/?seed=abc&panther=vanilla&bigtoss=true&logic=VeryRandom&logic=ForwardFeed&doublechaos=true&weight=2.50&foo=bar&music&hidePickups=TRUE&dropOnce=1',
    'http://aosrando.surge.sh/?seed=99999999999&area=Random&chaos=Spiral',
    'http://aosrando.surge.sh/?seed=%2B5&palette=Mode1%2E5',
    'http://aosrando.surge.sh/beta/?seed=+7&v=20260531&music=RandomHV',
    // a link of the Fuse this site runs, with consumstat (new in 20260913) given twice, the last one in the wrong case
    `http://aosrando.surge.sh/beta/?seed=8&v=${FUSE_VERSION}&weaponstat=Random&consumstat=Random&consumstat=random`,
    // more quirks, and our own combined link (Fuse must read its Fuse part unchanged)
    'http://aosrando.surge.sh/?seed=5 6&weight=1.0&logic=Bogus',
    'http://aosrando.surge.sh/?seed=&kicker=tRuE',
    'http://aosrando.surge.sh/?' + encodeShareQuery(ours),
  ];

  it.each(EDGE_URLS)('parses %s like the page (lock, version warning, re-emitted link)', async (url) => {
    const parsed = parseShareUrl(url).fuse;
    const ctx = UI.createFuse({ url });
    try {
      await UI.loadRom(ctx);
      const base = ctx.w.location.href;
      expect(UI.readShareLink(ctx)).toBe(encodeFuseShareUrl(base, { seed: parsed.seed, options: parsed.options }));
      expect(UI.readSeed(ctx).disabled).toBe(parsed.locked);
      expect(ctx.doc.body.textContent.includes('Share Link Version Mismatch')).toBe(parsed.versionMismatch);
      expect(shareSearchOf(url)).toBe(ctx.w.location.search);
    } finally {
      ctx.dom.window.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
describe('the QoL app', () => {
  let Q: Any;
  beforeAll(() => {
    Q = QH.getInternals();
  });
  afterAll(() => QH.closeEnv());

  it('byte codec equals Cl / H on random data and on malformed strings', () => {
    const r = rng(2024);
    for (let i = 0; i < 500; i++) {
      const n = Math.floor(r() * 40);
      const b = Uint8Array.from({ length: n }, () => (r() < 0.5 ? 0 : r() < 0.5 ? 255 : Math.floor(r() * 256)));
      const e = encodeQolBytes(b);
      expect(e).toBe(Q.Cl(b));
      expect(Array.from(decodeQolBytes(e) as Uint8Array)).toEqual(Array.from(Q.H(e)));
    }
    expect(encodeQolBytes(new Uint8Array(200))).toBe(Q.Cl(new Uint8Array(200)));
    const alphabet = '01xA_-+/= z9';
    for (let i = 0; i < 2000; i++) {
      const s = Array.from({ length: 1 + Math.floor(r() * 12) }, () => alphabet[Math.floor(r() * alphabet.length)]).join('');
      let theirs: unknown;
      let ours: unknown;
      try {
        const v = Q.H(s);
        theirs = typeof v === 'string' ? v : Array.from(v as Uint8Array);
      } catch {
        theirs = 'THROW';
      }
      try {
        const v = decodeQolBytes(s);
        ours = typeof v === 'string' ? v : Array.from(v);
      } catch {
        ours = 'THROW';
      }
      expect(ours, s).toEqual(theirs);
    }
  });

  it('CRC32 equals the page CRC32 (Jn)', () => {
    const r = rng(5);
    for (const n of [0, 1, 7, 4096, 100003]) {
      const b = Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
      expect(crc32(b)).toBe(Q.Jn(b) >>> 0);
    }
  });

  /** The app's state in our QolSettings shape, read with the app's own classes. */
  function fromApp(st: Any): QolSettings {
    const bits = (field: Any, type: number, kind: keyof typeof QOL_ENUMS) =>
      QOL_ENUMS[kind].map((e) => e.id).filter((id) => field.getBit(type, id) > 0).sort((a, b) => a - b);
    const s: Any = {
      muteBGM: !!st.muteBGM,
      character: st.character === 1 ? 'shanoa' : 'soma',
      startingStats: { hp: st.startingStats.hp, mp: st.startingStats.mp, str: st.startingStats.strength, con: st.startingStats.constitution, int: st.startingStats.intelligence, lck: st.startingStats.luck },
      minaHeal: st.minaHeal | 0,
      hammerShop: st.hammerShop | 0,
      equipmentBans: { weapons: bits(st.equipmentBans, Q.AA.TYPE_WEAPON, 'weapons'), armor: bits(st.equipmentBans, Q.AA.TYPE_ARMACC, 'armor') },
      soulBans: { red: bits(st.soulBans, Q.x1.TYPE_RED, 'red'), blue: bits(st.soulBans, Q.x1.TYPE_BLUE, 'blue'), yellow: bits(st.soulBans, Q.x1.TYPE_YELLOW, 'yellow') },
    };
    for (const k of QOL_FLAG_ORDER) s[k] = !!st[k];
    return s as QolSettings;
  }

  it('presets equal the original preset block (and its share URL)', () => {
    const env = QH.getEnv();
    for (const p of QOL_PRESETS) {
      const st = QH.buildSettings(env, new Uint8Array(16), { preset: p.id });
      expect(fromApp(st)).toEqual(p.settings);
      expect(encodeQolQuery(p.settings)).toBe(QH.encodeQuery(st));
    }
  });

  // [query, true when the app's re-encoded URL must equal ours]. The app keeps short ban bitfields as given
  // ("ebans=0AQ" = 1 byte), we always write the full 13/15 bytes; the ROM is the same.
  const QUERIES: [string, boolean][] = [
    ['', true],
    ['flags=0PwMAAA&sbans=0AAAAAAIAQIAAHwAJAAAA&m=1&h=1', true],
    ['flags=0PwMAAA&ebans=13A1C1B154A1I7A&sbans=0AAAAgAMAQIAAHwAJAAAA&m=2&h=2', true],
    ['flags=11A1Q4A', true],
    ['flags=0_z8AAA&st=05wMBADIAAAAPJzB1', true],
    ['st=0GAEyAAoAAAALAAkA&ch=1', true],
    ['ch=1', true],
    ['m=3&h=-1&ch=7', true],
    ['flags=garbage', true],
    ['flags=x1', true],
    ['flags=x12345', true],
    ['flags=0PwMAAAA', true],
    ['flags=0P+wMAAA', true],
    ['flags=0P%2BwMAAA', true],
    ['st=0AQ', true],
    ['st=x123', true],
    ['st=1', true],
    ['st=0AAAAAAAAAAAAAAAA', true],
    ['ebans=xyz&sbans=0', true],
    ['ebans=0AQ', false],
    ['sbans=1_A&ebans=1_B', true],
    ['m=2x&h=0x1&ch=1.9', true],
    ['m=1&m=2&h=2&h=1', true],
    ['m=-0&ch=-0', true],
    ['ebans=11A1g4A&sbans=11B7A1g5A1U4A1Q&flags=11A1g4A', false], // ebans here is only 4 bytes long
    ['flags=11A1g4A&ebans=15A1g4A1Q5A1g1A&sbans=11B7A1g5A1U4A1Q', true],
    ['seed=5&v=20260531&logic=VeryRandom&q=1&order=qf&dv=1&flags=11I5A', true],
  ];

  it.each(QUERIES)('parses ?%s like the app and re-encodes like it', async (query, sameUrl) => {
    const env = QH.createEnv({ search: query });
    try {
      const st = await until(() => QH.readAppState(env), 'app state');
      await sleep(20); // the URL-sync effect
      const ours = parseQolQuery(shareSearchOf('https://coppersoulqol.surge.sh/?' + query));
      expect(ours.settings).toEqual(fromApp(st));
      const appQuery = env.window.location.search.replace(/^\?/, '');
      if (sameUrl) expect(encodeQolQuery(ours.settings)).toBe(appQuery);
      else expect(encodeQolQuery(ours.settings)).not.toBe(appQuery);
      const appErrors = env.logs.filter((l: [string, string]) => l[0] === 'error').map((l: [string, string]) => l[1]);
      expect(ours.errors).toEqual(appErrors);
    } finally {
      env.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Our help texts must be our own wording: no 7-word run may appear verbatim in the originals' texts.
const FUSE_TEXTS = ['logic-help.txt', 'faq.txt', 'changelog.txt'].map((f) => path.join(ROOT, 'research/fuse-data', f));
const QOL_BUNDLE = path.join(ROOT, 'research/qol/assets/index-BvE3OyEr.js');
const HAVE_SOURCES = [...FUSE_TEXTS, QOL_BUNDLE].every((f) => fs.existsSync(f));

describe.skipIf(!HAVE_SOURCES)('help texts are paraphrases', () => {
  it('share no 7-word run with Fuse\'s help/FAQ/changelog or the QoL page', () => {
    const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9']+/g, ' ').trim().split(' ').filter(Boolean);
    const source = ' ' + [...FUSE_TEXTS, QOL_BUNDLE].map((f) => words(fs.readFileSync(f, 'utf8')).join(' ')).join(' | ') + ' ';
    const ours = [
      ...FUSE_OPTIONS.map((o) => o.help),
      ...QOL_OPTIONS.map((o) => o.help),
      ...QOL_PRESETS.map((p) => p.description),
      ...COMBINED_PRESETS.map((p) => p.description),
      ...analyzeCompatibility({ ...applyCombinedPreset('IronSoul'), order: 'qol-then-fuse' }).map((c) => c.message),
    ];
    const hits: string[] = [];
    for (const text of ours) {
      const w = words(text);
      for (let i = 0; i + 7 <= w.length; i++) {
        const run = w.slice(i, i + 7).join(' ');
        if (source.includes(' ' + run + ' ')) hits.push(run);
      }
    }
    expect(hits).toEqual([]);
  });
});
