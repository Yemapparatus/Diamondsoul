// Throwaway verifier (code-verifier): unusual share links, our parseShareUrl vs the ORIGINAL Fuse page and QoL app.
// usage: npx vite-node tools/verify/code-verifier/share-fuzz.ts -- <nFuse> <nQol>
import { createRequire } from 'node:module';
import type { QolSettings } from '../../../src/engines/types';
import { QOL_ENUMS, QOL_FLAG_ORDER, encodeFuseShareUrl, parseShareUrl, shareSearchOf, applyCombinedPreset, encodeShareQuery } from '../../../src/core';

const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const UI = require('../../re/fuse-ui-harness.js') as Any;
const QH = require('../../re/qol-headless.js') as Any;
const args = process.argv.slice(2).filter((a) => a !== '--');
const NF = Number(args[0] ?? 40);
const NQ = Number(args[1] ?? 200);

let x = 0x1234567;
const rnd = () => {
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  return (x >>> 0) / 4294967296;
};
const ri = (n: number) => Math.floor(rnd() * n);
const pick = <T,>(a: readonly T[]): T => a[ri(a.length)]!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T, ms = 15000): Promise<NonNullable<T>> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await sleep(5);
  }
}

const base = applyCombinedPreset('IronSoul');
base.fuse.seed = 4242;
const ourQuery = encodeShareQuery(base);
const pieces = ourQuery.split('&');

const mutateValue = (v: string): string => {
  switch (ri(10)) {
    case 0: return v.replace(/./, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    case 1: return v + '+';
    case 2: return '+' + v;
    case 3: return '';
    case 4: return v.toUpperCase();
    case 5: return v + ' ';
    case 6: return v + '%20';
    case 7: return v.replace(/[A-Z]/g, (c) => '%' + c.charCodeAt(0).toString(16));
    case 8: return v + '#frag';
    default: return encodeURIComponent(v) === v ? v + '%' : encodeURIComponent(v);
  }
};
const EXTRA = ['doublechaos=true', 'bigtoss=true', 'area=Random', 'foo=bar', 'music', '=x', '&', 'seed=', 'seed=+12', 'seed=%2D5', 'v=', 'SEED=7',
  'flags=', 'flags=0PwMAAA', 'st=%300', 'ch=1', 'ch=+1', 'm=%31', 'h=1+', 'q=1', 'q=yes', 'order=qf', 'order=QF', 'mute=1', 'dv=2', 'xp=ips', 'ds=1',
  'logic=VeryRandom', 'panther=Vanilla%20', 'weight=2.5', 'weight=2%2E5', 'hidePickups=True', 'dropOnce=t', 'sbans=1_A', 'ebans=+AQ', 'flags=0P+wMAAA'];

function makeQuery(): string {
  const p = pieces.map((s) => {
    const i = s.indexOf('=');
    if (i < 0 || rnd() > 0.25) return s;
    return s.slice(0, i) + '=' + mutateValue(s.slice(i + 1));
  });
  const n = ri(4);
  for (let k = 0; k < n; k++) p.splice(ri(p.length + 1), 0, pick(EXTRA));
  if (rnd() < 0.2) p.push(pick(pieces)); // duplicate
  if (rnd() < 0.15) p.splice(ri(p.length), 1);
  return p.join('&');
}

function fromApp(Q: Any, st: Any): QolSettings {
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

const canon = (o: Any): string => JSON.stringify(o, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
async function main() {
  const fails: string[] = [];
  // ---- QoL app
  const Q = QH.getInternals();
  for (let i = 0; i < NQ; i++) {
    const query = makeQuery();
    const url = 'https://coppersoulqol.surge.sh/?' + query;
    const env = QH.createEnv({ search: shareSearchOf(url) });
    try {
      const st = await until(() => QH.readAppState(env));
      const parsed = parseShareUrl(url).qol;
      const theirs = fromApp(Q, st);
      const appErrors = env.logs.filter((l: [string, string]) => l[0] === 'error').map((l: [string, string]) => l[1]);
      const a = canon({ ...parsed.settings, muteBGM: false });
      const b = canon(theirs);
      if (a !== b) fails.push(`QOL settings differ for ?${query}\n ours  ${a}\n theirs ${b}`);
      if (JSON.stringify(parsed.errors) !== JSON.stringify(appErrors)) fails.push(`QOL errors differ for ?${query}: ours ${JSON.stringify(parsed.errors)} theirs ${JSON.stringify(appErrors)}`);
    } catch (e) {
      fails.push(`QOL harness error for ?${query}: ${(e as Error).message}`);
    } finally {
      env.close();
    }
  }
  console.log(`QoL: ${NQ} queries, ${fails.length} failures so far`);
  // ---- Fuse page
  for (let i = 0; i < NF; i++) {
    const query = makeQuery();
    const url = 'http://aosrando.surge.sh/?' + query;
    const parsed = parseShareUrl(url).fuse;
    const ctx = UI.createFuse({ url });
    try {
      await UI.loadRom(ctx);
      const pageLink = UI.readShareLink(ctx);
      const ours = encodeFuseShareUrl(ctx.w.location.href, { seed: parsed.seed, options: parsed.options });
      if (pageLink !== ours) fails.push(`FUSE link differs for ${url}\n ours  ${ours}\n page  ${pageLink}`);
      if (UI.readSeed(ctx).disabled !== parsed.locked) fails.push(`FUSE lock differs for ${url}`);
      if (ctx.doc.body.textContent.includes('Share Link Version Mismatch') !== parsed.versionMismatch) fails.push(`FUSE version warning differs for ${url}`);
      if (shareSearchOf(url) !== ctx.w.location.search) fails.push(`search differs for ${url}: ${shareSearchOf(url)} vs ${ctx.w.location.search}`);
    } catch (e) {
      fails.push(`FUSE harness error for ${url}: ${(e as Error).message}`);
    } finally {
      ctx.dom.window.close();
    }
  }
  QH.closeEnv?.();
  console.log(`Fuse: ${NF} links. Total failures: ${fails.length}`);
  for (const f of fails.slice(0, 30)) console.log(f);
  process.exit(0);
}
void main();
