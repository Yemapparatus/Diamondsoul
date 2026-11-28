// The real <App/> rendered in jsdom (tools/node_modules/jsdom), driven like a user: file inputs, clicks, focus.
// Stand-in module Workers replace the Fuse worker (copies the ROM, no Fuse bundle) and the QoL worker (the worker
// module's own handler with a stand-in engine), so no ROM and no third-party code is needed.
//   UI-GEN-1 / CV-5  a result made from another ROM is marked as such (and an unloaded ROM too)
//   UI-A11Y-1        Overview keeps the focused row while its value goes back to the default
//   K1 / UI-PERF-1   the QoL stage shows its progress text while the QoL worker runs
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { FUSE_VERSION } from '../src/engines/fuse/bundle';
import type { QolEngine } from '../src/engines/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => unknown, what: string, ms = 10_000): Promise<void> {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout: ' + what);
    await sleep(5);
  }
}

const counters = { fuse: 0, qol: 0, qolDelayMs: 0 };
let w: Any;
let doc: Any;
let root: Any;
let React: Any;
let createRoot: Any;
let App: Any;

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
  const { handleQolWorkerRequest } = await import('../src/engines/qol/qol.worker');
  const standInQol = (): QolEngine => ({
    patch(rom) {
      const out = rom.slice();
      out[1] = 0x51;
      return out;
    },
  });
  class StandInWorker {
    onmessage: ((ev: Any) => void) | null = null;
    onerror: Any = null;
    onmessageerror: Any = null;
    constructor(
      _url: unknown,
      private readonly opts: { name?: string } = {},
    ) {}
    postMessage(msg: Any) {
      if (this.opts.name === 'qol-engine') {
        setTimeout(() => {
          counters.qol++;
          this.onmessage?.({ data: handleQolWorkerRequest(msg, standInQol) });
        }, counters.qolDelayMs);
        return;
      }
      setTimeout(() => {
        if (msg.type !== 'generate') return;
        counters.fuse++;
        const rom = (msg.request.rom as Uint8Array).slice();
        rom[0] = (rom[0]! + 1) & 255;
        this.onmessage?.({ data: { type: 'result', id: msg.id, version: FUSE_VERSION, bundleSha256: 'x', result: { rom, filename: `aosrand_${msg.request.settings.seed}.gba`, spoiler: ['stand-in'], warnings: [] } } });
      }, 5);
    }
    terminate() {}
  }
  g.Worker = StandInWorker;
  React = await import('react');
  ({ createRoot } = await import('react-dom/client'));
  ({ App } = await import('../src/app/App'));
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(App, { initialSearch: '', storedMute: false, seed: 0 })); // seed 0: the page otherwise opens at a rolled one
  await until(() => doc.getElementById('preset'), 'app rendered');
});

afterAll(() => {
  root?.unmount();
  w?.close();
});

const text = () => doc.body.textContent as string;
const buttons = (label: string): Any[] => [...doc.querySelectorAll('button')].filter((b: Any) => b.textContent === label);
function setSelect(sel: Any, value: string) {
  Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value')!.set!.call(sel, value);
  sel.dispatchEvent(new w.Event('change', { bubbles: true }));
}
async function loadRom(name: string, fill: number) {
  const input = doc.querySelector('input[data-qol="rom"]');
  const bytes = new Uint8Array(0x800000).fill(fill);
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([bytes], name)] }); // Node's File (jsdom's has no arrayBuffer())
  input.dispatchEvent(new w.Event('change', { bubbles: true }));
  await until(() => text().includes(name), 'ROM ' + name);
  await sleep(10);
}
async function confirmUnknownRom() {
  const box = [...doc.querySelectorAll('input[type=checkbox]')].find((c: Any) => c.parentElement?.textContent?.includes('Use this ROM anyway')) as Any;
  if (!box.checked) box.click();
  await sleep(10);
}
async function generate() {
  buttons('Generate ROM')[0].click();
  await until(() => text().includes('ROM ready'), 'result');
}

describe('generated result vs the loaded ROM (UI-GEN-1 / CV-5)', () => {
  it('marks the result when another ROM is loaded or the ROM is unloaded, not when the same ROM is loaded again', async () => {
    setSelect(doc.getElementById('preset'), 'fuse:Normal'); // QoL off: only the Fuse stand-in runs
    await sleep(10);
    await loadRom('first.gba', 0x11);
    await confirmUnknownRom();
    await generate();
    expect(doc.querySelector('[data-stale]')).toBeNull();

    await loadRom('second.gba', 0x22);
    expect(doc.querySelector('[data-stale="rom"]')?.textContent).toMatch(/different input ROM/);
    expect(doc.querySelector('[data-stale="settings"]')).toBeNull();

    await loadRom('first-again.gba', 0x11); // same content as first.gba
    expect(doc.querySelector('[data-stale="rom"]')).toBeNull();

    buttons('Unload')[0].click();
    await until(() => doc.querySelector('[data-stale="rom"]'), 'unloaded note');
    expect(doc.querySelector('[data-stale="rom"]').textContent).toMatch(/unloaded/);
    expect(counters.fuse).toBe(1);
  });
});

describe('Overview keeps the focused row (UI-A11Y-1)', () => {
  it('a non-Basic option set back to its default keeps its row and the focus until focus moves on', async () => {
    setSelect(doc.getElementById('preset'), 'CopperSoul2026');
    await sleep(10);
    doc.querySelector('#tab-Overview').click();
    await sleep(10);
    const sel = doc.getElementById('fo-Overview-weight');
    expect(sel, 'weight is shown in Overview for CopperSoul 2026 (not at its default)').toBeTruthy();
    const def = [...sel.options].find((o: Any) => o.textContent.includes('(default)')).value;
    expect(sel.value).not.toBe(def);
    sel.focus();
    expect(doc.activeElement).toBe(sel);
    setSelect(sel, def); // what ArrowUp/ArrowDown does when it reaches the default
    await sleep(10);
    expect(doc.getElementById('fo-Overview-weight'), 'row still mounted').toBe(sel);
    expect(doc.activeElement, 'focus kept').toBe(sel);
    setSelect(sel, [...sel.options].at(-1).value); // and the user can go on past the default
    await sleep(10);
    expect(doc.activeElement).toBe(sel);
    setSelect(sel, def);
    await sleep(10);
    doc.querySelector('#tab-Overview').focus(); // focus leaves the row: Overview drops it now
    await sleep(10);
    expect(doc.getElementById('fo-Overview-weight')).toBeNull();
  });
});

describe('progress text while the QoL worker runs (K1 / UI-PERF-1)', () => {
  it('shows the QoL stage while the QoL patch is applied in its worker', async () => {
    setSelect(doc.getElementById('preset'), 'CopperSoul2026');
    await sleep(10);
    // the preset's palette (every soul preset's since 2026-11-08) needs its bundled files, which this page has not
    doc.querySelector('input[name="palette"][value="vanilla"]').click();
    await sleep(10);
    await loadRom('third.gba', 0x33);
    await confirmUnknownRom();
    counters.qolDelayMs = 150;
    const before = counters.qol;
    buttons('Generate ROM')[0].click();
    await until(() => text().includes('Applying the CopperSoul QoL patch'), 'QoL progress text', 5000);
    expect(counters.qol).toBe(before); // shown before the worker answered
    await until(() => text().includes('ROM ready'), 'result');
    expect(counters.qol).toBe(before + 1);
    expect(text()).toContain('aosrand_0_(csqol).gba');
  });
});
