// The site's name and who made what it runs (docs/PUBLIC-RELEASE.md step 7). One list feeds the credits strip under
// the header and the footer, so both say the same. Our own wording: tests/ui.test.ts "uses our own wording" checks
// the page text against the originals' texts. The spoiler log has its own Credits section (src/core/pipeline.ts).

import { FUSE_VERSION } from '../core';

/** The public name: distinct from fusecv's "Aria of Sorrow Randomizer 2", whose code it runs. */
export const SITE_NAME = 'DiamondSoul Randomizer';

/** The footer's disclaimer (the site owner's wording, 2026-10-23), with the contact for problems. */
export const SITE_DISCLAIMER =
  'Disclaimer: Made with coding assistance provided by Claude Opus 5.5. All randomizer logic and gameplay is human-made and human-tested. Contact Yemapparatus on Discord with any issues.';

export interface SiteCredit {
  readonly who: string;
  readonly aka?: string;
  /** Short name of their work, for the strip under the header. */
  readonly title: string;
  /** What they made, as a phrase (the footer; linked when there is a url). */
  readonly made: string;
  readonly url?: string;
  /** What this site uses of it (the footer). */
  readonly used: string;
  /**
   * Their work ships on this site; the footer's "made possible via the work of ..." names them. This says nothing
   * about permission, which vendor/PERMISSIONS.json records (Masked Dedede's is not confirmed yet: the site owner
   * keeps their version of the palette in the build meanwhile, 2026-11-08).
   */
  readonly shipped: boolean;
}

export const SITE_CREDITS: readonly SiteCredit[] = [
  {
    who: 'fusecv',
    title: 'Aria of Sorrow Randomizer 2 beta',
    made: 'Aria of Sorrow Randomizer 2',
    // The site runs the beta (fusecv pointed the site owner to it, 2026-10-24), so the link goes to the beta page.
    url: 'https://aosrando.surge.sh/beta/',
    used:
      `This site uses its beta (${FUSE_VERSION}): the randomizing on this page is done by that beta’s own code, loaded from the published bundle. The relinker uses its lists of code sites, and the Kaizo Graham option links the Kaizo Graham patch by fusecv into the ROM unchanged.`,
    shipped: true,
  },
  {
    who: 'dacoyaqi',
    title: 'CopperSoul QoL patcher',
    made: 'the CopperSoul QoL patcher',
    url: 'https://coppersoulqol.surge.sh/',
    used: 'The QoL patch here re-creates that patcher byte for byte, built from its code templates, tables and graphics.',
    shipped: true,
  },
  {
    who: 'JonataGuitar',
    title: 'Symphony of the Colors',
    made: 'the palette mod Symphony of the Colors v1.0',
    used: 'The Symphony of the Colors v1.0 option applies it, and Masked Dedede’s version, the default palette, is based on it: every color v1.0 changes is JonataGuitar’s work.',
    shipped: true,
  },
  {
    // Their permission is not confirmed yet (vendor/PERMISSIONS.json); the site owner keeps the palette in the build.
    who: 'Masked Dedede',
    title: 'Symphony of the Colors (Masked Dedede’s version)',
    made: 'the palette mod Symphony of the Colors (Masked Dedede’s version), based on v1.0 by JonataGuitar',
    used: 'It is the default palette here: the colors it changes beyond v1.0, and the extra sprite sheet it edits, are Masked Dedede’s work.',
    shipped: true,
  },
  {
    who: 'Xanthus',
    title: 'Aria of Sorrow Reprise',
    made: 'Castlevania: Aria of Sorrow Reprise',
    used: 'The windy and bouncy boss arenas are our port of its room modifiers, and other DiamondSoul options borrow ideas from it.',
    shipped: true,
  },
  {
    who: 'abyssonym',
    title: 'the original AoS randomizer',
    made: 'the original Aria of Sorrow randomizer',
    used: 'Fuse’s randomizer builds on it.',
    shipped: false,
  },
];

/** Further credits for the footer (README.md "Credits"). */
export const SITE_MORE_CREDITS: readonly string[] = [
  'fusecv had the JB-X idea and made the original JB-X patch for Fuse, which the DiamondSoul option JB-X follows with our own code (the patch is not shipped).',
  'LagoLunatic’s DSVEdit documented data formats and labels used in the DiamondSoul research (nothing of it is shipped).',
];

/** "a, b, c and d" */
export function joinNames(names: readonly string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? '');
}

/** The creators whose work this site ships ("made possible via the work of ..."). */
export const MADE_POSSIBLE_NAMES = joinNames(SITE_CREDITS.filter((c) => c.shipped).map((c) => c.who));
