// Every DiamondSoul mod implementation, in registry order (src/core/diamond/registry.ts). Each mod lives in its
// own file (mods/<modId>.ts), so mods can be worked on in parallel without touching shared files.

import type { DsModImpl } from '../api';
import { chaosDvd } from './chaosDvd';
import { chaosDesperation } from './chaosDesperation';
import { enemySpeed } from './enemySpeed';
import { roomEffects } from './roomEffects';
import { swarms } from './swarms';
import { creakingSkull } from './creakingSkull';
import { manticore } from './manticore';
import { greatArmor } from './greatArmor';
import { bigGolem } from './bigGolem';
import { doubleHeadhunter } from './doubleHeadhunter';
import { headhunterForms } from './headhunterForms';
import { deathSickles } from './deathSickles';
import { deathPhase2Double } from './deathPhase2Double';
import { deathPhase2Speed } from './deathPhase2Speed';
import { deathPhase2Sickles } from './deathPhase2Sickles';
import { legion } from './legion';
import { legionCorpses } from './legionCorpses';
import { balore } from './balore';
import { doubleBalore } from './doubleBalore';
import { doubleBaloreTogether } from './doubleBaloreTogether';
import { grahamSpeed } from './grahamSpeed';
import { kaizoGraham } from './kaizoGraham';
import { juliusTwin } from './juliusTwin';
import { weaponPerKill } from './weaponPerKill';
import { armorPerKill } from './armorPerKill';
import { curseDamage } from './curseDamage';
import { scimitarCurse } from './scimitarCurse';
import { jbx } from './jbx';
import { gym } from './gym';

export const DS_MOD_IMPLS: readonly DsModImpl[] = [chaosDvd, chaosDesperation, enemySpeed, roomEffects, swarms, creakingSkull, manticore, greatArmor, bigGolem, doubleHeadhunter, headhunterForms, deathSickles, deathPhase2Double, deathPhase2Speed, deathPhase2Sickles, legion, legionCorpses, balore, doubleBalore, doubleBaloreTogether, grahamSpeed, kaizoGraham, juliusTwin, weaponPerKill, armorPerKill, curseDamage, scimitarCurse, jbx, gym];
