// The DiamondSoul card with Kaizo Graham (fusecv), driven in jsdom: where the patch file comes from, the clear
// "needs the file" state with a picker when the build has none, a file the player loads (checked, then used), and
// the notes the other Graham switches show: Graham always faster is switched off with "Not combined with Kaizo
// Graham"; the final-form speed is Kaizo Graham's own setting (the speed roll never changes bosses, so it has no note
// any more). docs/DIAMONDSOUL.md "Kaizo Graham".
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { DiamondCard } from '../src/app/components/DiamondCard';
import { appReducer, initialState, type AppState } from '../src/app/state';
import { applyDiamondPreset, setDiamondModEnabled } from '../src/core';
import { addRelinkPatchFile, clearRelinkPatchStore, relinkPatchFile } from '../src/engines/diamond/relinkAdapter/patches';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const TAR = path.join(ROOT, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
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
  clearRelinkPatchStore();
});
beforeEach(() => clearRelinkPatchStore());

const withKaizo = (): AppState => ({ ...initialState('', false), diamond: setDiamondModEnabled(setDiamondModEnabled({ enabled: true }, 'kaizoGraham', true), 'enemySpeed', true) });
const q = (sel: string) => doc.querySelector(sel) as Any;
const text = () => (doc.body.textContent as string).replace(/\s+/g, ' ');

describe('DiamondSoul card: Kaizo Graham', () => {
  it('without the patch file: a clear notice (which file, where to put it) and a picker, also on a locked page', async () => {
    // here the bundled file cannot be fetched (no page server), like a build without it
    mount(withKaizo(), true);
    for (let i = 0; i < 50 && !q('[data-ds-relink-state="missing"]'); i++) await sleep(20);
    expect(q('[data-ds-relink-state="missing"]')).toBeTruthy();
    expect(text()).toContain("Needs fusecv’s graham_kaizo20250930.tar, which this build does not include: load your copy here.");
    const pick = q('[data-ds="kaizoGraham.relinkFile"]');
    expect(pick).toBeTruthy();
    expect(pick.disabled).toBe(false); // loading a file changes no setting
    expect(q('label.file-pick').textContent).toContain('Load graham_kaizo20250930.tar');
  });

  it('a file the player loads is checked: a wrong one is refused with the reason, the published one is used', async () => {
    mount(withKaizo());
    for (let i = 0; i < 50 && !q('[data-ds-relink-state="missing"]'); i++) await sleep(20);
    const pick = q('[data-ds="kaizoGraham.relinkFile"]');
    const choose = async (name: string, bytes: Uint8Array) => {
      const file = new w.File([bytes], name);
      if (typeof file.arrayBuffer !== 'function') file.arrayBuffer = async () => bytes.slice().buffer;
      Object.defineProperty(pick, 'files', { value: [file], configurable: true });
      pick.dispatchEvent(new w.Event('change', { bubbles: true }));
      for (let i = 0; i < 50; i++) {
        await sleep(20);
        if (q('[data-ds-relink-error="kaizoGraham"]') || q('[data-ds-relink-state="ready"]')) break;
      }
    };
    await choose('graham_kaizo20250930.tar', new Uint8Array(1000));
    expect(q('[data-ds-relink-error="kaizoGraham"]').textContent).toContain('graham_kaizo20250930.tar is not a relink patch (graham_kaizo20250930.tar: Invalid size)');
    expect(relinkPatchFile('graham_kaizo20250930')).toBeUndefined();
    await choose('my copy.tar', new Uint8Array(fs.readFileSync(TAR)));
    expect(q('[data-ds-relink-state="ready"]').textContent).toContain('your file my copy.tar');
    expect(relinkPatchFile('graham_kaizo20250930')).toMatchObject({ source: 'user', name: 'my copy.tar' });
    // Remove forgets it (the bundled one, if any, comes back)
    q('[data-ds="kaizoGraham.relinkFile.remove"]').click();
    for (let i = 0; i < 50 && q('[data-ds-relink-state="ready"]'); i++) await sleep(20);
    expect(relinkPatchFile('graham_kaizo20250930')).toBeUndefined();
  });

  it('with the file in the build: says so; no Graham always faster row (retired); the final-form speed setting', async () => {
    addRelinkPatchFile({ name: 'graham_kaizo20250930.tar', bytes: new Uint8Array(fs.readFileSync(TAR)) }, 'bundled');
    const s = withKaizo();
    s.diamond = setDiamondModEnabled(s.diamond, 'grahamSpeed', true); // retired: stays off
    mount(s);
    await sleep(50);
    expect(q('[data-ds-relink-state="ready"]').textContent).toContain('included in this build');
    // Graham always faster is retired (2026-10-22): no row, no exclusion note
    expect(q('[data-ds="grahamSpeed.enabled"]')).toBeNull();
    expect(q('[data-ds-excluded="grahamSpeed"]')).toBeNull();
    // the speed roll has no Kaizo note any more (bosses are never rolled)
    expect(q('[data-ds-while="enemySpeed.kaizoGraham"]')).toBeNull();
    // the version select offers the test version in a dev build
    const sel = q('[data-ds="kaizoGraham.variant"]');
    expect([...sel.options].map((o: Any) => o.value)).toEqual(['final', 'phase2', 'finalPhase2']);
    // the final-form speed: +25 % by default, the normal-speed comparison in a dev build
    const fs2 = q('[data-ds="kaizoGraham.finalSpeed"]');
    expect([...fs2.options].map((o: Any) => o.value)).toEqual(['25', 'off']);
    expect(fs2.value).toBe('25');
    // switching Kaizo Graham off brings no Graham always faster switch back
    q('[data-ds="kaizoGraham.enabled"]').click();
    await sleep(30);
    expect(q('[data-ds="grahamSpeed.enabled"]')).toBeNull();
    expect(state.diamond?.mods?.grahamSpeed?.enabled).not.toBe(true);
  });

  it('the Graham test preset is in the dev preset list and sets the gym ("Test: Graham +Speed" is gone)', async () => {
    mount({ ...initialState('', false), diamond: applyDiamondPreset('test') });
    for (let i = 0; i < 50 && !q('[data-ds="preset"]'); i++) await sleep(20);
    const sel = q('[data-ds="preset"]');
    const opts = [...sel.options].map((o: Any) => o.textContent as string);
    expect(opts).toContain('Test: Kaizo Graham (dev)');
    expect(opts).not.toContain('Test: Graham +Speed (dev)');
    const setter = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value')!.set!;
    setter.call(sel, 'test-kaizo-graham');
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    await sleep(30);
    expect(state.diamond?.mods?.gym).toMatchObject({ enabled: true, params: expect.objectContaining({ autoTarget: 'graham', loadout: 'late' }) });
    expect(state.diamond?.mods?.kaizoGraham?.enabled).toBe(true);
    expect(q('[data-ds="preset"]').value).toBe('test-kaizo-graham');
  });

  it('server render (first paint): the row says it is looking for the file', () => {
    const html = renderToString(createElement(DiamondCard, { diamond: withKaizo().diamond, locked: false, dispatch: () => undefined }));
    expect(html).toContain('data-ds-relink-state="loading"');
    expect(html).toContain('data-ds-credit="kaizoGraham"');
    expect(html.replace(/<!-- -->/g, '')).toContain('fusecv (the Kaizo Graham patch and fights (the published relink objects, linked unchanged))');
  });
});
