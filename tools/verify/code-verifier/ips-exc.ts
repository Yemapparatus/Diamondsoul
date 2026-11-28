// Throwaway: which exception does Fuse's IPSFile constructor throw for edge-case files? (xI = the class the page's IPS loader catches, research/pretty/fuse.js 5598-5603 in 20260913; fP in 20260531)
import fs from 'node:fs';
import { prepareFuseBundle, instantiateFuse } from '../../../src/engines/fuse/bundle';
import { bindFuseScope } from '../../../src/engines/fuse/scope';
import { describeFuseException } from '../../../src/engines/fuse/errors';
const inst = instantiateFuse(prepareFuseBundle(fs.readFileSync('vendor/fuse/aosrando-opt-bundle.js', 'utf8')));
const S = bindFuseScope(inst);
const enc = (s: string) => Array.from(Buffer.from(s, 'latin1'));
const cases: Record<string, number[]> = {
  empty: [], short: enc('PAT'), headerOnly: enc('PATCH'), emptyPatch: enc('PATCHEOF'), eofPlus1: [...enc('PATCHEOF'), 1],
  truncRec: [...enc('PATCH'), 0, 1, 0, 0, 8, 1, 2], truncRle: [...enc('PATCH'), 0, 1, 0, 0, 0, 0], recNoLen: [...enc('PATCH'), 0, 1, 0, 0],
  twoBytesAfterHdr: [...enc('PATCH'), 0, 1],
};
for (const [k, v] of Object.entries(cases)) {
  try { S.parseIps(Uint8Array.from(v)); console.log(k, 'OK'); }
  catch (e) { const d = describeFuseException(e); console.log(k, 'THROWS', d.fuseClass, '| caught by page loader (instanceof xI):', inst.R('xI') ? (e instanceof (inst.R('xI') as any)) : '?'); }
}
process.exit(0);
