// tools/tool-paths.mjs - where the project's native tools (the headless mGBA runner, armips) live on this platform.
// Plain constants without side effects: the tools import it, and so do the tests (types: tool-paths.d.mts).
//
// Windows keeps the original layout: .tools/mgba/0.10.5/bin/aos-runner-<version>.exe, .tools/armips/v0.11.0/armips.exe.
// Every other platform builds its own copies from the same pinned sources into a folder named for the platform, beside
// the Windows files: .tools/mgba/0.10.5/linux-x64/bin/aos-runner-<version>, .tools/armips/v0.11.0/linux-x64/armips
// (tools/emu/build.mjs, tools/re/diamond/armips-build.mjs; docs/EMULATOR-TESTS.md 1, docs/re/diamond/toolchain.md).
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WINDOWS = process.platform === 'win32';

/** null on Windows (the original layout), else the platform's folder name, e.g. 'linux-x64'. */
export const PLATFORM_DIR = WINDOWS ? null : `${process.platform}-${process.arch}`;
export const EXE_SUFFIX = WINDOWS ? '.exe' : '';
const forPlatform = (dir) => (PLATFORM_DIR ? path.join(dir, PLATFORM_DIR) : dir);

export const MGBA_VERSION = '0.10.5';
/**
 * The runner build tools/emu/run.mjs uses: <MGBA_INSTALL>/bin/aos-runner-<RUNNER_BUILD>.exe (null: the 1.0.0
 * aos-runner.exe, Windows only). A rebuilt runner is installed under a NEW version (build.mjs --install-as) and this
 * constant is switched afterwards, so a process that already started keeps its runner.
 */
export const RUNNER_BUILD = '1.1.0';
/** .tools/mgba/0.10.5 on Windows, .tools/mgba/0.10.5/<platform> elsewhere: bin/, sdk/, BUILD-INFO.json. */
export const MGBA_INSTALL = forPlatform(path.join(ROOT, '.tools', 'mgba', MGBA_VERSION));
/** aos-runner.exe (the 1.0.0 name) or, with a version, aos-runner-<version>.exe; no extension outside Windows. */
export const runnerFileName = (version) => `aos-runner${version ? `-${version}` : ''}${EXE_SUFFIX}`;
export const LEGACY_RUNNER = path.join(MGBA_INSTALL, 'bin', runnerFileName(null));
export const DEFAULT_RUNNER = path.join(MGBA_INSTALL, 'bin', runnerFileName(RUNNER_BUILD));

export const ARMIPS_VERSION = 'v0.11.0';
/** .tools/armips/v0.11.0 on Windows (the official release), .tools/armips/v0.11.0/<platform> elsewhere (built). */
export const ARMIPS_INSTALL = forPlatform(path.join(ROOT, '.tools', 'armips', ARMIPS_VERSION));
export const ARMIPS = path.join(ARMIPS_INSTALL, `armips${EXE_SUFFIX}`);
