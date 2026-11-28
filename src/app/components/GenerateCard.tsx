// Generate: runs the combined pipeline (Fuse worker + QoL engine), shows progress, downloads and warnings.

import { useEffect, useRef, useState, type Dispatch } from 'react';
import type { CombinedResult, CombinedSettings, NamedFile } from '../../engines/types';
import { FUSE_VERSION, QOL_ORIGINAL, crc32, crc32Hex, describeCombinedPreset, diamondSummary, expectedOutputName, normalizeFuseOptions, paletteByline, paletteMod, qolOption } from '../../core';
import { downloadBytes, pageBaseUrl } from '../browser';
import { PHASE_TEXT, runGeneration, type GenerationPhase } from '../engines';
import { describeError, formatSize, romKeyOf, spoilerFileName, type ErrorDescription } from '../helpers';
import { DIAMOND_TEST_UI, type Action } from '../state';
import type { RomController } from '../useRom';
import { Notice } from './Help';

type GenState =
  | { status: 'idle' }
  | { status: 'busy'; phase: GenerationPhase; startedAt: number }
  | { status: 'done'; result: CombinedResult; key: string; romKey: string | null; seconds: number; outCrc: string }
  | { status: 'error'; error: ErrorDescription };

export function GenerateCard({
  rom,
  settings,
  settingsKey,
  presetId,
  paletteFile,
  paletteFileNeeded = false,
  blockedReason,
  locked,
}: {
  rom: RomController;
  settings: CombinedSettings;
  /** Changes whenever anything that affects the output changes (stale-result detection). */
  settingsKey: string;
  /** The preset last picked (AppState.presetId): named while the settings still match it. */
  presetId: string | null;
  /** The user's own copy of the palette patch (AppState.paletteFile), used instead of the bundled file. */
  paletteFile?: NamedFile | null;
  /** The palette mod is on, but this build has no patch file and the user has not chosen their copy (App). */
  paletteFileNeeded?: boolean;
  blockedReason: string | null;
  locked: boolean;
  /** Not used by the card itself any more (kept so App passes the same props to every card). */
  dispatch: Dispatch<Action>;
}) {
  const [gen, setGen] = useState<GenState>({ status: 'idle' });
  const [now, setNow] = useState(0);
  const busy = gen.status === 'busy';
  const statusRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (gen.status !== 'busy') return;
    const t = setInterval(() => setNow(performance.now()), 200);
    return () => clearInterval(t);
  }, [gen.status]);

  const reasons: string[] = [];
  if (!rom.rom) reasons.push('Load a ROM first (step 1).');
  else if (!rom.rom.identity.isCleanUsa && !rom.confirmUnclean) reasons.push('Confirm that you want to use the unknown ROM (step 1).');
  const mod = paletteMod(settings.palette);
  // On a locked page the palette choice is part of the locked settings.
  const toVanilla = locked ? 'unlock the settings and set the palette to Vanilla' : 'set the palette to Vanilla';
  if (mod && rom.rom && (rom.rom.identity.crc32 !== mod.sourceCrc32 || rom.rom.identity.size !== mod.sourceSize)) {
    reasons.push(`The ${mod.name} palette mod needs the clean USA ROM: load it, or ${toVanilla}.`);
  }
  if (mod && paletteFileNeeded) {
    reasons.push(
      mod.originalFileName
        ? `Choose the ${mod.name} .bps file in the Palette section (this build does not include it), or ${toVanilla}.`
        : `This build does not include the ${mod.name} ${mod.version} palette mod: ${locked ? 'unlock the settings and choose another palette' : 'choose another palette'}.`,
    );
  }
  if (blockedReason) reasons.push(blockedReason);
  const fusePalette = normalizeFuseOptions(settings.fuse.options).palette ?? 'Vanilla';
  const canGenerate = reasons.length === 0 && !busy;
  const generateDef = qolOption('action:download')!;
  const romKey = romKeyOf(rom.rom);

  const generate = async () => {
    if (!rom.rom) return;
    const input = rom.rom;
    const inputKey = romKey;
    const startedAt = performance.now();
    setNow(startedAt);
    setGen({ status: 'busy', phase: 'loading', startedAt });
    try {
      const result = await runGeneration(
        input.bytes,
        settings,
        pageBaseUrl(),
        (phase) => setGen((g) => (g.status === 'busy' ? { ...g, phase } : g)),
        undefined,
        { presetId, identity: input.identity, paletteFile: paletteFile?.bytes ?? null, diamondTest: DIAMOND_TEST_UI },
      );
      // The output CRC32 (about 25 ms for 8 MiB) gets a task of its own, apart from the pipeline's last step.
      await new Promise((resolve) => setTimeout(resolve, 0));
      setGen({ status: 'done', result, key: settingsKey, romKey: inputKey, seconds: (performance.now() - startedAt) / 1000, outCrc: crc32Hex(crc32(result.rom)) });
    } catch (e) {
      setGen({ status: 'error', error: describeError(e, { romIsClean: input.identity.isCleanUsa }) });
    }
    statusRef.current?.focus();
  };

  return (
    <section className="card card-generate" aria-labelledby="gen-h">
      <div className="card-head">
        <h2 id="gen-h">
          <span className="step">5</span> Generate
        </h2>
      </div>
      <dl className="summary">
        <div>
          <dt>Preset</dt>
          <dd>{describeCombinedPreset(settings, presetId).label}</dd>
        </div>
        <div>
          <dt>Seed</dt>
          <dd className="mono">{settings.fuse.seed}</dd>
        </div>
        <div>
          <dt>QoL patch</dt>
          <dd>{settings.qol ? (settings.order === 'fuse-then-qol' ? 'after Fuse' : 'before Fuse') : 'off'}</dd>
        </div>
        <div>
          <dt>Patch files</dt>
          <dd>
            {settings.patches.mode === 'none'
              ? 'none'
              : settings.patches.mode === 'ips'
                ? `${settings.patches.before.length + settings.patches.after.length} IPS`
                : `${settings.patches.objects.length} relink`}
          </dd>
        </div>
        <div className="summary-wide">
          <dt>Palette</dt>
          {/* Not "vanilla" without a mod: Fuse's own Palette Random may still recolor the rooms. */}
          <dd>{mod ? `${mod.name} ${mod.version} (by ${paletteByline(mod)})` : fusePalette !== 'Vanilla' ? `no palette mod (Fuse Palette Random: ${fusePalette})` : 'no palette mod'}</dd>
        </div>
        {settings.diamond?.enabled && (
          <div className="summary-wide">
            <dt>DiamondSoul</dt>
            <dd>{diamondSummary(settings.diamond)}</dd>
          </div>
        )}
        <div className="summary-wide">
          <dt>Output</dt>
          <dd className="mono">{expectedOutputName(settings, { diamondTest: DIAMOND_TEST_UI })}</dd>
        </div>
      </dl>

      <button type="button" className="btn btn-primary btn-block" data-qol={generateDef.id} disabled={!canGenerate} onClick={() => void generate()}>
        {busy ? 'Generating…' : 'Generate ROM'}
      </button>
      {reasons.length > 0 && !busy && (
        <ul className="reasons small">
          {reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}

      <div ref={statusRef} tabIndex={-1} className="gen-status" aria-live="polite">
        {gen.status === 'busy' && (
          <p className="busy">
            <span className="spinner" aria-hidden="true" />
            {PHASE_TEXT[gen.phase]} <span className="muted">{Math.max(0, (now - gen.startedAt) / 1000).toFixed(1)} s</span>
          </p>
        )}
        {gen.status === 'done' && <Result gen={gen} settingsChanged={gen.key !== settingsKey} rom={romKey === null ? 'unloaded' : gen.romKey !== romKey ? 'changed' : 'same'} />}
        {gen.status === 'error' && (
          <Notice tone="error">
            <p>
              <strong>{gen.error.title}.</strong> {gen.error.message}
            </p>
            {gen.error.code && <p className="muted small">Code: {gen.error.code}</p>}
            {gen.error.details.length > 0 && (
              <details>
                <summary>Details</summary>
                <pre className="log">{gen.error.details.join('\n')}</pre>
              </details>
            )}
          </Notice>
        )}
      </div>
      <p className="muted small">
        Engines: Fuse’s randomizer {FUSE_VERSION} (original code, in a background worker) and the CopperSoul QoL patch (build {QOL_ORIGINAL.lastUpdate}). Everything runs in
        this browser.
      </p>
    </section>
  );
}

function Result({ gen, settingsChanged, rom }: { gen: Extract<GenState, { status: 'done' }>; settingsChanged: boolean; rom: 'same' | 'changed' | 'unloaded' }) {
  const r = gen.result;
  return (
    <div className="result">
      <Notice tone="ok">
        <p>
          <strong>ROM ready:</strong> <span className="mono">{r.filename}</span>
        </p>
        <p className="muted small">
          {formatSize(r.rom.length)} · CRC32 <span className="mono">{gen.outCrc}</span> · {gen.seconds.toFixed(1)} s
        </p>
      </Notice>
      {rom !== 'same' && (
        <p className="field-note field-note-warn" data-stale="rom">
          {rom === 'unloaded'
            ? 'This result was made from the ROM you unloaded.'
            : 'This result was made from a different input ROM than the one loaded now. Generate again to use the current ROM.'}
        </p>
      )}
      {settingsChanged && (
        <p className="field-note field-note-warn" data-stale="settings">
          Settings changed since this ROM was made. Generate again to use them.
        </p>
      )}
      <div className="row-wrap">
        <button type="button" className="btn btn-primary" onClick={() => downloadBytes(r.rom, r.filename)}>
          Download ROM
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => downloadBytes(r.spoiler, spoilerFileName(r.filename), 'text/plain;charset=utf-8')}>
          Download spoiler (.txt)
        </button>
      </div>
      {r.warnings.length > 0 && (
        <div className="result-warnings">
          <h3>Warnings</h3>
          <ul>
            {r.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
