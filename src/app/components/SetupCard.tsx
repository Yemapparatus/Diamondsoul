// Step 2: preset and seed.

import { useEffect, useState, type Dispatch } from 'react';
import type { CombinedSettings } from '../../engines/types';
import { COMBINED_PRESETS, describeCombinedPreset, type CombinedPreset } from '../../core';
import { SEED_MAX, SEED_MIN, parseSeedInput, rollSeed } from '../helpers';
import type { Action } from '../state';
import { HelpTip } from './Help';

const COMMUNITY = COMBINED_PRESETS.filter((p) => p.qolPreset !== null);
const FUSE_ONLY = COMBINED_PRESETS.filter((p) => p.qolPreset === null);

export function SetupCard({
  seed,
  settings,
  presetId,
  matched,
  locked,
  dispatch,
}: {
  seed: number;
  settings: CombinedSettings;
  /** The preset last picked (AppState.presetId). */
  presetId: string | null;
  /** matchCombinedPreset(settings, presetId) */
  matched: CombinedPreset | null;
  locked: boolean;
  dispatch: Dispatch<Action>;
}) {
  return (
    <section className="card" aria-labelledby="setup-h">
      <div className="card-head">
        <h2 id="setup-h">
          <span className="step">2</span> Preset and seed
        </h2>
      </div>
      <PresetPicker settings={settings} presetId={presetId} matched={matched} locked={locked} dispatch={dispatch} />
      <SeedField seed={seed} locked={locked} onSeed={(s) => dispatch({ type: 'setSeed', seed: s })} />
    </section>
  );
}

function PresetPicker({
  settings,
  presetId,
  matched,
  locked,
  dispatch,
}: {
  settings: CombinedSettings;
  presetId: string | null;
  matched: CombinedPreset | null;
  locked: boolean;
  dispatch: Dispatch<Action>;
}) {
  const apply = (id: string) => dispatch({ type: 'applyPreset', id });
  const described = describeCombinedPreset(settings, presetId);
  return (
    <div className="field">
      <div className="field-label">
        <label htmlFor="preset">Preset</label>
        <HelpTip id="preset-help" label="Preset">
          A preset sets every randomizer option, the QoL patch and the patch order at once. The seed is kept, and so is Mute BGM. Changing
          any option afterwards turns the selection into “Custom settings”.
        </HelpTip>
      </div>
      <select id="preset" value={matched?.id ?? ''} disabled={locked} onChange={(e) => e.target.value && apply(e.target.value)}>
        <option value="" disabled>
          Custom settings
        </option>
        <optgroup label="Community rulesets (randomizer + QoL)">
          {COMMUNITY.map((p) => (
            <option key={p.id} value={p.id} title={p.description}>
              {p.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Fuse presets (randomizer only)">
          {FUSE_ONLY.map((p) => (
            <option key={p.id} value={p.id} title={p.description}>
              {p.label}
            </option>
          ))}
        </optgroup>
      </select>
      <p className="field-note">
        {matched
          ? matched.description
          : described.reordered
            ? `${described.label}: that preset’s options with the other patch order.`
            : 'Your own combination of options (no preset matches it exactly).'}
      </p>
      <details className="preset-list">
        <summary>Compare all presets</summary>
        <ul>
          {COMBINED_PRESETS.map((p) => (
            <li key={p.id} className={matched?.id === p.id ? 'is-current' : undefined}>
              <div>
                <strong>{p.label}</strong>
                <span className="muted"> — {p.description}</span>
              </div>
              <button
                type="button"
                className="btn btn-small"
                aria-label={matched?.id === p.id ? `${p.label} (current preset)` : `Apply ${p.label}`}
                disabled={locked || matched?.id === p.id}
                onClick={() => apply(p.id)}
              >
                {matched?.id === p.id ? 'Current' : 'Apply'}
              </button>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function SeedField({ seed, locked, onSeed }: { seed: number; locked: boolean; onSeed: (s: number) => void }) {
  const [text, setText] = useState(String(seed));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(String(seed));
  }, [seed, editing]);
  const invalid = parseSeedInput(text) === null;
  const finish = () => {
    setEditing(false);
    setText(String(seed)); // invalid text reverts, as on Fuse's page
  };
  return (
    <div className="field">
      <div className="field-label">
        <label htmlFor="seed">Seed</label>
        <HelpTip id="seed-help" label="Seed">
          A whole number from {SEED_MIN} to {SEED_MAX}. The same seed and settings always give the same ROM. Text that is not such a number is
          ignored and the field goes back to the last valid seed.
        </HelpTip>
      </div>
      <div className="seed-row">
        <input
          id="seed"
          className="mono"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          value={text}
          disabled={locked}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'seed-invalid' : undefined}
          onFocus={() => setEditing(true)}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === 'Enter') finish();
          }}
          onChange={(e) => {
            setText(e.target.value);
            const v = parseSeedInput(e.target.value);
            if (v !== null) onSeed(v);
          }}
        />
        <button type="button" className="btn btn-secondary" disabled={locked} onClick={() => onSeed(rollSeed())}>
          Roll
        </button>
      </div>
      {invalid && editing && (
        <p id="seed-invalid" className="field-note field-note-warn" role="status">
          Not a valid seed; it will go back to {seed}.
        </p>
      )}
    </div>
  );
}
