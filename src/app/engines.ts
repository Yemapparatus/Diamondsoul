// Engines for the Generate button, loaded on first use so the page itself stays small. Both run in module Web
// Workers: Fuse (the 1.9 MB Fuse bundle is fetched inside its worker) and the QoL patch (its templates load only
// in the QoL worker, and only when the QoL patch is on). The page's main thread only waits.
//
// generateCombined (src/core) calls QolEngine.patch synchronously. To keep that pipeline unchanged, the QoL patch
// is computed in the worker just before the pipeline asks for it, and the synchronous QolEngine handed to the
// pipeline only returns that prepared result:
//   * QoL then Fuse: the worker patches the input ROM before generateCombined starts;
//   * Fuse then QoL: the worker patches Fuse's output as soon as the Fuse worker returns it.
// The prepared result is used only for the exact input object and settings it was made from.
//
// With a palette mod (docs/PALETTES.md) the pipeline also asks for QoL patches of ROMs that only it makes (Fuse's
// output with the palette merged in; the patched clean ROM with QoL first). Those go to the QoL worker when asked
// (the pipeline awaits them), so Fuse's output is not patched in advance then. The palette patch itself is applied
// on the main thread: measured in Chrome, about 32 ms for the 8 MiB (once per ROM: the provider keeps its result),
// then about 10 ms to find the changed colors and under 10 ms for the merge and its counts, each in its own task.

import type { Bytes, CombinedResult, CombinedSettings, FuseEngine, PaletteModId, PaletteProvider, QolSettings } from '../engines/types';
import { diamondRelinkPatchIds, generateCombined, type CombinedEngines, type GenerateCombinedOptions } from '../core';
import type { QolWorkerEngine } from '../engines/qol/worker-client';

export type GenerationPhase = 'loading' | 'palette' | 'fuse' | 'qol';

export const PHASE_TEXT: Record<GenerationPhase, string> = {
  loading: 'Loading the engines…',
  palette: 'Preparing the palette mod…',
  fuse: 'Randomizing with Fuse (in a background worker)…',
  qol: 'Applying the CopperSoul QoL patch (in a background worker)…',
};

/** What runGeneration needs; tests inject Node engines here. */
export interface GenerationEngines {
  fuse: FuseEngine;
  /** null when the QoL patch is off. */
  qol: QolWorkerEngine | null;
  /** Needed only with a palette mod. */
  palette?: PaletteProvider | null;
}

let qolWorker: QolWorkerEngine | null = null;
/** The palette provider, kept while the mod and the user's patch file stay the same (it caches the patched ROM). */
let paletteCache: { id: PaletteModId; file: Uint8Array | null; provider: PaletteProvider } | null = null;

async function browserPaletteProvider(id: PaletteModId, userFile: Uint8Array | null): Promise<PaletteProvider> {
  if (paletteCache && paletteCache.id === id && paletteCache.file === userFile) return paletteCache.provider;
  const [{ createPaletteProvider }, { loadBundledPalette }] = await Promise.all([import('../engines/palette/index'), import('../engines/palette/browser')]);
  const provider = createPaletteProvider({ loadBundled: loadBundledPalette, ...(userFile ? { userPatches: { [id]: userFile } } : {}) });
  paletteCache = { id, file: userFile, provider };
  return provider;
}

/** `palette`: the chosen mod and the user's own patch file, if any (null = no palette mod). */
export async function loadEngines(needQol: boolean, palette: { id: PaletteModId; userFile: Uint8Array | null } | null = null): Promise<GenerationEngines> {
  const { createFuseWorkerEngine } = await import('../engines/fuse/worker-client');
  const fuse = createFuseWorkerEngine();
  const pal = palette ? await browserPaletteProvider(palette.id, palette.userFile) : null;
  if (!needQol) return { fuse, qol: null, palette: pal };
  if (!qolWorker) {
    const { createQolWorkerEngine } = await import('../engines/qol/worker-client');
    qolWorker = createQolWorkerEngine();
  }
  return { fuse, qol: qolWorker, palette: pal };
}

interface Prepared {
  input: Bytes;
  settings: QolSettings;
  output: Bytes;
}

/**
 * Yields one task so React can commit the new progress text before the next stage is started. (The stages run in
 * workers, so the page stays free to paint while it waits; requestAnimationFrame is not used because it never
 * fires in a background tab.)
 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * The pipeline's engines: Fuse reports its stage and, in Fuse-then-QoL order, hands its output to the QoL worker;
 * the synchronous QoL engine serves the result prepared in the worker. Version getters stay live (the Fuse worker
 * updates them per run). `input` is the loaded ROM, the source of Play as Shanoa's unchanged graphics bytes.
 */
function pipelineEngines(engines: GenerationEngines, settings: CombinedSettings, onPhase: (p: GenerationPhase) => void, prepared: Prepared[], input: Bytes): CombinedEngines {
  const f = engines.fuse;
  const qolSettings = settings.qol;
  const withPalette = (settings.palette ?? 'vanilla') !== 'vanilla';
  // With a palette mod the QoL patch gets Fuse's output only after the merge, so it is not prepared here.
  const qolAfterFuse = qolSettings !== null && settings.order !== 'qol-then-fuse' && !withPalette;
  const fuse: FuseEngine = {
    get version() {
      return f.version;
    },
    get bundleSha256() {
      return f.bundleSha256;
    },
    checksum: (rom) => f.checksum(rom),
    generate: async (req) => {
      onPhase('fuse');
      const res = await f.generate(req);
      if (qolAfterFuse && engines.qol) {
        onPhase('qol');
        await nextFrame();
        prepared.push({ input: res.rom, settings: qolSettings, output: await engines.qol.patch(res.rom, qolSettings, input) });
      }
      return res;
    },
  };
  const qol: CombinedEngines['qol'] = {
    patch(rom, s, source) {
      const hit = prepared.find((p) => p.input === rom && p.settings === s);
      if (hit) return hit.output;
      // Only palette runs ask for ROMs that were not prepared (see the top of this file).
      if (!withPalette || !engines.qol) throw new Error('Internal error: the QoL patch for this ROM was not prepared in the worker.');
      const w = engines.qol;
      return (async () => {
        onPhase('qol');
        await nextFrame();
        return w.patch(rom, s, source);
      })();
    },
  };
  const p = engines.palette;
  const palette: PaletteProvider | undefined = p
    ? {
        async patchedClean(id, rom, o) {
          onPhase('palette');
          await nextFrame();
          const out = await p.patchedClean(id, rom, o);
          // The pipeline then scans the 8 MiB for the changed colors: in a task of its own, so neither step is a long one.
          await nextFrame();
          return out;
        },
      }
    : undefined;
  return { fuse, qol, ...(palette ? { palette } : {}) };
}

export async function runGeneration(
  rom: Bytes,
  settings: CombinedSettings,
  baseUrl: string,
  onPhase: (p: GenerationPhase) => void,
  engines?: GenerationEngines,
  /**
   * The picked preset (named in the spoiler), the loaded ROM's identity (saves hashing it again), whether DiamondSoul's
   * test-only mods may be applied (dev builds) and the user's own palette patch file, if any (AppState.paletteFile;
   * already validated).
   */
  extra: Pick<GenerateCombinedOptions, 'presetId' | 'identity' | 'diamondTest'> & { paletteFile?: Uint8Array | null } = {},
): Promise<CombinedResult> {
  onPhase('loading');
  await nextFrame();
  const { paletteFile, ...opts } = extra;
  const pal = settings.palette && settings.palette !== 'vanilla' ? settings.palette : null;
  const eng = engines ?? (await loadEngines(settings.qol !== null, pal ? { id: pal, userFile: paletteFile ?? null } : null));
  if (settings.qol && !eng.qol) throw new Error('Internal error: the QoL engine was not loaded.');
  const prepared: Prepared[] = [];
  if (settings.qol && eng.qol && settings.order === 'qol-then-fuse') {
    onPhase('qol');
    await nextFrame();
    prepared.push({ input: rom, settings: settings.qol, output: await eng.qol.patch(rom, settings.qol, rom) });
  }
  // A DiamondSoul mod that links a relink patch file (Kaizo Graham): the bundled file is fetched before the
  // (synchronous) DiamondSoul engine runs; a file the user loaded in the card is already in the store.
  if (diamondRelinkPatchIds(settings.diamond, { allowTest: opts.diamondTest !== false }).length) {
    const { loadBundledRelinkPatches } = await import('../engines/diamond/relinkAdapter/patches');
    await loadBundledRelinkPatches();
  }
  return generateCombined(rom, settings, pipelineEngines(eng, settings, onPhase, prepared, rom), { ...opts, baseUrl });
}
