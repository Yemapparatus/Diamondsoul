// Scenario watchdog-selftest: proves that the runner's crash / hang / reset detection fires. Starts a new game, saves
// a state with Soma controllable, then for each case reloads that state, injects a fault into RAM and expects the
// matching failure kind. The faults only touch RAM of the emulated GBA (never the ROM file):
//   hang            the game's IRQ handler pointer (0x03007FFC) -> an ARM "b ." loop placed in EWRAM
//   stuck-pc        the same loop with only the "same non-BIOS PC at the end of K frames" criterion armed
//   illegal-opcode  IRQ handler -> an ARM undefined instruction (UDF) in EWRAM
//   invalid-jump    IRQ handler -> 0x10000000 (unmapped)
//   soft-reset      SELECT+START held, then A+B added (the game's soft-reset chord; all four at once opens the map)
//   canary          a canary on 0x0203F7F0 that the test then overwrites itself
import { AOS } from '../run.mjs';
import { newGameToControl } from './aos-flow.mjs';

const IRQ_VECTOR = 0x03007ffc;
const SCRATCH = AOS.dsCanary; // 0x0203F7F0: unused by the game (canary-verified by control-check --ds-canary)

const CASES = [
  {
    name: 'hang', expect: 'hang',
    async inject(emu) {
      await emu.config('allow-ewram-exec', 1);
      await emu.write(SCRATCH, 32, 0xeafffffe); // ARM: b .
      await emu.write(IRQ_VECTOR, 32, SCRATCH);
    },
  },
  {
    name: 'stuck-pc', expect: 'hang', event: 'stuck-pc',
    async inject(emu, hangFrames) {
      // only the stuck-PC criterion is armed: the frame-counter and VBlank-wait criteria are pushed out of reach
      await emu.config('hang', hangFrames * 10);
      await emu.config('stuck-pc', hangFrames);
      await emu.config('allow-ewram-exec', 1);
      await emu.write(SCRATCH, 32, 0xeafffffe); // ARM: b .
      await emu.write(IRQ_VECTOR, 32, SCRATCH);
    },
  },
  {
    name: 'illegal-opcode', expect: 'crash', event: 'illegal-opcode',
    async inject(emu) {
      await emu.config('allow-ewram-exec', 1);
      await emu.write(SCRATCH, 32, 0xe7f000f0); // ARM: permanently undefined (UDF)
      await emu.write(IRQ_VECTOR, 32, SCRATCH);
    },
  },
  {
    name: 'invalid-jump', expect: 'crash', event: 'core-crashed',
    async inject(emu) {
      await emu.write(IRQ_VECTOR, 32, 0x10000000);
    },
  },
  {
    name: 'soft-reset', expect: 'reset',
    async inject(emu) {
      await emu.keys('SELECT+START');
      await emu.run(5);
      await emu.keys('A+B+SELECT+START');
    },
  },
  {
    name: 'canary', expect: 'canary',
    async inject(emu) {
      await emu.canary('selftest', SCRATCH, 16, '5a', 'fail');
      await emu.write(SCRATCH + 4, 8, 0x00); // the runner sees the change after the next frame
    },
  },
];

export async function run(emu, opts) {
  const flow = await newGameToControl(emu);
  await emu.saveState('selftest-control.state');
  const hangFrames = Number(opts['selftest-hang-frames'] || 120);
  const results = [];
  for (const c of CASES) {
    await emu.loadState('selftest-control.state');
    await emu.clearFail();
    await emu.config('hang', hangFrames);
    await emu.config('stuck-pc', hangFrames);
    await emu.config('allow-ewram-exec', 0);
    await c.inject(emu, hangFrames);
    const r = await emu.run(hangFrames + 120);
    await emu.keys('none');
    const rep = await emu.report();
    await emu.uncanary('all');
    const hit = r.fail && r.fail.kind === c.expect;
    const eventOk = !c.event || rep.events.some((e) => e.kind === c.event);
    results.push({ case: c.name, expected: c.expect, got: r.fail ? r.fail.kind : 'none', detail: r.fail?.detail,
      detectedAfterFrames: r.ran, eventOk, pass: !!hit && eventOk });
  }
  // leave the runner in a clean state so the final report shows only the intended evidence
  await emu.loadState('selftest-control.state');
  await emu.clearFail();
  await emu.config('allow-ewram-exec', 0);
  const after = await emu.run(60);
  const reads = await readbytesAgainstRead(emu);
  return { pass: results.every((x) => x.pass) && !after.fail && reads.pass, controlFrame: flow.controlFrame, cases: results, reads };
}

/**
 * readbytes (lookup-table hex, direct memory-block reads since runner 1.1.0) against read (the bus) at 64 random
 * aligned addresses in EWRAM, IWRAM, palette, VRAM, OAM and ROM: the same bytes (docs/speedup/PLAN.md rank 3). Raw
 * commands, so no prefetched copy answers them.
 */
async function readbytesAgainstRead(emu) {
  const spaces = [[0x02000000, 0x40000], [0x03000000, 0x8000], [0x05000000, 0x400], [0x06000000, 0x18000], [0x07000000, 0x400], [0x08000000, 0x800000]];
  let seed = 0x2545f491;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8);
  const bad = [];
  for (let i = 0; i < 64; i++) {
    const [base, size] = spaces[i % spaces.length];
    const addr = (base + (rnd() % size)) & ~3;
    const bytes = Buffer.from((await emu.cmd(`readbytes 0x${addr.toString(16)} 4`)).hex, 'hex');
    const w = (await emu.cmd(`read 0x${addr.toString(16)} 32`)).value >>> 0;
    const h = (await emu.cmd(`read 0x${(addr + 2).toString(16)} 16`)).value;
    const b = (await emu.cmd(`read 0x${(addr + 1).toString(16)} 8`)).value;
    if (bytes.readUInt32LE(0) !== w || bytes.readUInt16LE(2) !== h || bytes[1] !== b) bad.push(`0x${addr.toString(16)}`);
  }
  return { pass: bad.length === 0, addresses: 64, mismatches: bad };
}
