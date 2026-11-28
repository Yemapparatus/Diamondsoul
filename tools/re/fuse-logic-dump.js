#!/usr/bin/env node
'use strict';
/*
 * fuse-logic-dump.js - runtime introspection of the logic / randomization data held by Fuse's
 * "Aria of Sorrow Randomizer 2" (page version 20260913, the https://aosrando.surge.sh/beta/ build).
 * Companion of docs/re/fuse-logic.md.
 *
 * Method: loads the ORIGINAL bundle (research/fuse/aosrando-opt-bundle.js) in node:vm through
 * tools/re/fuse-rom-writes.js loadCore() (one injected line `window.__fuseRE = s => eval(s)` at the
 * top of webpack module 3; no behavioural change) and reads the Scala.js singletons directly.
 * No ROM is involved: everything dumped here is data built into the page.
 *
 * Usage:
 *   node tools/re/fuse-logic-dump.js all   [--json out.json]   everything below
 *   node tools/re/fuse-logic-dump.js <section> ...                one or more of:
 *     enums locations items itemsets reqs graph conns doors misc options
 *
 * Minified symbol -> Scala object used (verified via $classData.name at runtime, see `misc`):
 *   Nm()=logic.Area$  Um()=logic.Flag$  n$()=logic.Skill$  Qm()=logic.Progression$  Xm()=logic.ItemLocation$
 *   Zv()=Items$  _t()=ItemSets$  Po()=logic.XmlMap$  Qn()=AoSRandoInterface$  et()=AreaRandomizer$
 *   wt()=DoorRandomizer$  vt()=EnemyRandomizer$  dt()=Enemies$  Et()=Constants$Souls$  ht()=Constants$Items$
 * (20260913 names; the 20260531 ones, e.g. Tm() Pm() Jn() gt(), are in research/fuse-20260531/.) Output keys that
 * name a field (e.g. 'ED(type4,idx<25)', areaRando.mh) use the 20260913 field names too.
 */
const path = require('path');
const fs = require('fs');
const rw = require(path.join(__dirname, 'fuse-rom-writes.js'));

const hex = (v, w = 8) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(w, '0');

function iter(c) { const out = []; const it = c.o(); while (it.j()) out.push(it.i()); return out; }
function arr(a) { return a && a.b ? Array.from(a.b) : a; }
function enumVals(obj) { return iter(obj.pi).map((kv) => kv.D()).sort((a, b) => a.Sd - b.Sd); }

function load() {
  const core = rw.loadCore();
  return core.R;
}

function reqToString(R, dnf) {
  // dnf: Array[Array[Requirement]]; Requirement = RequirementNamed(gO,.Bo) | RequirementNumbered(SW,.Co)
  return arr(dnf).map((conj) => {
    const terms = arr(conj).map((t) => {
      const cn = t.$classData.name;
      if (cn === 'aosrando.RequirementNamed') return t.Bo;
      if (cn === 'aosrando.RequirementNumbered') return t.Co.toString(16);
      return '?' + cn;
    });
    return terms.length ? terms.join('&') : '*';
  }).join(' | ');
}

function dumpEnums(R) {
  const areas = enumVals(R('Nm()')).map((v) => ({ id: v.Sd, name: v.Uj }));
  const flags = enumVals(R('Um()')).map((v) => ({ id: v.Sd, code: v.$F, label: v.tS }));
  const skills = enumVals(R('n$()')).map((v) => ({ id: v.Sd, code: v.kG, label: v.DS }));
  const prog = enumVals(R('Qm()')).map((v) => ({ id: v.Sd, name: v.Om }));
  return { areas, flags, skills, progression: prog };
}

function dumpLocations(R) {
  const MG = R('Po()').MG; // Map[XmlNode, ValueSet[ItemLocation]]
  const nodeOf = new Map();
  for (const kv of iter(MG)) for (const loc of iter(kv.D())) nodeOf.set(loc.Sd, kv.y().Gz.Uj + ':' + kv.y().Hz);
  return enumVals(R('Xm()')).map((v) => ({
    id: v.Sd, key: 'item_' + v.Sd.toString(16).padStart(2, '0'), addr: hex(v.Fz), area: v.ql.Uj, node: v.iG,
    graphNode: nodeOf.get(v.Sd) || null, name: v.Ez,
  }));
}

function dumpItems(R) {
  return enumVals(R('Zv()')).map((v) => ({ seq: v.Sd, type: v.wk, index: v.Vg, code: hex((v.wk << 8) | v.Vg, 3), name: v.JD }));
}

function dumpItemSets(R) {
  const k = R('_t()');
  const names = (l) => iter(l).map((v) => hex((v.wk << 8) | v.Vg, 3) + ' ' + v.JD);
  return { 'ED(type4,idx<25)': names(k.ED), 'ID(type3)': names(k.ID), 'GD(type5)': names(k.GD), 'FD(type6)': names(k.FD), 'HD(type7)': names(k.HD) };
}

function dumpReqs(R) {
  const J = R('Qn()');
  const toObj = (m) => { const o = {}; for (const kv of iter(m)) o[kv.y()] = reqToString(R, kv.D()); return o; };
  return { 'pD (m31 = logic-defs-b.txt; Randomizer.CQ, "c")': toObj(J.pD), 'nD (m30 = logic-defs-a.txt; Randomizer.BQ, "l")': toObj(J.nD) };
}

function dumpGraph(R) {
  const m = R('Qn()').fD; // XmlMap: Cn = Array of XmlNode (index), Jq: Map[idx, List[XmlPath]], Mo: (area,name)->idx, Iq: (area,id)->idx
  const nodes = iter(m.Cn).map((n, i) => ({ idx: i, area: n.Gz.Uj, name: n.Hz }));
  const edges = [];
  for (const kv of iter(m.Jq)) {
    const from = kv.y();
    for (const p of iter(kv.D())) {
      edges.push({ from, to: p.Bn, fromN: nodes[from].area + ':' + nodes[from].name, toN: nodes[p.Bn].area + ':' + nodes[p.Bn].name,
        skills: arr(p.Os), triggers: arr(p.Ps), flags: arr(p.Ns) });
    }
  }
  edges.sort((a, b) => a.from - b.from || a.to - b.to);
  return { nodeCount: nodes.length, edgeCount: edges.length, nodes, edges };
}

function dumpConns(R) {
  const T = R('Po()');
  const pair = (kv) => kv.y().y().Uj + ' Door_' + kv.y().D() + ' <-> ' + kv.D().y().Uj + ' Door_' + kv.D().D();
  const desc = (k) => (k && k.Gz ? k.Gz.Uj + ':' + k.Hz : k && k.Uj ? k.Uj : String(k));
  const trig = (kv) => desc(kv.y()) + ' -> ' + kv.D();
  return {
    'OG (vanilla inter-area door pairs)': iter(T.OG).map(pair),
    'KG (always-added pairs)': iter(T.KG).map(pair),
    'NG (node -> trigger)': iter(T.NG).map(trig),
    'LG (boss trigger nodes)': iter(T.LG).map(trig),
    Iz: T.Iz,
  };
}

function dumpDoors(R) {
  const A = R('et()');
  const defs = iter(A.qD).map((d) => ({ area: d.wo.Uj, key: d.Xc, side: d.gm, door: d.Qh, name: d.Xc + '_door_' + d.Qh, doorRec: hex(d.rq), vanillaPartnerRec: hex(d.sq), tier: d.Sj, kind: d.kl }));
  const B = R('wt()');
  return { areaRando: { mh: A.mh, nh: A.nh, Cd: A.Cd, xo: A.xo, debugLog: A.rD, defs }, doorRando: { tD: B.tD, uD: hex(B.uD), vD: iter(B.vD).map((x) => hex(x)), sD: iter(B.sD).map((x) => hex(x)) } };
}

function dumpMisc(R) {
  const g = R('vt()');
  const F = R('dt()');
  const S = R('Et()');
  const I = R('ht()');
  const cls = {};
  for (const s of ['Nm()', 'Um()', 'n$()', 'Qm()', 'Xm()', 'Zv()', '_t()', 'Po()', 'Qn()', 'et()', 'wt()', 'vt()', 'dt()', 'Et()', 'ht()', 'qe()', 'Oe()', 'Pe()', 'jo()', 'Eo()', 'xo()', 'bo()', 'ut()', 'No()', 'xa()']) {
    try { cls[s] = R(s).$classData.name; } catch (e) { cls[s] = 'ERR ' + e.message; }
  }
  const js = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => /^[a-zA-Z$_]{2,3}$/.test(k)).map(([k, v]) => [k, v && v.Ib !== undefined ? { id: hex(v.Ib, 3), name: v.ll } : v]));
  return {
    classes: cls,
    enemyRandomizer: { AD: hex(g.AD), xD: hex(g.xD), 'yD (never randomized)': iter(g.yD), 'kz': iter(g.kz), 'jz': iter(g.jz), 'lz': iter(g.lz), 'wD': arr(g.wD) },
    enemies: { un: F.un, cN: hex(F.cN), bN: F.bN },
    soulsConst: js(S), itemsConst: js(I),
  };
}

function dumpOptions(R) {
  const out = {};
  const L = ['MV', 'YV', 'OV', 'GV', 'HV', 'LV', 'eM', 'iM', 'aM', 'JV', 'ZV'];
  for (const k of L) { const v = R(k + '()'); out[v.$classData.name.replace('aosrando.RandoOptions$', '')] = iter(v.yj()).map((f) => f.$F); }
  const w = {};
  for (const k of ['lV', 'hV', 'EV', 'pV', 'BV', 'FV', 'dV']) { const v = R('new ' + k); w[v.$classData.name.replace('aosrando.RandoOptions$', '')] = v.op(); }
  return { logicFlags: out, weightExponent: w };
}

const SECTIONS = { enums: dumpEnums, locations: dumpLocations, items: dumpItems, itemsets: dumpItemSets, reqs: dumpReqs, graph: dumpGraph, conns: dumpConns, doors: dumpDoors, misc: dumpMisc, options: dumpOptions };

function main(argv) {
  let json = null;
  const secs = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') json = argv[++i];
    else secs.push(argv[i]);
  }
  const want = secs.length === 0 || secs.includes('all') ? Object.keys(SECTIONS) : secs;
  const R = load();
  const res = {};
  for (const s of want) {
    if (!SECTIONS[s]) { console.error('unknown section ' + s); return 2; }
    res[s] = SECTIONS[s](R);
  }
  if (json) fs.writeFileSync(json, JSON.stringify(res, null, 1));
  else console.log(JSON.stringify(res, null, 1));
  return 0;
}

module.exports = { load, iter, arr, enumVals, reqToString, SECTIONS };
if (require.main === module) process.exit(main(process.argv.slice(2)));
