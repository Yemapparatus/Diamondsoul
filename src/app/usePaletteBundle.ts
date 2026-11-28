// Whether this build ships the chosen palette mod's patch file (docs/PALETTES.md "Public builds"). Asked once a mod
// is first chosen (the loader fetches the file, which generation then reuses), again for each other mod chosen; a
// failed load can be retried. App keeps the answer, so the Palette card (notice, picker), the Generate card (why it
// is disabled) and the lock banner agree.

import { useCallback, useEffect, useState } from 'react';
import type { BundledPaletteStatus } from '../engines/palette/browser';
import type { PaletteMod } from '../engines/palette/registry';
import type { PaletteModId } from '../engines/types';

/** 'unknown' while nothing has been asked yet or the answer is pending. */
export type PaletteBundle = { state: 'unknown' } | BundledPaletteStatus;

const UNKNOWN: PaletteBundle = { state: 'unknown' };

export function usePaletteBundle(mod: PaletteMod | undefined): { bundle: PaletteBundle; retry: () => void } {
  // The answer and the mod it is for: choosing another mod asks again.
  const [answer, setAnswer] = useState<{ id: PaletteModId; bundle: PaletteBundle } | null>(null);
  const bundle = mod && answer?.id === mod.id ? answer.bundle : UNKNOWN;

  useEffect(() => {
    if (!mod || bundle.state !== 'unknown') return;
    let live = true;
    void import('../engines/palette/browser')
      .then((m) => m.bundledPaletteStatus(mod))
      .catch((e: unknown): PaletteBundle => ({ state: 'failed', message: `Could not load the palette loader (${e instanceof Error ? e.message : String(e)}).` }))
      .then((st) => {
        if (live) setAnswer({ id: mod.id, bundle: st });
      });
    return () => {
      live = false;
    };
  }, [mod, bundle.state]);

  const retry = useCallback(() => setAnswer(null), []);
  return { bundle, retry };
}
