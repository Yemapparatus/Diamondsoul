// UI-8: a public build without Xanthus's recorded permission (the room-effect module is a vendor stub). The card must
// not offer a mod whose every code module is left out (since 2026-10-22 no such mod is left: Windy / bouncy arenas and
// the Balore challenge, which were only the arena effect, are retired and have no row), and a challenge with the arena
// effect as one optional part shows that part as "Off (not included)"; the engine applies neither, so a challenge with
// only its arena effect leaves the ROM as it was.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { DiamondCard } from '../src/app/components/DiamondCard';
import { applyDiamondPreset, setDiamondModEnabled, setDiamondParam } from '../src/core';
import { DS_TEMPLATES, createDiamondLayer, type DsModuleTemplates } from '../src/engines/diamond/index';

vi.mock('../src/engines/diamond/availability', () => ({ diamondVendorState: () => 'stub' }));

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('DiamondSoul card in a public build without the third-party room-effect code', () => {
  // the retired arena-only switches switched on too: they stay off and have no row
  let settings = setDiamondModEnabled(setDiamondModEnabled(applyDiamondPreset('test'), 'roomEffects', true), 'balore', true);
  for (const id of ['creakingSkull', 'manticore'] as const) settings = setDiamondModEnabled(settings, id, true);
  const html = renderToString(createElement(DiamondCard, { diamond: settings, locked: false, dispatch: () => {} }));

  it('no row is "not included": the arena-only switches (Windy / bouncy arenas, the Balore challenge) are retired and have none', () => {
    for (const id of ['balore', 'roomEffects']) {
      expect(html, id).not.toContain(`id="ds-${id}-on"`);
      expect(html, id).not.toContain(`data-ds-mod="${id}"`);
    }
    expect(html).not.toContain('data-ds-not-included=');
  });

  it('a challenge keeps its swarm and shows its arena effect as "Off (not included in this build)"', () => {
    for (const id of ['creakingSkull', 'manticore', 'greatArmor', 'bigGolem']) {
      const sel = new RegExp(`<select id="ds-${id}-roomEffect"[^>]*>(.*?)</select>`).exec(html)!;
      expect(sel[0], id).toContain('disabled');
      expect(sel[1], id).toContain('Off (not included in this build)');
      expect(sel[1], id).not.toContain('Windy or bouncy');
      expect(html).toContain(`data-ds="${id}.swarm"`);
    }
  });

  it('the engine applies neither part: a challenge with only its arena effect leaves the ROM unchanged', () => {
    const stub = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-stub/diamond/roomEffects.json'), 'utf8')) as DsModuleTemplates;
    const pub = createDiamondLayer({ templates: { ...DS_TEMPLATES, roomEffects: stub } });
    const rom = new Uint8Array(0x800000);
    const r = pub.apply(rom, setDiamondParam(setDiamondModEnabled({ enabled: true }, 'creakingSkull', true), 'creakingSkull', 'swarm', 'off'), { seed: 1 });
    expect(r.rom === rom).toBe(true);
    expect(r.writes).toEqual([]);
    expect(r.warnings.some((w) => w.includes('Creaking Skull challenge: roomEffects is not included in this build, so it changed nothing'))).toBe(true);
  });
});
