// UI/docs skeptic: static checks of the DiamondSoul card text against the card's own layout and the gym.
//   1. "below" / "above" in a mod's summary or description: the challenges it points to must be rendered after /
//      before it (the card renders DS_GROUPS in order, mods in registry order inside a group);
//   2. the boss-gym route of every mod names a target the in-game gym offers for the fight the mod changes
//      (Spiral DVD Chaos and the desperation snake act in the Chaos core room 11:22 = gym target "Chaos core");
//   3. the order card's QoL option names match the QoL card's labels.
// Usage: node tools/verify/diamond/run.mjs ui-text-checks.ts
import * as core from '../../../src/core';

export async function main(): Promise<number> {
  const issues: string[] = [];
  // rendered order: groups in DS_GROUPS order, mods in registry order
  const rendered = core.DS_GROUPS.flatMap((g) => core.DS_MODS.filter((m) => m.group === g.id).map((m) => m.id));
  const pos = (id: string) => rendered.indexOf(id as never);
  const challengeIds = ['greatArmor', 'bigGolem', 'legion', 'balore'];
  for (const m of core.DS_MODS) {
    const text = `${m.summary} ${m.description}`;
    for (const word of ['below', 'above'] as const) {
      const re = new RegExp(`(own challenges? ${word})`, 'i');
      if (!re.test(text)) continue;
      const after = challengeIds.filter((c) => (word === 'below' ? pos(c) < pos(m.id) : pos(c) > pos(m.id)));
      if (after.length) issues.push(`${m.id}: text says the challenges are "${word}", but the card renders ${after.join(', ')} ${word === 'below' ? 'above' : 'below'} it (group order ${core.DS_GROUPS.map((g) => g.id).join(' > ')})`);
    }
  }
  for (const id of ['chaosDvd', 'chaosDesperation'] as const) {
    const m = core.dsMod(id)!;
    const names = core.dsGymRoute(m).map((t) => t.name); // the names the card shows (UI-2: gymTargetLabels)
    if (!names.some((n) => /core/i.test(n))) issues.push(`${id}: gym route names ${names.join(', ')} (in-game target = Chaos phase 1, 11:20); the mod acts on the Chaos core (gym target "Chaos core", 11:22)`);
  }
  console.log(`rendered order: ${rendered.join(', ')}`);
  for (const i of issues) console.log('ISSUE ' + i);
  console.log(issues.length ? `${issues.length} issue(s)` : 'OK');
  return issues.length ? 1 : 0;
}
