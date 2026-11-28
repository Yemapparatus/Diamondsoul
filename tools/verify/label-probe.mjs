// Runs the "Windy" / "Bouncy" label smoke (roomEffectsLabel-smoke.mjs) on any gym test build, e.g. a ROM the user
// generated in the page, for chosen bosses. The ROM has no sidecar, so the gym targets are computed from it here.
//   node tools/verify/label-probe.mjs <rom.gba> <out dir> [creakingSkull:windy,manticore:bouncy,...]
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../emu/scripts/gym-roms.mjs';
import { runLabelSmoke } from '../emu/scripts/roomEffectsLabel-smoke.mjs';

const [rom, out, list = 'creakingSkull:windy'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const project = await loadProject();
const targets = project.gym.findGymTargets(new Uint8Array(fs.readFileSync(rom)));
await project.close();
const meta = path.join(out, 'probe-meta.json');
fs.writeFileSync(meta, JSON.stringify({ targets, spoiler: [] }));
const wanted = list.split(',').map((s) => {
  const [id, expect] = s.split(':');
  return { id, expect: expect || null };
});
const report = await runLabelSmoke({ rom, out, meta, targets: wanted });
for (const t of report.targets) {
  console.log(JSON.stringify({ id: t.id, expect: t.expect, pass: t.pass, error: t.error ?? null, checks: t.checks, facts: t.facts }, null, 1));
}
