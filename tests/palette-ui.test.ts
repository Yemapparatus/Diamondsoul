// The Palette card: the choices with their artists' credit next to them (JonataGuitar; Masked Dedede, based on v1.0 by
// JonataGuitar), the footer credit, the summary, and (jsdom) the public-build path where a patch file is missing
// (Symphony of the Colors v1.0: the user picks their own copy; Masked Dedede's version: another palette), a failed load
// of the bundled file with its retry, and a locked page. No ROM needed.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { App } from '../src/app/App';
import { GenerateCard } from '../src/app/components/GenerateCard';
import { describeError } from '../src/app/helpers';
import type { RomController } from '../src/app/useRom';
import { PALETTES, applyCombinedPreset, encodeShareQuery, identifyRom } from '../src/core';
import type { CombinedSettings } from '../src/engines/types';
import { PaletteError } from '../src/engines/palette/index';
import { plainPreset } from './helpers/plain-preset';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const MOD = PALETTES[0]!;
const ALT = PALETTES.find((m) => m.id === 'symphonyAlt')!;
const render = (search = '') => renderToString(createElement(App, { initialSearch: search, storedMute: false }));
/** The palette radio with value `v`: checked or not (React writes `checked` before `value`). */
const radioTag = (html: string, v: string) => html.match(new RegExp(`<input type="radio" name="palette"[^>]*value="${v}"[^>]*>`))?.[0] ?? '';
const textOf = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const sym = (id: string, seed = 99): CombinedSettings => {
  const s = { ...applyCombinedPreset(id), palette: 'symphony' as const };
  s.fuse.seed = seed;
  return s;
};

// What the loader answers: queued answers first, then `fallback` (a public build: the bundled "patch" is the stub).
const bundle = vi.hoisted(() => ({ queue: [] as Any[], fallback: { state: 'missing' } as Any, calls: 0 }));
vi.mock('../src/engines/palette/browser', () => ({
  bundledPaletteStatus: async () => {
    bundle.calls++;
    return bundle.queue.shift() ?? bundle.fallback;
  },
  loadBundledPalette: async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor-stub', MOD.vendorPath))),
}));

describe('server render', () => {
  it('shows the Palette choice with the credit next to it, and JonataGuitar and Masked Dedede in the footer', () => {
    const html = render(); // the default preset, DiamondSoul, sets Symphony of the Colors (Masked Dedede’s version)
    const text = textOf(html);
    expect(html).toContain('id="palette-h"');
    expect(radioTag(html, 'symphonyAlt')).toContain('checked=""');
    expect(radioTag(html, 'symphony')).not.toContain('checked');
    expect(radioTag(html, 'vanilla')).not.toContain('checked');
    expect(textOf(html)).toMatch(/Palette Symphony of the Colors \(Masked Dedede’s version\) \(by Masked Dedede, based on v1\.0 by JonataGuitar\) DiamondSoul/);
    // with the palette off (a CopperSoul 2026 link without pal=): Vanilla is checked and the summary says there is no palette mod
    const off = render('?' + encodeShareQuery(plainPreset('CopperSoul2026')));
    expect(radioTag(off, 'vanilla')).toContain('checked=""');
    expect(radioTag(off, 'symphony')).not.toContain('checked');
    expect(radioTag(off, 'symphonyAlt')).not.toContain('checked');
    expect(textOf(off)).toMatch(/Palette no palette mod Output/); // Generate summary: not "vanilla"
    expect(off).not.toContain('data-palette="file"'); // no file area while the mod is off
    // each mod with its version in the title and the credit next to it, then our description
    expect(text).toContain(`Symphony of the Colors v1.0 — palette mod by JonataGuitar ${MOD.description}`);
    expect(text).toContain(`Symphony of the Colors (Masked Dedede’s version) — palette mod by Masked Dedede, based on v1.0 by JonataGuitar ${ALT.description}`);
    expect(ALT.description).toMatch(/^A newer version of Symphony of the Colors v1\.0 /);
    expect(text).not.toContain('Version 1.0');
    // the QoL rules are the QoL patch's, not the randomizer's
    expect(text).toContain('stay exactly as the randomizer and the QoL patch made them');
    expect(text).toMatch(/These palette mods are the work of JonataGuitar and Masked Dedede , who recolored the game’s palettes for them\. All credit for these colors goes to them\./);
    expect(html).toContain('data-palette="credit"');
    const byline = /data-palette="credit">([\s\S]*?)<\/p>/.exec(html)![1]!;
    for (const who of ['JonataGuitar', 'Masked Dedede']) expect(byline).toContain(`<strong>${who}</strong>`);
    // the footer: JonataGuitar for v1.0, Masked Dedede for their version based on it
    expect(text).toContain(
      'JonataGuitar made the palette mod Symphony of the Colors v1.0 . The Symphony of the Colors v1.0 option applies it, and Masked Dedede’s version, the default palette, is based on it: every color v1.0 changes is JonataGuitar’s work.',
    );
    expect(text).toContain(
      'Masked Dedede made the palette mod Symphony of the Colors (Masked Dedede’s version), based on v1.0 by JonataGuitar . It is the default palette here: the colors it changes beyond v1.0, and the extra sprite sheet it edits, are Masked Dedede’s work.',
    );
    expect(text).not.toMatch(/Jup’s|Jup's|older version/);
    // accurate also when Fuse's own Palette Random keeps some colors
    expect(text).toContain('every color v1.0 changes is JonataGuitar’s work');
    expect(text).not.toContain('every recolored palette');
    for (const who of ['fusecv', 'dacoyaqi', 'abyssonym']) expect(text).toContain(who);
  });

  it('the summary names Fuse’s own Palette Random when no mod is chosen', () => {
    const s = applyCombinedPreset('fuse:SGLive2022');
    s.fuse.seed = 3;
    const text = textOf(render('?' + encodeShareQuery(s)));
    expect(text).toContain('Palette no palette mod (Fuse Palette Random: Mode1.5)');
  });

  it('a link with pal=soc selects the mod (locked with the other settings) and names it in the summary', () => {
    const html = render('?' + encodeShareQuery(sym('CopperSoul2026')));
    expect(radioTag(html, 'symphony')).toContain('checked=""');
    expect(html).toMatch(/<fieldset class="order-options palette-options" disabled=""/);
    expect(textOf(html)).toContain('Palette Symphony of the Colors v1.0 (by JonataGuitar)');
    // pal=soa: Masked Dedede's version
    const alt = render('?' + encodeShareQuery({ ...sym('CopperSoul2026'), palette: 'symphonyAlt' }));
    expect(radioTag(alt, 'symphonyAlt')).toContain('checked=""');
    expect(textOf(alt)).toContain('Palette Symphony of the Colors (Masked Dedede’s version) (by Masked Dedede, based on v1.0 by JonataGuitar)');
  });

  it('describes palette errors readably', () => {
    expect(describeError(new PaletteError('NOT_INCLUDED', 'x')).title).toBe('The palette mod needs its patch file');
    expect(describeError(new PaletteError('WRONG_PATCH', 'x')).title).toBe('That is a different patch');
    expect(describeError(new PaletteError('WRONG_ROM', 'x'))).toMatchObject({ title: 'The palette mod needs the clean USA ROM', code: 'WRONG_ROM' });
  });

  it('Generate explains what the palette mod still needs, with the locked-page wording on a locked page', () => {
    const unclean = { ...identifyRom(new Uint8Array(0x800000)), isCleanUsa: false };
    const romCtl = (identity: Any) => ({ rom: { name: 'x.gba', bytes: new Uint8Array(0), identity, source: 'file' }, confirmUnclean: true }) as unknown as RomController;
    const reasons = (props: Partial<Parameters<typeof GenerateCard>[0]>) =>
      textOf(
        renderToString(
          createElement(GenerateCard, {
            rom: romCtl(unclean),
            settings: sym('CopperSoul2026'),
            settingsKey: '',
            presetId: null,
            blockedReason: null,
            locked: false,
            dispatch: () => {},
            ...props,
          }),
        ),
      );
    expect(reasons({})).toContain('The Symphony of the Colors palette mod needs the clean USA ROM: load it, or set the palette to Vanilla.');
    expect(reasons({ locked: true })).toContain('The Symphony of the Colors palette mod needs the clean USA ROM: load it, or unlock the settings and set the palette to Vanilla.');
    expect(reasons({ paletteFileNeeded: true })).toContain('Choose the Symphony of the Colors .bps file in the Palette section (this build does not include it), or set the palette to Vanilla.');
    expect(reasons({ paletteFileNeeded: true, locked: true })).toContain(
      'Choose the Symphony of the Colors .bps file in the Palette section (this build does not include it), or unlock the settings and set the palette to Vanilla.',
    );
    expect(reasons({})).not.toContain('.bps file');
    // Masked Dedede's version has no published file to choose: another palette is the way on
    const alt = { ...sym('CopperSoul2026'), palette: 'symphonyAlt' as const };
    expect(reasons({ settings: alt })).toContain('The Symphony of the Colors palette mod needs the clean USA ROM: load it, or set the palette to Vanilla.');
    expect(reasons({ settings: alt, paletteFileNeeded: true })).toContain('This build does not include the Symphony of the Colors (Masked Dedede’s version) palette mod: choose another palette.');
    expect(reasons({ settings: alt, paletteFileNeeded: true, locked: true })).toContain(
      'This build does not include the Symphony of the Colors (Masked Dedede’s version) palette mod: unlock the settings and choose another palette.',
    );
    expect(reasons({ settings: alt, paletteFileNeeded: true })).not.toContain('.bps file');
    const generateButton = (props: Partial<Parameters<typeof GenerateCard>[0]>) =>
      renderToString(
        createElement(GenerateCard, {
          rom: romCtl({ ...unclean, crc32: MOD.sourceCrc32, isCleanUsa: true }),
          settings: sym('CopperSoul2026'),
          settingsKey: '',
          presetId: null,
          blockedReason: null,
          locked: false,
          dispatch: () => {},
          ...props,
        }),
      ).match(/<button[^>]*data-qol="action:download"[^>]*>/)![0];
    expect(generateButton({})).not.toContain('disabled');
    expect(generateButton({ paletteFileNeeded: true })).toContain('disabled=""');
  });
});

// ---------------------------------------------------------------------------------------------------------
// jsdom: the public-build path, a failed load, a locked page
// ---------------------------------------------------------------------------------------------------------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => unknown, what: string, ms = 10_000): Promise<void> {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout: ' + what);
    await sleep(5);
  }
}

describe('Palette card in the page (jsdom)', () => {
  let w: Any;
  let doc: Any;
  let React: Any;
  let createRoot: Any;
  let PageApp: Any;
  const roots: Any[] = [];

  beforeAll(async () => {
    const { JSDOM } = require(path.join(ROOT, 'tools/node_modules/jsdom'));
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
    w = dom.window;
    doc = w.document;
    const g = globalThis as Any;
    for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Node', 'Event', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'location', 'history']) {
      try {
        g[k] = w[k];
      } catch {
        Object.defineProperty(g, k, { value: w[k], configurable: true });
      }
    }
    g.IS_REACT_ACT_ENVIRONMENT = false;
    React = await import('react');
    ({ createRoot } = await import('react-dom/client'));
    ({ App: PageApp } = await import('../src/app/App'));
  });
  afterAll(() => {
    for (const r of roots) r.unmount();
    w?.close();
  });

  /** A fresh page in its own host element; queries are scoped to it. */
  async function mount(search = '') {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    root.render(React.createElement(PageApp, { initialSearch: search, storedMute: false }));
    await until(() => host.querySelector('#palette-h'), 'palette card');
    const q = (sel: string) => host.querySelector(sel);
    return {
      host,
      q,
      text: () => host.textContent as string,
      radio: (v: string) => q(`input[name="palette"][value="${v}"]`),
      reasons: () => [...host.querySelectorAll('.reasons li')].map((li: Any) => li.textContent as string),
      async pick(name: string, bytes: Uint8Array) {
        const input = q('[data-palette="file"] input[type="file"]');
        expect(input, 'file picker').toBeTruthy();
        Object.defineProperty(input, 'files', { configurable: true, value: [new File([bytes], name)] });
        input.dispatchEvent(new w.Event('change', { bubbles: true }));
      },
    };
  }
  const NEED_FILE = 'Choose the Symphony of the Colors .bps file in the Palette section (this build does not include it), or set the palette to Vanilla.';
  const ALT_MISSING = 'This build does not include the Symphony of the Colors (Masked Dedede’s version) palette mod: choose another palette.';

  it('the file is not bundled: asks for the .bps file, keeps Generate disabled until it is chosen, refuses other files with the reason', async () => {
    bundle.queue = [];
    bundle.fallback = { state: 'missing' };
    const p = await mount();
    // the default, the alternate: not included, nothing to choose, Generate waits for another palette
    await until(() => p.text().includes('This build does not include Symphony of the Colors (Masked Dedede’s version). Choose another palette.'), 'alternate not included');
    expect(p.q('[data-palette="file"] input[type="file"]')).toBeNull();
    expect(p.reasons()).toContain(ALT_MISSING);
    p.radio('symphony').click();
    await until(() => p.text().includes('This build does not include the patch file'), 'missing-file notice');
    expect(p.text()).toContain(MOD.originalFileName);
    expect(p.q('[data-palette="symphony"]').className).toContain('is-selected');
    expect(p.reasons()).toContain(NEED_FILE);
    expect(p.reasons()).not.toContain(ALT_MISSING);

    // the mod's IPS release is recognised and pointed to the .bps release
    await p.pick('Symphony of the Colors v1.0.ips', Uint8Array.from([...Buffer.from('PATCH'), ...Buffer.from('EOF')]));
    await until(() => p.q('[data-palette="file"] [role="alert"]'), 'error');
    expect(p.q('[data-palette="file"] [role="alert"]').textContent).toMatch(
      /Symphony of the Colors v1\.0\.ips: This is an IPS patch, not a BPS patch\. If it is the IPS release of Symphony of the Colors, choose the \.bps release instead/,
    );
    expect(p.reasons()).toContain(NEED_FILE);

    await p.pick('soc.bps', new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor', MOD.vendorPath))));
    await until(() => p.text().includes('Using your file'), 'accepted file');
    expect(p.text()).toContain('soc.bps');
    expect(p.q('[data-palette="file"] [role="alert"]')).toBeNull();
    expect(p.reasons()).not.toContain(NEED_FILE);
    // the summary names the mod; the share link carries it
    expect(p.text()).toContain('Symphony of the Colors v1.0 (by JonataGuitar)');
    expect(p.q('#share-url').value).toContain('&pal=soc&');
    // the user's .bps file is Symphony of the Colors': the alternate does not take it
    p.radio('symphonyAlt').click();
    await until(() => p.reasons().includes(ALT_MISSING), 'alternate still not included');
    expect(p.text()).not.toContain('Using your file');
    expect(p.q('#share-url').value).toContain('&pal=soa&');
    p.radio('symphony').click();
    await until(() => p.text().includes('Using your file'), 'the file is back for Symphony of the Colors');

    [...p.host.querySelectorAll('[data-palette="file"] button')].find((b: Any) => b.textContent === 'Remove').click();
    await until(() => !p.text().includes('Using your file'), 'removed');
    expect(p.reasons()).toContain(NEED_FILE);
    p.radio('vanilla').click();
    await until(() => !p.q('[data-palette="file"]'), 'picker hidden for vanilla');
    expect(p.reasons()).not.toContain(NEED_FILE);
    expect(p.q('#share-url').value).not.toContain('pal=');
  });

  it('a failed load is reported as such, with Try again and the picker; a bundled file leaves no empty file area', async () => {
    // the first answer is for the default (the alternate), the second for Symphony of the Colors
    bundle.queue = [{ state: 'bundled' }, { state: 'failed', message: 'Could not load the Symphony of the Colors patch file (HTTP 404).' }];
    bundle.fallback = { state: 'bundled' };
    const calls = bundle.calls;
    const p = await mount();
    await until(() => bundle.calls - calls === 1, 'the alternate asked');
    await sleep(20);
    expect(p.q('[data-palette="file"]')).toBeNull();
    p.radio('symphony').click();
    await until(() => p.q('[data-palette="load-failed"]'), 'load-failed notice');
    expect(p.q('[data-palette="load-failed"]').textContent).toContain('Could not load the Symphony of the Colors patch file (HTTP 404). Try again, or choose your own copy of');
    expect(p.text()).not.toContain('This build does not include the patch file');
    expect(p.q('[data-palette="file"] input[type="file"]')).toBeTruthy();
    // generating would try the bundled file again, so it is not blocked
    expect(p.reasons()).not.toContain(NEED_FILE);
    [...p.host.querySelectorAll('[data-palette="file"] button')].find((b: Any) => b.textContent === 'Try again').click();
    await until(() => !p.q('[data-palette="file"]'), 'bundled after retry: no file area');
    expect(bundle.calls - calls).toBe(3);
    expect(p.q('.palette-file')).toBeNull();
  });

  it('a failed load of the alternate offers Try again but no picker', async () => {
    bundle.queue = [{ state: 'failed', message: 'Could not load the Symphony of the Colors patch file (HTTP 404).' }];
    bundle.fallback = { state: 'bundled' };
    const p = await mount();
    await until(() => p.q('[data-palette="load-failed"]'), 'load-failed notice');
    expect(p.q('[data-palette="load-failed"]').textContent).toBe('Could not load the Symphony of the Colors patch file (HTTP 404). Try again, or choose another palette.');
    expect(p.q('[data-palette="file"] input[type="file"]')).toBeNull();
    expect(p.reasons().join(' ')).not.toContain('does not include');
    [...p.host.querySelectorAll('[data-palette="file"] button')].find((b: Any) => b.textContent === 'Try again').click();
    await until(() => !p.q('[data-palette="file"]'), 'bundled after retry: no file area');
  });

  it('a locked page opened with pal=soc in a build without the file: the banner and Generate say how to go on', async () => {
    bundle.queue = [];
    bundle.fallback = { state: 'missing' };
    const p = await mount('?' + encodeShareQuery(sym('CopperSoul2026', 5)));
    await until(() => p.text().includes('This build does not include the patch file'), 'missing-file notice');
    const banner = () => p.q('.lock-banner').textContent as string;
    expect(banner()).toContain('You can still load a ROM, add patch files, choose the Symphony of the Colors .bps file (this build does not include it) and generate.');
    expect(p.reasons()).toContain(
      'Choose the Symphony of the Colors .bps file in the Palette section (this build does not include it), or unlock the settings and set the palette to Vanilla.',
    );
    expect(p.q('fieldset.palette-options').disabled).toBe(true);
    await p.pick('soc.bps', new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor', MOD.vendorPath))));
    await until(() => p.text().includes('Using your file'), 'accepted file on a locked page');
    expect(banner()).toContain('You can still load a ROM, add patch files and generate.');
    expect(p.reasons().join(' ')).not.toContain('.bps file');
  });
});
