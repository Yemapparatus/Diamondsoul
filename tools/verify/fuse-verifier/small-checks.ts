// Throwaway verifier script: sha256 fallback, checksum/normalisation vs the oracle, XmlLite edge cases vs jsdom.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { sha256Hex } from '../../../src/engines/fuse/sha256';
import { fuseChecksumOf, normalizeFuseRom } from '../../../src/engines/fuse/checksum';
import { XmlLiteParser } from '../../../src/engines/fuse/xml-lite';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const fh = require(path.join(ROOT, 'tools/re/fuse-headless.js'));
let bad = 0;
const check = (ok: boolean, what: string): void => {
  if (!ok) {
    bad++;
    console.log('FAIL ' + what);
  }
};
// sha256 fallback
let x = 12345;
const rnd = (): number => {
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return (x >>> 0) / 4294967296;
};
for (const n of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 1000, 65536, 1_900_001]) {
  const b = new Uint8Array(n).map(() => Math.floor(rnd() * 256));
  check(sha256Hex(b) === createHash('sha256').update(b).digest('hex'), `sha256 length ${n}`);
}
const bundle = fs.readFileSync(path.join(ROOT, 'vendor/fuse/aosrando-opt-bundle.js'));
check(sha256Hex(new Uint8Array(bundle)) === createHash('sha256').update(bundle).digest('hex'), 'sha256 of bundle');
// checksum + normalisation
for (const n of [0, 1, 0x7fffff, 0x800000, 0x800001, 0x1000000]) {
  const b = new Uint8Array(n).map(() => Math.floor(rnd() * 256));
  const ours = normalizeFuseRom(b);
  const theirs = fh.normalizeRom(b);
  check(ours.length === theirs.length && Buffer.compare(Buffer.from(ours), Buffer.from(theirs)) === 0, `normalize ${n}`);
  check(fuseChecksumOf(b) === fh.fuseChecksum(theirs), `checksum ${n}`);
}
// XmlLite vs jsdom on edge cases
const { JSDOM } = require(path.join(ROOT, 'tools/node_modules/jsdom'));
const DP = new JSDOM('').window.DOMParser;
const docs = [
  '<?xml version="1.0" encoding="UTF-8"?><graphml><node id="a&amp;b" x=\'1\'/><edge source="a" target="b"></edge></graphml>',
  '<g><node id="&#65;&#x42;"/><!-- c --><node id="  sp\tace\n "/><![CDATA[<node id="no"/>]]><node a="&lt;&gt;&quot;&apos;"/></g>',
  '<!DOCTYPE g><g><node id="1"><node id="nested"/></node><edge id="e" /></g>',
  '<g>\r\n<node id="a\r\nb"/>\r<node id="c\rd"/></g>',
  '<g><node xmlns:y="u" y:attr="v" id="ns"/><y:node id="prefixed"/></g>',
  '<g><node id="é"/><node id="\u{1F600}"/></g>',
];
for (const d of docs) {
  const ours = new XmlLiteParser().parseFromString(d, 'text/xml') as { getElementsByTagName(t: string): ArrayLike<{ getAttribute(n: string): string | null }> };
  const theirs = new DP().parseFromString(d, 'text/xml');
  for (const tag of ['node', 'edge']) {
    const a = ours.getElementsByTagName(tag);
    const b = theirs.getElementsByTagName(tag);
    check(a.length === b.length, `xml ${tag} count ${a.length} vs ${b.length} in ${JSON.stringify(d).slice(0, 60)}`);
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      for (const attr of ['id', 'x', 'a', 'source', 'target', 'y:attr', 'attr']) {
        check(a[i].getAttribute(attr) === b[i].getAttribute(attr), `xml ${tag}[${i}]@${attr}: ${JSON.stringify(a[i].getAttribute(attr))} vs ${JSON.stringify(b[i].getAttribute(attr))} in ${JSON.stringify(d).slice(0, 60)}`);
      }
    }
  }
}
console.log(`small checks: ${bad} failures`);
