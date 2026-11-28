// Scenario gym <boss> [--tier early|mid|late|weak] : DiamondSoul boss gym (docs/DIAMONDSOUL-DESIGN.md section 4).
// Default: start a new game, then write the debug mailbox (0x0203F0F0: cmd, arg0 = boss index, arg1 = tier) and wait
// for the ROM to consume it, teleport and hand control back. That needs a DiamondSoul TEST BUILD (dev-only gym,
// design 4.1); any other ROM never clears the mailbox and the scenario reports supported:false.
// --direct --sector S --room R --x X --y Y : calibration helper without the framework: Fuse's telestart RAM recipe
// (aos-kb.md 5) to any room position, e.g. to find the per-boss door offsets the gym table needs (design 9 item 4).
import { DS_BOSSES } from '../run.mjs';
import { LOADOUT_TIERS, bossIndex, newGameToControl, teleport, waitForControl } from './aos-flow.mjs';

export async function run(emu, opts) {
  const flow = await newGameToControl(emu);
  if (opts.direct) {
    const target = { sector: Number(opts.sector), room: Number(opts.room), x: Number(opts.x), y: Number(opts.y) };
    if (Object.values(target).some((v) => !Number.isFinite(v))) throw new Error('--direct needs --sector --room --x --y');
    const t = await teleport(emu, target);
    const name = `gym-direct-${target.sector}-${target.room}.png`;
    await emu.screenshot(name);
    const a = t.status.aos;
    return { pass: a.area === target.sector && a.roomIdx === target.room, mode: 'direct', target, room: t.roomPtr,
      player: a.player, frames: { control: flow.controlFrame, arrived: t.frame }, screenshots: [emu.out(name)] };
  }
  const boss = opts.positional[0] || 'creakingSkull';
  const tier = LOADOUT_TIERS.indexOf(opts.tier || 'early');
  if (tier < 0) throw new Error(`--tier must be one of ${LOADOUT_TIERS.join(', ')}`);
  const before = (await emu.status()).aos;
  const r = await emu.mailbox({ cmd: 'gym', arg0: bossIndex(boss), arg1: tier, waitFrames: 180 });
  if (!r.consumed) {
    return { pass: false, supported: false, boss, bosses: DS_BOSSES,
      note: 'mailbox 0x0203F0F0 not consumed within 180 frames: this ROM has no DiamondSoul test-build mailbox '
        + '(see docs/EMULATOR-TESTS.md "Boss gym"). Use --direct for raw teleports.' };
  }
  const ctl = await waitForControl(emu, { maxFrames: 1800, stableFrames: 30 });
  const name = `gym-${boss}-${LOADOUT_TIERS[tier]}.png`;
  await emu.screenshot(name);
  const a = ctl.status.aos;
  return { pass: a.room !== before.room, supported: true, boss, tier: LOADOUT_TIERS[tier], room: a.room, area: a.area,
    roomIdx: a.roomIdx, player: a.player, bossFlags: a.bossFlags, level: a.level, hp: a.hp,
    screenshots: [emu.out(name)] };
}
