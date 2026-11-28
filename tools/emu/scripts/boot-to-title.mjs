// Scenario boot-to-title: power on (HLE BIOS), wait for the title screen to accept input, screenshot it.
import { bootToTitle } from './aos-flow.mjs';

export async function run(emu) {
  const t = await bootToTitle(emu);
  await emu.screenshot('boot-to-title.png');
  return {
    pass: t.status.aos.gameState === 1 && t.status.aos.inputLock === 0,
    titleFrame: t.frame,
    screenshots: [emu.out('boot-to-title.png')],
  };
}
