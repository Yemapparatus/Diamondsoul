#!/usr/bin/env node
// Runs a TypeScript verifier script of this folder through Vite's SSR loader (same aliases as the app and the tests;
// vite-node hangs in this environment). Usage: node tools/verify/doubleBaloreTogether/run.mjs <script.ts> [args...]
// The script exports `main(args: string[]): Promise<number>` (exit code).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const REPO = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'));
const [script, ...args] = process.argv.slice(2);
if (!script) {
  console.error('usage: node tools/verify/doubleBaloreTogether/run.mjs <script.ts> [args...]');
  process.exit(2);
}
const server = await createServer({
  root: REPO,
  configFile: path.join(REPO, 'vite.config.ts'),
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
let code = 1;
try {
  const mod = await server.ssrLoadModule('/tools/verify/doubleBaloreTogether/' + path.basename(script));
  code = typeof mod.main === 'function' ? await mod.main(args) : 0;
} catch (e) {
  console.error(e && e.stack ? e.stack : e);
  code = 1;
} finally {
  await server.close();
}
process.exit(code ?? 0);
