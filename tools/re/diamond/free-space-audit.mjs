#!/usr/bin/env node
// free-space-audit.mjs - builds docs/re/diamond/free-space.json: ROM and RAM ranges DiamondSoul may use.
//
// ROM: padding runs of the user's clean ROM (docs/re/diamond/rom-facts.json, VERIFIED) minus everything Fuse
// may write under ANY option (docs/re/fuse-rom-usage.json: 26 fixed free-space regions incl. the 0x0870F000
// allocator, plus every observed write) and everything the CopperSoul QoL may write (docs/re/qol-writes.json,
// 30 variants incl. "EVERYTHING"), and the address conventions of third-party patches people stack on AoS
// (Xanthus XanHooks / Reprise / Advanced Collection, from research/aos_patches-main notes).
// RAM: vanilla structures (DSVEdit RAM map, Xanthus notes), code literal scan (rom-facts.json), Fuse / QoL RAM
// use, Xanthus's 0x0203E000 convention.
//
// Usage: node tools/re/diamond/free-space-audit.mjs   (run rom-facts.mjs first)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const rd = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const H = (n) => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
const P = (s) => parseInt(s, 16);

const facts = rd('docs/re/diamond/rom-facts.json');
const fuse = rd('docs/re/fuse-rom-usage.json');
const qol = rd('docs/re/qol-writes.json');

// ---------------------------------------------------------------- ROM: owners
const owners = []; // {s, e, who, what, gate, observedEnd}
for (const r of fuse.freeSpaceRegions) owners.push({ s: P(r.start), e: P(r.endExclusive), who: 'fuse', what: r.usedBy, gate: r.optionKey, observedEnd: r.observedUsedEnd });
let fuseMaxWrite = 0;
for (const r of fuse.patchedRanges) fuseMaxWrite = Math.max(fuseMaxWrite, P(r.endExclusive));
const qolPools = { code: [Infinity, 0], data: [Infinity, 0] };
for (const v of Object.values(qol.variants)) for (const w of v.writes) {
  if (w.region === 'code' || w.region === 'data') { const s = P(w.gba); qolPools[w.region][0] = Math.min(qolPools[w.region][0], s); qolPools[w.region][1] = Math.max(qolPools[w.region][1], s + w.len); }
}
owners.push({ s: 0x087AC000, e: qolPools.data[1], who: 'qol', what: 'QoL data pool "dacoEndROM" (sequential allocator; high-water mark with every option on)', gate: 'any QoL option that allocates data', observedEnd: H(qolPools.data[1]) });
owners.push({ s: qolPools.code[0], e: qolPools.code[1], who: 'qol', what: 'QoL code pool "germanBestiaryFlavorText" (overwrites German bestiary text; bound 0x081183D8)', gate: 'any QoL option with code', observedEnd: H(qolPools.code[1]) });
const thirdParty = [
  { s: 0x08651170, e: 0x086556B0, who: 'Reprise v1.0 (Xanthus)', what: 'room data' },
  { s: 0x08700000, e: 0x087000E0, who: 'Advanced Collection player', what: 'bestiary/popup hooks (clashes with Fuse shop code)' },
  { s: 0x087D0000, e: 0x087D1700, who: 'Xanthus XanHooks', what: 'dispatcher + 12 update-hook slots (0x200 each from 0x087D0100)' },
  { s: 0x087D1700, e: 0x087D4000, who: 'Xanthus XanHooks', what: 'reserved / misc functions' },
  { s: 0x087E0000, e: 0x087F0000, who: 'Reprise v1.0 (Xanthus)', what: 'all Reprise code' },
  { s: 0x087F0000, e: 0x08800000, who: 'Reprise v1.0 (Xanthus)', what: '"might be used for some stuff (rooms / doors?)"' },
];

// ---------------------------------------------------------------- ROM: padding from the ROM scan
const runs = facts.freeSpace.runs.map((r) => ({ s: P(r.start), e: P(r.endExclusive), fill: r.fill }));
const tail = runs.find((r) => r.e === 0x08800000);
const romPadding = {
  verifiedOn: `clean USA ROM CRC32 ${facts.identity.crc32} (md5 ${facts.identity.md5})`,
  romSize: facts.identity.size,
  lastNonPaddingByte: facts.freeSpace.lastNonPaddingByte,
  tailPadding: tail ? { start: H(tail.s), endExclusive: H(tail.e), size: tail.e - tail.s, fill: tail.fill } : null,
  vanillaDataEndPerFuse: '0x086511E8 (ReplaceLink GameConfig; bytes 0x08651164..0x086511E7 are zero but Fuse counts them as data)',
  vanillaDataEndPerXanthus: '0x08651164 ("0x8000000 - 0x8651164 - Used data")',
  zeroRunsInsideData: runs.filter((r) => r.e <= 0x08651164 && r.e - r.s >= 4096).map((r) => ({ start: H(r.s), endExclusive: H(r.e), size: r.e - r.s, fill: r.fill, verdict: 'NOT free: zero runs inside the sound/graphics data (likely silent samples or padding owned by a data block)' })),
  otherZeroRunsInsideData: runs.filter((r) => r.e <= 0x08651164 && r.e - r.s < 4096).length,
};

// ---------------------------------------------------------------- ROM: slice the tail padding by owner
function slices(start, end) {
  const cuts = new Set([start, end]);
  for (const o of [...owners, ...thirdParty]) { if (o.s > start && o.s < end) cuts.add(o.s); if (o.e > start && o.e < end) cuts.add(o.e); }
  const pts = [...cuts].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const s = pts[i], e = pts[i + 1];
    const ours = owners.filter((o) => o.s < e && o.e > s);
    const theirs = thirdParty.filter((o) => o.s < e && o.e > s);
    out.push({ start: H(s), endExclusive: H(e), size: e - s, pipelineOwner: ours.map((o) => `${o.who}: ${o.what} [${o.gate}${o.observedEnd ? `, observed end ${o.observedEnd}` : ''}]`), thirdPartyConvention: theirs.map((o) => `${o.who}: ${o.what}`) });
  }
  return out;
}
const tailMap = tail ? slices(tail.s, tail.e) : [];

const recommendation = {
  diamondRom: {
    start: '0x087B0000', endExclusive: '0x087D0000', size: 0x20000,
    status: 'VERIFIED free',
    why: [
      'zero padding in the clean ROM (tail padding 0x08651164-0x087FFFFF, rom-facts.json)',
      `never written by Fuse under any of the 136 traced configurations (highest Fuse write ${H(fuseMaxWrite)}; Fuse's allocator is bounded at 0x087ABFFF)`,
      `never written by the QoL (data pool high-water mark ${H(qolPools.data[1])} with every option on; 0x087AE000+ untouched)`,
      'below Xanthus\'s 0x087D0000 XanHooks / 0x087E0000 Reprise conventions, so people who stack his IPS patches on top do not collide with our block',
    ],
    layoutSuggestion: [
      '0x087B0000-0x087B00FF  header: "DSOUL" signature, layout version, option bit-field, per-mod parameter table (written by the browser engine)',
      '0x087B0100-0x087B03FF  frame-hook dispatcher + hook table (one pointer per switchable mod, 0 = off)',
      '0x087B0400-0x087C7FFF  mod code (templates placed by an allocator in fixed mod order, like the QoL pools)',
      '0x087C8000-0x087CFFFF  data: copied/extended room entity lists (swarms, double bosses), tables',
    ],
  },
  diamondRomOverflow: {
    start: '0x08652000', endExclusive: '0x086FF000', size: 0x086FF000 - 0x08652000,
    status: 'free in practice, but inside Fuse\'s DoubleChaos slot (0x08651200-0x086FEFFF)',
    why: ['DoubleChaos writes only the two copied chaos-room lists at 0x08651200 (real-ROM trace: observed end 0x08651260); nothing else in Fuse writes this slot', 'use only for large read-only data if 0x087B0000-0x087CFFFF runs out; overlaps Reprise room data 0x08651170-0x086556B0 (irrelevant unless someone stacks Reprise)'],
  },
  blTrampolines: {
    start: '0x08107000', endExclusive: '0x081075C0', size: 0x5C0,
    block: 'French string block 0x080F90CC-0x081075BF (string table 0x08506B38 entries 0x3C4-0x787; VERIFIED bounds from the table)',
    status: 'INFERRED free at run time; VERIFIED that no Fuse option (real-ROM trace) and no QoL option writes 0x080F90CC-0x08116623',
    why: [
      'DiamondSoul code at 0x087B0000 is out of Thumb BL range (+-4 MiB) of vanilla code (0x080000C0-0x080E0334), so a 4-byte BL hook at a vanilla site cannot reach it; a BL-reachable trampoline (ldr rX,=target; bx rX) closes the gap. The QoL keeps its whole code pool in the German strings for the same reason.',
      'GetStringByIndex 0x08041434 selects the French section only when the language word [0x020004D0] == 2; the USA build has no language menu (INFERRED: language stays 1). Check 0x020004D0 == 1 in an emulator before relying on it.',
      'Reprise overwrites some French text (ids 0x410-0x41F) - use the end of the block so stacked Reprise-style patches are less likely to collide.',
    ],
    rule: 'trampolines only (8-12 bytes each); everything else goes to 0x087B0000. Prefer pointer redirection (function pointers, literal pools) or 8-byte ldr/bx stubs over BL hooks when the site allows it.',
  },
  avoid: [
    '0x08651164-0x086511FF: zero bytes counted as vanilla data by Fuse; ReplaceLink puts symbol lists at 0x086511E8 (relink mode)',
    '0x08651200-0x087ABFFF: Fuse fixed regions + RomAllocator (any option may use them)',
    `0x087AC000-${H(Math.ceil(qolPools.data[1] / 0x1000) * 0x1000)}: QoL data pool (grows with options)`,
    '0x08113DF0-0x081183D7: QoL code pool in the German bestiary text',
    'zero runs inside vanilla data (e.g. 0x08261289, 0x0826D65C, 0x082787A0): part of data blocks',
    'anything >= 0x08800000: would grow the image beyond 8 MiB; not needed and changes the ROM size Fuse/QoL expect',
  ],
};

// ---------------------------------------------------------------- RAM
const ram = {
  ewram: { start: '0x02000000', endExclusive: '0x02040000', size: 0x40000 },
  iwram: { start: '0x03000000', endExclusive: '0x03008000', size: 0x8000 },
  vanillaKnownUse: [
    ['0x02000000-0x020004E3', 'globals: frame counter, RNG 0x02000008, game state 0x02000010, keys 0x02000014-0x0200001F, menu state 0x02000064, room 0x02000088, map xy 0x0200008C, save sector/room 0x0200009E/9F, game mode 0x020000A1, game time 0x020000AC, boss-rush timer 0x020000B0 (QoL repurposes), explored map 0x020000B4.., save positions 0x02000334-0x0200033B, event flags 0x02000340, pickup flags 0x02000360-0x02000373, warps 0x02000378, boss flags 0x0200037E, room entity list ptr 0x020003DC, entity palettes 0x020003E0-0x020003EF, teleport dest 0x020003F8-0x02000403, global flags 0x0200042C (DSVEdit RAM map, Xanthus notes)'],
    ['0x020004E4-0x02007863', 'entity memory: 0xE0 slots x 0x84 (0 player, 0x02-0x10 weapon/souls, 0x11 yellow soul, 0x12 menu, 0x16-0x19 restricted (HP display ...), 0x1B-0x48 room entities, 0x49-0xCF particles/projectiles, 0xD0-0xDF alt room range)'],
    ['0x0200A078-0x0200A0E7', 'BG layer list (4 x 0x1C), camera 0x0200A098/0x0200A09C'],
    ['0x0200A100-...', 'decompressed tileset data (DSVEdit)'],
    ['0x02010170-...', 'sprite info list (0x10 per entry)'],
    ['0x020121DC-...', 'OBJ palette buffer'],
    ['0x02012FF0-...', 'enemy sprite VRAM list'],
    ['0x02013110-0x020134xx', 'player pointers, soul entity lists 0x02013124/0x02013144/0x02013164, status 0x020131B8.., stats 0x020131EE-0x02013208, player struct 0x0201325C (equip 0x02013268-6D, level 0x02013279, HP/MP 0x0201327A-0x02013281, XP 0x0201328C, gold 0x02013290, inventory 0x02013294-0x0201331B, souls 0x0201331C-0x02013394, button config 0x02013398-0x0201339F)'],
    ['0x020254CC, 0x02025553', 'song override, pause submenu index (highest documented vanilla variables)'],
  ],
  codeLiteralScan: {
    status: 'VERIFIED (rom-facts.mjs ramRefs)',
    ewramMaxLiteral: facts.ramRefs.ewramMaxLiteral,
    note: 'Aligned words in the code region that look like EWRAM addresses. The two above 0x02030000 (0x02037B78 at 0x08031298, 0x02037850 at 0x080DA6BC) are instruction bytes, not literals (checked by disassembly); the 0x0202FFFF words are range masks. No literal and no aligned ROM data word points into 0x02030000-0x0203FFFF (data words there decode as byte strings like 0x02030405). Most RAM is reached as [0x084F0B14]+offset; offsets >= 0x26000 in literal pools are only masks (0x2FFFF, 0x3FFFF ...).',
    pages: facts.ramRefs.pages,
  },
  fuse: { status: 'VERIFIED for traced code (fuse-patches.md listings): no new RAM; generated code only touches vanilla fields (0x02000064, 0x02000088, 0x02000340, 0x02000369, 0x0200037E, 0x020003F8, 0x0200042C, 0x0200A074, 0x020131C8, 0x020131E0, 0x0201320C, 0x0201325C, 0x02013269, 0x02013317, 0x0201331C, 0x02013374, 0x02013392). Built-in ELF objects may not have .data (ContainsDataSectionException) and .bss is never placed.' },
  qol: { status: 'VERIFIED (qol-options.md 8, code listing literals)', repurposed: ['0x020000B0 u32 (boss-rush timer -> save heal / Mina / Hammer bits)', '0x0200032D-0x0200032E (Doppelganger soul set B)', '0x02001096 (byte +0x5A of the HP-display entity, written each frame by save-heal-once)'] },
  xanthus: { convention: '0x0203E000 + (hookIndex-1)*0x10 (12 hooks -> 0x0203E000-0x0203E0BF); Reprise uses more of 0x0203Exxx (unknown extent)', status: 'third party, INFERRED from aos_r_*.asm' },
  recommendation: {
    diamondRam: { start: '0x0203F000', endExclusive: '0x0203F800', size: 0x800 },
    status: 'INFERRED free (no vanilla, Fuse or QoL reference; static evidence only) - confirm at run time with the headless emulator RAM-watch (test-strategy.md)',
    rules: [
      'keep away from 0x0203E000-0x0203EFFF (Xanthus/Reprise) so stacked patches do not collide',
      'RAM content is not saved and is undefined after power-on: start every DiamondSoul RAM block with a signature word and (re)initialise when it does not match',
      'state that must survive save/load (e.g. "weapon assigned at last boss kill") must be recomputed from saved data (boss flags 0x0200037E, inventory) or stored in spare save-block bytes after checking SaveGeneric 0x080127F0 copies them',
      'IWRAM 0x03000000-0x03007FFF: do not use (OAM buffers, IWRAM code, sound driver, stacks at 0x03007F00/0x03007FA0)',
    ],
  },
};

const out = {
  meta: {
    subject: 'Free ROM/RAM for DiamondSoul code and data, after Fuse (any option) and the CopperSoul QoL (any option)',
    generatedBy: 'node tools/re/diamond/free-space-audit.mjs (inputs: docs/re/diamond/rom-facts.json, docs/re/fuse-rom-usage.json, docs/re/qol-writes.json, research/aos_patches-main notes)',
    addresses: 'GBA bus addresses; ROM file offset = address - 0x08000000; endExclusive = last byte + 1',
  },
  rom: { padding: romPadding, fuseHighestWrite: H(fuseMaxWrite), qolPools: { code: [H(qolPools.code[0]), H(qolPools.code[1])], data: [H(qolPools.data[0]), H(qolPools.data[1])] }, tailMap, recommendation },
  ram,
};
fs.writeFileSync(path.join(ROOT, 'docs/re/diamond/free-space.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`tail padding ${romPadding.tailPadding.start}-${romPadding.tailPadding.endExclusive}; fuse max write ${H(fuseMaxWrite)}; qol data ${H(qolPools.data[0])}-${H(qolPools.data[1])}, code ${H(qolPools.code[0])}-${H(qolPools.code[1])}`);
for (const s of tailMap) console.log(`${s.start}-${s.endExclusive} ${String(s.size).padStart(7)}  ${s.pipelineOwner.length ? 'PIPELINE: ' + s.pipelineOwner.map((x) => x.slice(0, 50)).join(' / ') : 'free in pipeline'}${s.thirdPartyConvention.length ? '  [3rd: ' + s.thirdPartyConvention.map((x) => x.slice(0, 40)).join(' / ') + ']' : ''}`);
console.log('wrote docs/re/diamond/free-space.json');
