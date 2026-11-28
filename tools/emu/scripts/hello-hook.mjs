// Scenario hello-hook: first emulator session checklist item 1 of docs/DIAMONDSOUL-DESIGN.md section 9 for the
// toolchain proof ROM (tools/re/diamond/asm/hello_hook.asm): the u32 at 0x0203F000 counts in-game frames, stops while
// the pause menu is open, and holding L+R refills HP. Also arms a canary on the rest of the DiamondSoul RAM block.
import { AOS } from '../run.mjs';
import { armDsRamCanary, newGameToControl, waitForControl } from './aos-flow.mjs';

export async function run(emu) {
  const sig = (await emu.readBytes(0x087b0000, 5)).toString('latin1');
  const hookPtr = await emu.read(0x08043104, 32);
  const flow = await newGameToControl(emu);
  await armDsRamCanary(emu, { skip: 4 });

  const c0 = await emu.read(AOS.dsRam, 32);
  await emu.run(120);
  const c1 = await emu.read(AOS.dsRam, 32);

  // pause menu (START opens, B closes): the HP-display entity is not updated, so the hook must not run
  const paused = await emu.press('START', 4, 40);
  const p0 = await emu.read(AOS.dsRam, 32);
  await emu.run(60);
  const p1 = await emu.read(AOS.dsRam, 32);
  await emu.screenshot('hello-paused.png');
  await emu.press('B', 4, 40);
  await waitForControl(emu, { maxFrames: 3000, stableFrames: 30 });

  // L+R refill
  const maxHp = await emu.read(AOS.maxHp, 16);
  await emu.write(AOS.hp, 16, 10);
  const hpBefore = await emu.read(AOS.hp, 16);
  await emu.keys('L+R');
  await emu.run(10);
  await emu.keys('none');
  await emu.run(30);
  const hpAfter = await emu.read(AOS.hp, 16);
  await emu.screenshot('hello-after-refill.png');
  const rep = await emu.report();
  const canary = rep.canaries.find((c) => c.name === 'ds-ram');

  const checks = {
    signature: sig === 'DSOUL',
    hookPointer: hookPtr >>> 0 === 0x087b0019,
    countsInGame: c1 - c0 >= 115 && c1 - c0 <= 120,
    pausedMenuOpen: paused.status.aos.menuState !== 1,
    stopsWhilePaused: p1 === p0,
    refillsHp: hpBefore === 10 && hpAfter === maxHp,
    restOfDsRamUntouched: canary.intact,
    languageWordNotFrench: rep.status.aos.langWord !== 2,
  };
  return {
    pass: Object.values(checks).every(Boolean),
    checks,
    values: { signature: sig, hookPointer: '0x' + (hookPtr >>> 0).toString(16), counterDelta120: c1 - c0,
      counterDeltaPaused60: p1 - p0, pauseMenuState: paused.status.aos.menuState, hpBefore, hpAfter, maxHp,
      controlFrame: flow.controlFrame },
    screenshots: [emu.out('hello-paused.png'), emu.out('hello-after-refill.png')],
  };
}
