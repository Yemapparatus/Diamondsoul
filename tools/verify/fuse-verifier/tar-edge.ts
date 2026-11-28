// Throwaway verifier script: our parseTar vs the original TarArchive (relink-oracle internals) on overflow sizes.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseTar } from '../../../src/engines/fuse/relink/tar';
import { loadRelinkFiles } from '../../../src/engines/fuse/relink/load';
import { buildTar } from '../../../src/engines/fuse/relink/elf-builder';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const oracle = require(path.join(ROOT, 'tools/re/relink-oracle.js'));
const elf = new Uint8Array(fs.readFileSync(path.join(ROOT, 'research/sdk/obj/game_uptime.o')));

function ours(b: Uint8Array): unknown {
  try { return parseTar(b).map((m) => ({ name: m.name, len: m.data.length })); } catch (e) { return { error: (e as Error).message, cls: (e as { javaClass?: string }).javaClass }; }
}
const main = async (): Promise<void> => {
  const s = await oracle.internals();
  const cases: Array<[string, Uint8Array]> = [];
  for (const sizeField of ['17777777777\0', '17777777000\0', '17777776000\0', '10000000000\0', '7777777777\0', '17777777777 ']) {
    const t = buildTar([{ name: 'a.o', data: elf, sizeField }]);
    cases.push([`first member size ${JSON.stringify(sizeField)}`, t]);
    const t2 = buildTar([{ name: 'z.o', data: elf }, { name: 'a.o', data: elf, sizeField }]);
    cases.push([`second member size ${JSON.stringify(sizeField)}`, t2]);
  }
  let diffs = 0;
  for (const [name, b] of cases) {
    const o = s.parseTar(b);
    const oo = o.error ? { error: o.error.message, cls: o.error.cls } : o.map((m: { name: string; data: Uint8Array }) => ({ name: m.name, len: m.data.length }));
    const u = ours(b);
    const same = JSON.stringify(oo) === JSON.stringify(u);
    if (!same) diffs++;
    console.log(`${same ? 'SAME' : 'DIFF'} ${name}\n   original: ${JSON.stringify(oo)}\n   ours:     ${JSON.stringify(u)}`);
    if (!same) {
      const lr = loadRelinkFiles([{ name: 'x.tar', bytes: b }]);
      console.log(`   ours loadRelinkFiles: entries=${JSON.stringify(lr.entries.map((e) => e.kind === 'archive' ? { a: e.name, m: e.members.map((m) => m.name) } : e.name))} log=${JSON.stringify(lr.log)}`);
    }
  }
  s.close();
  console.log(`diffs: ${diffs}/${cases.length}`);
};
main().catch((e) => { console.error(e); process.exit(1); });
