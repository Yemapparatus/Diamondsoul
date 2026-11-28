// The DiamondSoul card driven like a user in jsdom (tools/node_modules/jsdom), plus server renders, for the review
// findings of the card:
//   UI-1  a number typed key by key ("7", "5", "0") is committed as 750 on blur / Enter, not clamped per key
//   UI-2  the gym route of the Chaos mods names "Chaos core"
//   UI-3  on a page locked by a link every "?" help button of the card still works (no disabled fieldset)
//   UI-6  "Reset" puts the parameters back and leaves the mod on
//   UI-7  with the DEBUG gym on, the preset select says "+ DEBUG gym" and offers to turn the gym off
//   UI-9  the disclosure is named for what it holds and shows the test status note and the test-procedure pointer
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { DiamondCard } from '../src/app/components/DiamondCard';
import { appReducer, initialState, type AppState } from '../src/app/state';
import { DIAMOND_PRESETS, DS_MODS, applyDiamondPreset, dsModStatus, normalizeDiamondSettings, setDiamondModEnabled } from '../src/core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let w: Any;
let doc: Any;
let root: Any;
let React: Any;
let createRoot: Any;
let state: AppState;

function mount(init: AppState, locked = false) {
  function Harness() {
    const [s, dispatch] = React.useReducer(appReducer, init);
    state = s;
    return React.createElement(DiamondCard, { diamond: s.diamond, locked, dispatch });
  }
  root?.unmount();
  const host = doc.createElement('div');
  doc.body.innerHTML = '';
  doc.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(Harness));
}

beforeAll(async () => {
  const { JSDOM } = require(path.join(ROOT, 'tools/node_modules/jsdom'));
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  w = dom.window;
  doc = w.document;
  const g = globalThis as Any;
  for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Node', 'Event', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    try {
      g[k] = w[k];
    } catch {
      Object.defineProperty(g, k, { value: w[k], configurable: true });
    }
  }
  g.IS_REACT_ACT_ENVIRONMENT = false;
  React = await import('react');
  ({ createRoot } = await import('react-dom/client'));
});

afterAll(() => {
  root?.unmount();
  w?.close();
});

const testPreset = (): AppState => ({ ...initialState('', false), diamond: setDiamondModEnabled(applyDiamondPreset('test'), 'doubleHeadhunter', true) });
const field = (ds: string) => doc.querySelector(`[data-ds="${ds}"]`) as Any;
/** One key typed into a focused input: the browser appends it to the current text (or replaces a selection). */
async function key(input: Any, ch: string, replaceAll = false) {
  const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, replaceAll ? ch : input.value + ch);
  input.dispatchEvent(new w.Event('input', { bubbles: true }));
  await sleep(5);
}

describe('DiamondSoul card in jsdom', () => {
  it('UI-1: typing a number key by key keeps the draft and commits it on blur (750 stays 750)', async () => {
    mount(testPreset());
    await sleep(10);
    const t = field('juliusTwin.threshold');
    expect(t.value).toBe('500');
    t.focus();
    await key(t, '7', true);
    expect(t.value).toBe('7'); // not clamped to the minimum (100) while typing
    await key(t, '5');
    expect(t.value).toBe('75');
    await key(t, '0');
    expect(t.value).toBe('750');
    t.blur();
    await sleep(10);
    expect(normalizeDiamondSettings(state.diamond).mods.juliusTwin.params.threshold).toBe(750);
    expect(t.value).toBe('750');
    // Room slots kept free: "10" stays 10 (it became 30); Second Headhunter HP: "50" stays 50 %
    for (const [ds, mod, param, keys, want] of [
      ['greatArmor.swarmReserve', 'greatArmor', 'swarmReserve', '10', 10],
      ['doubleHeadhunter.copyHpPercent', 'doubleHeadhunter', 'copyHpPercent', '50', 50],
    ] as const) {
      const f = field(ds);
      f.focus();
      await key(f, keys[0]!, true);
      for (const ch of keys.slice(1)) await key(f, ch);
      expect(f.value).toBe(keys);
      f.blur();
      await sleep(10);
      expect((normalizeDiamondSettings(state.diamond).mods as Any)[mod].params[param], ds).toBe(want);
    }
    // a scaled field: "1" in Spiral DVD Chaos speed = 1.00 px/frame; Enter commits too
    const sp = field('chaosDvd.speed');
    expect(sp.value).toBe('0.50');
    sp.focus();
    await key(sp, '1', true);
    expect(sp.value).toBe('1'); // not rewritten to "1.00" while typing
    sp.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await sleep(10);
    expect(normalizeDiamondSettings(state.diamond).mods.chaosDvd.params.speed).toBe(100);
    expect(sp.value).toBe('1.00');
    // a value off the step is put on it when committed, and shown so
    t.focus();
    await key(t, '7', true);
    await key(t, '6');
    await key(t, '0');
    expect(doc.querySelector('[data-ds-pending="juliusTwin.threshold"]')?.textContent).toContain('750');
    t.blur();
    await sleep(10);
    expect(t.value).toBe('750');
    // an empty field goes back to the current value
    t.focus();
    await key(t, '', true);
    t.blur();
    await sleep(10);
    expect(t.value).toBe('750');
  });

  it('UI-6: Reset puts the parameters back to their defaults and keeps the mod on', async () => {
    mount(testPreset());
    await sleep(10);
    const t = field('juliusTwin.threshold');
    t.focus();
    await key(t, '900', true);
    t.blur();
    await sleep(10);
    expect(normalizeDiamondSettings(state.diamond).mods.juliusTwin.params.threshold).toBe(900);
    field('juliusTwin.reset').click();
    await sleep(10);
    expect(normalizeDiamondSettings(state.diamond).mods.juliusTwin).toMatchObject({ enabled: true, params: { threshold: 500, twinHp: 500, mode: 'twin', twinHpPercent: 100 } });
    expect(field('juliusTwin.threshold').value).toBe('500'); // the parameters stay shown
  });

  it('UI-3: on a page locked by a link every help button of the card works', async () => {
    mount(testPreset(), true);
    await sleep(10);
    const card = doc.querySelector('.card-diamond');
    expect(card.querySelectorAll('fieldset[disabled]').length).toBe(0);
    const helps = [...card.querySelectorAll('button.help-btn')] as Any[];
    expect(helps.length).toBeGreaterThan(15);
    for (const b of helps) expect(b.matches(':disabled'), b.getAttribute('aria-label')).toBe(false);
    helps[0].click();
    await sleep(5);
    expect(helps[0].getAttribute('aria-expanded')).toBe('true');
    // the controls themselves are locked
    expect(field('juliusTwin.threshold').disabled).toBe(true);
    expect(field('roomEffects.bosses.death')).toBeNull(); // roomEffects is off in the preset: no parameters
    expect(field('greatArmor.roomEffect').disabled).toBe(true);
    expect(field('chaosDvd.enabled').disabled).toBe(true);
  });
});

describe('DiamondSoul card, server render', () => {
  const card = (s: AppState, locked = false) => renderToString(createElement(DiamondCard, { diamond: s.diamond, locked, dispatch: () => {} }));
  const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

  it('UI-2 / UI-9: the gym route names Chaos core; the disclosure holds the route, the test pointer and the status note', () => {
    const html = card(testPreset());
    const t = text(html);
    expect(t).toContain('Boss gym: Chaos core (late loadout).');
    expect(t).not.toContain('Boss gym: Chaos (late loadout)');
    expect(t).toContain('How it works and where to test it');
    expect(t).not.toContain('How it works, how to test it, credit');
    // (a retired mod - Double Balore (second round) - has no row)
    for (const m of DS_MODS.filter((x) => x.retired === undefined)) {
      expect(html).toContain(`data-ds-howto="${m.id}"`);
      expect(html).toContain(`data-ds-status-note="${m.id}"`);
    }
    const note = dsModStatus('chaosDvd').note;
    expect(t).toContain(note.slice(0, 40));
    expect(t).toContain('docs/DIAMONDSOUL.md, section “1. Spiral DVD Chaos”');
  });

  it('UI-7: with the DEBUG gym on, the preset select names it and offers to turn it off', () => {
    const s: AppState = { ...initialState('', false), diamond: setDiamondModEnabled(applyDiamondPreset('test'), 'gym', true) };
    const html = card(s);
    expect(html).toMatch(/<option value="test"[^>]*selected=""[^>]*>DiamondSoul \(test\)(<!-- -->)* \(dev\)(<!-- -->)* \+ boss gym<\/option>/);
    expect(html).toContain('data-ds="preset-gym-note"');
    expect(html).toContain('data-ds="gym-off"');
    // every preset that sets the gym is named (since 2026-10-22: Kaizo Graham, Double Balore (stacked), Death phase 2
    // sickles, Legion corpses)
    expect(html.replace(/<!-- -->/g, '')).toMatch(/the Kaizo Graham one sets it to Graham, the Double Balore \(stacked\) one to Balore, the Death phase 2 sickles one to Death, the Legion one to Legion\), so the ROM is a -DSTEST practice build/);
    expect(DIAMOND_PRESETS.filter((p) => p.setsGym).map((p) => p.id)).toEqual(['test-kaizo-graham', 'test-double-balore-stacked', 'test-death-phase2-sickles', 'test-legion-corpses']);
    const plain = card(testPreset());
    expect(plain).not.toContain('+ boss gym');
    expect(plain).not.toContain('data-ds="preset-gym-note"');
  });
});
