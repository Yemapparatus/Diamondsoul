// Throwaway: jsdom globals + fake Fuse worker for stale-rom.tsx (imported first).
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const { JSDOM } = require(path.join(process.cwd(), 'tools/node_modules/jsdom'));
const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
const w = dom.window as Any;
const g = globalThis as Any;
for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'location', 'history']) {
  try { g[k] = w[k]; } catch { Object.defineProperty(g, k, { value: w[k], configurable: true }); }
}
g.IS_REACT_ACT_ENVIRONMENT = false;
export const counter = { generated: 0 };
class FakeWorker {
  onmessage: ((ev: Any) => void) | null = null;
  onerror: Any = null;
  onmessageerror: Any = null;
  constructor(_url: unknown, _opts: unknown) {}
  postMessage(msg: Any) {
    setTimeout(() => {
      if (msg.type === 'generate') {
        counter.generated++;
        const rom = msg.request.rom as Uint8Array;
        this.onmessage?.({ data: { type: 'result', id: msg.id, version: '20260913', bundleSha256: 'x', result: { rom, filename: `aosrand_${msg.request.settings.seed}.gba`, spoiler: ['fake'], warnings: [] } } });
      }
    }, 5);
  }
  terminate() {}
}
g.Worker = FakeWorker;

export {};
