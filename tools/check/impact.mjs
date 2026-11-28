// tools/check/impact.mjs - change-impact selection for check:quick (docs/speedup/PLAN.md rank 16, process.md Q5;
// docs/TESTING.md "What check:quick selects"). No git: a code-state stamp (content hashes of every project file,
// tools/check/tree.mjs) is written after each green check, and the next check:quick diffs the tree against it.
//
//   stamp(root)                      -> { state, files: { rel: sha1 }, linkedSignature }
//   diffStamps(old, cur)             -> changed files (added, removed or modified)
//   areaOf(rel)                      -> the area of one file (AREA_RULES, first match wins)
//   selectTests({ changed, root })   -> { full, reasons, files, buildCheck, areas }
//   selectMatrices({ changed, root }) -> { matrices, mods, reasons }: the emulator matrices (tools/emu/check-matrix.mjs)
//                                       a change can affect (process.md Q5's "check:matrix selects" column)
//
// `vitest related` alone is not enough: almost every test imports src/core/index.ts, so any change would select
// nearly everything; and some dependencies are not imports at all (docs the tests read, the layout constants one
// module's assembly takes from another's slot). The rules below are file-path rules plus three computed links:
//   * a module's tests also run when another module's sources name its layout constants (tools/build-diamond.mjs
//     layoutSlice: chaosDvd and weaponPerKill read the gym's RAM, roomEffectsLabel reads roomEffects' RAM);
//   * a doc or data file selects every test file that names it (path or file name);
//   * a mod selects every test file that names the mod id as a string.
// Anything the rules cannot place safely (shared src outside DiamondSoul, test helpers, configs, the lock files,
// the original tools and their data, node_modules/.tools) selects every file: then check:full is due anyway.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hashFiles, linkedSignature, stateHash, walkProject } from './tree.mjs';

/** [regex, area | (match) => area], first match wins. */
export const AREA_RULES = [
  [/^tests\/([^/]+\.test\.ts)$/, (m) => `test:${m[1]}`],
  // the frozen full-tier inventory (tools/check/inventory.mjs): data of the inventory test only
  [/^tests\/inventory\//, 'test:tier-inventory.test.ts'],
  [/^tests\//, 'all'],
  [/^(vite\.config\.ts|package\.json|package-lock\.json|tsconfig\.json|tools\/package(-lock)?\.json)$/, 'all'],
  [/^src-asm\/diamond\/(core|inc)\//, 'ds-core'],
  [/^src-asm\/diamond\/_example\//, 'test:diamond-templates.test.ts'],
  [/^src-asm\/diamond\/([^/]+)\//, (m) => `mod:${m[1]}`],
  [/^src\/engines\/diamond\/templates\/core\.json$/, 'ds-core'],
  [/^src\/engines\/diamond\/templates\/([^/.]+)\.json$/, (m) => `mod:${m[1]}`],
  [/^(vendor|vendor-stub)\/diamond\/availability\.json$/, 'ds-core'],
  [/^(vendor|vendor-stub)\/diamond\/([^/.]+)(\.json$|\/)/, (m) => `mod:${m[2]}`],
  [/^(vendor|vendor-stub)\/diamond\//, 'ds-core'],
  [/^src\/engines\/diamond\/mods\/([^/.]+)\.ts$/, (m) => `mod:${m[1]}`],
  [/^src\/engines\/diamond\/relinkAdapter\//, 'ds-relink'],
  [/^src\/engines\/diamond\//, 'ds-core'],
  [/^src\/core\/diamond\//, 'ds-settings'],
  [/^src\/app\//, 'ui'],
  [/^tools\/build-diamond\.mjs$/, 'ds-core'],
  [/^tools\/re\/diamond\//, 'ds-core'],
  [/^tools\/emu\//, 'emu'],
  [/^tools\/lib\//, 'emu'],
  [/^docs\/re\/diamond\//, 'named'],
  [/^(src\/core\/|src\/engines\/(fuse|qol|relink|palette)\/|vendor\/|vendor-stub\/|tools\/re\/|docs\/re\/)/, 'orig'],
  [/^src\//, 'all'],
  [/^docs\/DIAMONDSOUL[^/]*\.md$/, 'ds-doc'],
  [/^(tools\/verify|tools\/speedup|research|dist|dist-public)\//, 'none'],
  [/./, 'named'],
];

export function areaOf(rel) {
  for (const [re, a] of AREA_RULES) {
    const m = re.exec(rel);
    if (m) return typeof a === 'function' ? a(m) : a;
  }
  return 'named';
}

/** The DiamondSoul files every mod change selects (the shared framework, pipeline and UI). */
export const DS_SHARED = [
  'diamond-all.test.ts',
  'diamond-framework.test.ts',
  'diamond-templates.test.ts',
  'diamond-pipeline.test.ts',
  'diamond-review.test.ts',
  'diamond-ruleset.test.ts',
  'diamond-share.test.ts',
  'diamond-ui.test.ts',
  'diamond-card-dom.test.ts',
  'diamond-card-public.test.ts',
];

/** Emulator harness files whose change can affect every emulator test file. */
// (tools/emu/cache/: every wrapped scenario imports the verdict cache, aos-flow the boot states)
const EMU_CORE = /^tools\/(emu\/(run|emu-slot|jobs|build|tier)\.mjs|emu\/aos-runner\.c|emu\/CMakeLists\.txt|emu\/scripts\/(aos-flow|[^/]*-lib)\.mjs|emu\/cache\/|lib\/)/;

/** Code-state stamp of a tree (content hashes, cached by size and time). */
export function stamp(root, { cacheFile } = {}) {
  const tree = walkProject(root);
  const { hashes } = hashFiles(tree.copied, cacheFile);
  const sig = linkedSignature(tree);
  return { state: stateHash(hashes, sig), files: hashes, linkedSignature: sig };
}

export function diffStamps(old, cur) {
  const changed = [];
  for (const rel of new Set([...Object.keys(old.files), ...Object.keys(cur.files)])) if (old.files[rel] !== cur.files[rel]) changed.push(rel);
  return changed.sort();
}

function testFiles(root) {
  try {
    return fs.readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.test.ts')).sort();
  } catch {
    return [];
  }
}

/**
 * Selection for a list of changed files. Returns { full, reasons: [string], files: [tests/x.test.ts], buildCheck:
 * 'check' | 'hashes', areas: [area] }. `linkedChanged`: node_modules / .tools / research changed (selects all).
 */
export async function selectTests({ changed, root, linkedChanged = false }) {
  const all = testFiles(root);
  const text = new Map();
  const read = (f) => {
    if (!text.has(f)) {
      try {
        text.set(f, fs.readFileSync(path.join(root, 'tests', f), 'utf8'));
      } catch {
        text.set(f, '');
      }
    }
    return text.get(f);
  };
  const sel = new Set();
  const reasons = [];
  const areas = new Set();
  let full = false;
  const add = (list, why) => {
    let n = 0;
    const files = [...new Set(list)].filter((f) => all.includes(f));
    for (const f of files) if (!sel.has(f)) {
      sel.add(f);
      n++;
    }
    if (why) reasons.push(`${why}: ${files.length ? files.join(', ') : '(no test file)'}`);
    return n;
  };
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // a test names a file when the name stands alone (so "check.mjs" does not match "ds-alloc-check.mjs")
  const naming = (needle) => {
    const re = new RegExp(`(?<![\\w.-])${esc(needle)}(?![\\w-])`);
    return all.filter((f) => re.test(read(f)));
  };
  const modFiles = (id) => all.filter((f) => f === `diamond-${id}.test.ts` || f.startsWith(`diamond-${id}-`));
  // module dir -> module id (src-asm/diamond/<dir>/module.json), and the modules whose own sources name another
  // module's slot or RAM block (they read its code or data at run time: chaosDvd and weaponPerKill read the gym's RAM)
  let bd = null;
  const loadBd = async () => {
    if (bd) return bd;
    try {
      const mod = await import(pathToFileURL(path.join(root, 'tools', 'build-diamond.mjs')).href);
      const layout = mod.readLayout(path.join(root, 'src', 'engines', 'diamond', 'layout.json'));
      const mods = mod.discoverModules(layout);
      const stem = (id) => id.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const own = (dir) => {
        const out = [];
        const walk = (d) => {
          for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else out.push(fs.readFileSync(p, 'utf8'));
          }
        };
        walk(path.join(root, 'src-asm', 'diamond', dir));
        return out.join('\n');
      };
      const users = new Map(); // module id -> modules whose sources name its slot or RAM
      for (const m of mods) {
        const text = own(m.dir);
        for (const o of mods) {
          if (o.module === m.module || o.module === 'core') continue;
          if (new RegExp(`\\bDS_(SLOT|RAM)_${stem(o.module)}(_\\w+)?\\b`, 'i').test(text)) {
            if (!users.has(o.module)) users.set(o.module, new Set());
            users.get(o.module).add(m.module);
          }
        }
      }
      bd = { byDir: new Map(mods.map((m) => [m.dir, m.module])), users };
    } catch (e) {
      bd = { byDir: new Map(), users: new Map(), error: e.message };
    }
    return bd;
  };

  if (linkedChanged) {
    full = true;
    reasons.push('node_modules, tools/node_modules, .tools or research changed: every file');
  }
  const changedMods = new Set();
  for (const rel of changed) {
    let area = areaOf(rel);
    if (area.startsWith('mod:') && rel.startsWith('src-asm/')) {
      const b = await loadBd();
      const dir = rel.split('/')[2];
      area = `mod:${b.byDir.get(dir) ?? dir}`;
    }
    areas.add(area);
    if (area === 'all' || area === 'orig') {
      full = true;
      reasons.push(`${rel} (${area}): every file; check:full is due before hand-off`);
    } else if (area.startsWith('test:')) add([area.slice(5)], `${rel}`);
    else if (area.startsWith('mod:')) changedMods.add(area.slice(4));
    else if (area === 'ds-core') add(all.filter((f) => f.startsWith('diamond-')), `${rel} (DiamondSoul core)`);
    else if (area === 'ds-settings') add([...DS_SHARED, ...all.filter((f) => /^core[-.]/.test(f))], `${rel} (DiamondSoul settings)`);
    else if (area === 'ds-relink') add(all.filter((f) => f.startsWith('diamond-relinkAdapter') || f.startsWith('diamond-kaizoGraham')), `${rel} (relink adapter)`);
    else if (area === 'ui') add(all.filter((f) => f.startsWith('ui') || f.startsWith('diamond-ui') || f.startsWith('diamond-card-') || f === 'palette-ui.test.ts' || f.endsWith('-ui.test.ts')), `${rel} (UI)`);
    else if (area === 'emu') {
      const emuFiles = all.filter((f) => /aos-runner|DEFAULT_RUNNER|tools\/emu/.test(read(f)));
      if (EMU_CORE.test(rel)) add(emuFiles, `${rel} (emulator harness)`);
      else {
        // the files that name the script or any script that imports it (diamond-all.test.ts runs gym-matrix.mjs
        // through diamond-all-smoke.mjs)
        const users = emuScripts(root).filter((s) => s !== rel && importClosure(root, s).has(rel));
        const names = users.map((s) => path.basename(s));
        add([...new Set([rel, ...users].flatMap((s) => naming(path.basename(s).replace(/\.[^.]+$/, ''))))], `${rel} (emulator script${names.length ? `, imported by ${names.length} script(s): ${names.slice(0, 6).join(', ')}${names.length > 6 ? ', ...' : ''}` : ''})`);
      }
    } else if (area === 'ds-doc') add(['diamond-framework.test.ts', ...naming(path.basename(rel))], `${rel} (DiamondSoul docs)`);
    else if (area === 'named') add([...new Set([...naming(rel), ...naming(path.basename(rel))])], `${rel} (named by)`);
    // 'none': nothing in the quick tier reads it (e2e's repository scan does: check:full)
  }
  if (changedMods.size) {
    const b = await loadBd();
    for (const id of changedMods) {
      const users = [...(b.users.get(id) ?? [])];
      add([...modFiles(id), ...users.flatMap(modFiles), ...DS_SHARED, ...naming(`'${id}'`)], `mod ${id}${users.length ? ` (its constants are named by ${users.join(', ')})` : ''}`);
    }
  }
  const buildCheck = changed.some((r) => r.startsWith('src-asm/') || r === 'src/engines/diamond/layout.json' || r === 'tools/build-diamond.mjs') ? 'check' : 'hashes';
  return { full, reasons, files: full ? all.map((f) => `tests/${f}`) : [...sel].sort().map((f) => `tests/${f}`), buildCheck, areas: [...areas].sort() };
}

// ------------------------------------------------------------------------------------------------ emulator matrices

/** The matrices of tools/emu/check-matrix.mjs and the scripts each one runs (their import closures decide). */
export const MATRIX_ENTRIES = {
  all: ['tools/emu/scripts/diamond-all-roms.mjs', 'tools/emu/scripts/diamond-all-smoke.mjs'],
  ruleset: ['tools/emu/scripts/ruleset-roms.mjs', 'tools/emu/scripts/ruleset-smoke.mjs'],
  chaos: ['tools/emu/scripts/chaosDvd-roms.mjs', 'tools/emu/scripts/chaosDvd-smoke.mjs', 'tools/emu/scripts/chaosDesperation-smoke.mjs'],
};
const ALL_MATRICES = Object.keys(MATRIX_ENTRIES);
const IMPORT_RE = /\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"\n]+)['"]/g;

/** The emulator scripts (repo-relative): tools/emu/*.mjs and tools/emu/scripts/*.mjs. */
function emuScripts(root) {
  const out = [];
  for (const d of ['tools/emu', 'tools/emu/scripts']) {
    try {
      for (const f of fs.readdirSync(path.join(root, d))) if (f.endsWith('.mjs')) out.push(`${d}/${f}`);
    } catch {
      /* no such folder */
    }
  }
  return out;
}

/** Repo-relative files a script imports by relative path, recursively (the script included). */
export function importClosure(root, entry) {
  const seen = new Set();
  const todo = [entry];
  while (todo.length) {
    const rel = todo.pop();
    if (seen.has(rel)) continue;
    seen.add(rel);
    let text;
    try {
      text = fs.readFileSync(path.join(root, rel), 'utf8');
    } catch {
      continue;
    }
    for (const m of text.matchAll(IMPORT_RE)) todo.push(path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])));
  }
  return seen;
}

/**
 * The emulator matrices a change can affect: { matrices: ['all' | 'ruleset' | 'chaos'], mods: [module ids, for
 * `check:matrix -- --mods`], reasons }. Every DiamondSoul ROM is built by our code, so a change to the engine, the
 * settings, the relink adapter, a config or the originals changes the ROMs of every matrix; a mod's change the matrices
 * that cover it (check-matrix.mjs --mods); an emulator harness file every matrix; a script the matrices whose scripts
 * import it. Tests, docs and the UI affect none.
 */
export async function selectMatrices({ changed, root, linkedChanged = false }) {
  const matrices = new Set();
  const mods = new Set();
  const reasons = [];
  let closures = null;
  const closureOf = (m) => {
    closures ??= Object.fromEntries(ALL_MATRICES.map((k) => [k, new Set(MATRIX_ENTRIES[k].flatMap((e) => [...importClosure(root, e)]))]));
    return closures[m];
  };
  const every = (why) => {
    for (const m of ALL_MATRICES) matrices.add(m);
    reasons.push(`${why}: every matrix`);
  };
  if (linkedChanged) every('node_modules, .tools or research changed');
  for (const rel of changed) {
    let area = areaOf(rel);
    if (rel.startsWith('tests/') || rel.startsWith('docs/') || ['ui', 'none', 'named', 'ds-doc'].includes(area) || area.startsWith('test:')) continue;
    if (area.startsWith('mod:') && rel.startsWith('src-asm/')) {
      const b = await moduleIds(root);
      area = `mod:${b.get(rel.split('/')[2]) ?? rel.split('/')[2]}`;
    }
    if (area === 'all' || area === 'orig') every(`${rel} (${area}: the ROMs of every matrix)`);
    else if (area === 'ds-core' || area === 'ds-settings') every(`${rel} (${area}: every DiamondSoul ROM)`);
    else if (area === 'ds-relink') {
      matrices.add('all');
      matrices.add('ruleset');
      reasons.push(`${rel} (relink adapter: the Kaizo Graham ROMs): all, ruleset`);
    } else if (area.startsWith('mod:')) mods.add(area.slice(4));
    else if (area === 'emu') {
      if (EMU_CORE.test(rel) || rel === 'tools/emu/check-matrix.mjs') every(`${rel} (emulator harness)`);
      else {
        const hit = ALL_MATRICES.filter((m) => closureOf(m).has(rel));
        for (const m of hit) matrices.add(m);
        if (hit.length) reasons.push(`${rel} (emulator script): ${hit.join(', ')}`);
      }
    }
  }
  const modList = [...mods].sort();
  if (modList.length) reasons.push(`mod(s) ${modList.join(', ')}: npm run check:matrix -- --mods ${modList.join(',')}`);
  return { matrices: ALL_MATRICES.filter((m) => matrices.has(m)), mods: modList, reasons };
}

/** module dir -> module id (src-asm/diamond/<dir>/module.json through tools/build-diamond.mjs). */
async function moduleIds(root) {
  try {
    const mod = await import(pathToFileURL(path.join(root, 'tools', 'build-diamond.mjs')).href);
    const layout = mod.readLayout(path.join(root, 'src', 'engines', 'diamond', 'layout.json'));
    return new Map(mod.discoverModules(layout).map((m) => [m.dir, m.module]));
  } catch {
    return new Map();
  }
}

/** The command that runs the selected matrices (null: none), at the given tier. */
export function matrixCommand({ matrices, mods }, tier = 'quick') {
  if (matrices.length) return `npm run check:matrix -- --matrices ${matrices.join(',')} --tier ${tier}`;
  if (mods.length) return `npm run check:matrix -- --mods ${mods.join(',')} --tier ${tier}`;
  return null;
}
