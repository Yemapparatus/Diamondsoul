/// <reference types="vitest" />
import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { TestSequencerConstructor } from 'vitest/node';
import LaneSequencer from './tests/setup/lane-sequencer';

// Use the native real path: under the packaged Claude desktop app, AppData\Roaming is redirected to
// ...\Packages\<app>\LocalCache\Roaming, and Vite resolves module ids to that real path. A root on the
// other spelling makes every transform fail ("Failed to load url /src/main.tsx").
const root = fs.realpathSync.native(fileURLToPath(new URL('.', import.meta.url)));
const projectDir = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
const isPublic = process.env.PUBLIC_BUILD === '1';

// ---------------------------------------------------------------------------------------------------------
// Third-party material: vendor/ or vendor-stub/, per component (vendor/PERMISSIONS.json)
// ---------------------------------------------------------------------------------------------------------

export interface VendorComponent {
  id: string;
  permissionGranted: boolean;
  /** The import prefix this component's files are loaded through, e.g. "@vendor/fuse". */
  buildAlias: string;
}
export interface VendorPermissions {
  components: VendorComponent[];
}
export interface VendorAlias {
  find: string;
  replacement: string;
}

export function readVendorPermissions(file = path.join(projectDir, 'vendor', 'PERMISSIONS.json')): VendorPermissions {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as VendorPermissions;
}

/**
 * The `@vendor` aliases. Normal builds (and the dev server and tests) load everything from vendor/. A public build
 * (PUBLIC_BUILD=1) resolves each import prefix on its own: to vendor/ when every component loaded through it has
 * a recorded permission, otherwise to the matching stand-in in vendor-stub/. Anything under `@vendor` that no
 * component claims falls back to vendor-stub/ in a public build, so a missing entry can never leak material.
 */
export function vendorAliases(perms: VendorPermissions, publicBuild: boolean, baseDir = projectDir): VendorAlias[] {
  const dir = (name: 'vendor' | 'vendor-stub') => path.join(baseDir, name).replace(/\\/g, '/');
  if (!publicBuild) return [{ find: '@vendor', replacement: dir('vendor') }];
  const granted = new Map<string, boolean>();
  for (const c of perms.components) {
    if (typeof c.buildAlias !== 'string' || !/^@vendor\/[\w./-]+$/.test(c.buildAlias) || c.buildAlias.endsWith('/')) {
      throw new Error(`vendor/PERMISSIONS.json: component "${c.id}" needs a "buildAlias" such as "@vendor/qol"`);
    }
    granted.set(c.buildAlias, (granted.get(c.buildAlias) ?? true) && c.permissionGranted === true);
  }
  // Longest prefix first: Vite uses the first alias whose `find` equals the import or prefixes it with a "/".
  const entries = [...granted].sort(([a], [b]) => b.length - a.length);
  return [
    ...entries.map(([find, ok]) => ({ find, replacement: dir(ok ? 'vendor' : 'vendor-stub') + find.slice('@vendor'.length) })),
    { find: '@vendor', replacement: dir('vendor-stub') },
  ];
}

// ---------------------------------------------------------------------------------------------------------
// Dev ROM endpoint
// ---------------------------------------------------------------------------------------------------------

// Path of the developer's own ROM: env AOS_ROM, else the first line of the untracked file .dev-rom-path.
function devRomPath(): string | undefined {
  if (process.env.AOS_ROM) return process.env.AOS_ROM;
  const f = fileURLToPath(new URL('./.dev-rom-path', import.meta.url));
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split(/\r?\n/)[0].trim() || undefined : undefined;
}

// DEV ONLY: serves the developer's own ROM at /__dev/rom so the UI can be exercised end to end
// without a file picker (open the page with ?devrom). `apply: 'serve'` keeps this out of every
// production build; ROM bytes are never copied into the project.
function devRom(): Plugin {
  return {
    name: 'aos-dev-rom',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/rom', (req, res) => {
        // Only the page itself may fetch it (devServerGuard below already refuses cross-site requests).
        const site = req.headers['sec-fetch-site'];
        if (site !== undefined && site !== 'same-origin' && site !== 'none') {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        const p = devRomPath();
        if (!p || !fs.existsSync(p)) {
          res.statusCode = 404;
          res.end('AOS_ROM not set');
          return;
        }
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        fs.createReadStream(p).pipe(res);
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Dev / preview server guard
// ---------------------------------------------------------------------------------------------------------
// Vite is pinned to 5.4.21 (newest 5.4.x), which fixes the known dev-server advisories. The Vite 5.4.10 used before
// answered every request with `Access-Control-Allow-Origin: *` and had server.fs bypasses (CVE-2025-24010, -30208,
// -31125, -31486, -32395, -46565, Windows backslash variants): `/@fs/<any file>?import&raw??` returned any file on
// disk, so any website could read local files, the ROM included, while `npm run dev` ran. As a second layer,
// `server.cors: false` removes the CORS header, and this guard (it runs before all of Vite's middlewares)
// refuses foreign Host headers (DNS rebinding), cross-site subresource requests and WebSocket connections,
// the double-"?" / "#" / backslash request forms, and file paths outside the project, in a dotted directory
// (.dev-rom-path, .env, .tools, ...) or with a ROM / save / key extension. Keep it after upgrading Vite.

/** Directories the server may serve files from: the project, under both spellings of its path. */
const SERVED_ROOTS = [...new Set([root, projectDir])];
const DENIED_EXT_RE = /\.(?:gba|sav|ss\d|pem|crt|key)$/i;

function hostOf(hostHeader: string): string | null {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end > 0 && /^(?::\d+)?$/.test(h.slice(end + 1)) ? h.slice(1, end) : null;
  }
  const m = /^([^:]+)(?::\d+)?$/.exec(h);
  return m ? m[1]! : null;
}

/** Host headers the server answers: localhost, *.localhost and IP literals (an IP cannot be DNS-rebound). */
export function isAllowedHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const h = hostOf(hostHeader);
  if (!h) return false;
  return h === 'localhost' || h.endsWith('.localhost') || net.isIPv4(h) || net.isIPv6(h);
}

/** An Origin header is accepted only from the server's own origin or from a loopback origin. */
function isAllowedOrigin(origin: string, hostHeader: string | undefined): boolean {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (hostHeader && u.host === hostHeader.trim().toLowerCase()) return true;
  const h = hostOf(u.host);
  return h === 'localhost' || (!!h && h.endsWith('.localhost')) || h === '::1' || (!!h && net.isIPv4(h) && h.startsWith('127.'));
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Why a request must be refused (status and reason), or null. */
export function guardRequest(req: Pick<IncomingMessage, 'url' | 'headers' | 'method'>, upgrade = false): [number, string] | null {
  const hd = req.headers;
  if (!isAllowedHost(hd.host)) return [403, 'Host not allowed'];
  const origin = hd.origin;
  if (origin !== undefined && !isAllowedOrigin(origin, hd.host)) return [403, 'Cross-origin request refused'];
  if (hd['sec-fetch-site'] === 'cross-site' && hd['sec-fetch-mode'] !== 'navigate') return [403, 'Cross-site request refused'];
  if (upgrade) return null;

  const raw = req.url ?? '/';
  if (raw.includes('#')) return [400, 'Bad request'];
  const q = raw.indexOf('?');
  const pathname = q < 0 ? raw : raw.slice(0, q);
  if (q >= 0 && raw.indexOf('?', q + 1) >= 0 && pathname !== '/' && pathname !== '/index.html') return [400, 'Bad request'];
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return [400, 'Bad request'];
  }
  if (/[\\\0#?]/.test(decoded) || decoded.split('/').includes('..')) return [400, 'Bad request'];

  // The file the request may end up reading: /@fs/<absolute path>, /@id/<absolute path>, /<drive>:/..., or <root>/<path>.
  let target: string | null;
  if (decoded.startsWith('/@fs/') || decoded.startsWith('/@id/')) {
    const rest = decoded.slice(5);
    target = /^[a-zA-Z]:\//.test(rest) ? rest : decoded.startsWith('/@fs/') || rest.startsWith('/') ? '/' + rest.replace(/^\/+/, '') : null;
  } else if (decoded.startsWith('/@') || decoded.startsWith('/__')) {
    target = null; // Vite's own virtual modules (/@vite/client, /@react-refresh) and endpoints such as /__dev/rom
  } else if (/^\/[a-zA-Z]:\//.test(decoded)) {
    target = decoded.slice(1);
  } else {
    target = path.join(root, decoded);
  }
  if (target === null) return null;
  // A drive path is outside the project on every platform; outside Windows path.resolve would read it as relative.
  if (process.platform !== 'win32' && /^[a-zA-Z]:\//.test(target)) return [403, 'Outside the project'];
  const abs = path.resolve(target);
  const base = SERVED_ROOTS.find((r) => isInside(abs, r));
  if (!base) return [403, 'Outside the project'];
  const segments = path.relative(base, abs).split(path.sep);
  if (segments.some((s) => s.startsWith('.') && s !== '.vite')) return [403, 'Restricted file'];
  if (DENIED_EXT_RE.test(abs)) return [403, 'Restricted file'];
  return null;
}

function devServerGuard(): Plugin {
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const refused = guardRequest(req);
    if (!refused) return next();
    res.statusCode = refused[0];
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(refused[1]);
  };
  const onUpgrade = (req: IncomingMessage, socket: Duplex) => {
    if (!guardRequest(req, true)) return;
    // Make Vite's HMR listener (it matches on the URL and protocol) skip the request, then refuse it.
    req.url = '/__refused__';
    delete req.headers['sec-websocket-protocol'];
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  };
  return {
    name: 'aos-dev-server-guard',
    enforce: 'pre',
    configureServer(server) {
      server.httpServer?.prependListener('upgrade', onUpgrade);
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.httpServer?.prependListener('upgrade', onUpgrade);
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  root,
  plugins: [devServerGuard(), react(), devRom()],
  base: './',
  resolve: {
    // Third-party (closed-source) material lives in vendor/. Public builds swap in vendor-stub/ for every
    // component whose permission is not recorded yet (see vendorAliases and docs/PUBLIC-RELEASE.md).
    alias: vendorAliases(readVendorPermissions(), isPublic),
  },
  define: {
    __PUBLIC_BUILD__: JSON.stringify(isPublic),
  },
  server: {
    host: 'localhost',
    cors: false,
    fs: {
      strict: true,
      // Vite's defaults plus the dev ROM pointer, ROMs, saves and save states.
      deny: ['.env', '.env.*', '*.{crt,pem,key}', '.dev-rom-path', '*.gba', '*.sav', '*.ss[0-9]'],
    },
  },
  preview: {
    host: 'localhost',
    cors: false,
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: isPublic ? 'dist-public' : 'dist',
    // The public site ships no source maps (they would carry our full sources, comments and dev paths included).
    sourcemap: !isPublic,
    // The two big chunks are lazy and data-heavy: the QoL engine with its templates (~570 kB, loaded only when the
    // QoL patch is on) and the relinker with Fuse's site lists (~490 kB, worker, relink only). The page itself is ~250 kB.
    chunkSizeWarningLimit: 1024,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 600_000,
    hookTimeout: 600_000,
    root,
    // One pass over every file (docs/speedup/PLAN.md rank 2), sized for this machine (4 threads, 8 GB): each file in
    // its own process, AOS_TEST_WORKERS of them at once (default 2; --maxWorkers on the command line wins). The
    // emulator files share the pass but run one at a time (tests/setup/emu-lane.ts: a machine-wide lane per file, on
    // top of the emulator slot every runner takes in tools/emu/run.mjs); the file order interleaves them with the
    // other files so a worker does not sit waiting for the lane (tests/setup/lane-sequencer.ts; order only).
    pool: 'forks',
    maxWorkers: Math.max(1, Number(process.env.AOS_TEST_WORKERS) || 2),
    minWorkers: 1,
    sequence: { sequencer: LaneSequencer as unknown as TestSequencerConstructor },
    // Node-only test plumbing: the Fuse bundle's V8 code cache (docs/FUSE-ENGINE.md §9) and the emulator lane.
    setupFiles: ['tests/setup/fuse-v8-cache.ts', 'tests/setup/emu-lane.ts'],
  },
});
