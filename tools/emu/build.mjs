#!/usr/bin/env node
// tools/emu/build.mjs - builds the window-free AoS test runner from the OFFICIAL mGBA source.
//
//   node tools/emu/build.mjs                 full build: fetch + verify mGBA 0.10.5, build libmgba (LIBMGBA_ONLY: GBA core,
//                                            no frontend, no optional deps) and tools/emu/aos-runner.c, install into
//                                            .tools/mgba/0.10.5/ (Windows) or .tools/mgba/0.10.5/<platform>/ (elsewhere,
//                                            e.g. linux-x64; there the default install name is RUNNER_BUILD's),
//                                            delete the work directory
//   node tools/emu/build.mjs --runner-only   rebuild only aos-runner.exe against the kept SDK (.tools/mgba/0.10.5/sdk)
//   node tools/emu/build.mjs --runner-only --install-as <version>
//                                            install as bin/aos-runner-<version>[.exe] (a NEW path: a runner that another
//                                            process is using is never overwritten); <version> must be the runner's own
//                                            RUNNER_VERSION. tools/tool-paths.mjs (RUNNER_BUILD) then switches to it.
//   node tools/emu/build.mjs --runner-only --direct --work <8.3 short dir> [--install-as <version>]
//                                            the same runner build with cl/link directly (no CMake/MSBuild), for work
//                                            directories that are short only as an 8.3 path (CMake expands it; Windows only)
//   node tools/emu/build.mjs --check         verify the runner run.mjs uses: hashes recorded in BUILD-INFO.json, pinned
//                                            mGBA commit, and that it was built from the current aos-runner.c
//   options: --work <dir> (default <os tmpdir>/claude/aos-mgba; on Windows it must be short: MSBuild fails beyond MAX_PATH)
//            --keep (keep the work directory), --verify-remote (also ask GitHub which commit the tag points to)
//
// Provenance: the source is a shallow git clone of https://github.com/mgba-emu/mgba.git at tag 0.10.5. Git checks every
// object hash while cloning; this script then requires HEAD and its tree to equal the pinned ids below (taken from the
// GitHub API, refs/tags/0.10.5) and a clean working tree. GitHub publishes no digest for source archives, so the
// commit/tree ids are the verifiable reference. No prebuilt binary is downloaded. Documentation: docs/EMULATOR-TESTS.md.
//
// Windows builds with Visual Studio 2022 (static CRT); every other platform with CMake's default generator and compiler
// (Release), into its own folder (tools/tool-paths.mjs), so the Windows binaries and their records stay as they are.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MGBA_INSTALL, PLATFORM_DIR, RUNNER_BUILD, runnerFileName } from '../tool-paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

export const MGBA_PIN = Object.freeze({
  repo: 'https://github.com/mgba-emu/mgba.git',
  tag: '0.10.5',
  commit: '26b7884bc25a5933960f3cdcd98bac1ae14d42e2', // GitHub API git/ref/tags/0.10.5 (2025-03-09, "CHANGES: Update for 0.10.5")
  tree: '0a66ab6125a449967628ebda7cd69fd2299024ac',
  license: 'MPL-2.0',
});
const INSTALL = MGBA_INSTALL;
const WINDOWS = process.platform === 'win32';
/** The static libmgba kept in sdk/lib for --runner-only rebuilds. */
const SDK_LIB = WINDOWS ? 'mgba.lib' : 'libmgba.a';
const RUNNER_SRC = path.join(HERE, 'aos-runner.c');
const CMAKE_LISTS = path.join(HERE, 'CMakeLists.txt');
const GENERATOR = WINDOWS ? ['-G', 'Visual Studio 17 2022', '-A', 'x64'] : [];
const COMMON_DEFS = WINDOWS
  ? ['-DCMAKE_POLICY_DEFAULT_CMP0091=NEW', '-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded', '-Wno-dev']
  : ['-DCMAKE_BUILD_TYPE=Release', '-Wno-dev'];
// Visual Studio's --parallel uses one job per CPU; make's bare -j would start every compile at once, so cap it at half
const PARALLEL = WINDOWS ? ['--parallel'] : ['--parallel', String(Math.max(1, Math.floor(os.availableParallelism() / 2)))];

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
const log = (...a) => console.error('[emu-build]', ...a);

function findCmake() {
  // AOS_CMAKE, not CMAKE: Windows env names are case-insensitive and this machine has "Cmake=<bin dir>".
  const candidates = [process.env.AOS_CMAKE, 'C:/Program Files/CMake/bin/cmake.exe'].filter(Boolean)
    .map((c) => (existsSync(c) && statSync(c).isDirectory() ? path.join(c, 'cmake.exe') : c));
  for (const c of candidates) if (existsSync(c) && statSync(c).isFile()) return c;
  const probe = spawnSync('cmake', ['--version'], { encoding: 'utf8', windowsHide: true });
  if (probe.status === 0) return 'cmake';
  throw new Error(WINDOWS ? 'CMake not found (set AOS_CMAKE=<path to cmake.exe>)' : 'CMake not found (install it, e.g. sudo apt install cmake, or set AOS_CMAKE)');
}

function run(cmd, args, opts = {}) {
  log('>', path.basename(cmd), args.join(' '));
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024, ...opts });
  if (r.error) throw new Error(`${cmd}: ${r.error.message}`);
  if (r.status !== 0) {
    const tail = `${r.stdout || ''}\n${r.stderr || ''}`.split(/\r?\n/).filter((l) => /error|fatal/i.test(l)).slice(-30);
    throw new Error(`${path.basename(cmd)} failed (${r.status}):\n${tail.join('\n') || (r.stderr || r.stdout || '').slice(-4000)}`);
  }
  return r.stdout;
}

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim();

function verifySource(src) {
  const head = git(src, 'rev-parse', 'HEAD');
  const tree = git(src, 'rev-parse', 'HEAD^{tree}');
  const dirty = git(src, 'status', '--porcelain', '--untracked-files=all');
  if (head !== MGBA_PIN.commit) throw new Error(`mGBA source HEAD ${head} != pinned ${MGBA_PIN.commit}`);
  if (tree !== MGBA_PIN.tree) throw new Error(`mGBA source tree ${tree} != pinned ${MGBA_PIN.tree}`);
  if (dirty) throw new Error(`mGBA source has local changes:\n${dirty}`);
  return { head, tree };
}

function fetchSource(work, { verifyRemote }) {
  const src = path.join(work, 'src');
  if (verifyRemote) {
    const line = execFileSync('git', ['ls-remote', MGBA_PIN.repo, `refs/tags/${MGBA_PIN.tag}`], { encoding: 'utf8', windowsHide: true }).trim();
    const remote = line.split(/\s+/)[0];
    if (remote !== MGBA_PIN.commit) throw new Error(`remote tag ${MGBA_PIN.tag} points to ${remote}, pinned ${MGBA_PIN.commit}`);
    log('remote tag matches the pinned commit');
  }
  if (existsSync(src)) {
    log('reusing', src);
  } else {
    mkdirSync(work, { recursive: true });
    run('git', ['-c', 'core.autocrlf=false', '-c', 'advice.detachedHead=false', 'clone', '--depth', '1', '--branch', MGBA_PIN.tag,
      '--single-branch', MGBA_PIN.repo, src]);
  }
  const v = verifySource(src);
  log(`verified mGBA ${MGBA_PIN.tag}: commit ${v.head}, tree ${v.tree}, clean`);
  return { src, ...v };
}

function dirSize(dir) {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? dirSize(p) : statSync(p).size;
  }
  return total;
}

function runnerVersion(exe) {
  return JSON.parse(execFileSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true }).trim());
}

function compilerVersion(buildDir) {
  // CMake records the compiler in CMakeFiles/<cmake version>/CMakeCCompiler.cmake
  try {
    const dir = path.join(buildDir, 'CMakeFiles');
    for (const v of readdirSync(dir)) {
      const f = path.join(dir, v, 'CMakeCCompiler.cmake');
      if (!existsSync(f)) continue;
      const text = readFileSync(f, 'utf8');
      const m = text.match(/set\(CMAKE_C_COMPILER_VERSION "([^"]+)"\)/);
      const id = text.match(/set\(CMAKE_C_COMPILER_ID "([^"]+)"\)/)?.[1];
      if (m) return `${!id || id === 'MSVC' ? 'cl' : id} ${m[1]} (CMake ${v})`;
    }
  } catch {
    /* informational only */
  }
  return null;
}

/** bin/aos-runner.exe (the 1.0.0 path) or, with a version, bin/aos-runner-<version>.exe; no extension outside Windows. */
export const runnerExeName = runnerFileName;

/** Where the build left the runner: <build>/Release/aos-runner.exe (Visual Studio, --direct) or <build>/aos-runner. */
const builtRunner = (buildDir) => (WINDOWS ? path.join(buildDir, 'Release', 'aos-runner.exe') : path.join(buildDir, 'aos-runner'));

/** --install-as, else: the 1.0.0 path on Windows (as always), RUNNER_BUILD on a platform that never had a 1.0.0 runner. */
const installAsArg = (args) => (typeof args['install-as'] === 'string' ? args['install-as'] : PLATFORM_DIR ? RUNNER_BUILD : null);

function installRunner(buildDir, info, { installAs = null } = {}) {
  const exe = builtRunner(buildDir);
  mkdirSync(path.join(INSTALL, 'bin'), { recursive: true });
  const installed = path.join(INSTALL, 'bin', runnerExeName(installAs));
  if (installAs) {
    // never overwrite a versioned runner: another agent's emulator run may be using it (build a new version instead)
    if (existsSync(installed)) throw new Error(`${installed} exists; bump RUNNER_VERSION in aos-runner.c and install as that`);
    const ver = runnerVersion(exe);
    if (ver.runnerVersion !== installAs) throw new Error(`the built runner reports version ${ver.runnerVersion}, not ${installAs}`);
  }
  cpSync(exe, installed);
  const ver = runnerVersion(installed);
  if (ver.gitCommit !== MGBA_PIN.commit) throw new Error(`runner reports mGBA commit ${ver.gitCommit}`);
  const infoPath = path.join(INSTALL, 'BUILD-INFO.json');
  const prev = existsSync(infoPath) ? JSON.parse(readFileSync(infoPath, 'utf8')) : {};
  const record = {
    exe: path.relative(ROOT, installed).split(path.sep).join('/'),
    sha256: sha256(installed),
    bytes: statSync(installed).size,
    version: ver,
    builtFrom: { 'tools/emu/aos-runner.c': sha256(RUNNER_SRC), 'tools/emu/CMakeLists.txt': sha256(CMAKE_LISTS) },
    builtAt: new Date().toISOString(),
    ...(WINDOWS ? { msvc: compilerVersion(buildDir) } : { compiler: compilerVersion(buildDir), platform: PLATFORM_DIR }),
  };
  const next = installAs
    ? { ...prev, ...info, mgba: MGBA_PIN, runners: { ...(prev.runners || {}), [installAs]: record } }
    : { ...prev, ...info, mgba: MGBA_PIN, runner: record };
  writeFileSync(infoPath, JSON.stringify(next, null, 2) + '\n');
  return { ...next, runner: record };
}

function workDir(args) {
  const work = path.resolve(args.work || path.join(os.tmpdir(), 'claude', 'aos-mgba'));
  if (WINDOWS && work.length > 80) throw new Error(`--work path is ${work.length} characters; keep it under 80 (MSBuild MAX_PATH)`);
  return work;
}

/** cl.exe and MSBuild fail on paths beyond MAX_PATH (260); the repository path is long, so build from short copies. */
function stageRunnerSources(work) {
  const dir = path.join(work, 'runner-src');
  mkdirSync(dir, { recursive: true });
  cpSync(RUNNER_SRC, path.join(dir, 'aos-runner.c'));
  cpSync(CMAKE_LISTS, path.join(dir, 'CMakeLists.txt'));
  return dir;
}

function withWork(args, fn) {
  const work = workDir(args);
  try {
    return fn(work);
  } finally {
    if (!args.keep) {
      rmSync(work, { recursive: true, force: true });
      log('deleted', work);
    }
  }
}

function fullBuild(args) {
  return withWork(args, (work) => fullBuildIn(work, args));
}

function fullBuildIn(work, args) {
  const cmake = findCmake();
  const source = fetchSource(work, { verifyRemote: !!args['verify-remote'] });
  const buildDir = path.join(work, 'build');
  const runnerSrc = stageRunnerSources(work);
  run(cmake, ['-S', runnerSrc, '-B', buildDir, ...GENERATOR, `-DAOS_MGBA_SOURCE_DIR=${source.src}`, ...COMMON_DEFS]);
  run(cmake, ['--build', buildDir, '--config', 'Release', '--target', 'aos-runner', ...PARALLEL]);
  verifySource(source.src); // the build must not have modified the source tree
  // SDK for --runner-only rebuilds: static library + public headers + generated flags.h
  const sdk = path.join(INSTALL, 'sdk');
  rmSync(sdk, { recursive: true, force: true });
  mkdirSync(path.join(sdk, 'lib'), { recursive: true });
  cpSync(WINDOWS ? path.join(buildDir, 'mgba', 'Release', 'mgba.lib') : path.join(buildDir, 'mgba', 'libmgba.a'), path.join(sdk, 'lib', SDK_LIB));
  cpSync(path.join(source.src, 'include'), path.join(sdk, 'include'), { recursive: true });
  cpSync(path.join(buildDir, 'mgba', 'include', 'mgba', 'flags.h'), path.join(sdk, 'include', 'mgba', 'flags.h'));
  cpSync(path.join(source.src, 'LICENSE'), path.join(INSTALL, 'LICENSE.mGBA-MPL-2.0.txt'));
  const info = installRunner(buildDir, {
    sdk: { lib: `sdk/lib/${SDK_LIB}`, sha256: sha256(path.join(sdk, 'lib', SDK_LIB)),
      configuration: WINDOWS
        ? 'LIBMGBA_ONLY (DISABLE_DEPS, no frontends), M_CORE_GBA only, static CRT (/MT), Release x64'
        : `LIBMGBA_ONLY (DISABLE_DEPS, no frontends), M_CORE_GBA only, Release ${PLATFORM_DIR}` },
    source: { verified: { commit: source.head, tree: source.tree, cleanWorkingTree: true },
      fetchedWith: `git clone --depth 1 --branch ${MGBA_PIN.tag} ${MGBA_PIN.repo}` },
  }, { installAs: installAsArg(args) });
  log(`work directory size ${(dirSize(work) / 1048576).toFixed(1)} MiB; installed ${(dirSize(INSTALL) / 1048576).toFixed(1)} MiB`);
  return info;
}

function runnerOnly(args) {
  const cmake = findCmake();
  const kept = path.join(INSTALL, 'sdk');
  if (!existsSync(path.join(kept, 'lib', SDK_LIB))) throw new Error(`no SDK at ${kept}: run the full build first`);
  return withWork(args, (work) => {
    const sdk = path.join(work, 'sdk');
    cpSync(kept, sdk, { recursive: true });
    const buildDir = path.join(work, 'build-runner');
    run(cmake, ['-S', stageRunnerSources(work), '-B', buildDir, ...GENERATOR, `-DAOS_MGBA_SDK_DIR=${sdk}`, ...COMMON_DEFS]);
    run(cmake, ['--build', buildDir, '--config', 'Release', '--target', 'aos-runner', ...PARALLEL]);
    return installRunner(buildDir, {}, { installAs: installAsArg(args) });
  });
}

function findVcvars() {
  const candidates = [process.env.AOS_VCVARS];
  const vswhere = 'C:/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe';
  if (existsSync(vswhere)) {
    const r = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0 && r.stdout.trim()) candidates.push(path.join(r.stdout.trim().split(/\r?\n/)[0], 'VC', 'Auxiliary', 'Build', 'vcvars64.bat'));
  }
  for (const ed of ['Community', 'BuildTools', 'Professional', 'Enterprise']) {
    candidates.push(`C:/Program Files/Microsoft Visual Studio/2022/${ed}/VC/Auxiliary/Build/vcvars64.bat`);
    candidates.push(`C:/Program Files (x86)/Microsoft Visual Studio/2022/${ed}/VC/Auxiliary/Build/vcvars64.bat`);
  }
  for (const c of candidates.filter(Boolean)) if (existsSync(c)) return path.resolve(c);
  throw new Error('vcvars64.bat not found (set AOS_VCVARS=<path to vcvars64.bat>)');
}

/**
 * --runner-only --direct: the same runner build without CMake/MSBuild, for work directories that are only short as
 * an 8.3 path (CMake expands short names and MSBuild then fails beyond MAX_PATH; cl.exe and link.exe do not expand
 * them). cl /O2 /Ob2 /DNDEBUG /MT /W3 /wd4996 /utf-8 /DBUILD_STATIC /D_CRT_SECURE_NO_WARNINGS = CMakeLists.txt's
 * Release configuration; link /SUBSYSTEM:CONSOLE with the kept SDK's mgba.lib, ws2_32, shlwapi and CMake's default
 * Windows libraries.
 */
function runnerDirect(args) {
  if (!WINDOWS) throw new Error('--direct is the Windows cl/link build (for 8.3 work paths); use --runner-only without it');
  const kept = path.join(INSTALL, 'sdk');
  if (!existsSync(path.join(kept, 'lib', 'mgba.lib'))) throw new Error(`no SDK at ${kept}: run the full build first`);
  const vcvars = findVcvars();
  return withWork(args, (work) => {
    mkdirSync(work, { recursive: true });
    cpSync(kept, path.join(work, 'sdk'), { recursive: true });
    cpSync(RUNNER_SRC, path.join(work, 'aos-runner.c'));
    const out = path.join(work, 'Release');
    mkdirSync(out, { recursive: true });
    const libs = ['sdk\\lib\\mgba.lib', 'ws2_32.lib', 'shlwapi.lib', 'kernel32.lib', 'user32.lib', 'gdi32.lib', 'winspool.lib',
      'shell32.lib', 'ole32.lib', 'oleaut32.lib', 'uuid.lib', 'comdlg32.lib', 'advapi32.lib'];
    const script = [
      '@echo off',
      `call "${vcvars}" >nul || exit /b 1`,
      `cd /d "${work}" || exit /b 1`,
      'cl 2> cl-version.txt',
      'cl /nologo /c /O2 /Ob2 /DNDEBUG /MT /W3 /wd4996 /utf-8 /DBUILD_STATIC /D_CRT_SECURE_NO_WARNINGS /I sdk\\include /Fo:aos-runner.obj aos-runner.c || exit /b 1',
      `link /nologo /SUBSYSTEM:CONSOLE /OUT:Release\\aos-runner.exe aos-runner.obj ${libs.join(' ')} || exit /b 1`,
    ].join('\r\n');
    const cmdFile = path.join(work, 'build-direct.cmd');
    writeFileSync(cmdFile, script + '\r\n');
    run('cmd.exe', ['/d', '/c', cmdFile]);
    let msvc = null;
    try {
      const m = readFileSync(path.join(work, 'cl-version.txt'), 'utf8').match(/Version ([\d.]+)/);
      if (m) msvc = `cl ${m[1]} (direct, ${path.basename(path.dirname(path.dirname(path.dirname(path.dirname(vcvars)))))})`;
    } catch {
      /* informational only */
    }
    const info = installRunner(work, {}, { installAs: typeof args['install-as'] === 'string' ? args['install-as'] : null });
    if (msvc) {
      const infoPath = path.join(INSTALL, 'BUILD-INFO.json');
      const all = JSON.parse(readFileSync(infoPath, 'utf8'));
      const rec = args['install-as'] ? all.runners[args['install-as']] : all.runner;
      rec.msvc = msvc;
      rec.builtWith = 'build.mjs --runner-only --direct (cl/link, the Release flags of CMakeLists.txt)';
      writeFileSync(infoPath, JSON.stringify(all, null, 2) + '\n');
      info.runner = rec;
    }
    return info;
  });
}

/**
 * Verifies the runner tools/emu/run.mjs uses (tools/tool-paths.mjs RUNNER_BUILD: bin/aos-runner-<version>[.exe], or the
 * 1.0.0 path when it is null) in this platform's install folder: its hash against BUILD-INFO.json, the pinned mGBA commit, and that it was built from the current
 * aos-runner.c. Other installed runners only have their hashes checked (older versions predate the current source).
 */
export async function check() {
  const problems = [];
  const notes = [];
  const infoPath = path.join(INSTALL, 'BUILD-INFO.json');
  const exe = path.join(INSTALL, 'bin', runnerExeName(RUNNER_BUILD));
  if (!existsSync(infoPath) || !existsSync(exe)) {
    return { ok: false, problems: [`not built: ${exe} (run node tools/emu/build.mjs${RUNNER_BUILD && !PLATFORM_DIR ? ` --runner-only --install-as ${RUNNER_BUILD}` : ''})`] };
  }
  const info = JSON.parse(readFileSync(infoPath, 'utf8'));
  const active = RUNNER_BUILD ? info.runners?.[RUNNER_BUILD] : info.runner;
  if (info.mgba?.commit !== MGBA_PIN.commit) problems.push(`BUILD-INFO mGBA commit ${info.mgba?.commit} != pinned`);
  if (!active) problems.push(`BUILD-INFO.json has no record of ${runnerExeName(RUNNER_BUILD)}`);
  else {
    if (sha256(exe) !== active.sha256) problems.push(`${runnerExeName(RUNNER_BUILD)} hash differs from BUILD-INFO.json`);
    if (active.builtFrom?.['tools/emu/aos-runner.c'] !== sha256(RUNNER_SRC)) {
      problems.push(`${runnerExeName(RUNNER_BUILD)} is older than tools/emu/aos-runner.c (bump RUNNER_VERSION, then: node tools/emu/build.mjs --runner-only --install-as <version>, and switch RUNNER_BUILD in tools/tool-paths.mjs)`);
    }
  }
  const others = [['legacy', info.runner], ...Object.entries(info.runners || {})].filter(([, r]) => r && r !== active);
  for (const [name, r] of others) {
    const file = path.join(ROOT, r.exe);
    if (!existsSync(file)) notes.push(`${name}: ${r.exe} not installed`);
    else if (sha256(file) !== r.sha256) problems.push(`${r.exe} hash differs from BUILD-INFO.json`);
    else notes.push(`${name}: ${r.exe} ok (not the active runner)`);
  }
  const lib = path.join(INSTALL, 'sdk', 'lib', SDK_LIB);
  if (existsSync(lib) && info.sdk?.sha256 && sha256(lib) !== info.sdk.sha256) problems.push(`sdk/lib/${SDK_LIB} hash differs`);
  try {
    const v = runnerVersion(exe);
    if (v.gitCommit !== MGBA_PIN.commit) problems.push(`runner reports mGBA commit ${v.gitCommit}`);
    if (RUNNER_BUILD && v.runnerVersion !== RUNNER_BUILD) problems.push(`runner reports version ${v.runnerVersion}, run.mjs expects ${RUNNER_BUILD}`);
  } catch (e) {
    problems.push(`runner does not start: ${e.message}`);
  }
  return { ok: problems.length === 0, problems, notes, active: RUNNER_BUILD || 'legacy', runner: active };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let result;
  if (args.check) {
    result = await check();
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }
  result = args['runner-only'] ? (args.direct ? runnerDirect(args) : runnerOnly(args)) : fullBuild(args);
  console.log(JSON.stringify({ ok: true, installed: INSTALL, runner: result.runner }, null, 2));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }, (e) => {
    console.error(`[emu-build] ${e.message}`);
    process.exitCode = 1;
  });
}
