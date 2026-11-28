// One searchable ban table (ID / Name / Ban) for a QoL item or soul category, in the QoL tables' order.

import { useId, useMemo, useState } from 'react';
import { QOL_ENUMS, type QolEnumKind } from '../../core';
import { enumIdHex, filterEnumEntries } from '../helpers';
import { BAN_KIND_LABELS } from '../labels';

export function BanTable({
  kind,
  banned,
  warnIds = [],
  disabled,
  onBan,
  onClear,
}: {
  kind: QolEnumKind;
  banned: readonly number[];
  /** Ids shown with a "progress" warning (banning them can make a seed unbeatable). */
  warnIds?: readonly number[];
  disabled: boolean;
  onBan: (id: number, banned: boolean) => void;
  onClear: () => void;
}) {
  const uid = useId();
  const [query, setQuery] = useState('');
  const label = BAN_KIND_LABELS[kind];
  const entries = QOL_ENUMS[kind];
  const shown = useMemo(() => filterEnumEntries(entries, query), [entries, query]);
  const set = new Set(banned);
  const warn = new Set(warnIds);
  const bannedNames = entries.filter((e) => set.has(e.id)).map((e) => e.name);

  return (
    <details className="ban" data-ban={kind}>
      <summary>
        <span className="ban-title">{label}</span>
        <span className={'tag' + (set.size ? ' tag-on' : '')}>{set.size ? `${set.size} banned` : 'none banned'}</span>
      </summary>
      {bannedNames.length > 0 && <p className="ban-summary small">Banned: {bannedNames.join(', ')}</p>}
      <div className="ban-tools">
        <input
          type="search"
          value={query}
          placeholder="Search by name or hex ID"
          aria-label={`Search ${label}`}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className="btn btn-small btn-quiet" disabled={disabled || set.size === 0} onClick={onClear}>
          Clear
        </button>
      </div>
      <div className="ban-scroll">
        <table className="ban-table">
          <caption className="sr-only">{label}: tick an entry to ban it</caption>
          <thead>
            <tr>
              <th scope="col" title="Hexadecimal, as on the QoL patcher's page">
                ID
              </th>
              <th scope="col">Name</th>
              <th scope="col">Ban</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => {
              const id = `${uid}-${e.id}`;
              const isWarn = warn.has(e.id);
              return (
                <tr key={e.id} className={(set.has(e.id) ? 'is-banned ' : '') + (isWarn ? 'is-warn' : '')}>
                  <td className="mono" title={`decimal ${e.id}`}>
                    {enumIdHex(e.id)}
                  </td>
                  <td>
                    <label htmlFor={id}>{e.name}</label>
                    {isWarn && (
                      <span className="tag tag-warn" title="Can be needed to finish the game; banning it can make the seed unbeatable">
                        progress
                      </span>
                    )}
                  </td>
                  <td>
                    <input id={id} type="checkbox" checked={set.has(e.id)} disabled={disabled} onChange={(ev) => onBan(e.id, ev.target.checked)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 && <p className="muted small">Nothing matches “{query}”.</p>}
      </div>
    </details>
  );
}
