// Throwaway verifier script: Fuse generation configs with relink objects (presets x relink sets).
// usage: node gen-relink-configs.cjs <SP> <out.json>
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const [SP, out] = process.argv.slice(2);
const s = require(path.join(ROOT, 'docs/re/fuse-settings.json'));
const presets = s.presets;
const sdk = (p) => ({ name: path.basename(p), path: path.join(ROOT, p) });
const T = (n) => sdk(`research/sdk/${n}.tar`);
const O = (n) => sdk(`research/sdk/obj/${n}.o`);
const large = JSON.parse(fs.readFileSync(path.join(SP, 'relink-cases/large/index.json'), 'utf8'));
const malformed = JSON.parse(fs.readFileSync(path.join(SP, 'relink-cases/malformed/index.json'), 'utf8'));
const L = (name) => large.find((c) => c.name === name).files;
const M = (name) => malformed.find((c) => c.name === name).files;
const sets = {
  uptime_t1: [O('game_uptime'), T('sound_hook_t1')],
  four_tars: [T('sound_filter_hit'), T('sound_grunt_heal'), T('sound_hook_t1'), T('sound_hook_t2')],
  five_tars: [T('sound_filter_hit'), T('sound_grunt_heal'), T('sound_hook_t1'), T('sound_hook_t2'), T('sound_play_rotate')],
  rotate_heal: [T('sound_play_rotate'), T('sound_grunt_heal')],
  big16: L('large append free+4'),
  big32: L('large append 16->32 crossing'),
  bigtext16: L('large .text append crossing'),
  loaderr_plus_t2: M('trunc elf game_uptime 20 + t2.tar'),
  batchlost: M('trunc elf game_uptime 300 + t2.tar'),
  link_error: M('missing symbol'),
  tar_overflow: M('tar size overflow 17777777777'),
};
const presetNames = ['Normal', 'CopperSoul2026', 'AreaSpicy', 'DoorAllBosses', 'SGLive2025_StatSpiral', 'IronSoul'];
const configs = [];
let seed = 31337;
for (const [sn, files] of Object.entries(sets)) {
  const pn = ['big16', 'big32', 'bigtext16', 'four_tars', 'five_tars', 'uptime_t1'].includes(sn) ? presetNames : presetNames.slice(0, 2);
  for (const p of pn) configs.push({ id: `rl-${sn}-${p}`, seed: (seed = (seed * 1103515245 + 12345) | 0), options: presets[p], userPatches: files, patchMode: 'relink' });
}
// chaos=Double with the appended-data overlap
configs.push({ id: 'rl-four_tars-chaosDouble', seed: 4242, options: { ...presets.Normal, chaos: 'Double' }, userPatches: sets.four_tars, patchMode: 'relink' });
configs.push({ id: 'rl-big16-chaosDouble', seed: 4243, options: { ...presets.CopperSoul2026, chaos: 'Double' }, userPatches: sets.big16, patchMode: 'relink' });
configs.push({ id: 'rl-big16-music-palette', seed: -5, options: { ...presets.Normal, music: 'RandomHV', palette: 'Harsh', obfPickups: 'true' }, userPatches: sets.big16, patchMode: 'relink' });
fs.writeFileSync(out, JSON.stringify(configs, null, 1));
console.log(`wrote ${configs.length} relink configs`);
