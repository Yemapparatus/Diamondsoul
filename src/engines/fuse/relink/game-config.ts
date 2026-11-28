// ReplaceLink$GameConfig for Aria of Sorrow (USA), pretty/fuse.js 548 (fields of `Ik`, 24068-24070):
//   new Ik(0x080000C0, 0x080E0334, 0x086511E8, pointerSites, blSites, [0x080E0330])
// The two site lists are Fuse's hand-curated data (webpack modules 24/25 of the 20260913 bundle, 23/24 in
// 20260531; byte-identical), extracted to vendor/ by tools/extract-fuse-relink-data.mjs
// (docs/re/fuse-patches.md section 6.7).
import relinkData from '@vendor/fuse/relink-data/relink-data.json';
import { RelinkError } from './errors';

/** Start of vanilla code (`ul`). Everything below it (the cartridge header) is copied as is. */
export const CODE_START = 0x080000c0;
/** End of vanilla code = start of vanilla data (`Wo`). */
export const CODE_END = 0x080e0334;
/** End of vanilla data (`um`); the converter shifts every address at or above it by the data growth. */
export const DATA_END = 0x086511e8;
/** The single ARM-mode branch whose 24-bit offset is re-encoded (`rt`). */
export const ARM_BRANCH_SITES: readonly number[] = [0x080e0330];

export interface GameConfig {
  codeStart: number;
  codeEnd: number;
  dataEnd: number;
  /** `tt`: locations of 32-bit ROM pointers (sorted, unique). */
  pointerSites: Int32Array;
  /** `st`: locations of Thumb BL pairs (sorted, unique). */
  blSites: Int32Array;
  /** `rt` */
  armBranchSites: Int32Array;
}

/** Parse a list the way the page does: drop "\r", split at "\n", parseInt(x, 16); kept as a sorted set. */
function parseSites(text: string): Int32Array {
  const lines = text.replace(/\r/g, '').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const set = new Set(lines.map((l) => parseInt(l, 16) | 0));
  return Int32Array.from([...set].sort((a, b) => a - b));
}

let cached: GameConfig | null = null;

export function gameConfig(): GameConfig {
  if (cached) return cached;
  const d = relinkData as { blSites?: string; pointerSites?: string };
  if (!d.blSites || !d.pointerSites) throw new RelinkError('Relink data (vendor/fuse/relink-data) is not included in this build');
  cached = {
    codeStart: CODE_START,
    codeEnd: CODE_END,
    dataEnd: DATA_END,
    pointerSites: parseSites(d.pointerSites),
    blSites: parseSites(d.blSites),
    armBranchSites: Int32Array.from(ARM_BRANCH_SITES),
  };
  return cached;
}
