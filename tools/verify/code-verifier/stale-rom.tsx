// Throwaway verifier (code-verifier): does the Generate result go stale when a DIFFERENT ROM is loaded afterwards?
// Renders the real <App/> in jsdom; a fake module Worker stands in for the Fuse worker (synthetic ROMs, no ROM bytes).
// usage: npx vite-node tools/verify/code-verifier/stale-rom.tsx
import { counter } from './stale-setup';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../../../src/app/App';
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const w = (globalThis as Any).window;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, what: string, ms = 10000) {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout: ' + what);
    await sleep(10);
  }
}

async function main() {
  const root = createRoot(w.document.getElementById('root'));
  root.render(React.createElement(App, { initialSearch: '', storedMute: false }));
  await sleep(50);
  const doc = w.document;
  const text = () => doc.body.textContent as string;
  const romInput = () => doc.querySelector('input[data-qol="rom"]');
  const loadRom = async (name: string, fill: number) => {
    const bytes = new Uint8Array(0x800000).fill(fill);
    const input = romInput();
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([bytes], name)] });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
    await until(() => text().includes(name), 'rom ' + name);
  };
  // Fuse-only preset, so no QoL engine is needed for this UI check.
  const preset = doc.getElementById('preset');
  preset.value = 'fuse:Normal';
  preset.dispatchEvent(new w.Event('change', { bubbles: true }));
  await sleep(20);

  await loadRom('first.gba', 0x11);
  const confirm = [...doc.querySelectorAll('input[type=checkbox]')].find((c: Any) => c.parentElement?.textContent?.includes('Use this ROM anyway')) as Any;
  confirm.click();
  await sleep(20);
  const genBtn = [...doc.querySelectorAll('button')].find((b: Any) => b.textContent === 'Generate ROM') as Any;
  genBtn.click();
  await until(() => text().includes('ROM ready'), 'result');
  const crcBefore = (doc.querySelector('.result .mono + .muted .mono') ?? doc.querySelectorAll('.result .mono')[1])?.textContent;
  console.log('after generating from first.gba: result shown =', text().includes('ROM ready'), ', output CRC32 shown =', crcBefore);

  await loadRom('second.gba', 0x22);
  await sleep(50);
  console.log('after loading second.gba: ROM card shows second.gba =', text().includes('second.gba'));
  console.log('  old result still offered (Download ROM button) =', [...doc.querySelectorAll('button')].some((b: Any) => b.textContent === 'Download ROM'));
  console.log('  stale note shown =', text().includes('Settings changed since this ROM was made'));
  console.log('  generations run =', counter.generated);
  root.unmount();
  process.exit(0);
}
void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
