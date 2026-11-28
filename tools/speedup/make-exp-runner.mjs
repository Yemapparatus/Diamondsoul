#!/usr/bin/env node
// tools/speedup/make-exp-runner.mjs - throwaway: derives an EXPERIMENTAL runner source from tools/emu/aos-runner.c
// (read only) for the measurements in docs/speedup/emu.md. Never installed; built into the scratchpad only.
// Additions: `config render 0|1` (mGBA's GBA frameskip: 0 = drawScanline / finishFrame skipped),
//            `readhex ADDR LEN` (readbytes with a lookup table instead of one snprintf per byte).
//   node tools/speedup/make-exp-runner.mjs <out.c>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let src = fs.readFileSync(path.join(HERE, '..', 'emu', 'aos-runner.c'), 'utf8').replace(/\r\n/g, '\n');
const rep = (a, b) => {
  if (!src.includes(a)) throw new Error(`anchor not found: ${a.slice(0, 60)}`);
  src = src.replace(a, b);
};
rep('#define RUNNER_VERSION "1.0.0"', '#define RUNNER_VERSION "1.0.0-exp"');
rep(
  '\t\t} else if (!strcmp(key, "hang")) {',
  '\t\t} else if (!strcmp(key, "render")) {\n\t\t\tint skip = a ? 0 : 0x3FFFFFFF;\n\t\t\tR.gba->video.frameskip = skip;\n\t\t\tR.gba->video.frameskipCounter = skip;\n\t\t} else if (!strcmp(key, "hang")) {',
);
rep(
  '\t} else if (!strcmp(cmd, "write")) {',
  `\t} else if (!strcmp(cmd, "readhex")) {
\t\tstatic const char HX[] = "0123456789abcdef";
\t\tif (argc < 3 || !parseU32(argv[1], &a) || !parseU32(argv[2], &b) || b > 0x40000) {
\t\t\treplyError(r, "usage: readhex <addr> <len>");
\t\t\treturn true;
\t\t}
\t\tbprintf(&r->b, ",\\"hex\\":\\"");
\t\tbufGrow(&r->b, (size_t) b * 2 + 2);
\t\tfor (uint32_t i = 0; i < b; ++i) {
\t\t\tuint32_t v = rd8(a + i);
\t\t\tr->b.p[r->b.n++] = HX[v >> 4];
\t\t\tr->b.p[r->b.n++] = HX[v & 15];
\t\t}
\t\tr->b.p[r->b.n] = 0;
\t\tbprintf(&r->b, "\\"");
\t} else if (!strcmp(cmd, "write")) {`,
);
const out = path.resolve(process.argv[2] || 'aos-runner-exp.c');
fs.writeFileSync(out, src);
console.log(out);
