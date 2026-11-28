#!/usr/bin/env node
// tools/re/diamond/armips-build.mjs - builds armips v0.11.0 from the OFFICIAL source, for platforms without the official
// release build (Windows keeps .tools/armips/v0.11.0/armips.exe from the release asset; docs/re/diamond/toolchain.md).
//
//   node tools/re/diamond/armips-build.mjs           fetch + verify the v0.11.0 source, build it with CMake (Release),
//                                                    install <ARMIPS_INSTALL>/armips and BUILD-INFO.json (tools/tool-paths.mjs:
//                                                    .tools/armips/v0.11.0/<platform>/), delete the work directory
//   node tools/re/diamond/armips-build.mjs --check   verify the installed armips: hash recorded in BUILD-INFO.json, pinned
//                                                    commit, and its version line
//   options: --work <dir> (default <os tmpdir>/claude/aos-armips), --keep (keep the work directory),
//            --verify-remote (also ask GitHub which commit the tag points to)
//
// Provenance: a shallow git clone of https://github.com/Kingcom/armips.git at tag v0.11.0 (no submodules). Git checks
// every object hash while cloning; this script then requires HEAD and its tree to equal the pinned ids below (git
// ls-remote, refs/tags/v0.11.0^{}) and a clean working tree. The source is built unchanged: GCC 13 and later no longer
// include <limits> through other headers, and Core/ExpressionFunctions.cpp uses std::numeric_limits without including
// it, so the build passes -include limits. Same output as the release's armips.exe: tools/build-diamond.mjs --check
// assembles every DiamondSoul source and compares the result with the committed templates byte for byte.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARMIPS, ARMIPS_INSTALL, ARMIPS_VERSION, PLATFORM_DIR } from '../../tool-paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const ARMIPS_PIN = Object.freeze({
  repo: 'https://github.com/Kingcom/armips.git',
  tag: ARMIPS_VERSION,
  commit: '156f78f6bccfc07498578ac491ce7fe2a1e807a6', // refs/tags/v0.11.0^{} (2020-05-10, "Change version to 0.11")
  tree: '40c4f9b3956aae4d8ce4c5420b1974aa37583e24',
  license: 'MIT',
});
const CONFIGURE = ['-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_CXX_FLAGS=-include limits', '-DCMAKE_POLICY_VERSION_MINIMUM=3.5', '-Wno-dev'];
// half the CPUs: a bare --parallel lets make start every compile at once
const PARALLEL = ['--parallel', String(Math.max(1, Math.floor(os.availableParallelism() / 2)))];

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[a.slice(2)] = next;
      i++;
    } else out[a.slice(2)] = true;
  }
  return out;
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const log = (...a) => console.error('[armips-build]', ...a);
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

function run(cmd, args, opts = {}) {
  log('>', path.basename(cmd), args.join(' '));
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
  if (r.error) throw new Error(`${cmd}: ${r.error.message}`);
  if (r.status !== 0) {
    const tail = `${r.stdout || ''}\n${r.stderr || ''}`.split(/\r?\n/).filter((l) => /error|fatal/i.test(l)).slice(-30);
    throw new Error(`${path.basename(cmd)} failed (${r.status}):\n${tail.join('\n') || (r.stderr || r.stdout || '').slice(-4000)}`);
  }
  return r.stdout;
}

function findCmake() {
  const c = process.env.AOS_CMAKE;
  if (c && existsSync(c)) return c;
  if (spawnSync('cmake', ['--version'], { encoding: 'utf8' }).status === 0) return 'cmake';
  throw new Error('CMake not found (install it, e.g. sudo apt install cmake, or set AOS_CMAKE)');
}

function verifySource(src) {
  const head = git(src, 'rev-parse', 'HEAD');
  const tree = git(src, 'rev-parse', 'HEAD^{tree}');
  const dirty = git(src, 'status', '--porcelain', '--untracked-files=all');
  if (head !== ARMIPS_PIN.commit) throw new Error(`armips source HEAD ${head} != pinned ${ARMIPS_PIN.commit}`);
  if (tree !== ARMIPS_PIN.tree) throw new Error(`armips source tree ${tree} != pinned ${ARMIPS_PIN.tree}`);
  if (dirty) throw new Error(`armips source has local changes:\n${dirty}`);
  return { head, tree };
}

function fetchSource(work, { verifyRemote }) {
  const src = path.join(work, 'src');
  if (verifyRemote) {
    const lines = execFileSync('git', ['ls-remote', ARMIPS_PIN.repo, `refs/tags/${ARMIPS_PIN.tag}^{}`], { encoding: 'utf8' }).trim();
    const remote = lines.split(/\s+/)[0];
    if (remote !== ARMIPS_PIN.commit) throw new Error(`remote tag ${ARMIPS_PIN.tag} points to ${remote}, pinned ${ARMIPS_PIN.commit}`);
    log('remote tag matches the pinned commit');
  }
  if (existsSync(src)) {
    log('reusing', src);
  } else {
    mkdirSync(work, { recursive: true });
    run('git', ['-c', 'core.autocrlf=false', '-c', 'advice.detachedHead=false', 'clone', '--depth', '1', '--branch', ARMIPS_PIN.tag,
      '--single-branch', ARMIPS_PIN.repo, src]);
  }
  const v = verifySource(src);
  log(`verified armips ${ARMIPS_PIN.tag}: commit ${v.head}, tree ${v.tree}, clean`);
  return { src, ...v };
}

/** The banner line armips prints without arguments, e.g. "armips assembler v0.11.0 (May 10 2020 13:29:21) by Kingcom". */
function armipsBanner(exe) {
  const r = spawnSync(exe, [], { encoding: 'utf8' });
  if (r.error) throw new Error(`${exe}: ${r.error.message}`);
  const line = `${r.stdout || ''}\n${r.stderr || ''}`.split(/\r?\n/).find((l) => /^armips assembler /.test(l));
  if (!line) throw new Error(`${exe} printed no "armips assembler" banner`);
  return line.trim();
}

function compilerVersion(buildDir) {
  // CMake records the compiler in CMakeFiles/<cmake version>/CMakeCXXCompiler.cmake
  try {
    const dir = path.join(buildDir, 'CMakeFiles');
    for (const v of readdirSync(dir)) {
      const f = path.join(dir, v, 'CMakeCXXCompiler.cmake');
      if (!existsSync(f)) continue;
      const text = readFileSync(f, 'utf8');
      const ver = text.match(/set\(CMAKE_CXX_COMPILER_VERSION "([^"]+)"\)/)?.[1];
      const id = text.match(/set\(CMAKE_CXX_COMPILER_ID "([^"]+)"\)/)?.[1];
      if (ver) return `${id || 'c++'} ${ver} (CMake ${v})`;
    }
  } catch {
    /* informational only */
  }
  return null;
}

function build(args) {
  if (!PLATFORM_DIR) throw new Error('on Windows use the official release asset (docs/re/diamond/toolchain.md), not a source build');
  const cmake = findCmake();
  const work = path.resolve(args.work || path.join(os.tmpdir(), 'claude', 'aos-armips'));
  try {
    const source = fetchSource(work, { verifyRemote: !!args['verify-remote'] });
    const buildDir = path.join(work, 'build');
    run(cmake, ['-S', source.src, '-B', buildDir, ...CONFIGURE]);
    run(cmake, ['--build', buildDir, '--target', 'armips-bin', ...PARALLEL]);
    verifySource(source.src); // the build must not have modified the source tree
    const built = path.join(buildDir, 'armips');
    mkdirSync(ARMIPS_INSTALL, { recursive: true });
    cpSync(built, ARMIPS);
    cpSync(path.join(source.src, 'LICENSE.txt'), path.join(ARMIPS_INSTALL, 'LICENSE.armips-MIT.txt'));
    const banner = armipsBanner(ARMIPS);
    if (!banner.includes(` ${ARMIPS_PIN.tag} `)) throw new Error(`armips reports "${banner}", expected ${ARMIPS_PIN.tag}`);
    const info = {
      armips: ARMIPS_PIN,
      exe: path.relative(ROOT, ARMIPS).split(path.sep).join('/'),
      sha256: sha256(ARMIPS),
      bytes: statSync(ARMIPS).size,
      banner,
      platform: PLATFORM_DIR,
      compiler: compilerVersion(buildDir),
      builtWith: `cmake ${CONFIGURE.join(' ')}; cmake --build --target armips-bin`,
      source: { verified: { commit: source.head, tree: source.tree, cleanWorkingTree: true },
        fetchedWith: `git clone --depth 1 --branch ${ARMIPS_PIN.tag} ${ARMIPS_PIN.repo}` },
      builtAt: new Date().toISOString(),
    };
    writeFileSync(path.join(ARMIPS_INSTALL, 'BUILD-INFO.json'), JSON.stringify(info, null, 2) + '\n');
    return info;
  } finally {
    if (!args.keep) {
      rmSync(work, { recursive: true, force: true });
      log('deleted', work);
    }
  }
}

/** Verifies the installed armips against its BUILD-INFO.json (Windows: only that the release's armips.exe is there). */
export function check() {
  const problems = [];
  if (!existsSync(ARMIPS)) return { ok: false, problems: [`not installed: ${ARMIPS}${PLATFORM_DIR ? ' (run node tools/re/diamond/armips-build.mjs)' : ''}`] };
  if (!PLATFORM_DIR) return { ok: true, problems, notes: ['Windows: the official release asset (docs/re/diamond/toolchain.md)'] };
  const infoPath = path.join(ARMIPS_INSTALL, 'BUILD-INFO.json');
  if (!existsSync(infoPath)) return { ok: false, problems: [`no ${infoPath}`] };
  const info = JSON.parse(readFileSync(infoPath, 'utf8'));
  if (info.armips?.commit !== ARMIPS_PIN.commit) problems.push(`BUILD-INFO armips commit ${info.armips?.commit} != pinned`);
  if (sha256(ARMIPS) !== info.sha256) problems.push('armips hash differs from BUILD-INFO.json');
  try {
    const banner = armipsBanner(ARMIPS);
    if (!banner.includes(` ${ARMIPS_PIN.tag} `)) problems.push(`armips reports "${banner}"`);
  } catch (e) {
    problems.push(`armips does not start: ${e.message}`);
  }
  return { ok: problems.length === 0, problems, armips: info };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = args.check ? check() : { ok: true, installed: ARMIPS, ...build(args) };
  console.log(JSON.stringify(result, null, 2));
  return result.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`[armips-build] ${e.message}`);
    process.exitCode = 1;
  }
}
