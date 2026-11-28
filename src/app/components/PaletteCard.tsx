// Palette: the optional palette mods (cosmetic), credited to their artists next to the choice (a newer version names
// the artist of the version it is based on too). docs/PALETTES.md.
// When the build does not ship the chosen mod's patch file (a public build without permission), or loading it failed,
// a file picker takes the user's own .bps file, checked against the same CRC32s as the bundled one; only a mod the
// author published as a file (PaletteMod.originalFileName) can take one.

import { Fragment, useState, type Dispatch } from 'react';
import type { NamedFile, PaletteId } from '../../engines/types';
import { PALETTES, crc32Hex, paletteArtists, paletteByline, paletteMod } from '../../core';
import { formatSize } from '../helpers';
import type { Action } from '../state';
import type { PaletteBundle } from '../usePaletteBundle';
import { Notice } from './Help';

/** Everyone whose colors the mods have, each base version's artist first: JonataGuitar, Masked Dedede. */
const AUTHORS = [...new Set(PALETTES.flatMap((m) => paletteArtists(m).reverse()))];

export function PaletteCard({
  palette,
  paletteFile,
  bundle,
  onRetry,
  locked,
  dispatch,
}: {
  palette: PaletteId;
  paletteFile: NamedFile | null;
  /** Whether the build ships the patch file (usePaletteBundle; asked by App once the mod is chosen). */
  bundle: PaletteBundle;
  /** Asks again after a failed load. */
  onRetry: () => void;
  locked: boolean;
  dispatch: Dispatch<Action>;
}) {
  const [fileError, setFileError] = useState<string | null>(null);
  const mod = paletteMod(palette);
  const on = mod !== undefined;
  // The user's own copy is asked for when the build has none, or when loading the bundled one failed.
  const takesFile = mod?.originalFileName !== undefined;
  const userFile = takesFile ? paletteFile : null;
  const wantsFile = on && takesFile && !userFile && (bundle.state === 'missing' || bundle.state === 'failed');

  const pickFile = async (f: File) => {
    if (!mod) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    const { validatePalettePatch } = await import('../../engines/palette/index');
    const v = validatePalettePatch(mod.id, bytes);
    if (v.ok) {
      setFileError(null);
      dispatch({ type: 'setPaletteFile', file: { name: f.name, bytes } });
    } else setFileError(`${f.name}: ${v.error.message}`);
  };

  const options: { value: PaletteId; title: string; credit?: string; text: string }[] = [
    { value: 'vanilla', title: 'Vanilla', text: 'The game’s own colors (Fuse’s “Palette Random” still applies when it is set).' },
    ...PALETTES.map((m) => ({ value: m.id, title: `${m.name} ${m.version}`, credit: `palette mod by ${paletteByline(m)}`, text: m.description })),
  ];
  const checkNote = mod ? `it is checked before use (it must turn the clean USA ROM, CRC32 ${crc32Hex(mod.sourceCrc32)}, into CRC32 ${crc32Hex(mod.targetCrc32)})` : '';

  return (
    <section className="card card-palette" aria-labelledby="palette-h">
      <div className="card-head">
        <h2 id="palette-h">Palette</h2>
        <span className="muted small">Optional, cosmetic</span>
      </div>
      <p className="muted small">
        Recolors the finished ROM. Only colors change: items, enemies, logic, the QoL rules and the naming-screen markers stay exactly as the randomizer and the
        QoL patch made them.
      </p>
      <fieldset className="order-options palette-options" disabled={locked}>
        <legend className="sr-only">Palette</legend>
        {options.map((o) => (
          <label key={o.value} className={'order-option' + (palette === o.value ? ' is-selected' : '')} data-palette={o.value}>
            <input type="radio" name="palette" value={o.value} checked={palette === o.value} onChange={() => dispatch({ type: 'setPalette', palette: o.value })} />
            <span>
              <strong>
                {o.title}
                {o.credit && <span className="palette-credit"> — {o.credit}</span>}
              </strong>
              <span className="muted small">{o.text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="palette-byline small" data-palette="credit">
        <span className="palette-dot" aria-hidden="true" />
        <span>
          {PALETTES.length > 1 ? 'These palette mods are' : `${PALETTES[0]!.name} ${PALETTES[0]!.version} is`} the work of{' '}
          {AUTHORS.map((a, i) => (
            <Fragment key={a}>
              {i > 0 && (i === AUTHORS.length - 1 ? ' and ' : ', ')}
              <strong>{a}</strong>
            </Fragment>
          ))}
          {`, who recolored the game’s palettes for ${PALETTES.length > 1 ? 'them' : 'it'}. All credit for these colors goes to them.`}
        </span>
      </p>

      {mod && !takesFile && (bundle.state === 'missing' || bundle.state === 'failed') && (
        <div className="palette-file" data-palette="file">
          {bundle.state === 'missing' ? (
            <Notice tone="info">
              <p>
                This build does not include {mod.name} {mod.version}. Choose another palette.
              </p>
            </Notice>
          ) : (
            <Notice tone="warning">
              <p data-palette="load-failed">{bundle.message} Try again, or choose another palette.</p>
              <button type="button" className="btn btn-small" onClick={onRetry}>
                Try again
              </button>
            </Notice>
          )}
        </div>
      )}

      {mod && takesFile && (userFile || wantsFile || fileError) && (
        <div className="palette-file" data-palette="file">
          {userFile ? (
            <div className="row-wrap">
              <span className="small">
                Using your file <span className="mono">{userFile.name}</span> ({formatSize(userFile.bytes.length)}).
              </span>
              <button type="button" className="btn btn-small btn-quiet" onClick={() => dispatch({ type: 'setPaletteFile', file: null })}>
                Remove
              </button>
            </div>
          ) : bundle.state === 'missing' ? (
            <Notice tone="info">
              <p>
                This build does not include the patch file. Choose your copy of <span className="mono">{mod.originalFileName}</span>: {checkNote}.
              </p>
            </Notice>
          ) : bundle.state === 'failed' ? (
            <Notice tone="warning">
              <p data-palette="load-failed">
                {bundle.message} Try again, or choose your own copy of <span className="mono">{mod.originalFileName}</span>: {checkNote}.
              </p>
              <button type="button" className="btn btn-small" onClick={onRetry}>
                Try again
              </button>
            </Notice>
          ) : null}
          {wantsFile && (
            <label className="file-pick">
              <input
                type="file"
                className="sr-only"
                accept=".bps,application/octet-stream"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void pickFile(f);
                  e.target.value = '';
                }}
              />
              <span className="btn btn-small btn-secondary" aria-hidden="true">
                Choose the .bps file…
              </span>
              <span className="sr-only">Choose the {mod.name} .bps file</span>
            </label>
          )}
          {fileError && (
            <p className="field-note field-note-warn" role="alert">
              {fileError}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
