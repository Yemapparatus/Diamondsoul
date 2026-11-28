#!/usr/bin/env node
/*
 * qol-harness.js -- runtime harness for the CopperSoul QoL patcher
 * (https://coppersoulqol.surge.sh/, bundle research/qol/assets/index-BvE3OyEr.js).
 *
 * Loads the ORIGINAL, unmodified bundle into jsdom (a one-line "expose" suffix is
 * appended so the harness can reach module-scope bindings such as the patcher class),
 * renders the React app, and introspects it.
 *
 * Usage (from project root, after `export PATH="$PWD/.tools/node:$PATH"`):
 *   node tools/re/qol-harness.js dump            # controls, help texts, changelog, presets, URL tests (JSON to stdout)
 *   node tools/re/qol-harness.js decode "<query>" # decode a share query string (e.g. "flags=1Cv&m=1")
 *   node tools/re/qol-harness.js encode '<json>'  # encode settings JSON to a share query string (uses the app's own encoder)
 *   node tools/re/qol-harness.js patch-log [--rom file.gba]   # per-feature ROM write log (JSON)
 *   node tools/re/qol-harness.js e2e  [--rom file.gba]        # DOM end-to-end: drop ROM, pick preset, click Download
 *   node tools/re/qol-harness.js overlap [--rom file.gba]     # intersect QoL writes with docs/re/fuse-rom-usage.json
 *   node tools/re/qol-harness.js disasm '<settings json>'     # Thumb disassembly of everything one configuration writes
 *
 * ROM handling: there is no game ROM in this project. Without --rom the patch-log / e2e
 * commands use a SYNTHETIC 8 MiB buffer (xorshift32 fill, seed 0xC0FFEE).  The app itself
 * performs NO checksum validation (it only displays the CRC32), so nothing is bypassed.
 * DEBUG-ONLY (synthetic ROM): fake item/soul name tables are planted at the five
 * name-table offsets that the "[X]" renamer scans (0x0F2D20, 0x0F30E4, 0x0F3434,
 * 0x0F37C8, 0x0F3954) and byte 0 is forced to 0x2E (typical ARM branch opcode byte of a
 * GBA header) so that the code paths behave like on a real ROM. These plants are
 * excluded from the reported write log. NEVER use the synthetic output as a real ROM.
 */
'use strict';
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..', '..');
const { JSDOM, VirtualConsole } = require(path.join(ROOT, 'tools/node_modules/jsdom'));
const BUNDLE = path.join(ROOT, 'research/qol/assets/index-BvE3OyEr.js');
const INDEX = path.join(ROOT, 'research/qol/index.html');
const EXPOSE = ';window.__q={$M,yh,aa,Lh,H,Cl,WM,qM,XM,KM,bl,AA,x1,wA,$n,b,R,dt,ei,l1,sA,LA,h,s2,u2,Jn,JM,$1,xA,jh};';

const GBA = 0x08000000;
const hex = (n, w = 0) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(w, '0');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// --------------------------------------------------------------------------- boot
async function boot({ query = '', storage = {} } = {}) {
  const html = fs.readFileSync(INDEX, 'utf8').replace(/<script[^>]*><\/script>/, '');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('error', e => errors.push(String(e && e.stack || e).slice(0, 300)));
  vc.on('jsdomError', e => { if (!/navigation|Not implemented: HTMLMediaElement/.test(e.message)) errors.push('jsdom: ' + e.message.slice(0, 200)); });
  const dom = new JSDOM(html, {
    url: 'https://coppersoulqol.surge.sh/' + (query ? '?' + query.replace(/^\?/, '') : ''),
    runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc,
  });
  const w = dom.window;
  for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
  // download capture
  const downloads = [];
  let lastBlobParts = null;
  w.Blob = function FakeBlob(parts, opts) { lastBlobParts = parts; this.parts = parts; this.type = opts && opts.type; };
  w.URL.createObjectURL = () => 'blob:qol-harness';
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () {
    if (this.download) downloads.push({ filename: this.download, href: this.href, bytes: lastBlobParts && lastBlobParts[0] });
  };
  w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  w.HTMLMediaElement.prototype.pause = function () {};
  w.eval(fs.readFileSync(BUNDLE, 'utf8') + EXPOSE);
  const env = { dom, w, doc: w.document, q: w.__q, downloads, errors };
  await settle(env, 60);
  return env;
}

/** Wait until React has flushed: URL query and settings snapshot unchanged for 3 consecutive polls. */
async function settle(env, minMs = 30) {
  await sleep(minMs);
  let last = null, same = 0;
  for (let i = 0; i < 200 && same < 3; i++) {
    let snap;
    try { snap = env.w.location.search + '|' + JSON.stringify(serialiseSettings(env.q, getAppState(env).settings)); } catch (e) { snap = String(i); }
    if (snap === last) same++; else { same = 0; last = snap; }
    await sleep(15);
  }
}
// React internals -----------------------------------------------------------
function reactKey(el, prefix) { return Object.keys(el).find(k => k.startsWith(prefix)); }
function reactProps(el) { const k = reactKey(el, '__reactProps$'); return k ? el[k] : null; }
function reactFiber(el) { const k = reactKey(el, '__reactFiber$'); return k ? el[k] : null; }
/** Gh's useReducer state = the live patcherSettings object. */
function getAppState(env) {
  const root = env.doc.getElementById('root');
  let f = root[reactKey(root, '__reactContainer$')].stateNode.current;
  while (f && !(typeof f.type === 'function' && f.memoizedState && f.memoizedState.next)) f = f.child;
  if (!f) throw new Error('Gh fiber not found');
  return { contentType: f.memoizedState.memoizedState, settings: f.memoizedState.next.memoizedState };
}
/** Map reducer action -> state key, parsed from the reducer's own source (Lh). */
function reducerMap(q) {
  const src = q.Lh.toString();
  const map = {};
  // split at every string case label; the inner `switch(stat)` labels (hp/mp/strength/intelligence)
  // belong to "updateStat" and are folded back into it.
  const parts = src.split(/case\s*"(\w+)":/);
  let last = null;
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i], body = parts[i + 1];
    const obj = /\{\s*\.\.\.D,\s*([^}]*)\}/.exec(body);
    const keys = obj ? [...obj[1].matchAll(/(?:^|,)\s*(\w+)\s*:/g)].map(x => x[1]) : [];
    if (['hp', 'mp', 'strength', 'intelligence'].includes(name)) { if (last) map[last].push(...keys); continue; }
    map[name] = keys.length ? keys : (/\.\.\.aa\(\)/.test(body) ? ['(all defaults via aa())'] : (/\.\.\.n\.value/.test(body) ? ['(spread of action value)'] : []));
    last = name;
  }
  void last;
  return map;
}
function settingFromHandler(fn) {
  if (typeof fn !== 'function') return null;
  const m = /setting:\s*"(\w+)"/.exec(fn.toString());
  return m ? m[1] : null;
}

// DOM helpers ---------------------------------------------------------------
function cleanText(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll('.tooltip-anchor, select, input, button').forEach(n => n.remove());
  return c.textContent.replace(/\s+/g, ' ').trim();
}
function setSelect(env, sel, value) {
  const setter = Object.getOwnPropertyDescriptor(env.w.HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, String(value));
  sel.dispatchEvent(new env.w.Event('change', { bubbles: true }));
}
function setNumber(env, input, value) {
  const setter = Object.getOwnPropertyDescriptor(env.w.HTMLInputElement.prototype, 'value').set;
  setter.call(input, String(value));
  input.dispatchEvent(new env.w.Event('input', { bubbles: true }));
}
function clickNav(env, label) {
  const a = [...env.doc.querySelectorAll('nav.left-nav a')].find(x => x.textContent === label);
  a.dispatchEvent(new env.w.MouseEvent('click', { bubbles: true, cancelable: true }));
}
/** Convert an extra-info <article> into compact markdown-ish lines, keeping media refs. */
function articleToLines(el) {
  const out = [];
  const walk = (node, depth) => {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3) { const t = ch.textContent.replace(/\s+/g, ' ').trim(); if (t) out.push('  '.repeat(depth) + t); continue; }
      if (ch.nodeType !== 1) continue;
      const tag = ch.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) out.push('#'.repeat(+tag[1]) + ' ' + ch.textContent.trim());
      else if (tag === 'p') { out.push('  '.repeat(depth) + inlineText(ch)); ch.querySelectorAll('ul,ol').forEach(u => walk(u, depth + 1)); }
      else if (tag === 'ul' || tag === 'ol') walk(ch, depth + (node.tagName && /^(UL|OL)$/.test(node.tagName) ? 1 : 0));
      else if (tag === 'li') {
        const own = inlineText(ch, true);
        out.push('  '.repeat(depth) + (ch.parentNode.tagName === 'OL' ? ([...ch.parentNode.children].filter(x => x.tagName === 'LI').indexOf(ch) + 1) + '. ' : '- ') + own);
        ch.querySelectorAll(':scope > ul, :scope > ol').forEach(u => walk(u, depth + 1));
        ch.querySelectorAll(':scope > video, :scope > img').forEach(m => out.push('  '.repeat(depth + 1) + mediaRef(m)));
      } else if (tag === 'img' || tag === 'video') out.push('  '.repeat(depth) + mediaRef(ch));
      else if (tag === 'table') {
        for (const tr of ch.querySelectorAll('tr')) out.push('  '.repeat(depth) + '| ' + [...tr.children].map(td => td.textContent.trim()).join(' | ') + ' |');
      } else walk(ch, depth);
    }
  };
  walk(el, 0);
  return out;
}
function inlineText(el, stopAtLists) {
  const c = el.cloneNode(true);
  if (stopAtLists) c.querySelectorAll(':scope > ul, :scope > ol, :scope > video, :scope > img').forEach(n => n.remove());
  else c.querySelectorAll('ul,ol').forEach(n => n.remove());
  return c.textContent.replace(/\s+/g, ' ').trim();
}
function mediaRef(m) {
  const src = m.getAttribute('src') || '';
  return `[${m.tagName.toLowerCase()}: ${src.startsWith('data:') ? src.slice(0, 22) + '...(inline data URI, ' + src.length + ' chars)' : src}]`;
}

// --------------------------------------------------------------------------- settings serialisation
function serialiseSettings(q, s) {
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'rom') { out.rom = `<${v.length} bytes>`; continue; }
    if (k === 'equipmentBans') {
      out.equipmentBans = {
        weapons: Object.entries(q.b.WEAPONS).filter(([, id]) => v.getBit(q.AA.TYPE_WEAPON, id)).map(([n, id]) => ({ id, name: n })),
        armorAccessories: Object.entries(q.b.ARMOR_ACCESSORIES).filter(([, id]) => v.getBit(q.AA.TYPE_ARMACC, id)).map(([n, id]) => ({ id, name: n })),
        bytesHex: Buffer.from(v.bytes).toString('hex'),
      };
      continue;
    }
    if (k === 'soulBans') {
      out.soulBans = {
        red: Object.entries(q.R.RED).filter(([, id]) => v.getBit(q.x1.TYPE_RED, id)).map(([n, id]) => ({ id, name: n })),
        blue: Object.entries(q.R.BLUE).filter(([, id]) => v.getBit(q.x1.TYPE_BLUE, id)).map(([n, id]) => ({ id, name: n })),
        yellow: Object.entries(q.R.YELLOW).filter(([, id]) => v.getBit(q.x1.TYPE_YELLOW, id)).map(([n, id]) => ({ id, name: n })),
        bytesHex: Buffer.from(v.bytes).toString('hex'),
      };
      continue;
    }
    if (k === 'startingStats') {
      out.startingStats = { hp: v.hp, mp: v.mp, strength: v.strength, constitution: v.constitution, intelligence: v.intelligence, luck: v.luck, isVanilla: v.isVanilla(), bytesHex: Buffer.from(v.data).toString('hex') };
      continue;
    }
    out[k] = v;
  }
  return out;
}

// --------------------------------------------------------------------------- share-URL codec (independent re-implementation, cross-checked against the app)
const RLE_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-';
function b64urlEncode(bytes) { return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function b64urlDecode(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return new Uint8Array(Buffer.from(s, 'base64')); }
function rleEncode(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) { let n = 1, j = i + 1; while (s[i] === s[j] && (n++, j++, n !== 63)); out += RLE_ALPHABET[n] + s[i]; i = j - 1; }
  return out;
}
function rleDecode(s) { let out = ''; for (let i = 0; i < s.length; i += 2) out += s[i + 1].repeat(RLE_ALPHABET.indexOf(s[i])); return out; }
function packBytes(bytes) { const b = b64urlEncode(bytes), r = rleEncode(b); return b.length < r.length ? '0' + b : '1' + r; }
function unpackBytes(s) { const t = s[0], body = s.slice(1); if (t === '1') return b64urlDecode(rleDecode(body)); if (t === '0') return b64urlDecode(body); return body; }

// --------------------------------------------------------------------------- dump
async function dump() {
  const env = await boot();
  const { q, doc } = env;
  const rmap = reducerMap(q);
  const result = { bundle: path.relative(ROOT, BUNDLE).replace(/\\/g, '/'), title: doc.title };

  // ---- controls of the Patcher tab
  const form = doc.querySelector('.patcher-form');
  const controls = [];
  let section = '(top)';
  const walker = doc.createTreeWalker(form, 1);
  const seenBanTables = new Set();
  for (let el = walker.currentNode; el; el = walker.nextNode()) {
    const tag = el.tagName;
    if (tag === 'H6') { section = el.textContent.trim(); continue; }
    if (tag === 'TABLE') {
      // ban list table
      const entry = el.closest('.patcher-entry');
      const label = cleanText(entry.querySelector('label'));
      const head = el.querySelector('thead');
      const rows = [...el.querySelectorAll('tbody tr')].map(tr => {
        const cb = tr.querySelector('input');
        return { idHex: tr.children[0].textContent, id: parseInt(tr.children[0].textContent, 16), name: tr.children[1].textContent, checked: cb.checked, warn: tr.className === 'warn' };
      });
      const cb0 = el.querySelector('tbody input');
      const handler = reactProps(cb0).onChange.toString();
      const typeExpr = (/type:\s*([\w.$]+)/.exec(handler) || [])[1];
      controls.push({
        section, label, kind: 'banTable', theadClass: head.className || null,
        typeConst: typeExpr, setting: settingFromHandler(reactProps(cb0).onChange),
        stateKey: rmap[settingFromHandler(reactProps(cb0).onChange)],
        uiDisabled: !!el.closest('.disabled'), rows,
      });
      seenBanTables.add(el);
      continue;
    }
    if (!/^(INPUT|SELECT|BUTTON)$/.test(tag)) continue;
    if (el.closest('table')) continue; // covered by banTable
    const props = reactProps(el) || {};
    let label = null, container = el.closest('.stat') || el.closest('.patcher-entry');
    if (container && container.classList.contains('stat')) label = container.querySelector('label').textContent.trim();
    else if (container) { const l = container.querySelector('label'); label = l ? cleanText(l) : cleanText(container); }
    const handlerFn = props.onChange || props.onClick;
    const setting = settingFromHandler(handlerFn);
    const rec = {
      section, label, kind: tag.toLowerCase() + (el.type && tag === 'INPUT' ? ':' + el.type : ''),
      setting, stateKey: setting ? (rmap[setting] !== undefined ? rmap[setting] : null) : null,
      hasHelp: !!(container && container.querySelector('.tooltip-anchor')),
      uiDisabled: !!el.closest('.disabled') || el.disabled,
      className: el.className || null,
      text: tag === 'BUTTON' ? el.textContent : undefined,
    };
    if (tag === 'SELECT') { rec.value = el.value; rec.options = [...el.options].map(o => ({ value: o.value, text: o.textContent })); }
    if (tag === 'INPUT' && el.type === 'checkbox') rec.checked = el.checked;
    if (tag === 'INPUT' && el.type === 'number') { rec.value = el.value; rec.statField = (/stat:\s*"(\w+)"/.exec(handlerFn.toString()) || [])[1]; }
    if (tag === 'INPUT' && el.type === 'file') rec.label = 'ROM file (hidden <input type=file>, opened by clicking the drop zone)';
    controls.push(rec);
  }
  result.controls = controls;
  result.reducerActions = rmap;
  result.defaultState = serialiseSettings(q, getAppState(env).settings);
  result.initialQueryString = env.w.location.search;

  // ---- help ("?") texts, Patcher tab then Tracker tab
  const inv = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => [v, k]));
  const l1inv = inv(q.l1), sAinv = inv(q.sA);
  result.extraInfo = [];
  for (const [tab, enumInv] of [['Patcher', l1inv], ['Tracker', sAinv]]) {
    clickNav(env, tab); await sleep(30);
    const anchors = [...doc.querySelectorAll('.main-contents .tooltip-anchor')];
    for (let i = 0; i < anchors.length; i++) {
      const a = [...doc.querySelectorAll('.main-contents .tooltip-anchor')][i];
      let f = reactFiber(a); while (f && !(f.memoizedProps && 'index' in f.memoizedProps && 'setExtraInfoIndex' in f.memoizedProps)) f = f.return;
      const index = f ? f.memoizedProps.index : null;
      const host = a.closest('label') || a.closest('li') || a.closest('p');
      a.click(); await sleep(15);
      const art = doc.querySelector('.extra-contents article');
      result.extraInfo.push({ tab, index, enumName: enumInv[index], anchorContext: host ? cleanText(host) : null, title: (art.querySelector('h1') || {}).textContent, lines: articleToLines(art) });
    }
  }
  // placeholder text of extra panel
  clickNav(env, 'Change log'); await sleep(20);
  clickNav(env, 'Patcher'); await sleep(20);
  result.extraPanelPlaceholder = articleToLines(doc.querySelector('.extra-contents article'));
  // ---- intro text of patcher tab + tracker tab main text
  result.patcherIntro = articleToLines(doc.querySelector('.main-contents article > section'));
  clickNav(env, 'Tracker'); await sleep(20);
  result.trackerPage = articleToLines(doc.querySelector('.main-contents article'));
  result.trackerLinks = [...doc.querySelectorAll('.main-contents a')].map(a => ({ text: a.textContent, href: a.getAttribute('href') }));
  // ---- changelog
  clickNav(env, 'Change log'); await sleep(20);
  result.changelogRaw = [...doc.querySelectorAll('.change-log')].map(cl => articleToLines(cl));
  const changelog = [];
  const cl = doc.querySelector('.change-log');
  let cur = null;
  for (const ch of cl.children) {
    if (ch.tagName === 'P' && /^\[\d{4}\/\d{2}\/\d{2}\]$/.test(ch.textContent)) { cur = { date: ch.textContent.slice(1, -1), items: [] }; changelog.push(cur); }
    else if (cur && (ch.tagName === 'UL')) {
      const lines = articleToLines(ch);
      // stray text nodes directly inside <ul> (the 2025/07/11 "ie. ..." remark)
      cur.items.push(...lines);
    }
  }
  result.changelog = changelog;
  clickNav(env, 'Patcher'); await sleep(20);

  // ---- presets
  result.presets = {};
  const presetSel = doc.querySelector('select.preset-dropdown');
  for (const opt of [...presetSel.options]) {
    const e2 = await boot();
    const sel = e2.doc.querySelector('select.preset-dropdown');
    setSelect(e2, sel, opt.value); await settle(e2);
    result.presets[opt.textContent] = { value: +opt.value, state: serialiseSettings(e2.q, getAppState(e2).settings), queryString: e2.w.location.search };
  }

  // ---- behaviour probes
  const probes = {};
  { // preset then manual change: preset dropdown stays; re-selecting same preset does nothing
    const e = await boot();
    setSelect(e, e.doc.querySelector('select.preset-dropdown'), 1); await settle(e);
    const cb = [...e.doc.querySelectorAll('.patcher-entry.flag')].find(x => /Reset gear/.test(x.textContent)).querySelector('input');
    cb.click(); await settle(e);
    const s1 = getAppState(e).settings;
    probes.presetThenToggle = { presetStillShown: e.doc.querySelector('select.preset-dropdown').value, gearReset: s1.enableBossKillGearReset, query: e.w.location.search };
    setSelect(e, e.doc.querySelector('select.preset-dropdown'), 1); await settle(e);
    probes.reselectSamePresetReapplies = getAppState(e).settings.enableBossKillGearReset === true;
    setSelect(e, e.doc.querySelector('select.preset-dropdown'), 0); await settle(e);
    probes.selectDashesKeepsSettings = { preset: getAppState(e).settings.preset, gearReset: getAppState(e).settings.enableBossKillGearReset };
    e.doc.querySelector('.reset-settings-button').click(); await settle(e);
    probes.afterReset = { query: e.w.location.search, preset: getAppState(e).settings.preset };
  }
  { // choosing Shanoa resets stats to Shanoa defaults; Reset stats is character aware
    const e = await boot();
    const charSel = [...e.doc.querySelectorAll('.patcher-form select')].find(s => [...s.options].some(o => o.textContent === 'Shanoa'));
    setSelect(e, charSel, 1); await settle(e);
    const st = serialiseSettings(e.q, getAppState(e).settings).startingStats;
    probes.selectShanoa = { startingStats: st, query: e.w.location.search };
    e.doc.querySelector('.edit-stats-button').click(); await sleep(20);
    const hpInput = e.doc.querySelector('.stat input');
    setNumber(e, hpInput, 999999); await sleep(20);
    probes.hpClampHigh = getAppState(e).settings.startingStats.hp;
    setNumber(e, hpInput, -5); await sleep(20);
    probes.hpClampLow = getAppState(e).settings.startingStats.hp;
    const strInput = [...e.doc.querySelectorAll('.stat')].find(x => x.querySelector('label').textContent === 'STR').querySelector('input');
    setNumber(e, strInput, 123456); await sleep(20);
    probes.strClampHigh = getAppState(e).settings.startingStats.strength;
    const conInput = [...e.doc.querySelectorAll('.stat')].find(x => x.querySelector('label').textContent === 'CON').querySelector('input');
    setNumber(e, conInput, 123456); await sleep(20);
    probes.conClampHigh = getAppState(e).settings.startingStats.constitution;
    setNumber(e, conInput, -3); await sleep(20);
    probes.conClampLow = getAppState(e).settings.startingStats.constitution;
    e.doc.querySelector('.reset-stats-button').click(); await sleep(20);
    probes.resetStatsWhileShanoa = serialiseSettings(e.q, getAppState(e).settings).startingStats;
    setSelect(e, charSel, 0); await sleep(30);
    probes.backToSoma = serialiseSettings(e.q, getAppState(e).settings).startingStats;
    probes.editButtonText = e.doc.querySelector('.edit-stats-button').textContent;
  }
  { // muteBGM is persisted in localStorage, not in the URL
    const e = await boot();
    const cb = [...e.doc.querySelectorAll('.patcher-entry')].find(x => /Mute BGM/.test(x.textContent)).querySelector('input');
    cb.click(); await sleep(20);
    probes.muteBGM = { localStorage: e.w.localStorage.getItem('muteBGM'), query: e.w.location.search, stateValueBeforeAnyToggle: null };
    const e2 = await boot();
    probes.muteBGM.stateValueBeforeAnyToggle = getAppState(e2).settings.muteBGM; // null (JSON.parse(null))
    const e3 = await boot({ storage: { muteBGM: 'true' } });
    probes.muteBGM.restoredFromStorage = getAppState(e3).settings.muteBGM;
    e3.doc.querySelector('.reset-settings-button').click(); await sleep(20);
    probes.muteBGM.survivesReset = getAppState(e3).settings.muteBGM;
    setSelect(e3, e3.doc.querySelector('select.preset-dropdown'), 2); await settle(e3);
    probes.muteBGM.survivesPreset = getAppState(e3).settings.muteBGM;
  }
  { // each flag bit
    const flagBits = [];
    for (let i = 0; i < q.u2.length; i++) {
      const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, 1 << i, true);
      flagBits.push({ bit: i, key: q.u2[i], packed: packBytes(bytes), appPacked: q.Cl(bytes) });
    }
    probes.flagBits = flagBits;
  }
  { // URL round trip: preset state -> query -> fresh load -> state equal?
    const rt = {};
    for (const [name, p] of Object.entries(result.presets)) {
      if (!p.queryString) continue;
      const e = await boot({ query: p.queryString });
      const s = serialiseSettings(e.q, getAppState(e).settings);
      const a = { ...p.state }, bb = { ...s };
      delete a.preset; delete bb.preset; delete a.muteBGM; delete bb.muteBGM;
      rt[name] = { equalExceptPreset: JSON.stringify(a) === JSON.stringify(bb), loadedPreset: s.preset, queryAfterLoad: e.w.location.search };
    }
    probes.urlRoundTrip = rt;
    // a URL with only ch=1 (no st): character Shanoa but Soma's vanilla stats
    const e = await boot({ query: 'ch=1' });
    probes.chOnlyUrl = { character: getAppState(e).settings.character, stats: serialiseSettings(e.q, getAppState(e).settings).startingStats, queryAfterLoad: e.w.location.search };
    const e4 = await boot({ query: 'm=3&h=-1&ch=7&flags=garbage' });
    probes.invalidParams = { minaHeal: getAppState(e4).settings.minaHeal, hammerShop: getAppState(e4).settings.hammerShop, character: getAppState(e4).settings.character, errors: e4.errors };
  }
  { // codec cross-check against the app's encoder on random inputs
    let ok = 0, bad = [];
    let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
    for (let t = 0; t < 500; t++) {
      const len = 1 + Math.floor(rnd() * 16); const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = rnd() < 0.6 ? 0 : Math.floor(rnd() * 256);
      const mine = packBytes(bytes), app = q.Cl(bytes);
      const back = Buffer.from(q.H(app)).toString('hex');
      if (mine === app && back === Buffer.from(bytes).toString('hex') && Buffer.from(unpackBytes(app)).toString('hex') === back) ok++; else bad.push({ hex: Buffer.from(bytes).toString('hex'), mine, app, back });
    }
    probes.codecCrossCheck = { ok, bad: bad.slice(0, 5) };
  }
  result.probes = probes;
  result.bootErrors = env.errors;

  // ---- constants useful for re-implementation
  result.constants = {
    enums: { WEAPONS: q.b.WEAPONS, ARMOR_ACCESSORIES: q.b.ARMOR_ACCESSORIES, RED: q.R.RED, BLUE: q.R.BLUE, YELLOW: q.R.YELLOW, CHARACTER: q.dt, PRESET: q.ei, CONTENT: q.LA, PATCHER_HELP: q.l1, TRACKER_HELP: q.sA },
    flagOrder: q.u2,
    equipmentBanBitfield: { sizeBytes: q.AA.SIZE, weaponBitBase: 0, armAccBitBase: Object.keys(q.b.WEAPONS).length },
    soulBanBitfield: { sizeBytes: q.x1.SIZE, redBitBase: 0, blueBitBase: Object.keys(q.R.RED).length + 1, yellowBitBase: Object.keys(q.R.RED).length + 1 + Object.keys(q.R.BLUE).length + 1 },
    startingStats: { soma: { hp: q.wA.DEFAULT_HP, mp: q.wA.DEFAULT_MP, strength: q.wA.DEFAULT_STR, constitution: q.wA.DEFAULT_CON, intelligence: q.wA.DEFAULT_INT, luck: q.wA.DEFAULT_LUK }, shanoa: { hp: q.$n.DEFAULT_HP, mp: q.$n.DEFAULT_MP, strength: q.$n.DEFAULT_STR, constitution: q.$n.DEFAULT_CON, intelligence: q.$n.DEFAULT_INT, luck: q.$n.DEFAULT_LUK } },
    shanoa: {
      MP_AUTO_RECOVERY_COOLDOWN: q.h.MP_AUTO_RECOVERY_COOLDOWN, DEFAULT_WEAPON_MP_COST: q.h.DEFAULT_WEAPON_MP_COST, DEFAULT_WEAPON_CANCEL_MP_COST: q.h.DEFAULT_WEAPON_CANCEL_MP_COST,
      RED_SOUL_COOL_DOWN_ALMOST_EXPIRED: q.h.RED_SOUL_COOL_DOWN_ALMOST_EXPIRED, WOODEN_GOLEM_RECOVERY: q.h.WOODEN_GOLEM_RECOVERY, GIANT_BAT_MP_CONSTANT: q.h.GIANT_BAT_MP_CONSTANT,
      weaponData: Object.fromEntries(Object.entries(q.b.WEAPONS).map(([n, id]) => [n, { id, attackCost: q.h.weaponData[id][0], cancelCost: q.h.weaponData[id][1] === 255 ? "can't cancel (255)" : q.h.weaponData[id][1] }])),
      redSoulCooldown: Object.fromEntries(Object.entries(q.R.RED).map(([n, id]) => [n, { id, frames: q.h.redSoulData[id] }])),
      s2BlobAddresses: Object.keys(q.s2).map(k => ({ addr: hex(+k), len: q.s2[k].length })),
    },
    freeSpaceStart: Object.fromEntries(Object.entries(new q.JM()).map(([k, v]) => [k, hex(v)])),
  };
  return result;
}

// --------------------------------------------------------------------------- synthetic ROM
function syntheticRom(q) {
  const rom = new Uint8Array(0x800000);
  let x = 0xC0FFEE;
  for (let i = 0; i < rom.length; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; rom[i] = x & 0xFF; }
  const planted = [];
  // DEBUG ONLY: plant fake name tables for the "[X]" renamer and set header byte 0.
  rom[0] = 0x2E; planted.push([0, 1]);
  const plant = (off, names, maxLen) => {
    let p = off;
    for (const n of names) { const s = n.slice(0, maxLen); rom[p] = 1; rom[p + 1] = 0; for (let i = 0; i < s.length; i++) rom[p + 2 + i] = s.charCodeAt(i); rom[p + 2 + s.length] = 0x0A; for (let i = s.length + 3; i < maxLen + 4; i++) rom[p + i] = 0; p += maxLen + 4; }
    rom[p] = 1; rom[p + 1] = 0; p += 2;
    planted.push([off, p - off]);
  };
  const byId = obj => Object.entries(obj).sort((a, b) => a[1] - b[1]).map(e => e[0]);
  plant(994592, byId(q.b.WEAPONS), 14);
  plant(995556, byId(q.b.ARMOR_ACCESSORIES), 14);
  plant(996404, byId(q.R.RED), 17);
  plant(997320, byId(q.R.BLUE), 17);
  plant(997716, byId(q.R.YELLOW), 17);
  return { rom, planted };
}

// --------------------------------------------------------------------------- patch log
function installWriteLog(q) {
  const P = q.$M.prototype;
  const log = { stack: [], writes: [], instances: [] };
  const origWrite = P.write;
  P.write = function (n) {
    if (!log.instances.includes(this)) log.instances.push(this);
    const len = typeof n === 'string' ? n.length : n.length;
    log.writes.push({ feature: log.stack.length ? log.stack[log.stack.length - 1] : '(constructor)', off: this.cursor, len });
    return origWrite.call(this, n);
  };
  for (const name of Object.getOwnPropertyNames(P)) {
    if (['constructor', 'seek', 'write', 'getCurrentPosition', 'bl', 'test'].includes(name)) continue;
    const orig = P[name];
    if (typeof orig !== 'function') continue;
    P[name] = function (...args) { log.stack.push(name); try { return orig.apply(this, args); } finally { log.stack.pop(); } };
  }
  return log;
}
function mergeRanges(list, gap = 0) {
  const s = list.map(w => [w.off, w.off + w.len]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of s) { if (out.length && r[0] <= out[out.length - 1][1] + gap) out[out.length - 1][1] = Math.max(out[out.length - 1][1], r[1]); else out.push([...r]); }
  return out;
}
// Free-space pools of the patcher's bump allocator (class JM): start = JM defaults; the end used
// for classification is the allocator pointer after the run (exact, per run).
const REGIONS = { germanBestiaryFlavorText: [0x113DF0, 0x113DF0], dacoEndROM: [0x7AC000, 0x7AC000] };
function regionOf(off) { for (const [k, [a, b]] of Object.entries(REGIONS)) if (off >= a && off < b) return k; return 'inPlace'; }
function ramLiterals(bytes, ranges) {
  const found = new Set();
  for (const [a, b] of ranges) for (let o = (a + 3) & ~3; o + 4 <= b; o += 4) {
    const v = (bytes[o] | bytes[o + 1] << 8 | bytes[o + 2] << 16 | bytes[o + 3] << 24) >>> 0;
    if ((v >= 0x02000000 && v < 0x02040000) || (v >= 0x03000000 && v < 0x03008000) || (v >= 0x04000000 && v < 0x04000400)) found.add(hex(v, 8));
  }
  return [...found].sort();
}

async function patchLog(romPath) {
  const env = await boot();
  const { q } = env;
  const log = installWriteLog(q);
  let base, planted = [];
  if (romPath) base = new Uint8Array(fs.readFileSync(romPath));
  else ({ rom: base, planted } = syntheticRom(q));
  const plantedSet = r => planted.some(([a, l]) => r[0] >= a && r[1] <= a + l);
  const crc = q.Jn(base).toString(16);

  function run(label, overrides) {
    log.writes.length = 0; log.instances.length = 0; env.downloads.length = 0;
    const settings = { rom: base, outFile: 'aos_csqol.gba', checksum: crc, ...q.aa(), ...overrides };
    const handler = q.yh(settings);
    const ev = { target: { classList: { add() {}, remove() {} } } };
    handler(ev);
    const out = env.downloads[0].bytes;
    const inst = log.instances[0];
    REGIONS.germanBestiaryFlavorText[1] = (inst.freeBytes.germanBestiaryFlavorText & 0x7FFFFFF);
    REGIONS.dacoEndROM[1] = (inst.freeBytes.dacoEndROM & 0x7FFFFFF);
    const byFeature = {};
    for (const wr of log.writes) (byFeature[wr.feature] = byFeature[wr.feature] || []).push(wr);
    const features = {};
    for (const [f, ws] of Object.entries(byFeature)) {
      const ranges = mergeRanges(ws);
      const inPlace = ranges.filter(r => regionOf(r[0]) === 'inPlace');
      const free = {};
      for (const r of ranges) { const g = regionOf(r[0]); if (g !== 'inPlace') { free[g] = free[g] || { bytes: 0, from: null, to: null }; free[g].bytes += r[1] - r[0]; free[g].from = free[g].from === null ? r[0] : Math.min(free[g].from, r[0]); free[g].to = Math.max(free[g].to || 0, r[1]); } }
      for (const g of Object.values(free)) { g.from = hex(g.from + GBA); g.to = hex(g.to + GBA); }
      features[f] = {
        writes: ws.length,
        inPlace: mergeRanges(inPlace.map(r => ({ off: r[0], len: r[1] - r[0] })), 0).map(r => ({ addr: hex(r[0] + GBA, 8), off: hex(r[0], 6), len: r[1] - r[0] })),
        freeSpace: free,
        ramLiterals: ramLiterals(out, ranges.filter(r => regionOf(r[0]) !== 'inPlace' || r[1] - r[0] >= 8)),
      };
    }
    // diff cross-check (excluding planted debug bytes)
    // per-byte check: every changed byte must be covered by a logged write (or a debug plant)
    const mask = new Uint8Array(base.length);
    for (const wr of log.writes) mask.fill(1, wr.off, wr.off + wr.len);
    for (const [pa, pl] of planted) mask.fill(2, pa, pa + pl);
    let changed = 0; const unlogged = [];
    for (let i = 0; i < base.length; i++) if (base[i] !== out[i]) {
      changed++;
      if (!mask[i]) { if (unlogged.length && unlogged[unlogged.length - 1][1] === i) unlogged[unlogged.length - 1][1] = i + 1; else unlogged.push([i, i + 1]); }
    }
    return {
      label, settingsOverrides: overridesForPrint(q, overrides), outFile: env.downloads[0].filename, outSize: out.length,
      changedBytes: changed, unloggedDiffRanges: unlogged.map(r => ({ addr: hex(r[0] + GBA, 8), len: r[1] - r[0], newBytes: Buffer.from(out.subarray(r[0], r[1])).toString('hex') })),
      freeBytesEnd: inst ? Object.fromEntries(Object.entries(inst.freeBytes).map(([k, v]) => [k, hex(v)])) : null,
      features,
    };
  }
  function overridesForPrint(q, o) { const s = { ...o }; for (const k of ['equipmentBans', 'soulBans', 'startingStats']) if (s[k]) s[k] = serialiseSettings(q, { [k]: s[k] })[k]; return s; }

  const runs = [];
  runs.push(run('baseline (no options): constructor only', {}));
  for (const key of q.u2) runs.push(run(key, { [key]: true }));
  runs.push(run('muteBGM', { muteBGM: true }));
  runs.push(run('minaHeal=1 (One time heal)', { minaHeal: 1 }));
  runs.push(run('minaHeal=2 (Disabled)', { minaHeal: 2 }));
  runs.push(run('hammerShop=1 (One time purchase)', { hammerShop: 1 }));
  runs.push(run('hammerShop=2 (Disabled)', { hammerShop: 2 }));
  { const st = new q.wA(); st.hp = 500; runs.push(run('startingStats non-vanilla (hp=500)', { startingStats: st })); }
  { const st = new q.$n(); runs.push(run('character=Shanoa (+Shanoa default stats)', { character: q.dt.SHANOA, startingStats: st })); }
  { const sb = new q.x1(); sb.flipBitOn(q.x1.TYPE_RED, q.R.RED.Dryad); runs.push(run('soulBans (Dryad only)', { soulBans: sb })); }
  { const sb = new q.x1(); sb.flipBitOn(q.x1.TYPE_RED, q.R.RED.Dryad); runs.push(run('soulBans (Dryad) + Doppelganger', { soulBans: sb, enableDoppelganger: true })); }
  { const eb = new q.AA(); eb.flipBitOn(q.AA.TYPE_WEAPON, q.b.WEAPONS['Positron Rifle']); runs.push(run('autoEquip + equipmentBans (Positron Rifle)', { enableAutoEquipItems: true, equipmentBans: eb })); }
  { const eb = new q.AA(); eb.flipBitOn(q.AA.TYPE_WEAPON, q.b.WEAPONS['Positron Rifle']); runs.push(run('equipmentBans WITHOUT autoEquip (bans ignored)', { equipmentBans: eb })); }
  { const eb = new q.AA(); eb.flipBitOn(q.AA.TYPE_WEAPON, q.b.WEAPONS['Positron Rifle']); runs.push(run('weaponBox + autoEquip + ban (box honours ban list)', { enableWeaponBox: true, enableAutoEquipItems: true, equipmentBans: eb })); }
  // presets, exactly as the UI builds them
  const e2 = await boot(); setSelect(e2, e2.doc.querySelector('select.preset-dropdown'), 1); await settle(e2);
  const cs = getAppState(e2).settings;
  runs.push(run('PRESET CopperSoul', { ...cs, rom: base }));
  const e3 = await boot(); setSelect(e3, e3.doc.querySelector('select.preset-dropdown'), 2); await settle(e3);
  const is = getAppState(e3).settings;
  runs.push(run('PRESET IronSoul', { ...is, rom: base }));
  // everything on
  { const o = { muteBGM: true, minaHeal: 2, hammerShop: 2, character: q.dt.SHANOA, startingStats: new q.$n(), soulBans: is.soulBans, equipmentBans: is.equipmentBans }; for (const k of q.u2) o[k] = true; runs.push(run('EVERYTHING on (IronSoul bans, Shanoa, all flags, mina/hammer disabled, muteBGM)', o)); }
  for (const r of runs) if (r.settingsOverrides.rom) r.settingsOverrides.rom = '<rom>';
  return { romSource: romPath ? path.basename(romPath) : 'SYNTHETIC 8MiB xorshift32(0xC0FFEE) + debug plants', inputCrc32: crc, planted: planted.map(([a, l]) => ({ off: hex(a, 6), len: l })), freePoolStarts: { germanBestiaryFlavorText: hex(0x08113DF0), dacoEndROM: hex(0x087AC000) }, runs, errors: env.errors };
}

// --------------------------------------------------------------------------- overlap with Fuse's ROM usage map
// Reads the sibling document docs/re/fuse-rom-usage.json (produced by tools/re/fuse-rom-usage-build.js)
// and intersects it with the QoL write log of every single-feature run.
async function overlap(romPath) {
  const fusePath = path.join(ROOT, 'docs/re/fuse-rom-usage.json');
  if (!fs.existsSync(fusePath)) throw new Error('docs/re/fuse-rom-usage.json not found');
  const fuse = JSON.parse(fs.readFileSync(fusePath, 'utf8'));
  const P = x => parseInt(x, 16);
  const fr = fuse.patchedRanges.map(r => ({ a: P(r.start), b: P(r.endExclusive), r }));
  const ff = fuse.freeSpaceRegions.map(r => ({ a: P(r.start), b: P(r.endExclusive), r }));
  const pl = await patchLog(romPath);
  const out = { fuseSubject: fuse.meta.subject, qolRomSource: pl.romSource, byFeature: {} };
  for (const run of pl.runs) {
    for (const [feat, v] of Object.entries(run.features)) {
      if (out.byFeature[feat]) continue;
      const ranges = [];
      for (const x of v.inPlace) ranges.push({ a: P(x.addr), b: P(x.addr) + x.len, kind: 'inPlace' });
      for (const [pool, g] of Object.entries(v.freeSpace)) ranges.push({ a: P(g.from), b: P(g.to), kind: 'pool:' + pool });
      const hits = [], near = [];
      for (const q of ranges) {
        for (const f of fr) if (q.a < f.b && f.a < q.b) hits.push({ qol: { addr: hex(q.a), end: hex(q.b), kind: q.kind }, fuse: { start: f.r.start, endExclusive: f.r.endExclusive, feature: f.r.feature, optionKey: f.r.optionKey, writtenWhen: f.r.writtenWhen, kind: f.r.kind, addressKind: f.r.addressKind, inCopperSoulPresets: (f.r.presets || []).filter(p => /Copper|Iron/.test(p)) } });
        for (const f of fr) if (!(q.a < f.b && f.a < q.b) && q.a < f.b + 8 && f.a - 8 < q.b) near.push({ qol: { addr: hex(q.a), end: hex(q.b), kind: q.kind }, fuse: { start: f.r.start, endExclusive: f.r.endExclusive, feature: f.r.feature, optionKey: f.r.optionKey, writtenWhen: f.r.writtenWhen } });
        for (const f of ff) if (q.a < f.b && f.a < q.b) hits.push({ qol: { addr: hex(q.a), end: hex(q.b), kind: q.kind }, fuseFreeSpace: { start: f.r.start, endExclusive: f.r.endExclusive, usedBy: f.r.usedBy, optionKey: f.r.optionKey } });
      }
      out.byFeature[feat] = { firstSeenInRun: run.label, rangeCount: ranges.length, overlaps: hits, within8Bytes: near };
    }
  }
  return out;
}

// --------------------------------------------------------------------------- disassembly of written code
// node tools/re/qol-harness.js disasm '<settings JSON>'   e.g. '{"minaHeal":1}' or '{"enableSaveHealOncePerArea":true}'
// Thumb-disassembles every logged write range (uses the sibling tools/re/thumb-disasm.js).
async function disasmRun(json, romPath) {
  const { disasm } = require(path.join(__dirname, 'thumb-disasm.js'));
  const env = await boot();
  const { q } = env;
  const log = installWriteLog(q);
  const base = romPath ? new Uint8Array(fs.readFileSync(romPath)) : syntheticRom(q).rom;
  const o = JSON.parse(json || '{}');
  if (o.character === 1 && !o.startingStats) o.startingStats = new q.$n();
  const settings = { rom: base, outFile: 'x.gba', checksum: '', ...q.aa(), ...o };
  q.yh(settings)({ target: { classList: { add() {}, remove() {} } } });
  const out = env.downloads[0].bytes;
  const byFeature = {};
  for (const wr of log.writes) (byFeature[wr.feature] = byFeature[wr.feature] || []).push(wr);
  const lines = [];
  const readWord = a => { const off = a & 0x7FFFFFF; return off + 4 <= out.length ? (out[off] | out[off + 1] << 8 | out[off + 2] << 16 | out[off + 3] << 24) >>> 0 : undefined; };
  for (const [f, ws] of Object.entries(byFeature)) {
    lines.push(`;;;;;;;; feature ${f}`);
    for (const [a, b] of mergeRanges(ws, 0)) {
      lines.push(`;; range ${hex(a + GBA, 8)}..${hex(b + GBA, 8)} (${b - a} bytes)${b - a > 512 ? ' -- data blob, first 32 bytes: ' + Buffer.from(out.subarray(a, a + 32)).toString('hex') : ''}`);
      if (b - a > 512) continue;
      const start = a & ~1;
      for (const ins of disasm(out.subarray(start, b + (b & 1)), start + GBA, { literalPools: true, readWord })) lines.push(`${hex(ins.addr, 8)}  ${ins.hex.padEnd(10)} ${ins.text}`);
    }
  }
  return lines.join('\n');
}

// --------------------------------------------------------------------------- e2e via DOM
async function e2e(romPath) {
  const env = await boot();
  const { q, doc, w } = env;
  const log = installWriteLog(q); void log;
  const rom = romPath ? new Uint8Array(fs.readFileSync(romPath)) : syntheticRom(q).rom;
  const file = new w.File([rom], romPath ? path.basename(romPath) : 'synthetic_debug.gba');
  const ev = new w.Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'dataTransfer', { value: { files: [file] } });
  doc.querySelector('.rom-reader').dispatchEvent(ev);
  for (let i = 0; i < 100 && getAppState(env).settings.rom.length === 0; i++) await sleep(50);
  const st = getAppState(env).settings;
  const res = { dropZoneText: doc.querySelector('.rom-reader p').textContent, crcShown: doc.querySelector('.checksum').textContent, outFile: st.outFile, crcCalc: q.Jn(rom).toString(16) };
  setSelect(env, doc.querySelector('select.preset-dropdown'), 1); await settle(env);
  const btn = doc.querySelector('.save-patch-button');
  res.downloadButtonDisabled = btn.disabled;
  btn.click(); await sleep(20);
  const d = env.downloads[0];
  res.download = { filename: d.filename, size: d.bytes.length };
  // compare with a direct yh() run using the same settings
  env.downloads.length = 0;
  q.yh({ ...getAppState(env).settings })({ target: { classList: { add() {}, remove() {} } } });
  res.identicalToDirectRun = Buffer.compare(Buffer.from(d.bytes), Buffer.from(env.downloads[0].bytes)) === 0;
  res.filenameRuleExamples = ['aos.gba', 'Castlevania - Aria of Sorrow (USA).gba', 'noext', 'a.b.gba'].map(n => ({ in: n, out: n.replace(/(?=\.[^.]+$)/, '_(csqol)') }));
  res.errors = env.errors;
  return res;
}

// --------------------------------------------------------------------------- CLI
if (require.main === module) (async () => {
  const [cmd, arg] = process.argv.slice(2);
  const romIdx = process.argv.indexOf('--rom');
  const romPath = romIdx > 0 ? process.argv[romIdx + 1] : null;
  let out;
  if (cmd === 'dump') out = await dump();
  else if (cmd === 'patch-log') out = await patchLog(romPath);
  else if (cmd === 'e2e') out = await e2e(romPath);
  else if (cmd === 'overlap') out = await overlap(romPath);
  else if (cmd === 'disasm') { process.stdout.write(await disasmRun(arg, romPath) + '\n'); process.exit(0); }
  else if (cmd === 'decode') { const env = await boot({ query: arg || '' }); out = { query: arg, state: serialiseSettings(env.q, getAppState(env).settings), canonicalQuery: env.w.location.search, errors: env.errors }; }
  else if (cmd === 'encode') {
    const env = await boot(); const { q } = env; const j = JSON.parse(arg || '{}');
    const s = { ...q.aa(), ...j };
    if (j.soulBans) { const sb = new q.x1(); for (const [t, list] of Object.entries(j.soulBans)) for (const n of list) sb.flipBitOn(q.x1['TYPE_' + t.toUpperCase()], q.R[t.toUpperCase()][n]); s.soulBans = sb; }
    if (j.equipmentBans) { const eb = new q.AA(); for (const n of j.equipmentBans) { if (n in q.b.WEAPONS) eb.flipBitOn(q.AA.TYPE_WEAPON, q.b.WEAPONS[n]); else eb.flipBitOn(q.AA.TYPE_ARMACC, q.b.ARMOR_ACCESSORIES[n]); } s.equipmentBans = eb; }
    if (j.startingStats) s.startingStats = new q.wA({ ...{ hp: 320, mp: 80, strength: 10, constitution: 12, intelligence: 11, luck: 9 }, ...j.startingStats });
    // drive the app's own encoder by loading the state through the reducer ("set") and reading the URL back
    const e2 = await boot();
    const root = e2.doc.getElementById('root'); let f = root[reactKey(root, '__reactContainer$')].stateNode.current;
    while (f && !(typeof f.type === 'function' && f.memoizedState && f.memoizedState.next)) f = f.child;
    const dispatch = f.memoizedState.next.queue.dispatch;
    const conv = x => { const s2 = { ...x }; if (j.soulBans) { s2.soulBans = new e2.q.x1(x.soulBans.bytes); } if (j.equipmentBans) s2.equipmentBans = new e2.q.AA(x.equipmentBans.bytes); if (j.startingStats) s2.startingStats = e2.q.wA.fromBytes(x.startingStats.data); return s2; };
    dispatch({ setting: 'set', value: conv(s) }); await settle(e2);
    out = { input: j, query: e2.w.location.search };
  } else {
    console.error('usage: qol-harness.js dump | patch-log [--rom f] | e2e [--rom f] | decode "<query>" | encode \'<json>\'');
    process.exit(2);
  }
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });

module.exports = { boot, getAppState, serialiseSettings, packBytes, unpackBytes, rleEncode, rleDecode, dump, patchLog, overlap, e2e, disasmRun, syntheticRom };
