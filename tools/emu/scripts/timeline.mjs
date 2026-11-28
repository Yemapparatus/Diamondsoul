// Scenario timeline <file.json>: replays a frame -> keys timeline and checks RAM expectations. Format
// (docs/EMULATOR-TESTS.md "Timeline files"):
// { "frames": 1200, "hangFrames": 180,
//   "timeline": { "900": "A", "904": "none" }            (or [[900, "A"], [904, "none"]])
//   "screenshots": { "600": "logo.png" }                 (or [600, 900]: named t<frame>.png)
//   "watches": [{ "name": "fc", "addr": "0x02000000", "size": 32 }],
//   "loadState": "optional/state.ss0",
//   "expect": [{ "addr": "0x02000010", "size": 8, "op": "==", "value": 1 }] }
import { readFileSync } from 'node:fs';
import path from 'node:path';

const num = (v) => (typeof v === 'string' ? Number(v) : v);

export async function run(emu, opts) {
  const file = opts.positional[0];
  if (!file) throw new Error('usage: run.mjs timeline <file.json>');
  const spec = JSON.parse(readFileSync(path.resolve(file), 'utf8'));
  if (spec.hangFrames != null) await emu.config('hang', spec.hangFrames);
  if (spec.loadState) await emu.loadState(path.resolve(path.dirname(path.resolve(file)), spec.loadState));
  const entries = Array.isArray(spec.timeline) ? spec.timeline : Object.entries(spec.timeline || {});
  for (const [frame, keys] of entries) await emu.timeline(num(frame), keys);
  const shots = Array.isArray(spec.screenshots)
    ? spec.screenshots.map((f) => [f, `t${String(f).padStart(5, '0')}.png`])
    : Object.entries(spec.screenshots || {});
  for (const [frame, name] of shots) await emu.shotAt(num(frame), name);
  for (const w of spec.watches || []) await emu.watch(w.name, num(w.addr), w.size || 32);
  const r = await emu.run(num(spec.frames || 600));
  const results = [];
  for (const e of spec.expect || []) {
    const value = await emu.read(num(e.addr), e.size || 32);
    const want = num(e.value);
    const ok = { '==': value === want, '!=': value !== want, '<': value < want, '<=': value <= want, '>': value > want,
      '>=': value >= want, '&': (value & want) !== 0, '!&': (value & want) === 0 }[e.op || '=='];
    results.push({ ...e, actual: value, ok: !!ok });
  }
  return { pass: !r.fail && results.every((x) => x.ok), frames: r.frame, expect: results,
    screenshots: shots.map(([, n]) => emu.out(n)) };
}
