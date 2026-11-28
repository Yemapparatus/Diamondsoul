// The DiamondSoul card (src/app/components/DiamondCard.tsx) and its reducer actions: server render with every mod
// on (each row has its switch, parameters, test-status badge, credit and boss-gym route; every control is
// labelled; our own wording), the master switch and presets, link round trip from the page, and a locked page.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { App } from '../src/app/App';
import { DiamondCard } from '../src/app/components/DiamondCard';
import { DIAMOND_TEST_UI, appReducer, initialState, toCombined, type Action, type AppState } from '../src/app/state';
import { DS_MODS, activeDiamondMods, applyCombinedPreset, dsModStatus, encodeShareQuery, isDiamondRuleset, normalizeDiamondSettings, parseShareUrl } from '../src/core';

const ROOT = path.resolve(__dirname, '..');
const run = (s: AppState, ...actions: Action[]) => actions.reduce(appReducer, s);
const card = (s: AppState) => renderToString(createElement(DiamondCard, { diamond: s.diamond, locked: s.lock !== null, dispatch: () => {} }));
const textOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** Every mod on (dev build: with the experimental preset and the gym). */
function everythingOn(): AppState {
  let s = run(initialState('', false), { type: 'applyDiamondPreset', id: 'test-all' }, { type: 'setDiamondMod', id: 'gym', enabled: true });
  for (const m of DS_MODS) s = run(s, { type: 'setDiamondMod', id: m.id, enabled: true });
  return s;
}

describe('DiamondSoul card', () => {
  it('vitest runs as a dev build (test-only options visible)', () => {
    expect(DIAMOND_TEST_UI).toBe(true);
  });

  it('starts with the DiamondSoul ruleset (the default preset); another preset switches the untouched ruleset off', () => {
    const html = renderToString(createElement(App, { initialSearch: '', storedMute: false }));
    expect(html).toContain('id="diamond-h"');
    expect(html).toMatch(/<input id="ds-master" type="checkbox" role="switch" data-ds="master"[^>]*checked[^>]*>/);
    expect(html).toContain('data-ds-mod=');
    expect(isDiamondRuleset(toCombined(initialState('', false)).diamond)).toBe(true);
    // picking CopperSoul 2026 gives plain CopperSoul 2026: the ruleset's layer goes with it, and CopperSoul 2026 sets
    // the same palette (every soul preset since 2026-11-08)
    const cs = run(initialState('', false), { type: 'applyPreset', id: 'CopperSoul2026' });
    expect(cs.diamond).toBeNull();
    expect(cs.palette).toBe('symphonyAlt');
    const off = renderToString(createElement(App, { initialSearch: '?' + encodeShareQuery(toCombined(cs)), storedMute: false }));
    expect(off).toMatch(/<input id="ds-master" type="checkbox" role="switch" data-ds="master"(?![^>]*checked)[^>]*>/);
    expect(off).not.toContain('data-ds-mod=');
  });

  it('with every mod on: each row has its switch, parameters, status badge, credit and gym route; every control is labelled', () => {
    const s = everythingOn();
    // every mod but the retired ones, which have no row and are never on: Double Balore (second round) since
    // 2026-10-20; Windy / bouncy arenas, Boss swarms, Death phase 2 double / +25 % speed, the Legion and Balore
    // challenges and Graham always faster since 2026-10-22. One exclusion (since 2026-11-07): Headhunter: all forms at
    // once keeps Double Headhunter off, whose row stays with its note
    const retired = DS_MODS.filter((m) => m.retired !== undefined).map((m) => m.id);
    expect(retired).toEqual(['roomEffects', 'swarms', 'deathPhase2Double', 'deathPhase2Speed', 'legion', 'balore', 'doubleBalore', 'grahamSpeed']);
    expect(activeDiamondMods(s.diamond)).toEqual(DS_MODS.map((m) => m.id).filter((id) => !retired.includes(id) && id !== 'doubleHeadhunter'));
    const html = card(s);
    expect([...html.matchAll(/data-ds-excluded="([^"]+)"/g)].map((m) => m[1])).toEqual(['doubleHeadhunter']);
    for (const id of retired) expect(html, id).not.toContain(`data-ds-mod="${id}"`);
    // the "Arena effects for the other bosses" group is empty now, so its heading is gone
    expect(html).not.toContain('Arena effects for the other bosses');
    for (const m of DS_MODS) {
      if (retired.includes(m.id)) continue;
      expect(html, m.id).toContain(`data-ds-mod="${m.id}"`);
      expect(html).toContain(`data-ds="${m.id}.enabled"`);
      expect(html).toContain(`data-ds-gym="${m.id}"`);
      if (m.credits.length) expect(html).toContain(`data-ds-credit="${m.id}"`);
      // a retired parameter (Double Balore's placement and mirror) is never shown; an excluded mod is off, so its
      // parameters are not shown either
      if (m.id !== 'doubleHeadhunter') for (const p of m.params) if (!p.retired) expect(html, `${m.id}.${p.id}`).toContain(`data-ds="${m.id}.${p.id}`);
      for (const p of m.params) if (p.retired) expect(html, `${m.id}.${p.id}`).not.toContain(`data-ds="${m.id}.${p.id}"`);
      const st = dsModStatus(m.id);
      expect(html).toContain(`data-ds-status="${st.status}"`);
      if (!st.implemented) expect(html).toContain('data-ds-status="not-implemented"');
    }
    const text = textOf(html.replace(/<!-- -->/g, '')).replace(/\s+/g, ' ');
    expect(text).toContain('Credit: Xanthus (windy and bouncy room modifiers from Aria of Sorrow Reprise (our port))');
    expect(text).toContain('Boss gym: Great Armor (early loadout).');
    expect(text).toContain('Practice build: the ROM gets the boss gym');
    // (the Balore challenge's locked "double" switch went with its retired row)
    expect(html).not.toContain('id="ds-balore-double"');
    // every <select>/<input> with an id has a label
    const ids = [...html.matchAll(/<(?:select|input)\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(60);
    for (const id of ids) expect(html.includes(`for="${id}"`), id).toBe(true);
    // a scaled number shows in its unit
    expect(html).toMatch(/id="ds-chaosDvd-speed"[^>]*value="0.50"/);
  });

  const SOURCES = [
    ...['logic-help.txt', 'faq.txt', 'changelog.txt', 'credits.txt'].map((f) => path.join(ROOT, 'research/fuse-data', f)),
    path.join(ROOT, 'research/qol/assets/index-BvE3OyEr.js'),
  ];
  it.skipIf(!SOURCES.every((f) => fs.existsSync(f)))('uses our own wording: no 7-word run of the card appears in either original', () => {
    const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9']+/g, ' ').trim().split(' ').filter(Boolean);
    const source = ' ' + SOURCES.map((f) => words(fs.readFileSync(f, 'utf8')).join(' ')).join(' | ') + ' ';
    const w = words(textOf(card(everythingOn())));
    const hits = new Set<string>();
    for (let i = 0; i + 7 <= w.length; i++) {
      const r = w.slice(i, i + 7).join(' ');
      if (source.includes(' ' + r + ' ')) hits.add(r);
    }
    expect([...hits]).toEqual([]);
  });

  it('reducer: master switch, preset, mod switch, parameters and reset; the share link carries ds / dso / dsdbg', () => {
    let s = run(initialState('', false), { type: 'applyPreset', id: 'CopperSoul2026' }); // the layer off
    s = run(s, { type: 'setDiamondEnabled', enabled: true });
    expect(s.diamond).toEqual({ enabled: true });
    expect(encodeShareQuery(toCombined(s))).toContain('ds=1');
    s = run(s, { type: 'setDiamondMod', id: 'deathSickles', enabled: true }, { type: 'setDiamondParam', id: 'deathSickles', param: 'level', value: 'hardest' });
    expect(normalizeDiamondSettings(s.diamond).mods.deathSickles).toEqual({ enabled: true, params: { level: 'hardest' } });
    s = run(s, { type: 'setDiamondMod', id: 'creakingSkull', enabled: true }, { type: 'setDiamondParam', id: 'creakingSkull', param: 'roomEffect', value: 'windy' }, { type: 'setDiamondRestamp', on: false });
    const n = normalizeDiamondSettings(s.diamond);
    expect(n.mods.creakingSkull.params.roomEffect).toBe('windy');
    expect(n.restampMarkers).toBe(false);
    const q = encodeShareQuery(toCombined(s));
    expect(q).toMatch(/&ds=1&dso=/);
    // opening that link restores the same DiamondSoul settings
    const back = initialState('?' + q, false);
    expect(normalizeDiamondSettings(back.diamond)).toEqual(n);
    // gym -> dsdbg, read by the dev page
    s = run(s, { type: 'setDiamondMod', id: 'gym', enabled: true });
    const q2 = encodeShareQuery(toCombined(s));
    expect(q2).toContain('dsdbg=');
    expect(normalizeDiamondSettings(initialState('?' + q2, false).diamond).mods.gym.enabled).toBe(true);
    // a production parse takes the gym too (practice, since 2026-10-23)
    expect(normalizeDiamondSettings(parseShareUrl(q2).settings.diamond).mods.gym.enabled).toBe(true);
    // Reset puts the parameters back and leaves the switch as it is (UI-6)
    s = run(s, { type: 'resetDiamondMod', id: 'deathSickles' });
    expect(normalizeDiamondSettings(s.diamond).mods.deathSickles).toEqual({ enabled: true, params: { level: 'hard' } });
    s = run(s, { type: 'applyDiamondPreset', id: 'off' });
    expect(s.diamond!.enabled).toBe(false);
    expect(normalizeDiamondSettings(s.diamond).mods.gym.enabled).toBe(true); // presets keep the gym choice
    // combined presets keep DiamondSoul settings that are not the untouched ruleset (like the palette)
    s = run(s, { type: 'applyDiamondPreset', id: 'test' }, { type: 'applyPreset', id: 'IronSoul' });
    expect(activeDiamondMods(s.diamond)).toContain('chaosDvd');
  });

  it('a page locked by a link shows the DiamondSoul settings and ignores edits', () => {
    const c = applyCombinedPreset('CopperSoul2026');
    c.fuse.seed = 99;
    let s = run(initialState('', false), { type: 'applyDiamondPreset', id: 'test' });
    c.diamond = s.diamond;
    s = initialState('?' + encodeShareQuery(c), false);
    expect(s.lock).not.toBeNull();
    expect(activeDiamondMods(s.diamond)).toContain('weaponPerKill');
    const after = run(s, { type: 'setDiamondMod', id: 'weaponPerKill', enabled: false }, { type: 'setDiamondEnabled', enabled: false });
    expect(after.diamond).toBe(s.diamond);
    const html = renderToString(createElement(App, { initialSearch: '?' + encodeShareQuery(c), storedMute: false }));
    const master = /<input id="ds-master"[^>]*>/.exec(html)![0];
    expect(master).toContain('checked');
    expect(master).toContain('disabled');
    expect(html).toContain('data-ds-mod="weaponPerKill"');
  });
});
