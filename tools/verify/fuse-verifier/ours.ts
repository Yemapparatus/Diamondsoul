// Throwaway verifier script: run configs through OUR adapter (src/engines/fuse) in ONE process/engine.
// usage: vite-node ours.ts -- <configs.json> <out.jsonl> [--shuffle SEED] [--fail-every K] [--concurrency C] [--fresh-engine]
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createFuseEngine, type FuseCoreEngine } from '../../../src/engines/fuse/index';
import { relink } from '../../../src/engines/fuse/relink/index';

const args = process.argv.slice(2).filter((a) => a !== '--');
const [cfgPath, outPath] = args;
const opt = (k: string): string | undefined => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const shuffleSeed = opt('--shuffle');
const failEvery = Number(opt('--fail-every') ?? 0);
const conc = Number(opt('--concurrency') ?? 1);
const freshEngine = args.includes('--fresh-engine');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..');
const bundleText = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8');
const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM as string));
const sha1 = (b: Uint8Array): string => createHash('sha1').update(b).digest('hex');

interface Cfg { id: string; seed: number; options: Record<string, string>; userPatches?: Array<{ name: string; path: string; when?: string }>; patchMode?: 'ips' | 'relink'; romKind?: string }
let configs = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Cfg[];
if (shuffleSeed) {
  let x = Number(shuffleSeed) | 0 || 1;
  const r = (): number => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
  for (let i = configs.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [configs[i], configs[j]] = [configs[j], configs[i]]; }
}

function patchesOf(c: Cfg) {
  if (!c.userPatches || !c.userPatches.length) return undefined;
  const files = c.userPatches.map((p) => ({ name: p.name, bytes: new Uint8Array(fs.readFileSync(p.path)), when: p.when }));
  const mode = c.patchMode ?? (files[0].name.toLowerCase().endsWith('.ips') ? 'ips' : 'relink');
  if (mode === 'ips') return { mode: 'ips' as const, before: files.filter((f) => (f.when ?? 'before') === 'before').map(({ name, bytes }) => ({ name, bytes })), after: files.filter((f) => f.when === 'after').map(({ name, bytes }) => ({ name, bytes })) };
  return { mode: 'relink' as const, objects: files.map(({ name, bytes }) => ({ name, bytes })) };
}

async function runOne(engine: FuseCoreEngine, c: Cfg) {
  const t0 = Date.now();
  const input = c.romKind === 'zero' ? new Uint8Array(0x800000) : rom;
  try {
    const r = await engine.generate({ rom: input, settings: { seed: c.seed, options: c.options }, patches: patchesOf(c) });
    return { id: c.id, ok: true, sha1: sha1(r.rom), size: r.rom.length, filename: r.filename, lines: r.spoiler, warnings: r.warnings, ms: Date.now() - t0 };
  } catch (e) {
    const err = e as { code?: string; message?: string; fuseClass?: string; spoiler?: string[] };
    return { id: c.id, ok: false, code: err.code, error: err.message, fuseClass: err.fuseClass, lines: err.spoiler ?? [], ms: Date.now() - t0 };
  }
}

const main = async (): Promise<void> => {
  let engine = await createFuseEngine({ bundleText, relink });
  fs.writeFileSync(outPath, '');
  let k = 0;
  for (let i = 0; i < configs.length; i += conc) {
    const batch = configs.slice(i, i + conc);
    if (freshEngine && i > 0) engine = await createFuseEngine({ bundleText, relink });
    const recs = await Promise.all(batch.map((c) => runOne(engine, c)));
    for (const rec of recs) {
      fs.appendFileSync(outPath, JSON.stringify(rec) + '\n');
      console.log(`${rec.id} ${rec.ok ? (rec as { sha1: string }).sha1.slice(0, 12) : 'ERR ' + rec.error} ${rec.ms}ms`);
    }
    k += batch.length;
    if (failEvery && k % failEvery < conc) {
      const f = await runOne(engine, { id: 'FAIL', seed: 7, options: {}, romKind: 'zero' });
      console.log(`  injected failing generation -> ${f.ok ? 'ok?!' : f.code + ' ' + f.error}`);
    }
  }
};
main().catch((e) => { console.error(e); process.exit(1); });
