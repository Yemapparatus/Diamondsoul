// Scenario control-check: new game, then verify "Soma standing in the first room" from the player entity
// (0x020004E4, aos-kb.md 2.2) and that RIGHT / LEFT move him. With --ds-canary the DiamondSoul RAM block
// 0x0203F000-0x0203F7FF is filled with a pattern at power-on and again at the title, and the report says whether the
// game cleared it at boot and whether it touched it afterwards (design 2.5 "INFERRED free" -> evidence).
import { AOS } from '../run.mjs';
import { armDsRamCanary, bootToTitle, controlCheck, startNewGame, waitForControl } from './aos-flow.mjs';

export async function run(emu, opts) {
  let bootClear = null;
  if (opts['ds-canary']) {
    await emu.fill(AOS.dsRam, 0x800, 0xa5);
  }
  const title = await bootToTitle(emu);
  if (opts['ds-canary']) {
    const after = await emu.readBytes(AOS.dsRam, 0x800);
    bootClear = { bytes: 0x800, stillPattern: after.filter((b) => b === 0xa5).length,
      zero: after.filter((b) => b === 0).length, other: after.filter((b) => b !== 0 && b !== 0xa5).length };
    await armDsRamCanary(emu);
  }
  const started = await startNewGame(emu);
  const control = await waitForControl(emu);
  const check = await controlCheck(emu);
  let dsRam = null;
  if (opts['ds-canary']) {
    const rep = await emu.report();
    const c = rep.canaries.find((x) => x.name === 'ds-ram');
    dsRam = { bootFill: bootClear, runtimeIntact: c.intact, firstChange: c.firstChange || null };
  }
  return {
    ...check,
    frames: { title: title.frame, inGame: started.frame, control: control.frame },
    dsRam,
  };
}
