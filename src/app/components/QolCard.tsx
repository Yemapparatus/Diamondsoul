// Step 4: the CopperSoul QoL patch. Rendered from QOL_SECTIONS / QOL_OPTIONS in the original page's order;
// every control carries data-qol=<option id>. Settings stay visible (and kept) while the patch is switched off.

import type { Dispatch } from 'react';
import type { QolSettings } from '../../engines/types';
import {
  QOL_OPTIONS,
  QOL_ORIGINAL,
  QOL_PRESETS,
  QOL_PROGRESSION_SOULS,
  QOL_SECTIONS,
  applyQolPreset,
  qolOption,
  qolSettingsEqual,
  type QolEnumKind,
  type QolFlagKey,
  type QolOptionDef,
  type QolPresetId,
} from '../../core';
import type { Action, AppState } from '../state';
import { BanTable } from './BanTable';
import { HelpTip, Notice } from './Help';
import { StatsEditor } from './StatsEditor';

const BODY_SECTIONS = QOL_SECTIONS.filter((s) => s.heading);
/** Controls rendered elsewhere: the ROM picker (step 1), the Generate button, and the pre-game block (StatsEditor). */
const RENDERED_ELSEWHERE = new Set(['rom', 'action:download', 'showStartingStats', 'action:resetStats']);

function currentQolPreset(q: QolSettings): QolPresetId | '' {
  return QOL_PRESETS.find((p) => qolSettingsEqual(applyQolPreset(p.id, q), q))?.id ?? '';
}

export function QolCard({ state, dispatch }: { state: AppState; dispatch: Dispatch<Action> }) {
  const locked = state.lock !== null;
  const disabled = locked || !state.qolEnabled;
  const q = state.qol;
  const presetDef = qolOption('preset')!;
  const resetDef = qolOption('action:reset')!;

  return (
    <section className={'card' + (state.qolEnabled ? '' : ' is-off')} aria-labelledby="qol-h">
      <div className="card-head">
        <h2 id="qol-h">
          <span className="step">4</span> CopperSoul QoL patch
        </h2>
        <label className="switch">
          <input
            type="checkbox"
            role="switch"
            checked={state.qolEnabled}
            disabled={locked}
            onChange={(e) => dispatch({ type: 'setQolEnabled', enabled: e.target.checked })}
          />
          <span className="switch-track" aria-hidden="true" />
          <span>Apply CopperSoul QoL patch</span>
        </label>
      </div>
      <p className="muted small">
        Challenge and convenience rules by dacoyaqi, re-implemented to match the{' '}
        <a href="https://coppersoulqol.surge.sh/" target="_blank" rel="noreferrer">
          CopperSoul QoL patcher
        </a>{' '}
        build of {QOL_ORIGINAL.lastUpdate} byte for byte.
      </p>
      {!state.qolEnabled && <p className="field-note">The QoL patch is off. The choices below are kept but not applied.</p>}

      <div className="qol-top">
        <div className="field">
          <div className="field-label">
            <label htmlFor="qol-preset">{presetDef.label}</label>
            <HelpTip id="qol-preset-help" label={presetDef.label}>
              {presetDef.help}
            </HelpTip>
          </div>
          <select
            id="qol-preset"
            data-qol={presetDef.id}
            value={currentQolPreset(q)}
            disabled={disabled}
            onChange={(e) => e.target.value && dispatch({ type: 'applyQolPreset', id: e.target.value as QolPresetId })}
          >
            <option value="">{currentQolPreset(q) ? '-----' : 'Custom QoL settings'}</option>
            {QOL_PRESETS.map((p) => (
              <option key={p.id} value={p.id} title={p.description}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="btn btn-quiet" data-qol={resetDef.id} disabled={disabled} onClick={() => dispatch({ type: 'resetQol' })}>
          {resetDef.label}
        </button>
      </div>

      {BODY_SECTIONS.map((sec) => (
        <section key={sec.id} className="qol-section" aria-labelledby={`qol-sec-${sec.id}`}>
          <h3 id={`qol-sec-${sec.id}`}>{sec.label}</h3>
          <div className="opt-grid">
            {QOL_OPTIONS.filter((o) => o.section === sec.id && !RENDERED_ELSEWHERE.has(o.id) && o.kind !== 'number').map((def) => (
              <QolControl key={def.id} def={def} q={q} disabled={disabled} dispatch={dispatch} />
            ))}
          </div>
          {sec.id === 'pregame' && (
            <StatsEditor
              qol={q}
              disabled={disabled}
              onStat={(stat, value) => dispatch({ type: 'setStat', stat, value })}
              onReset={() => dispatch({ type: 'resetStats' })}
            />
          )}
        </section>
      ))}
    </section>
  );
}

function QolControl({ def, q, disabled, dispatch }: { def: QolOptionDef; q: QolSettings; disabled: boolean; dispatch: Dispatch<Action> }) {
  const id = `qol-${def.id}`;
  const help = (
    <HelpTip id={`${id}-help`} label={def.label}>
      {def.help}
    </HelpTip>
  );

  if (def.kind === 'toggle' && def.setting) {
    const key = def.setting as QolFlagKey | 'muteBGM';
    return (
      <div className="opt-row" data-qol={def.id}>
        <div className="opt-label">
          <label className="check" htmlFor={id}>
            <input id={id} type="checkbox" checked={q[key]} disabled={disabled} onChange={(e) => dispatch({ type: 'setQolFlag', key, value: e.target.checked })} />
            <span>{def.label}</span>
          </label>
          {help}
        </div>
      </div>
    );
  }

  if (def.kind === 'select' && def.values && (def.id === 'character' || def.id === 'minaHeal' || def.id === 'hammerShop')) {
    const value = def.id === 'character' ? q.character : String(q[def.id]);
    return (
      <div className="opt-row" data-qol={def.id}>
        <div className="opt-label">
          <label htmlFor={id}>{def.label}</label>
          {help}
        </div>
        <select
          id={id}
          value={value}
          disabled={disabled}
          onChange={(e) => {
            const v = e.target.value;
            if (def.id === 'character') dispatch({ type: 'setCharacter', character: v === 'shanoa' ? 'shanoa' : 'soma' });
            else dispatch({ type: 'setQolTri', key: def.id as 'minaHeal' | 'hammerShop', value: Number(v) as 0 | 1 | 2 });
          }}
        >
          {def.values.map((v) => (
            <option key={String(v.value)} value={String(v.value)}>
              {v.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (def.kind === 'banlist') {
    const equipment = def.id === 'equipmentBans';
    const kinds: QolEnumKind[] = equipment ? ['weapons', 'armor'] : ['red', 'blue', 'yellow'];
    const listOf = (k: QolEnumKind): number[] =>
      k === 'weapons' || k === 'armor' ? q.equipmentBans[k] : q.soulBans[k];
    const warnOf = (k: QolEnumKind): readonly number[] => (k === 'blue' ? QOL_PROGRESSION_SOULS.blue : k === 'yellow' ? QOL_PROGRESSION_SOULS.yellow : []);
    return (
      <div className="ban-group" data-qol={def.id}>
        <div className="opt-label">
          <h4>{def.label}</h4>
          {help}
        </div>
        {equipment && !q.enableAutoEquipItems && (
          <Notice tone="info">Equipment bans only take effect when “{qolOption('enableAutoEquipItems')!.label}” is on.</Notice>
        )}
        {!equipment && (
          <p className="muted small">
            Souls tagged <span className="tag tag-warn">progress</span> (Flying Armor, Giant Bat, Undine, Skula) can be needed to finish the game.
          </p>
        )}
        {kinds.map((k) => (
          <BanTable
            key={k}
            kind={k}
            banned={listOf(k)}
            warnIds={warnOf(k)}
            disabled={disabled}
            onBan={(id, banned) => dispatch({ type: 'setBan', kind: k, id, banned })}
            onClear={() => dispatch({ type: 'clearBans', kind: k })}
          />
        ))}
      </div>
    );
  }
  return null;
}
