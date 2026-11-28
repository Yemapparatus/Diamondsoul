// Negative controls: the harness must report differences when the two sides really differ.
import fs from 'node:fs';
import { engine, oraclePatch, diffSummary, S, SOMA_STATS } from './common';

const rom = new Uint8Array(fs.readFileSync(process.env.AOS_ROM!));
const show = (label: string, d: string) => console.log(`${label}: ${d ? 'DIFF ' + d : 'identical'}`);
show('ours muteBGM vs oracle defaults (expect DIFF)', diffSummary(engine.patch(rom, S({ muteBGM: true })), oraclePatch(rom, S())));
const hp0 = S({ startingStats: { ...SOMA_STATS, hp: 0 } });
show('hp=0 raw path both (expect identical)', diffSummary(engine.patch(rom, hp0), oraclePatch(rom, hp0)));
show('hp=0 ours vs oracle reducer path (reducer clamps to 1, expect DIFF)', diffSummary(engine.patch(rom, hp0), oraclePatch(rom, hp0, { rawStats: false })));
const big = S({ startingStats: { ...SOMA_STATS, str: 65535 } });
show('str=65535 raw (expect identical)', diffSummary(engine.patch(rom, big), oraclePatch(rom, big)));
show('str=65535 vs reducer (expect DIFF, clamps 9999)', diffSummary(engine.patch(rom, big), oraclePatch(rom, big, { rawStats: false })));
