#!/usr/bin/env node
// tools/verify/r2/r2-static.mjs - the round-2 verifier's checks that need no emulator, on the ROMs r2-roms.mjs built.
//
//   node tools/verify/r2/r2-static.mjs --roms <dir> --seed A --seed B --seed C [--json <file>]
//
// Parts:
//   order    QoL first is the default everywhere: DEFAULT_PATCH_ORDER, every combined preset, the page's initial
//            state (also after a plain Fuse link and turning QoL on), share links (order=qf written, read back),
//            compatibility notes, the spoiler's "Patch order" line of every built ROM, the DS-off identity results
//            r2-roms.mjs recorded (ours == the originals composed QoL first).
//   weapons  per seed (production and gym ROM): the kill table (decoded from the option block) distinct, never an OP
//            weapon (names read from the clean ROM), never a QoL-banned weapon or the starter, Julius and Graham in the
//            kill mask; every weapon of the pool (the spoiler's pool list, mapped to ids by vanilla name) and the ROM's
//            starter equal to the clean ROM in attack, element / heavy bits, name pointer + string bytes, icon id
//            and icon tiles; the record's other bytes (price) reported; the other weapons still shuffled (Fuse's
//            weaponstat still runs); the icon tiles that differ from the clean ROM belong only to non-pool weapons.
//   opAlways the OP weapons are left out whatever the pool or the QoL bans: pool 'any' / 'escalate' with no QoL
//            weapon bans (engine run on seed A).
//   label    production: hook 14 installed, French entries 0x785-0x787 -> "Windy" / "Bouncy" / "Windy and bouncy";
//            label-off build: hook 14 absent, the entries vanilla.
//   speed    the class bytes of the four shared boss types: the 0x40 flag exactly when rolled, the French entries
//            0x781-0x784 tagged for rolled ones, the room-wide boss rule only on the boss-only ids, the spoiler.
import fs from 'node:fs';
import path from 'node:path';
import { GBA, OP_NAMES, START_WEAPON, STRINGS, hex, installedHooks, loadProject, rd32, rd8, strAt, tileBytes, vanillaDiff, weapon, weapons, wkOptions, popcount } from './r2-lib.mjs';

const argv = process.argv.slice(2);
const seeds = [];
let roms = null;
let jsonOut = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--roms') roms = argv[++i];
  else if (argv[i] === '--seed') seeds.push(Number(argv[++i]));
  else if (argv[i] === '--json') jsonOut = argv[++i];
}
const clean = fs.readFileSync(process.env.AOS_ROM);
const report = { order: {}, weapons: {}, opAlways: {}, label: {}, speed: {} };
const pass = (o) => Object.values(o).every((v) => (typeof v === 'object' && v !== null ? v.pass !== false && pass(v.checks ?? {}) : v !== false));

const p = await loadProject();
try {
  const core = await p.load('/src/core/index.ts');
  const state = await p.load('/src/app/state.ts');

  // ============================================================================================ order
  {
    const c = {};
    c.defaultConst = core.DEFAULT_PATCH_ORDER === 'qol-then-fuse';
    const presets = core.COMBINED_PRESETS.map((x) => ({ id: x.id, order: x.order, qol: x.qolPreset }));
    c.everyPresetQolFirst = presets.every((x) => x.order === 'qol-then-fuse');
    for (const id of ['CopperSoul2026', 'CopperSoul2024', 'IronSoul', 'DiamondSoul']) c[`applied:${id}`] = core.applyCombinedPreset(id).order === 'qol-then-fuse';
    c.defaultSettings = core.defaultCombinedSettings().order === 'qol-then-fuse';
    const init = state.initialState('');
    c.pageInitial = init.order === 'qol-then-fuse' && init.qolEnabled === true;
    // a plain Fuse link (Fuse's own page): QoL goes off; turning it on must give QoL first
    const fuseOnly = core.encodeFuseQuery({ seed: 42, options: core.applyCombinedPreset('fuse:Area').fuse.options });
    let st = state.initialState(`?${fuseOnly}`);
    const afterFuseLink = { order: st.order, qol: st.qolEnabled, locked: !!st.lock };
    st = state.appReducer(st, { type: 'unlock' }); // a Fuse link locks the page like Fuse's own page does
    st = state.appReducer(st, { type: 'setQolEnabled', enabled: true });
    c.fuseLinkThenQolOn = st.order === 'qol-then-fuse' && st.qolEnabled === true;
    // picking each combined preset in the page
    for (const id of ['CopperSoul2026', 'CopperSoul2024', 'IronSoul', 'DiamondSoul']) {
      const s2 = state.appReducer(state.initialState(''), { type: 'applyPreset', id });
      c[`page:${id}`] = s2.order === 'qol-then-fuse';
    }
    // links
    const links = {};
    for (const id of ['CopperSoul2026', 'CopperSoul2024', 'IronSoul', 'DiamondSoul']) {
      const s = core.applyCombinedPreset(id);
      s.fuse.seed = 77;
      const q = core.encodeShareQuery(s);
      const back = core.parseShareUrl(`?${q}`);
      links[id] = { hasOrderQf: /(^|&)order=qf(&|$)/.test(q), readBack: back.settings.order, matched: core.matchCombinedPreset(back.settings)?.id ?? null };
      c[`link:${id}`] = links[id].hasOrderQf && links[id].readBack === 'qol-then-fuse';
    }
    // older links keep their own order; a hand-made link without the key gets the default, QoL first (R2V-LINK-NOKEY,
    // fixed 2026-10-21; it was read as Fuse first)
    const s = core.applyCombinedPreset('CopperSoul2026');
    const q = core.encodeShareQuery(s);
    links.oldFq = core.parseShareUrl(`?${q.replace('order=qf', 'order=fq')}`).settings.order;
    links.noKey = core.parseShareUrl(`?${q.replace(/&order=qf/, '')}`).settings.order;
    c.oldLinkFqKept = links.oldFq === 'fuse-then-qol';
    c.noKeyLinkDefault = links.noKey === 'qol-then-fuse';
    // compatibility advice
    const ds = core.applyCombinedPreset('DiamondSoul');
    const compatQf = core.analyzeCompatibility(ds).map((w) => ({ id: w.id, level: w.level, message: w.message }));
    const compatFq = core.analyzeCompatibility({ ...ds, order: 'fuse-then-qol' }).map((w) => ({ id: w.id, level: w.level, message: w.message, fixes: w.fixes?.map((f) => f.label) }));
    c.compatQolFirstNoOrderNote = !compatQf.some((w) => /fuse-first|qol-first|order/i.test(w.id ?? ''));
    c.compatFuseFirstOffersFix = compatFq.some((w) => (w.fixes ?? []).some((l) => /QoL first/i.test(l)));
    // spoilers of the built ROMs
    const spoilers = {};
    for (const seed of seeds) {
      for (const n of [`rs-${seed}`, `rs-${seed}-gym`]) {
        const meta = JSON.parse(fs.readFileSync(path.join(roms, `${n}.json`), 'utf8'));
        const head = meta.spoilerHead;
        spoilers[n] = { presetOrder: meta.presetOrder ?? null, order: meta.order, patchOrder: head.find((l) => /^Patch order:/.test(l)), outputFile: head.find((l) => /^Output file:/.test(l)), preset: head.find((l) => /^Preset/.test(l)), filename: meta.filename, matched: meta.matched, link: meta.link.match(/order=\w+/)?.[0] };
        c[`spoiler:${n}`] = /QoL patch, then Fuse/.test(spoilers[n].patchOrder ?? '') && meta.order === 'qol-then-fuse' && (meta.presetOrder ?? 'qol-then-fuse') === 'qol-then-fuse';
        if (meta.identity) {
          spoilers[n].identity = meta.identity;
          c[`identity:${n}`] = meta.identity.identical && meta.identity.order === 'qol-then-fuse' && meta.identity.fuseFirstDiffers;
        }
      }
    }
    report.order = { checks: c, presets, afterFuseLink, links, compatQf, compatFq, spoilers };
  }

  // ============================================================================================ weapons
  const cleanW = weapons(clean);
  const byName = new Map(cleanW.map((w) => [w.name, w.id]));
  const OP = OP_NAMES.map((n) => byName.get(n));
  report.opIds = OP.map((x) => hex(x ?? 0xff, 2));
  const killOf = (rom, meta) => wkOptions(rom, parseInt(meta.wkOpts, 16));
  for (const seed of seeds) {
    const out = {};
    for (const n of [`rs-${seed}`, `rs-${seed}-gym`]) {
      const meta = JSON.parse(fs.readFileSync(path.join(roms, `${n}.json`), 'utf8'));
      const rom = fs.readFileSync(path.join(roms, `${n}.gba`));
      const o = killOf(rom, meta);
      const starter = rd8(rom, START_WEAPON);
      const used = o.kill.filter((w) => w !== 0xff);
      const counted = popcount(o.mask);
      const poolLine = meta.spoilerHead.find((l) => /^\s*Weapons per boss kill: vanilla stats/.test(l)) ?? meta.spoilerHead.find((l) => /Weapons per boss kill: pool/.test(l)) ?? '';
      const poolNames = (poolLine.split('; pool: ')[1] ?? '').split(/, (?=[A-Z])/).map((x) => x.replace(/ \(ATK \d+\)$/, '').trim()).filter(Boolean);
      const poolIds = poolNames.map((x) => byName.get(x) ?? null);
      const restore = [...new Set([...poolIds.filter((x) => x !== null), ...used, starter])].sort((a, b) => a - b);
      const diffs = restore.map((w) => vanillaDiff(rom, clean, w));
      const others = cleanW.map((w) => w.id).filter((w) => !restore.includes(w));
      const othersShuffled = others.filter((w) => {
        const d = vanillaDiff(rom, clean, w);
        return !d.atkSame || !d.attrSame || !d.namePtrSame;
      });
      // icon tiles that differ from the clean ROM: whose are they?
      const tileOwners = new Map();
      for (const w of cleanW) tileOwners.set(w.tiles[0], [...(tileOwners.get(w.tiles[0]) ?? []), w.id]);
      const changedTiles = [...tileOwners.entries()].filter(([t]) => !tileBytes(rom, [t, t + 512]).equals(tileBytes(clean, [t, t + 512])));
      const changedPoolTiles = changedTiles.filter(([, ws]) => ws.some((w) => restore.includes(w)));
      const kill = used.map((w) => ({ id: hex(w, 2), name: weapon(rom, w).name, vanillaName: cleanW[w].name, atk: weapon(rom, w).atk, vanillaAtk: cleanW[w].atk }));
      const checks = {
        byKillMode: o.mode === 0,
        juliusCounted: !!(o.mask & (1 << 2)),
        grahamCounted: !!(o.mask & (1 << 0)),
        chaosNotCounted: !(o.mask & (1 << 7)),
        // all 12 entries since the round-2 fixes (R2V-GYM-INDEX-OVERFLOW: the gym can kill more bosses than a game counts)
        tableFilled: used.length === 12 && counted <= 12,
        distinct: new Set(used).size === used.length,
        noOp: used.every((w) => !OP.includes(w)),
        poolNoOp: poolIds.every((w) => !OP.includes(w)),
        noBanned: used.every((w) => !meta.bans.includes(w)),
        notStarter: used.every((w) => w !== starter),
        poolParsed: poolIds.length > 0 && poolIds.every((x) => x !== null),
        killInPool: used.every((w) => poolIds.includes(w)),
        vanillaAtk: diffs.every((d) => d.atkSame),
        vanillaElementHeavy: diffs.every((d) => d.attrSame),
        vanillaNamePtr: diffs.every((d) => d.namePtrSame),
        vanillaNameBytes: diffs.every((d) => d.nameBytesSame),
        vanillaIcon: diffs.every((d) => d.iconIdSame && d.iconSame),
        recordOnlyPriceMayDiffer: diffs.every((d) => d.recordDiffOffsets.every((x) => x >= 4 && x < 8)),
        noChangedTileOfPool: changedPoolTiles.length === 0,
        fuseShuffleStillOnForOthers: othersShuffled.length > 0,
      };
      out[n] = {
        mask: hex(o.mask, 4),
        counted,
        starter: { id: hex(starter, 2), name: weapon(rom, starter).name, vanilla: cleanW[starter].name, atk: weapon(rom, starter).atk, vanillaAtk: cleanW[starter].atk },
        kill,
        killIds: used,
        pool: poolNames,
        maxPoolAtk: Math.max(...poolIds.filter((x) => x !== null).map((w) => weapon(rom, w).atk)),
        recordPriceDiffs: diffs.filter((d) => d.recordDiffOffsets.length).map((d) => ({ id: hex(d.id, 2), offsets: d.recordDiffOffsets })),
        othersShuffled: othersShuffled.length,
        others: others.length,
        changedTiles: changedTiles.length,
        failures: diffs.filter((d) => !(d.atkSame && d.attrSame && d.namePtrSame && d.nameBytesSame && d.iconSame)),
        checks,
      };
    }
    // the gym build hands out the same weapons as the production ROM
    out.sameTableProdGym = JSON.stringify(out[`rs-${seed}`].killIds) === JSON.stringify(out[`rs-${seed}-gym`].killIds);
    report.weapons[seed] = out;
  }

  // ============================================================================================ OP always out
  {
    const fuseMod = await p.load('/src/engines/fuse/index.ts');
    const qolMod = await p.load('/src/engines/qol/index.ts');
    const adapter = await p.load('/src/engines/diamond/relinkAdapter/index.ts');
    const diamond = await p.load('/src/engines/diamond/index.ts');
    const REPO = (await import('./r2-lib.mjs')).REPO;
    const tar = path.join(REPO, 'vendor/diamond/kaizoGraham/graham_kaizo20250930.tar');
    adapter.addRelinkPatchFile({ name: path.basename(tar), bytes: new Uint8Array(fs.readFileSync(tar)) }, 'bundled');
    const fuse = await fuseMod.createFuseEngine({ bundleText: fs.readFileSync(path.join(REPO, 'vendor/fuse/aosrando-opt-bundle.js'), 'utf8') });
    const qol = qolMod.createQolEngine();
    const idn = core.identifyRom(new Uint8Array(clean));
    const wkAt = 0x087b0000 + parseInt(diamond.DS_TEMPLATES.weaponPerKill.symbols.wk_opts, 16);
    for (const pool of ['any', 'escalate']) {
      const s = core.applyCombinedPreset('DiamondSoul');
      s.fuse.seed = seeds[0];
      s.qol = { ...s.qol, equipmentBans: { ...s.qol.equipmentBans, weapons: [] } };
      s.diamond = core.setDiamondParam(s.diamond, 'weaponPerKill', 'pool', pool);
      const r = await core.generateCombined(new Uint8Array(clean), s, { fuse, qol }, { identity: idn });
      const rom = Buffer.from(r.rom);
      const o = wkOptions(rom, wkAt);
      const used = o.kill.filter((w) => w !== 0xff);
      const line = r.spoiler.split('\n').find((l) => /OP weapons never given/.test(l)) ?? '';
      report.opAlways[pool] = { kill: used.map((w) => weapon(rom, w).name), checks: { noOp: used.every((w) => !OP.includes(w)), distinct: new Set(used).size === used.length, spoilerSaysSo: /OP weapons never given/.test(line) } };
    }
  }

  // ============================================================================================ label
  for (const seed of seeds) {
    const rom = fs.readFileSync(path.join(roms, `rs-${seed}.gba`));
    const meta = JSON.parse(fs.readFileSync(path.join(roms, `rs-${seed}.json`), 'utf8'));
    const txt = [0x785, 0x786, 0x787].map((sid) => strAt(rom, rd32(rom, STRINGS + sid * 4)));
    const room = meta.spoilerHead.find((l) => /Room effects:/.test(l)) ?? '';
    report.label[`rs-${seed}`] = { hooks: hex(meta.hooks, 4), strings: txt, roomEffects: room.trim(), checks: { hook14: !!(meta.hooks & (1 << 14)), strings: txt[0] === 'Windy' && txt[1] === 'Bouncy' && txt[2] === 'Windy and bouncy', spoilerMentionsLabel: /"Windy" \/ "Bouncy"/.test(room) } };
  }
  {
    const n = `rs-${seeds[0]}-gym-nolabel`;
    if (fs.existsSync(path.join(roms, `${n}.gba`))) {
      const rom = fs.readFileSync(path.join(roms, `${n}.gba`));
      const meta = JSON.parse(fs.readFileSync(path.join(roms, `${n}.json`), 'utf8'));
      const ptrs = [0x785, 0x786, 0x787].map((sid) => rd32(rom, STRINGS + sid * 4));
      const vptrs = [0x785, 0x786, 0x787].map((sid) => rd32(clean, STRINGS + sid * 4));
      const room = meta.spoilerHead.find((l) => /Room effects:/.test(l)) ?? '';
      report.label[n] = { hooks: hex(meta.hooks, 4), ptrs: ptrs.map((x) => hex(x)), roomEffects: room.trim(), checks: { noHook14: !(meta.hooks & (1 << 14)), entriesVanilla: ptrs.every((x, i) => x === vptrs[i]), spoilerNoLabel: /no text label/.test(room) } };
    }
  }

  // ============================================================================================ speed
  {
    const SHARED = { creakingSkull: 0x21, manticore: 0x36, greatArmor: 0x3c, bigGolem: 0x45 };
    const NAMES = { 0x21: 'Creaking Skull', 0x36: 'Manticore', 0x3c: 'Great Armor', 0x45: 'Big Golem' };
    for (const seed of seeds) {
      for (const n of [`rs-${seed}`, `rs-${seed}-gym`]) {
        const rom = fs.readFileSync(path.join(roms, `${n}.gba`));
        const meta = JSON.parse(fs.readFileSync(path.join(roms, `${n}.json`), 'utf8'));
        const cfg = parseInt(meta.spdConfig, 16);
        const cls = (id) => rd8(rom, cfg + 0x18 + id);
        const roomWide = [];
        for (let id = 0; id < 113; id++) if (rd8(rom, cfg + 0x8c + (id >> 3)) & (1 << (id & 7))) roomWide.push(id);
        const all = Array.from({ length: 113 }, (_, id) => cls(id));
        const speedLine = meta.spoilerHead.find((l) => /Enemy speed|speed:/.test(l) && /Great Armor|Manticore|Creaking|Big Golem|\+Sp|-Sp/.test(l)) ?? '';
        const types = {};
        const checks = {};
        for (const [key, id] of Object.entries(SHARED)) {
          const c = cls(id);
          const k = c & 0x1f;
          const alt = 0x781 + [0x21, 0x36, 0x3c, 0x45].indexOf(id);
          const altText = strAt(rom, rd32(rom, STRINGS + alt * 4));
          const own = strAt(rom, rd32(rom, STRINGS + (605 + id) * 4));
          const spoilerMention = meta.spoilerHead.filter((l) => l.includes(`${NAMES[id]} (common enemies)`)).map((l) => l.trim().slice(0, 300));
          types[key] = { id: hex(id, 2), cls: hex(c, 2), percent: k ? (c & 0x80 ? 100 - 5 * k : 100 + 5 * k) : 100, altText, ownName: own, spoilerMention: spoilerMention.length };
          checks[`${key}:flagIffRolled`] = k ? (c & 0x40) !== 0 : c === 0;
          if (k) {
            checks[`${key}:taggedAlt`] = !!altText && /[+-]Sp$/.test(altText) && (c & 0x80 ? /-Sp$/.test(altText) : /\+Sp$/.test(altText));
            checks[`${key}:ownNameUntagged`] = !!own && !/Sp$/.test(own);
            checks[`${key}:spoiler`] = spoilerMention.length > 0;
          }
        }
        checks.roomWideOnlyBossOnly = roomWide.every((id) => id >= 0x6a && id <= 0x70);
        report.speed[n] = { rolledTotal: all.filter((c) => c & 0x1f).length, roomWide: roomWide.map((x) => hex(x, 2)), types, checks };
      }
    }
  }
} finally {
  await p.close();
}

// ---- summary
const flat = [];
const walk = (o, pre) => {
  for (const [k, v] of Object.entries(o)) {
    if (k === 'checks') for (const [ck, cv] of Object.entries(v)) flat.push([`${pre}.${ck}`, cv]);
    else if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, `${pre}.${k}`);
    else if (typeof v === 'boolean' && /^same/.test(k)) flat.push([`${pre}.${k}`, v]);
  }
};
walk(report, 'r');
report.failed = flat.filter(([, v]) => v !== true).map(([k]) => k);
report.checked = flat.length;
report.pass = report.failed.length === 0;
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 1));
console.log(JSON.stringify({ pass: report.pass, checked: report.checked, failed: report.failed }, null, 1));
process.exitCode = report.pass ? 0 : 2;
