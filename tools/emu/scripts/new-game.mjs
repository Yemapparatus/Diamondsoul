// Scenario new-game: title -> GAME START -> file 1 -> NEW GAME -> name entry (START) -> opening dialogue (A) ->
// Soma controllable in the first room. Optional --save-state <file> (handled by run.mjs) keeps that point.
import { newGameToControl } from './aos-flow.mjs';

export async function run(emu) {
  const r = await newGameToControl(emu);
  await emu.screenshot('new-game-control.png');
  const a = r.status.aos;
  return {
    pass: true,
    frames: { title: r.titleFrame, inGame: r.inGameFrame, control: r.controlFrame },
    room: a.room, area: a.area, roomIdx: a.roomIdx, player: a.player, hp: a.hp, maxHp: a.maxHp,
    screenshots: [emu.out('new-game-control.png')],
  };
}
