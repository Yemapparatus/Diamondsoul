// Public-release guards, driven by vendor/PERMISSIONS.json.
//
//   node tools/check-public-release.mjs
//       Build guard for `npm run build:public`: refuses until every third-party component has a recorded
//       permission. (The public build itself resolves each component on its own, see vendorAliases in
//       vite.config.ts; this guard keeps `npm run build:public` from shipping a page with parts missing.)
//
//   node tools/check-public-release.mjs --repo <dir> [--json]
//       Repository guard: lists every file in <dir> (a prepared copy of the repository, or the project itself)
//       that matches PERMISSIONS.json "privatePaths" and may not be published: an entry marked neverPublish,
//       or one with a component that has no recorded permission. Exits 1 when there is any.
//       --json prints [{ path, blocked, reason }] for every matching file, blocked or not.
import fs from 'node:fs';
import path from 'node:path';

const perms = JSON.parse(fs.readFileSync(new URL('../vendor/PERMISSIONS.json', import.meta.url), 'utf8'));
const args = process.argv.slice(2);

if (args[0] === '--repo') {
  const dir = args[1];
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    console.error('usage: node tools/check-public-release.mjs --repo <dir> [--json]');
    process.exit(2);
  }
  const found = privateFiles(path.resolve(dir));
  const blocked = found.filter((f) => f.blocked);
  if (args.includes('--json')) {
    console.log(JSON.stringify(found, null, 1));
  } else if (blocked.length) {
    console.error(`Not publishable: ${blocked.length} file(s) in ${dir} hold third-party or ROM-derived material:`);
    for (const f of blocked.slice(0, 200)) console.error(`  - ${f.path}  (${f.reason})`);
    if (blocked.length > 200) console.error(`  ... and ${blocked.length - 200} more`);
    console.error('Leave them out of the published copy (vendor/PERMISSIONS.json "privatePaths", docs/PUBLIC-RELEASE.md).');
  } else {
    console.log(`No private files in ${dir}.`);
  }
  process.exit(blocked.length ? 1 : 0);
}

const missing = perms.components.filter((c) => !c.permissionGranted);
if (missing.length) {
  console.error('Public build blocked. Permission not recorded for:');
  for (const c of missing) console.error(`  - ${c.id}: ${c.description} (author: ${c.author})`);
  console.error('Record permission in vendor/PERMISSIONS.json (see docs/PUBLIC-RELEASE.md).');
  process.exit(1);
}
console.log('All vendor components have recorded permission.');
// A component shipped by the site owner's decision while one of its authors has not confirmed yet (Masked Dedede's
// version of the palette, 2026-11-08): say so, so this line is never read as their permission.
for (const c of perms.components) {
  if (c.permissionRecord?.notConfirmed) console.log(`note: ${c.id} ships by the site owner's decision; not confirmed yet: ${c.permissionRecord.notConfirmed}`);
}

// ---------------------------------------------------------------------------------------------------------

/** Glob to RegExp: "**" = any number of path segments, "*" = within one segment, "[...]" = a character class. */
function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '[') {
      const end = glob.indexOf(']', i);
      re += glob.slice(i, end + 1);
      i = end;
    } else re += c.replace(/[.+^${}()|\\?]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

function privateFiles(dir) {
  const granted = new Map(perms.components.map((c) => [c.id, c.permissionGranted === true]));
  const entries = perms.privatePaths.entries.map((e) => {
    const unknown = (e.components ?? []).filter((id) => !granted.has(id));
    if (unknown.length) throw new Error(`vendor/PERMISSIONS.json privatePaths: unknown component(s) ${unknown.join(', ')}`);
    const missing = (e.components ?? []).filter((id) => !granted.get(id));
    const reason = e.neverPublish ? 'never published' : missing.length ? `no permission: ${missing.join(', ')}` : '';
    return { res: e.paths.map(globRe), blocked: !!e.neverPublish || missing.length > 0, reason };
  });
  const out = [];
  const walk = (abs, rel) => {
    for (const d of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) {
        // Installed packages, VCS data and the portable Node are not part of the repository.
        if (d.name === 'node_modules' || d.name === '.git' || r === '.tools') continue;
        walk(path.join(abs, d.name), r);
      } else {
        const hits = entries.filter((e) => e.res.some((re) => re.test(r)));
        if (!hits.length) continue;
        const b = hits.filter((h) => h.blocked);
        out.push({ path: r, blocked: b.length > 0, reason: b.length ? b.map((h) => h.reason).join('; ') : 'permission recorded' });
      }
    }
  };
  walk(dir, '');
  return out;
}
