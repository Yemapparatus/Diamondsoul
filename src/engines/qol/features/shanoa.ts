// Play as Shanoa (row 2 of docs/re/qol-engine.md §5): sprites, palette, voices, MP-based weapons and red-soul
// cooldowns, regenerated descriptions. Stats are NOT touched here (the UI changes them, §3.1).
// Local names (q, L1, EA, ...) follow the original's allocation variables for side-by-side comparison.

import type { QolPatcher } from '../patcher';
import { bgr555, blTo, u32 } from '../writer';

// RAM addresses compiled into the code as literal pool words.
const B1 = u32(0x02013268);
const h1 = u32(0x02000580);
const a1 = u32(0x02000582);
const S1 = u32(0x02013144);
const VANILLA_22028 = 0x08022028;

/** Shanoa's description strings: one per red soul / weapon id, built from the extracted texts and tables. */
function descriptionTexts(p: QolPatcher): { red: string[]; weapons: string[] } {
  const { redSoulText: rt, weaponText: wt, redSoulCooldown, weaponMp } = p.v.shanoa;
  const redById = new Map(rt.entries.map(([id, before, after]) => [id, before + String(redSoulCooldown[id]) + after]));
  const red: string[] = [];
  for (let id = rt.firstId; id < rt.endId; id++) red.push(rt.header + (redById.get(id) ?? '') + rt.footer);
  const weapons: string[] = [];
  const wById = new Map(
    wt.entries.map(([id, before, middle, after]) => {
      const [attack, cancel] = weaponMp[id]!;
      const cancelText = cancel === wt.cancel.noneValue ? wt.cancel.none : String(cancel) + wt.cancel.suffix;
      return [id, before + String(attack) + middle + cancelText + after];
    }),
  );
  for (let id = wt.firstId; id < wt.endId; id++) weapons.push(wt.header + (wById.get(id) ?? '') + wt.footer);
  return { red, weapons };
}

export function playAsShanoa(p: QolPatcher): void {
  const sh = p.v.shanoa;
  for (const [addr, blob] of p.v.shanoaBlobs(p.source)) {
    p.seek(addr);
    p.write(blob);
  }
  p.seek(0x082097d8);
  for (const [r, g, b] of sh.paletteRgb) p.write(bgr555(r, g, b));

  // Voices: Soma's clips are silenced (except Cagnazzo's) and a few are replaced by girl / other clips.
  const setSound = (index: number, ptr: number) => {
    p.seek(p.sound('BASE_ADDRESS') + p.sound('ENTRY_SIZE') * index);
    p.write(u32(ptr));
  };
  for (let i = p.sound('SOMA_START_INDEX'); i <= p.sound('SOMA_END_INDEX'); i++) {
    if (i !== p.sound('SOMA_CAGNAZZO')) setSound(i, p.soundPointer('NULL'));
  }
  setSound(p.sound('SOMA_MAJI'), p.soundPointer('GIRL_HIT'));
  setSound(p.sound('SOMA_DIE'), p.soundPointer('GIRL_DIE'));
  setSound(p.sound('SOMA_SUMMON'), p.soundPointer('GIRL_HAA'));
  setSound(p.sound('SOMA_RUSH_SOUL_STARTUP'), p.soundPointer('GREAT_ARMOR_BLUE_SOUL'));
  setSound(p.sound('SOMA_BIG_GOLEM'), p.soundPointer('KYOUMA'));
  setSound(p.sound('SOMA_IMP'), p.soundPointer('KYOUMA'));
  setSound(p.sound('SOMA_SIREN1'), p.soundPointer('STUDENT_WITCH_CAT'));
  setSound(p.sound('SOMA_SIREN2'), p.soundPointer('STUDENT_WITCH_CAT'));

  // Data: weapon MP table + red-soul cooldown table, blue-soul flags, description strings.
  let V1 = u32(0);
  let y1 = u32(0);
  p.alloc('data', (a) => {
    V1 = u32(a);
    p.seek(a);
    p.write(sh.weaponMp.flat());
    y1 = u32(p.pos());
    const cd = new Uint8Array(sh.redSoulCooldown.length * 2);
    sh.redSoulCooldown.forEach((v, i) => {
      cd[i * 2] = v & 255;
      cd[i * 2 + 1] = (v >> 8) & 255;
    });
    p.write(cd);
  });
  const blueFlags = new Uint8Array(sh.blueSoulFlags.length);
  for (const id of sh.blueSoulFlags.ids) blueFlags[id] = 1;
  let tA = u32(0);
  p.alloc('data', (a) => {
    tA = u32(a);
    p.seek(a);
    p.write(blueFlags);
  });
  {
    const texts = descriptionTexts(p);
    const redPtrs: number[] = [];
    const weaponPtrs: number[] = [];
    p.alloc('data', (a) => {
      p.seek(a);
      for (const s of texts.red) {
        redPtrs.push(p.pos());
        p.write(s);
      }
      for (const s of texts.weapons) {
        weaponPtrs.push(p.pos());
        p.write(s);
      }
    });
    p.seek(0x085072c8); // red-soul description pointers
    for (const ptr of redPtrs) p.write(u32(ptr));
    p.seek(0x08507128); // weapon description pointers
    for (const ptr of weaponPtrs) p.write(u32(ptr));
  }

  let q = 0;
  p.alloc('code', (a) => {
    q = a;
    p.seek(a);
    p.emit('playAsShanoa/0', V1, B1);
  });
  let L1 = 0;
  p.alloc('code', (a) => {
    L1 = a;
    p.seek(a);
    p.emit('playAsShanoa/1', y1, h1, B1);
  });
  p.alloc('code', (a) => {
    p.hook(0x0801997c, a);
    p.seek(a);
    p.emit('playAsShanoa/2');
  });
  p.emitAt(0x0801beb8, 'playAsShanoa/3');
  p.alloc('code', (a) => {
    p.hook(0x0801bee2, a);
    p.seek(a);
    p.emit('playAsShanoa/4');
  });
  let EA = 0;
  p.alloc('code', (a) => {
    p.seek(a);
    EA = a;
    p.emit('playAsShanoa/5', a1);
  });
  let gA = 0;
  p.alloc('code', (a) => {
    gA = a;
    p.seek(a);
    p.emit('playAsShanoa/6');
  });
  {
    let w = 0;
    const V: number[] = [];
    p.alloc('data', (a) => {
      w = a;
      p.seek(w);
      // 8 x 32-byte records: offsets 4, 6, 12, 14 of each
      for (let i = 0; i < 8; i++) V.push(32 * i + 4, 32 * i + 6, 32 * i + 12, 32 * i + 14);
      p.write(V);
    });
    let G = 0;
    p.alloc('code', (a) => {
      G = a;
      p.seek(a);
      p.emit('playAsShanoa/7', u32(w), h1, [V.length, 45], blTo(gA));
    });
    let Y = 0;
    p.alloc('code', (a) => {
      Y = a;
      p.seek(a);
      p.emit('playAsShanoa/8', h1);
    });
    let Z = 0;
    p.alloc('code', () => {
      Z = p.pos(); // quirk: the cursor, not the allocated address (equal here: the previous block ends aligned)
      p.seek(Z);
      p.emit('playAsShanoa/9');
    });
    let M = 0;
    p.alloc('code', (a) => {
      M = a;
      p.seek(a);
      p.emit('playAsShanoa/10', blTo(Z), blTo(VANILLA_22028), h1);
    });
    p.alloc('code', (a) => {
      p.hook(0x08021834, a);
      p.seek(a);
      p.emit('playAsShanoa/11', blTo(VANILLA_22028), blTo(Y));
    });
    p.emitAt(0x08021be2, 'playAsShanoa/12', blTo(Y), blTo(M));
    p.hook(0x08021c0e, G);
  }
  let Z1 = 0;
  p.alloc('code', (a) => {
    Z1 = a;
    p.seek(a);
    p.emit('playAsShanoa/13', B1);
  });
  let v = 0;
  p.alloc('code', (a) => {
    v = a;
    p.seek(a);
    p.emit('playAsShanoa/14', S1);
  });
  let k = 0;
  p.alloc('code', (a) => {
    k = a;
    p.seek(a);
    p.emit('playAsShanoa/15', blTo(VANILLA_22028));
  });
  p.alloc('code', (a) => {
    p.hook(0x0806baba, a);
    p.seek(a);
    p.emit('playAsShanoa/16', blTo(v), tA, blTo(k));
  });
  let J = 0;
  p.alloc('code', (a) => {
    J = a;
    p.seek(a);
    p.emit('playAsShanoa/17', blTo(v), blTo(Z1));
  });
  p.alloc('code', (a) => {
    p.hook(0x08019580, a);
    p.seek(a);
    p.emit('playAsShanoa/18', blTo(EA));
  });
  p.alloc('code', (a) => {
    p.hook(0x0802de82, a);
    p.seek(a);
    p.emit('playAsShanoa/19', blTo(J), blTo(EA));
  });
  p.alloc('code', (a) => {
    p.hook(0x0802df4c, a);
    p.seek(a);
    p.emit('playAsShanoa/20', blTo(EA));
  });
  let o1 = 0;
  p.alloc('code', (a) => {
    o1 = a;
    p.seek(a);
    p.emit('playAsShanoa/21');
  });
  p.alloc('code', (a) => {
    p.hook(0x0801c57c, a);
    p.seek(a);
    p.emit('playAsShanoa/22', blTo(q), blTo(o1), blTo(EA));
  });
  p.alloc('code', (a) => {
    p.hook(0x0801955a, a);
    p.seek(a);
    p.emit('playAsShanoa/23', blTo(L1), blTo(0x08000da0));
  });
  p.alloc('code', (a) => {
    p.hook(0x080197f0, a);
    p.seek(a);
    p.emit('playAsShanoa/24', blTo(q), blTo(EA));
  });
  p.alloc('code', (a) => {
    p.hook(0x08043bec, a);
    p.seek(a);
    p.emit('playAsShanoa/25', h1);
  });
  p.emitAt(0x08032304, 'playAsShanoa/26');
  {
    let w = 0, V = 0, G = 0;
    p.alloc('data', (a) => {
      w = a;
      p.seek(a);
      p.emit('playAsShanoa/27');
      V = p.pos();
      p.emit('playAsShanoa/28');
      G = p.pos();
      p.emit('playAsShanoa/29');
    });
    p.emitAt(0x080f502a, 'playAsShanoa/30');
    p.seek(0x085072b8);
    p.write(u32(V));
    p.seek(0x08507430);
    p.write(u32(w));
    p.seek(0x0850744c);
    p.write(u32(G));
  }
}
