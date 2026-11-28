// Patch order (QoL then Fuse, the default, or Fuse then QoL) and the compatibility checks from analyzeCompatibility.

import type { Dispatch } from 'react';
import type { PatchOrder } from '../../engines/types';
import type { CompatWarning } from '../../core';
import type { Action } from '../state';

/** The default (DEFAULT_PATCH_ORDER, src/core/presets.ts) first. */
const ORDERS: { value: PatchOrder; label: string; text: string }[] = [
  {
    value: 'qol-then-fuse',
    label: 'QoL, then Fuse (default)',
    text:
      'Patch the clean ROM with the QoL patch, then randomize it. The presets use this order. Fuse sees a modified ROM (its checksum warning is expected and hidden here), ' +
      'the naming-screen markers also cover the QoL settings, and banned weapons that weapon stat randomization renames keep their "[X]" mark.',
  },
  {
    value: 'fuse-then-qol',
    label: 'Fuse, then QoL',
    text: "Randomize the clean ROM, then add the QoL patch: the same as running Fuse's site, then the QoL site on its file. The naming-screen markers are then Fuse's alone.",
  },
];

const SEVERITY_LABEL: Record<CompatWarning['severity'], string> = { error: 'Blocked', warning: 'Warning', info: 'Note' };

export function OrderCard({
  order,
  qolEnabled,
  locked,
  warnings,
  dispatch,
}: {
  order: PatchOrder;
  qolEnabled: boolean;
  locked: boolean;
  warnings: readonly CompatWarning[];
  dispatch: Dispatch<Action>;
}) {
  return (
    <section className="card" aria-labelledby="order-h">
      <div className="card-head">
        <h2 id="order-h">Patch order</h2>
      </div>
      <fieldset className="order-options" disabled={locked}>
        <legend className="sr-only">Patch order</legend>
        {ORDERS.map((o) => (
          <label key={o.value} className={'order-option' + (order === o.value ? ' is-selected' : '')}>
            <input type="radio" name="patch-order" value={o.value} checked={order === o.value} onChange={() => dispatch({ type: 'setOrder', order: o.value })} />
            <span>
              <strong>{o.label}</strong>
              <span className="muted small">{o.text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {!qolEnabled && <p className="field-note">The order only matters while the QoL patch is applied.</p>}

      <h3 className="checks-h">Checks</h3>
      {warnings.length === 0 ? (
        <p className="muted small">No known conflicts between these settings.</p>
      ) : (
        <ul className="compat-list">
          {warnings.map((w) => (
            <li key={w.id} className={`compat compat-${w.severity}`}>
              <span className="compat-sev">{SEVERITY_LABEL[w.severity]}</span>
              <p>{w.message}</p>
              <p className="muted small">{w.suggestion}</p>
              {w.fixes.length > 0 && (
                <div className="row-wrap">
                  {w.fixes.map((f) => (
                    <button key={f.label} type="button" className="btn btn-small" disabled={locked} onClick={() => dispatch({ type: 'loadSettings', settings: f.settings })}>
                      {f.label}
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
