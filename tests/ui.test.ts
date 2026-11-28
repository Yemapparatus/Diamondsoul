// Web UI: server-side render of the whole app (every Fuse option, QoL control and preset must be on the page),
// the reducer that holds the UI state, and the pure input helpers. No DOM or ROM needed.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { App, SiteHeader } from '../src/app/App';
import { CreditsStrip } from '../src/app/components/CreditsStrip';
import { Footer } from '../src/app/components/Footer';
import {
  appReducer,
  initialState,
  linkNoticesFor,
  patchesOf,
  toCombined,
  type Action,
  type AppState,
} from '../src/app/state';
import {
  commitStatText,
  describeError,
  enumIdHex,
  filterEnumEntries,
  formatSize,
  liveStatValue,
  parseSeedInput,
  rollSeed,
  sortFilesByName,
  spoilerFileName,
} from '../src/app/helpers';
import { FuseEngineError } from '../src/engines/fuse/errors';
import {
  COMBINED_PRESETS,
  DEFAULT_PRESET_ID,
  FUSE_OPTIONS,
  FUSE_VERSION,
  QOL_ENUMS,
  QOL_OPTIONS,
  QOL_PRESETS,
  QOL_STAT_KEYS,
  QOL_STAT_LIMITS,
  SHANOA_STATS,
  SOMA_STATS,
  CombinedPipelineError,
  analyzeCompatibility,
  applyCombinedPreset,
  applyQolPreset,
  clampQolStat,
  encodeFuseQuery,
  encodeQolQuery,
  encodeShareQuery,
  encodeShareUrl,
  matchCombinedPreset,
  normalizeQolSettings,
  parseShareUrl,
} from '../src/core';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(__dirname, '..');
// seed 0: the page opens at a rolled seed unless its link has one (2026-11-08); these renders pin it
const render = (search = '', storedMute = false) => renderToString(createElement(App, { initialSearch: search, storedMute, seed: 0 }));
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const textOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
const run = (s: AppState, ...actions: Action[]) => actions.reduce(appReducer, s);
const file = (name: string, n = 4) => ({ name, bytes: new Uint8Array(n) });

describe('server render of the whole app', () => {
  const html = render();

  it('shows every Fuse option (all five views are in the DOM)', () => {
    for (const o of FUSE_OPTIONS) expect(html, o.key).toContain(`data-fuse="${o.key}"`);
    expect(html).toContain('role="tablist"');
    for (const v of ['Overview', 'Basic', 'Advanced', 'Obscure', 'Patches']) expect(html).toContain(`id="panel-${v}"`);
  });

  it('shows every QoL control, including the page-level ones mapped to our ROM picker and Generate button', () => {
    for (const o of QOL_OPTIONS) expect(html, o.id).toContain(`data-qol="${o.id}"`);
    for (const o of QOL_OPTIONS) expect(html, o.label).toContain(escapeHtml(o.label));
  });

  it('lists every combined preset, with CopperSoul 2026 selected by default', () => {
    for (const p of COMBINED_PRESETS) {
      expect(html, p.id).toContain(`value="${escapeHtml(p.id)}"`);
      expect(html, p.label).toContain(escapeHtml(p.label));
      expect(html, p.id).toContain(escapeHtml(p.description));
    }
    expect(html).toMatch(new RegExp(`<option value="${DEFAULT_PRESET_ID}"[^>]*selected`));
    for (const p of QOL_PRESETS) expect(html).toContain(`value="${p.id}"`);
  });

  it('renders every ban-table entry with its id, and flags the progression souls', () => {
    for (const kind of Object.keys(QOL_ENUMS) as (keyof typeof QOL_ENUMS)[]) {
      expect(html).toContain(`data-ban="${kind}"`);
      for (const e of QOL_ENUMS[kind]) expect(html, `${kind} ${e.name}`).toContain(escapeHtml(e.name));
    }
    expect((html.match(/>progress</g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it('has the ROM loader, order choice, share link and credits', () => {
    expect(html).toContain('Drop your Aria of Sorrow ROM here');
    expect(html).toContain('name="patch-order"');
    expect(html).toContain('id="share-url"');
    expect(html).toContain(escapeHtml('?' + encodeShareQuery(applyCombinedPreset(DEFAULT_PRESET_ID))));
    for (const who of ['fusecv', 'dacoyaqi', 'abyssonym']) expect(html).toContain(who);
    expect(html).toContain('https://aosrando.surge.sh/beta/'); // the site runs Fuse's beta
    expect(html).toContain('https://coppersoulqol.surge.sh/');
    expect(html).toContain('Private build');
  });

  it('labels every form control', () => {
    // Every <select> and non-hidden <input> has an id with a matching <label for>, an aria-label, or a wrapping <label>.
    const ids = [...html.matchAll(/<(?:select|input)\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]!);
    for (const id of ids) {
      const labelled = html.includes(`for="${id}"`) || new RegExp(`id="${id.replace(/[:]/g, '\\$&')}"[^>]*aria-label=`).test(html);
      const wrapped = new RegExp(`<label[^>]*>(?:(?!</label>).)*id="${id.replace(/[:]/g, '\\$&')}"`, 's').test(html);
      expect(labelled || wrapped, id).toBe(true);
    }
  });

  const SOURCES = [
    ...['logic-help.txt', 'faq.txt', 'changelog.txt', 'credits.txt'].map((f) => path.join(ROOT, 'research/fuse-data', f)),
    path.join(ROOT, 'research/qol/assets/index-BvE3OyEr.js'),
  ];
  it.skipIf(!SOURCES.every((f) => fs.existsSync(f)))('uses our own wording: no 7-word run of page text appears in either original', () => {
    const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9']+/g, ' ').trim().split(' ').filter(Boolean);
    const source = ' ' + SOURCES.map((f) => words(fs.readFileSync(f, 'utf8')).join(' ')).join(' | ') + ' ';
    const pages = [html, render('?seed=5&v=1'), render('?flags=0PwMAAA&m=1')].map(textOf);
    const hits = new Set<string>();
    for (const page of pages) {
      const w = words(page);
      for (let i = 0; i + 7 <= w.length; i++) {
        const r = w.slice(i, i + 7).join(' ');
        if (source.includes(' ' + r + ' ')) hits.add(r);
      }
    }
    expect([...hits]).toEqual([]);
  });
});

describe('server render with links', () => {
  it('locks the page for a link with a seed and shows the version notice', () => {
    const s = applyCombinedPreset('IronSoul');
    s.fuse.seed = 4242;
    const html = render(encodeShareUrl(s, 'https://example.invalid/').replace(/^[^?]*/, '').replace(`v=${FUSE_VERSION}`, 'v=20250101'));
    expect(html).toContain('Settings locked by link');
    expect(html).toContain('Unlock to edit');
    expect(html).toMatch(/<input id="seed"[^>]*disabled/);
    expect(html).toContain('value="4242"');
    expect(html).toContain('20250101');
    expect(html).toMatch(/<option value="IronSoul"[^>]*selected/);
  });

  it('a plain Fuse link switches QoL off and says so', () => {
    const html = render('?' + encodeFuseQuery({ seed: 9, options: applyCombinedPreset('fuse:Area').fuse.options }));
    expect(html).toContain('Plain Fuse randomizer link');
    expect(html).toMatch(/<input type="checkbox" role="switch"(?![^>]*checked)[^>]*>/);
    expect(html).toMatch(/<option value="fuse:Area"[^>]*selected/);
  });

  it('opens at a new random seed unless its link has seed= (2026-11-08); Import link of a link without one still gives 0', () => {
    // the App rolls the seed it opens at, like Roll; its share link shows it
    const opened = Array.from({ length: 4 }, () => /\?seed=(-?\d+)&amp;/.exec(renderToString(createElement(App, { initialSearch: '', storedMute: false })))![1]);
    expect(new Set(opened).size).toBeGreaterThan(1);
    expect(initialState('', false, 1234).fuse.seed).toBe(1234);
    // a link with seed= keeps its own and locks the page, an empty seed= too (Fuse reads it as 0)
    const s77 = plainPreset('CopperSoul2026');
    s77.fuse.seed = 77;
    const linked = initialState('?' + encodeShareQuery(s77), false, 1234);
    expect([linked.fuse.seed, linked.lock !== null]).toEqual([77, true]);
    const empty = initialState('?' + encodeShareQuery(s77).replace('seed=77', 'seed='), false, 1234);
    expect([empty.fuse.seed, empty.lock !== null]).toEqual([0, true]);
    // a link without seed=: a plain QoL link (never has one) or a hand-made Fuse link keeps the rolled seed, unlocked
    const qol = initialState('?' + encodeQolQuery(applyQolPreset('IronSoul')), false, 1234);
    expect([qol.fuse.seed, qol.lock]).toEqual([1234, null]);
    const fuse = initialState('?logic=VeryRandom', false, 1234);
    expect([fuse.fuse.seed, fuse.lock]).toEqual([1234, null]);
    expect(fuse.linkNotices.map((n) => n.text)).toContain(
      'The link has no seed, so the page rolled a new one, as it does whenever it opens without a link seed (Fuse’s page would use seed 0).',
    );
    // Import link on an open page: such a link sets seed 0, as Fuse's page does
    const imported = run(initialState('', false, 1234), { type: 'applyLink', link: parseShareUrl('?logic=VeryRandom'), source: 'import' });
    expect(imported.fuse.seed).toBe(0);
    expect(linkNoticesFor(parseShareUrl('?logic=VeryRandom'), 'import').map((n) => n.text)).toContain(
      'The link has no seed, so the seed is now 0 (Fuse’s page does the same with such a link).',
    );
  });

  it('a plain QoL link starts the randomizer at CopperSoul 2026 without DiamondSoul or a palette mod, as before, and is not locked', () => {
    const q = '?' + encodeQolQuery(applyQolPreset('IronSoul'));
    const html = render(q);
    expect(html).toContain('Plain CopperSoul QoL link');
    expect(html).toContain('the randomizer settings start at CopperSoul 2026, without DiamondSoul mods or a palette mod');
    expect(html).not.toContain('Settings locked by link');
    // the same ROM settings such a link gave when CopperSoul 2026 was the default (without the palette CopperSoul 2026
    // sets since 2026-11-08), at the seed the page opened at (0 here; the App rolls one)
    const s = initialState(q);
    const cs = plainPreset('CopperSoul2026');
    expect(toCombined(s)).toEqual({ ...cs, qol: applyQolPreset('IronSoul') });
    expect(s.diamond).toBeNull();
    expect(s.palette).toBe('vanilla');
  });

  it('public build: no private badge; the site name, the credits strip under the header and the permission notice', () => {
    const header = renderToString(createElement(SiteHeader, { publicBuild: true }));
    expect(header).toContain('<h1>DiamondSoul Randomizer</h1>');
    expect(header).not.toContain('Private build');
    expect(renderToString(createElement(SiteHeader, { publicBuild: false }))).toContain('Private build');
    const strip = renderToString(createElement(CreditsStrip));
    for (const who of ['fusecv', 'dacoyaqi', 'JonataGuitar', 'Masked Dedede', 'Xanthus', 'abyssonym']) expect(strip).toContain(`<strong>${who}</strong>`);
    expect(strip).toContain('href="https://aosrando.surge.sh/beta/"');
    expect(strip).toContain('href="https://coppersoulqol.surge.sh/"');
    expect(strip).toContain('<a href="#credits-h">Full credits</a>');
    expect(strip).not.toMatch(/permission|endorsed|Jupiter/);
    const footer = renderToString(createElement(Footer, { publicBuild: true }));
    expect(footer).toContain('About this site');
    expect(footer).not.toContain('Private build');
    expect(footer).toContain(
      'DiamondSoul Randomizer is a fan project. It is made possible via the work of fusecv, dacoyaqi, JonataGuitar, Masked Dedede and Xanthus, and it is not made, endorsed or supported by them or by the other people credited here. Please don’t contact the original authors about problems with this site.',
    );
    expect(footer).toContain(
      'Disclaimer: Made with coding assistance provided by Claude Opus 5.5. All randomizer logic and gameplay is human-made and human-tested. Contact Yemapparatus on Discord with any issues.',
    );
    expect(footer).toContain('Kaizo Graham patch by fusecv');
    expect(footer).toContain(`This site uses its beta (${FUSE_VERSION})`);
    // the credits no longer name Jupiter or the speed-roll proposers (the site owner, 2026-10-23)
    const credits = /<ul class="credits">([\s\S]*?)<\/ul>/.exec(footer)![1]!;
    expect(credits).not.toMatch(/Jupiter|jupiterclimb1|yemapparatus|monsnoon|woodose|texaninja/i);
    expect(render()).not.toMatch(/Jupiter|jupiterclimb1|monsnoon|woodose|texaninja/);
    // the page puts the strip right under the header, before any setting
    const page = render();
    expect(page.indexOf('id="made-by-h"')).toBeGreaterThan(page.indexOf('</header>'));
    expect(page.indexOf('id="made-by-h"')).toBeLessThan(page.indexOf('id="rom-h"'));
  });

  it('?devrom alone is not a settings link', () => {
    const html = render('?devrom');
    expect(html).not.toContain('Settings locked by link');
    expect(html).not.toContain('No settings were found');
  });
});

describe('UI state', () => {
  it('starts at the DiamondSoul preset with its palette, seed 0, the QoL patch first', () => {
    const s = initialState();
    expect(DEFAULT_PRESET_ID).toBe('DiamondSoul');
    expect(matchCombinedPreset(toCombined(s))?.id).toBe(DEFAULT_PRESET_ID);
    expect(toCombined(s)).toEqual(applyCombinedPreset(DEFAULT_PRESET_ID));
    expect(toCombined(s).palette).toBe('symphonyAlt');
    expect(toCombined(s).fuse.seed).toBe(0);
    expect(toCombined(s).order).toBe('qol-then-fuse');
    expect(s.lock).toBeNull();
    expect(initialState('', true).qol.muteBGM).toBe(true);
  });

  it('applying a preset replaces Fuse and QoL settings but keeps the seed and Mute BGM', () => {
    let s = run(initialState('', true), { type: 'setSeed', seed: -77 }, { type: 'setFuseOption', key: 'music', value: 'RandomHV' });
    expect(matchCombinedPreset(toCombined(s))).toBeNull();
    s = run(s, { type: 'applyPreset', id: 'fuse:Normal' });
    expect(toCombined(s).qol).toBeNull();
    expect(s.fuse.seed).toBe(-77);
    expect(s.qol.muteBGM).toBe(true);
    s = run(s, { type: 'applyPreset', id: 'IronSoul' });
    expect(s.qolEnabled).toBe(true);
    expect(normalizeQolSettings(s.qol)).toEqual(normalizeQolSettings({ ...applyQolPreset('IronSoul'), muteBGM: true }));
    expect(s.fuse.seed).toBe(-77);
    expect(matchCombinedPreset(toCombined(s))?.id).toBe('IronSoul');
  });

  it('seed and option edits follow Fuse\'s rules', () => {
    const s = initialState();
    expect(run(s, { type: 'setSeed', seed: 2147483648 }).fuse.seed).toBe(0);
    expect(run(s, { type: 'setSeed', seed: 1.5 }).fuse.seed).toBe(0);
    expect(run(s, { type: 'setSeed', seed: -2147483648 }).fuse.seed).toBe(-2147483648);
    expect(run(s, { type: 'setFuseOption', key: 'panther', value: 'vanilla' }).fuse.options.panther).toBe('Rand70Dup');
    expect(run(s, { type: 'setFuseOption', key: 'hidePickups', value: 'TRUE' }).fuse.options.hidePickups).toBe('true');
    expect(run(s, { type: 'setFuseOption', key: 'nope', value: 'x' })).toBe(s);
  });

  it('Play as Shanoa sets her stats, Soma restores his; stats and bans edit the draft', () => {
    let s = run(initialState(), { type: 'applyPreset', id: 'CopperSoul2026' }, { type: 'setCharacter', character: 'shanoa' });
    expect(s.qol.startingStats).toEqual(SHANOA_STATS);
    s = run(s, { type: 'setStat', stat: 'hp', value: 999 }, { type: 'resetStats' });
    expect(s.qol.startingStats).toEqual(SHANOA_STATS);
    s = run(s, { type: 'setCharacter', character: 'soma' });
    expect(s.qol.startingStats).toEqual(SOMA_STATS);
    s = run(s, { type: 'setBan', kind: 'weapons', id: 25, banned: true }, { type: 'setBan', kind: 'weapons', id: 3, banned: true }, { type: 'setBan', kind: 'weapons', id: 3, banned: true });
    expect(s.qol.equipmentBans.weapons).toEqual([3, 25]);
    s = run(s, { type: 'setBan', kind: 'weapons', id: 25, banned: false }, { type: 'clearBans', kind: 'red' });
    expect(s.qol.equipmentBans.weapons).toEqual([3]);
    expect(s.qol.soulBans.red).toEqual([]);
    s = run(s, { type: 'setQolTri', key: 'minaHeal', value: 2 }, { type: 'setQolFlag', key: 'enableDoppelganger', value: true });
    expect(s.qol.minaHeal).toBe(2);
    expect(s.qol.enableDoppelganger).toBe(true);
    s = run(s, { type: 'setQolFlag', key: 'muteBGM', value: true }, { type: 'resetQol' });
    expect(s.qol.enableDoppelganger).toBe(false);
    expect(s.qol.muteBGM).toBe(true);
  });

  it('switching QoL off keeps the draft and removes it from the output settings', () => {
    let s = run(initialState(), { type: 'applyPreset', id: 'CopperSoul2026' }, { type: 'setQolEnabled', enabled: false });
    expect(toCombined(s).qol).toBeNull();
    expect(matchCombinedPreset(toCombined(s))?.id).toBe('fuse:CopperSoul2026');
    s = run(s, { type: 'setQolEnabled', enabled: true });
    expect(matchCombinedPreset(toCombined(s))?.id).toBe('CopperSoul2026');
    // the default (DiamondSoul) without QoL is IronSoul's randomizer with weapon stats: no Fuse preset
    expect(matchCombinedPreset(toCombined(run(initialState(), { type: 'setQolEnabled', enabled: false })))).toBeNull();
  });

  it('patch files: one format at a time, like Fuse', () => {
    let s = run(initialState(), { type: 'setPatchFormat', format: 'relink' }, { type: 'addPatchFiles', slot: 'relink', files: [file('b.o'), file('a.tar')] });
    expect(patchesOf(s)).toEqual({ mode: 'relink', objects: [file('b.o'), file('a.tar')] });
    expect(run(s, { type: 'setPatchFormat', format: 'ips' })).toBe(s);
    expect(run(s, { type: 'addPatchFiles', slot: 'before', files: [file('x.ips')] })).toBe(s);
    expect(analyzeCompatibility(toCombined(s)).some((w) => w.id === 'qol-relink' && w.severity === 'error')).toBe(true);
    s = run(s, { type: 'removePatchFile', slot: 'relink', index: 0 }, { type: 'removePatchFile', slot: 'relink', index: 0 });
    expect(patchesOf(s)).toEqual({ mode: 'none' });
    s = run(s, { type: 'setPatchFormat', format: 'ips' }, { type: 'addPatchFiles', slot: 'after', files: [file('z.ips')] });
    expect(patchesOf(s)).toEqual({ mode: 'ips', before: [], after: [file('z.ips')] });
    expect(encodeShareQuery(toCombined(s))).toContain('xp=ips');
  });

  it('compatibility fixes load complete settings', () => {
    let s = run(initialState(), { type: 'setFuseOption', key: 'obfPickups', value: 'true' }, { type: 'setOrder', order: 'fuse-then-qol' });
    const w = analyzeCompatibility(toCombined(s)).find((x) => x.id === 'obfpickups-allbosses')!;
    s = run(s, { type: 'loadSettings', settings: w.fixes.find((f) => f.label.includes('QoL first'))!.settings });
    expect(s.order).toBe('qol-then-fuse');
    s = run(s, { type: 'setPatchFormat', format: 'relink' }, { type: 'addPatchFiles', slot: 'relink', files: [file('a.o')] });
    const relinkFix = analyzeCompatibility(toCombined(s)).find((x) => x.id === 'qol-relink')!.fixes;
    expect(run(s, { type: 'loadSettings', settings: relinkFix[0]!.settings }).qolEnabled).toBe(false);
    const cleared = run(s, { type: 'loadSettings', settings: relinkFix[1]!.settings });
    expect(cleared.qolEnabled).toBe(true);
    expect(patchesOf(cleared)).toEqual({ mode: 'none' });
  });

  it('a locked page ignores setting changes but allows patches and Unlock', () => {
    const s = initialState(`?seed=31337&v=${FUSE_VERSION}`);
    expect(s.lock).toEqual({ linkVersion: FUSE_VERSION, versionMismatch: false });
    expect(s.fuse.seed).toBe(31337);
    expect(run(s, { type: 'setSeed', seed: 1 })).toBe(s);
    expect(run(s, { type: 'applyPreset', id: 'IronSoul' })).toBe(s);
    expect(run(s, { type: 'addPatchFiles', slot: 'before', files: [file('a.ips')] }).ipsBefore).toHaveLength(1);
    const u = run(s, { type: 'unlock' }, { type: 'setSeed', seed: 1 });
    expect(u.lock).toBeNull();
    expect(u.fuse.seed).toBe(1);
    expect(initialState('?seed=1').lock?.versionMismatch).toBe(true);
    expect(initialState('?panther=Vanilla').lock).toBeNull();
  });

  it('our share links round-trip through page load', () => {
    const cases = [
      { id: 'CopperSoul2026', seed: 0, order: 'fuse-then-qol' as const, mute: false },
      { id: 'IronSoul', seed: -2147483648, order: 'qol-then-fuse' as const, mute: true },
      { id: 'fuse:SGLive2024_Dracula', seed: 2147483647, order: 'fuse-then-qol' as const, mute: false },
    ];
    for (const c of cases) {
      let s = run(initialState('', c.mute), { type: 'applyPreset', id: c.id }, { type: 'setSeed', seed: c.seed }, { type: 'setOrder', order: c.order });
      s = run(s, { type: 'setCharacter', character: 'shanoa' }, { type: 'setBan', kind: 'armor', id: 44, banned: true });
      const url = encodeShareUrl(toCombined(s), 'https://example.invalid/x/');
      const back = initialState(url.slice(url.indexOf('?')));
      expect(back.lock).not.toBeNull();
      expect(encodeShareQuery(toCombined(back))).toBe(encodeShareQuery(toCombined(s)));
      expect(back.qol.muteBGM).toBe(c.mute);
      expect(back.linkNotices.filter((n) => n.tone === 'warning')).toEqual([]);
    }
  });

  it('imported plain links merge: QoL links keep the randomizer settings, Fuse links switch QoL off', () => {
    const base = run(initialState('', true), { type: 'setSeed', seed: 555 });
    const q = parseShareUrl('https://coppersoulqol.surge.sh/?' + encodeQolQuery(applyQolPreset('IronSoul')));
    const a = run(base, { type: 'applyLink', link: q, source: 'import' });
    expect(a.fuse).toEqual(base.fuse);
    expect(a.lock).toBeNull();
    expect(a.qol.muteBGM).toBe(true);
    expect(normalizeQolSettings(a.qol)).toEqual(normalizeQolSettings({ ...applyQolPreset('IronSoul'), muteBGM: true }));
    const f = parseShareUrl(`https://aosrando.surge.sh/?seed=12&v=${FUSE_VERSION}&area=AreaRandom`);
    const b = run(a, { type: 'applyLink', link: f, source: 'import' });
    expect(b.lock).toBeNull();
    expect(b.fuse.seed).toBe(12);
    expect(b.qolEnabled).toBe(false);
    expect(b.qol).toEqual(a.qol);
    expect(linkNoticesFor(parseShareUrl('hello'), 'import')[0]!.text).toContain('No settings');
  });
});

describe('input helpers', () => {
  it('parseSeedInput accepts what Fuse accepts', () => {
    expect(parseSeedInput('123')).toBe(123);
    expect(parseSeedInput('-5')).toBe(-5);
    expect(parseSeedInput('+7')).toBe(7);
    expect(parseSeedInput(' 42 ')).toBe(42);
    expect(parseSeedInput('007')).toBe(7);
    expect(parseSeedInput('2147483647')).toBe(2147483647);
    expect(parseSeedInput('-2147483648')).toBe(-2147483648);
    for (const bad of ['', '-', '+', '2147483648', '-2147483649', '1e3', '12a', '1.5', '0x10', '١٢']) expect(parseSeedInput(bad), bad).toBeNull();
  });

  it('rollSeed gives a signed 32-bit integer', () => {
    expect(rollSeed((a) => a.fill(-123))).toBe(-123);
    for (let i = 0; i < 50; i++) {
      const v = rollSeed();
      expect(Number.isInteger(v) && v >= -2147483648 && v <= 2147483647).toBe(true);
    }
  });

  it('stat inputs: live values only inside the limits, blur commits through the original clamp', () => {
    expect(liveStatValue('hp', '0')).toBeNull();
    expect(liveStatValue('hp', '30000')).toBe(30000);
    expect(liveStatValue('hp', '30001')).toBeNull();
    expect(liveStatValue('str', '0')).toBe(0);
    expect(liveStatValue('str', '12.5')).toBeNull();
    expect(liveStatValue('mp', '')).toBeNull();
    expect(commitStatText('hp', '')).toBe(1);
    expect(commitStatText('hp', '999999')).toBe(30000);
    expect(commitStatText('hp', '-5')).toBe(1);
    expect(commitStatText('str', '123456')).toBe(9999);
    expect(commitStatText('con', '-3')).toBe(0);
    expect(commitStatText('hp', '12.7')).toBe(12);
    expect(commitStatText('hp', 'abc')).toBe(0); // the original's NaN quirk
    for (const k of QOL_STAT_KEYS) {
      for (const t of ['', '-1', '0', '1', String(QOL_STAT_LIMITS[k].max), String(QOL_STAT_LIMITS[k].max + 1), '65537', '3.9']) {
        expect(commitStatText(k, t), `${k} ${t}`).toBe(clampQolStat(k, t));
      }
    }
  });

  it('ban search matches names (case-insensitive) or exact ids in hex, as the tables show them', () => {
    expect(filterEnumEntries(QOL_ENUMS.blue, 'giant').map((e) => e.name)).toEqual(['Giant Bat', 'Giant Ghost']);
    // UI-BAN-1: the QoL page shows ids in hex ("1A White Dragon"); searching what is shown must find it.
    expect(filterEnumEntries(QOL_ENUMS.blue, '18').map((e) => e.name)).toEqual(['Death']);
    for (const q of ['1A', '1a', '0x1A']) expect(filterEnumEntries(QOL_ENUMS.yellow, q).map((e) => e.name), q).toEqual(['White Dragon']);
    expect(filterEnumEntries(QOL_ENUMS.yellow, '0A').map((e) => e.name)).toEqual(['Giant Worm']);
    expect(filterEnumEntries(QOL_ENUMS.yellow, '26')).toEqual([]);
    expect([0, 10, 26, 58].map(enumIdHex)).toEqual(['00', '0A', '1A', '3A']);
    expect(filterEnumEntries(QOL_ENUMS.red, '  ')).toHaveLength(QOL_ENUMS.red.length);
    expect(filterEnumEntries(QOL_ENUMS.weapons, "death's")).toHaveLength(1);
  });

  it('relink files are listed in Fuse\'s order (String.compareTo, stable)', () => {
    const files = [file('b.o'), file('a.tar', 1), file('B.o'), file('a.tar', 2), file('_x.o')];
    expect(sortFilesByName(files).map((x) => `${x.file.name}#${x.index}`)).toEqual(['B.o#2', '_x.o#4', 'a.tar#1', 'a.tar#3', 'b.o#0']);
  });

  it('file names and sizes', () => {
    expect(spoilerFileName('aosrand_5_(csqol).gba')).toBe('aosrand_5_(csqol)_spoiler.txt');
    expect(spoilerFileName('aosrand_-1.gba')).toBe('aosrand_-1_spoiler.txt');
    expect(formatSize(8388608)).toBe('8 MiB');
    expect(formatSize(1536)).toBe('1.5 KiB');
  });

  it('describes engine and pipeline errors readably', () => {
    const p = describeError(new CombinedPipelineError('QOL_WITH_RELINK', 'no'));
    expect(p.title).toMatch(/cannot be combined/);
    expect(p.code).toBe('QOL_WITH_RELINK');
    const f = describeError(new FuseEngineError('GENERATION_FAILED', 'boom', { fuseClass: 'java.lang.Foo', spoiler: ['line 1'] }));
    expect(f.title).toMatch(/failed for this seed/);
    expect(f.details).toEqual(['Exception inside Fuse: java.lang.Foo', 'Fuse console output before the failure:', 'line 1']);
    expect(describeError(new Error('QoL templates not included in this build (x)')).title).toMatch(/QoL patch is not included/);
    expect(describeError('weird').message).toBe('weird');
  });
});
