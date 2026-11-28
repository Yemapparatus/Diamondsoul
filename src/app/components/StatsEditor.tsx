// QoL starting stats: an "Edit" lock (page-only, like the original), six clamped inputs and "Reset stats".

import { useEffect, useState } from 'react';
import type { QolSettings } from '../../engines/types';
import { QOL_OPTIONS, QOL_STAT_KEYS, SHANOA_STATS, SOMA_STATS, qolOption, type QolOptionDef, type QolStatKey } from '../../core';
import { commitStatText, liveStatValue } from '../helpers';
import { HelpTip } from './Help';

const STAT_DEFS = QOL_OPTIONS.filter((o) => o.kind === 'number');
const statKeyOf = (def: QolOptionDef) => def.id.replace('startingStats.', '') as QolStatKey;

export function StatsEditor({
  qol,
  disabled,
  onStat,
  onReset,
}: {
  qol: QolSettings;
  disabled: boolean;
  onStat: (stat: QolStatKey, value: number) => void;
  onReset: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const base = qol.character === 'shanoa' ? SHANOA_STATS : SOMA_STATS;
  const atDefaults = QOL_STAT_KEYS.every((k) => qol.startingStats[k] === base[k]);
  const lockDef = qolOption('showStartingStats')!;
  const resetDef = qolOption('action:resetStats')!;
  return (
    <div className="stats">
      <div className="opt-row" data-qol={lockDef.id}>
        <div className="opt-label">
          <label className="check">
            <input type="checkbox" checked={editing} disabled={disabled} onChange={(e) => setEditing(e.target.checked)} />
            <span>{lockDef.label}</span>
          </label>
          <HelpTip id="qol-stats-help" label="Starting stats">
            {lockDef.help} New games start with these values. Each value is clamped to its range, and stats equal to Soma’s defaults leave the game’s
            own starting-stat code untouched.
          </HelpTip>
          <span className={'tag' + (atDefaults ? '' : ' tag-on')}>
            {atDefaults ? `${qol.character === 'shanoa' ? 'Shanoa' : 'Soma'} defaults` : 'custom stats'}
          </span>
        </div>
      </div>
      <div className="stat-grid">
        {STAT_DEFS.map((def) => {
          const k = statKeyOf(def);
          return <StatInput key={def.id} def={def} stat={k} value={qol.startingStats[k]} disabled={disabled || !editing} onCommit={(v) => onStat(k, v)} />;
        })}
      </div>
      <button type="button" className="btn btn-small btn-quiet" data-qol={resetDef.id} disabled={disabled || atDefaults} onClick={onReset}>
        {resetDef.label}
      </button>
    </div>
  );
}

function StatInput({
  def,
  stat,
  value,
  disabled,
  onCommit,
}: {
  def: QolOptionDef;
  stat: QolStatKey;
  value: number;
  disabled: boolean;
  onCommit: (v: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  const id = `qol-stat-${stat}`;
  const pending = focused && liveStatValue(stat, text) === null;
  const commit = () => {
    const v = commitStatText(stat, text);
    if (v !== value) onCommit(v);
    setText(String(v));
  };
  return (
    <div className="stat" data-qol={def.id}>
      <label htmlFor={id}>{def.label}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={def.min}
        max={def.max}
        step={1}
        value={text}
        disabled={disabled}
        aria-describedby={`${id}-range`}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onChange={(e) => {
          setText(e.target.value);
          const live = liveStatValue(stat, e.target.value);
          if (live !== null && live !== value) onCommit(live);
        }}
      />
      <span id={`${id}-range`} className={'stat-range' + (pending ? ' is-pending' : '')}>
        {pending ? `→ ${commitStatText(stat, text)}` : `${def.min}–${def.max}`}
      </span>
    </div>
  );
}
