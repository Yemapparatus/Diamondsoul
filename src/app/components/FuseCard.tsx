// Step 3: Fuse randomizer options in Fuse's five views. All panels stay in the DOM (inactive ones `hidden`),
// so each option row exists for tests and the tab switch is instant.

import { useRef, useState, type Dispatch, type FocusEvent, type KeyboardEvent } from 'react';
import { FUSE_OPTIONS, FUSE_VERSION, FUSE_VIEWS, fuseOptionsInView, type FuseOptionDef, type FuseViewName } from '../../core';
import { fuseLabel } from '../labels';
import type { Action, AppState } from '../state';
import { HelpTip } from './Help';
import { PatchesPanel } from './PatchesPanel';

export function FuseCard({ state, dispatch }: { state: AppState; dispatch: Dispatch<Action> }) {
  const [view, setView] = useState<FuseViewName>('Overview');
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({});
  const locked = state.lock !== null;
  const options = state.fuse.options;
  const nonDefault = FUSE_OPTIONS.filter((o) => (options[o.key] ?? o.default) !== o.default).length;
  // Overview lists Basic options plus every changed one, so setting a non-Basic option back to its default would
  // remove the row under the user's focus. The row that holds focus stays until focus leaves it.
  const [heldKey, setHeldKey] = useState<string | null>(null);

  const rowsFor = (name: FuseViewName): FuseOptionDef[] => {
    const shown = fuseOptionsInView(name, options);
    if (name !== 'Overview' || heldKey === null || shown.some((d) => d.key === heldKey)) return shown;
    const keys = new Set(shown.map((d) => d.key));
    return FUSE_OPTIONS.filter((o) => keys.has(o.key) || o.key === heldKey);
  };
  const onPanelFocus = (e: FocusEvent<HTMLDivElement>) => {
    const row = (e.target as HTMLElement).closest('[data-fuse]');
    setHeldKey(row ? row.getAttribute('data-fuse') : null);
  };
  const onPanelBlur = (e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    // Switching to another window also blurs; the element keeps focus for when the user comes back.
    if (!next && !document.hasFocus()) return;
    if (!next || !e.currentTarget.contains(next)) setHeldKey(null);
  };

  const onTabKey = (e: KeyboardEvent, i: number) => {
    const n = FUSE_VIEWS.length;
    const to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    const name = FUSE_VIEWS[to]!.name;
    setView(name);
    tabs.current[name]?.focus();
  };

  const count = (name: FuseViewName): string => {
    if (name === 'Patches') {
      const n = state.ipsBefore.length + state.ipsAfter.length + state.relinkObjects.length;
      return n ? String(n) : '';
    }
    return String(fuseOptionsInView(name, options).length);
  };

  return (
    <section className="card" aria-labelledby="fuse-h">
      <div className="card-head">
        <h2 id="fuse-h">
          <span className="step">3</span> Randomizer options
        </h2>
        <span className="muted small">
          <a href="https://aosrando.surge.sh/beta/" target="_blank" rel="noreferrer">
            Aria of Sorrow Randomizer 2
          </a>{' '}
          beta by fusecv, version {FUSE_VERSION}
        </span>
      </div>
      <p className="muted small">
        {nonDefault === 0 ? 'Every option is at Fuse’s default.' : `${nonDefault} option${nonDefault === 1 ? ' differs' : 's differ'} from Fuse’s defaults.`}{' '}
        Changed options are marked with a gold bar.
      </p>
      <div className="tabs" role="tablist" aria-label="Randomizer option views">
        {FUSE_VIEWS.map((v, i) => (
          <button
            key={v.name}
            ref={(el) => {
              tabs.current[v.name] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${v.name}`}
            aria-selected={view === v.name}
            aria-controls={`panel-${v.name}`}
            tabIndex={view === v.name ? 0 : -1}
            className="tab"
            onClick={() => setView(v.name)}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            {v.name}
            {count(v.name) && <span className="tab-count">{count(v.name)}</span>}
          </button>
        ))}
      </div>
      {FUSE_VIEWS.map((v) => (
        <div
          key={v.name}
          role="tabpanel"
          id={`panel-${v.name}`}
          aria-labelledby={`tab-${v.name}`}
          hidden={view !== v.name}
          className="tabpanel"
          {...(v.name === 'Overview' ? { onFocus: onPanelFocus, onBlur: onPanelBlur } : {})}
        >
          <p className="muted small">{v.description}</p>
          {v.name === 'Patches' ? (
            <PatchesPanel state={state} dispatch={dispatch} />
          ) : (
            <div className="opt-grid">
              {rowsFor(v.name).map((def) => (
                <FuseOptionRow
                  key={def.key}
                  def={def}
                  idPrefix={`fo-${v.name}`}
                  value={options[def.key] ?? def.default}
                  disabled={locked}
                  onChange={(value) => dispatch({ type: 'setFuseOption', key: def.key, value })}
                />
              ))}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

function FuseOptionRow({
  def,
  idPrefix,
  value,
  disabled,
  onChange,
}: {
  def: FuseOptionDef;
  idPrefix: string;
  value: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const id = `${idPrefix}-${def.key}`;
  const label = fuseLabel(def);
  const changed = value !== def.default;
  const help = (
    <HelpTip id={`${id}-help`} label={label}>
      {def.help}
      <span className="help-meta">
        Link key <code>{def.key}</code>, default <code>{def.type === 'bool' ? (def.default === 'true' ? 'on' : 'off') : def.default}</code>
      </span>
    </HelpTip>
  );
  return (
    <div className={'opt-row' + (changed ? ' is-changed' : '')} data-fuse={def.key}>
      {def.type === 'bool' ? (
        <div className="opt-label">
          <label className="check" htmlFor={id}>
            <input id={id} type="checkbox" checked={value === 'true'} disabled={disabled} onChange={(e) => onChange(e.target.checked ? 'true' : 'false')} />
            <span>{label}</span>
          </label>
          {help}
        </div>
      ) : (
        <>
          <div className="opt-label">
            <label htmlFor={id}>{label}</label>
            {help}
          </div>
          <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
            {def.values.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
                {v.value === def.default ? ' (default)' : ''}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}
