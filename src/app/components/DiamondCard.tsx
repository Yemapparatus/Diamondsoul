// DiamondSoul (experimental): rendered from the mod registry (src/core/diamond/registry.ts). Every mod has its own
// switch, its parameters, a test-status badge, its credit and the boss-gym route to try it; every control carries
// data-ds="<mod>.<param>" (or "master", "preset", "restamp") for tests. docs/DIAMONDSOUL.md.
//
// No <fieldset> of this card is ever disabled: each control is disabled on its own, so the "?" help buttons stay
// usable on a page locked by a share link (a disabled fieldset disables every button inside it).

import { useEffect, useRef, useState, useSyncExternalStore, type Dispatch } from 'react';
import type { DiamondSettings, DsBoss, DsModId, DsParamValue } from '../../engines/types';
import {
  addRelinkPatchFile,
  checkRelinkPatchFile,
  knownRelinkPatch,
  loadBundledRelinkPatches,
  relinkPatchFile,
  relinkPatchesVersion,
  removeUserRelinkPatchFile,
  subscribeRelinkPatches,
} from '../../engines/diamond/relinkAdapter/patches';
import {
  DIAMOND_PRESETS,
  DS_GROUPS,
  DS_MODS,
  DS_TEST_STATUS_LABEL,
  dsBoss,
  dsGymRoute,
  dsModStatus,
  formatIntParam,
  matchDiamondPreset,
  normalizeDiamondSettings,
  normalizeParam,
  type DsIntParam,
  type DsModDef,
  type DsParamDef,
  type DsTestStatus,
} from '../../core';
import { diamondVendorState } from '../../engines/diamond/availability';
import layoutJson from '../../engines/diamond/layout.json';
import { DIAMOND_TEST_UI, type Action } from '../state';
import { HelpTip, Notice } from './Help';

const STAGE_LOADOUT: Record<string, string> = { early: 'early loadout', mid: 'mid loadout', late: 'late loadout' };

/** The code modules derived from third-party work, with their author (layout.json "vendor"). */
const VENDOR_MODULES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries((layoutJson as unknown as { modules: Record<string, { vendor?: string }> }).modules)
    .filter(([, m]) => m.vendor !== undefined)
    .map(([id, m]) => [id, m.vendor!]),
);

/** The mods the card offers: every mod that is not retired; test-only ones only in dev builds (the gym, for practice, always). */
export function offeredDiamondMods(testUi: boolean = DIAMOND_TEST_UI): DsModDef[] {
  return DS_MODS.filter((d) => !d.retired && (testUi || !d.testOnly || d.practice));
}

/**
 * The intro's test-status sentence, counted from the badges of the offered mods (src/core/diamond/test-status.json),
 * so it never claims more than they say: "human-tested" for all of them only while every one is.
 */
export function testStatusSentence(defs: readonly DsModDef[] = offeredDiamondMods()): string {
  const n: Record<DsTestStatus, number> = { 'human-tested': 0, 'emulator-smoke': 0, untested: 0 };
  for (const d of defs) n[dsModStatus(d.id).status]++;
  if (defs.length > 0 && n['human-tested'] === defs.length) return 'Every mod is new and human-tested; the badge next to each switch shows its test status.';
  const parts = (['human-tested', 'emulator-smoke', 'untested'] as const).filter((st) => n[st] > 0).map((st) => `${n[st]} ${DS_TEST_STATUS_LABEL[st]}`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? 'none tested yet');
  return `Every mod is new: ${list}; the badge next to each switch shows its test status.`;
}

export function gymRoute(def: DsModDef): string {
  if (def.gymTargets.length > 4) return 'Boss gym: any boss (L+R, Left/Right to pick, Down to go).';
  const names = dsGymRoute(def).map((t) => `${t.name} (${STAGE_LOADOUT[t.stage]})`);
  return `Boss gym: ${names.join(', ')}. In a test build hold L+R, pick with Left/Right, press Down.`;
}

/** Which of a mod's code modules this build leaves out (third-party code without a recorded permission). */
function stubbedModules(def: DsModDef): string[] {
  return def.modules.filter((m) => VENDOR_MODULES[m] !== undefined && diamondVendorState(VENDOR_MODULES[m]!) === 'stub');
}

function StatusBadges({ id }: { id: DsModId }) {
  const st = dsModStatus(id);
  return (
    <span className="ds-badges">
      {!st.implemented && (
        <span className="ds-status ds-status-pending" data-ds-status="not-implemented" title="Switching it on changes nothing until the mod lands.">
          not implemented yet
        </span>
      )}
      <span className={`ds-status ds-status-${st.status}`} data-ds-status={st.status} title={st.note || undefined}>
        {DS_TEST_STATUS_LABEL[st.status]}
      </span>
    </span>
  );
}

/**
 * A number parameter. The text is a draft while the field has the focus and is committed (rounded, clamped and put
 * on the step by the settings normalization) when the field loses the focus or on Enter, so typing "750" key by key
 * never turns into "100" -> "1000" -> "3000" (StatsEditor's StatInput works the same way).
 */
function IntInput({ id, dataDs, p, value, disabled, onCommit }: { id: string; dataDs: string; p: DsIntParam; value: number; disabled: boolean; onCommit: (v: number) => void }) {
  const scale = p.scale ?? 1;
  const fmt = (v: number) => (scale === 1 ? String(v) : (v / scale).toFixed(p.decimals ?? 2));
  const [text, setText] = useState(() => fmt(value));
  const [focused, setFocused] = useState(false);
  // the settings value the text was last taken from: a new value from outside (preset, reset, link) replaces the
  // text, but never while the field is being edited (the ref, not the state, so a fast first key cannot race it)
  const editing = useRef(false);
  const [shown, setShown] = useState(value);
  if (shown !== value && !editing.current) {
    setShown(value);
    setText(fmt(value));
  }
  const parsed = text.trim() === '' ? NaN : Number(text);
  const target = Number.isFinite(parsed) ? (normalizeParam(p, Math.round(parsed * scale)) as number) : value;
  const commit = () => {
    if (target !== value) onCommit(target);
    setShown(target);
    setText(fmt(target));
  };
  const pending = focused && Number.isFinite(parsed) && Math.round(parsed * scale) !== target;
  return (
    <>
      <input
        id={id}
        type="number"
        data-ds={dataDs}
        value={text}
        min={p.min / scale}
        max={p.max / scale}
        step={(p.step ?? 1) / scale}
        disabled={disabled}
        onFocus={() => {
          editing.current = true;
          setFocused(true);
        }}
        onBlur={() => {
          editing.current = false;
          setFocused(false);
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onChange={(e) => setText(e.target.value)}
      />
      {pending && (
        <span className="muted small" data-ds-pending={dataDs}>
          → {fmt(target)}
        </span>
      )}
    </>
  );
}

function ParamControl({
  def,
  p,
  value,
  disabled,
  unavailable,
  dispatch,
}: {
  def: DsModDef;
  p: DsParamDef;
  value: DsParamValue;
  disabled: boolean;
  /** Why this build cannot apply this parameter (a third-party module that is not included), or null. */
  unavailable: string | null;
  dispatch: Dispatch<Action>;
}) {
  const id = `ds-${def.id}-${p.id}`;
  const dataDs = `${def.id}.${p.id}`;
  const off = disabled || p.locked !== undefined || unavailable !== null;
  const set = (v: DsParamValue) => dispatch({ type: 'setDiamondParam', id: def.id, param: p.id, value: v });
  const help = p.help || p.locked || unavailable ? (
    <HelpTip id={`${id}-help`} label={p.label}>
      {unavailable ?? p.locked ?? p.help}
    </HelpTip>
  ) : null;
  const testTag = p.testOnly ? <span className="tag tag-dev">test</span> : null;

  switch (p.kind) {
    case 'bool':
      return (
        <div className="ds-param ds-param-bool">
          <label className="check" htmlFor={id}>
            <input id={id} type="checkbox" data-ds={dataDs} checked={value === true && unavailable === null} disabled={off} onChange={(e) => set(e.target.checked)} />
            <span>{p.label}</span>
          </label>
          {testTag}
          {help}
        </div>
      );
    case 'int':
      return (
        <div className="ds-param">
          <label htmlFor={id}>{p.label}</label>
          <span className="ds-int">
            <IntInput id={id} dataDs={dataDs} p={p} value={value as number} disabled={off} onCommit={set} />
            {p.unit && <span className="muted small">{p.unit}</span>}
          </span>
          {testTag}
          {help}
          <span className="sr-only">
            {formatIntParam(p, value as number)} (from {formatIntParam(p, p.min)} to {formatIntParam(p, p.max)})
          </span>
        </div>
      );
    case 'choice': {
      // a part this build leaves out shows "Off (not included)", whatever the stored value (it is not applied)
      if (unavailable !== null) {
        return (
          <div className="ds-param">
            <label htmlFor={id}>{p.label}</label>
            <select id={id} data-ds={dataDs} value="" disabled>
              <option value="">Off (not included in this build)</option>
            </select>
            {testTag}
            {help}
          </div>
        );
      }
      // a retired choice (the speed tag's arrow glyphs) is never offered, dev builds included
      const choices = p.choices.filter((c) => !c.retired && (DIAMOND_TEST_UI || !c.testOnly || c.value === value));
      return (
        <div className="ds-param">
          <label htmlFor={id}>{p.label}</label>
          <select id={id} data-ds={dataDs} value={value as string} disabled={off} onChange={(e) => set(e.target.value)}>
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          {testTag}
          {help}
        </div>
      );
    }
    case 'multi': {
      const cur = value as string[];
      return (
        <fieldset className="ds-param ds-multi">
          <legend>
            {p.label}
            {help}
          </legend>
          {p.choices
            .filter((c) => DIAMOND_TEST_UI || !c.testOnly)
            .map((c) => (
              <label key={c.value} className="check" htmlFor={`${id}-${c.value}`}>
                <input
                  id={`${id}-${c.value}`}
                  type="checkbox"
                  data-ds={`${dataDs}.${c.value}`}
                  checked={cur.includes(c.value)}
                  disabled={off}
                  onChange={(e) => set(e.target.checked ? [...cur, c.value] : cur.filter((x) => x !== c.value))}
                />
                <span>{c.label}</span>
              </label>
            ))}
        </fieldset>
      );
    }
    case 'bossMap': {
      const cur = value as Partial<Record<DsBoss, string>>;
      return (
        <fieldset className="ds-param ds-bossmap">
          <legend>
            {p.label}
            {help}
          </legend>
          <div className="ds-bossmap-grid">
            {p.bosses.map((b) => {
              const bid = `${id}-${b}`;
              const choices = p.choices.filter((c) => DIAMOND_TEST_UI || !c.testOnly || c.value === cur[b]);
              return (
                <div key={b} className="ds-bossmap-row" data-ds-boss={b}>
                  <label htmlFor={bid}>{dsBoss(b)!.name}</label>
                  <select
                    id={bid}
                    data-ds={`${dataDs}.${b}`}
                    value={cur[b] ?? choices[0]!.value}
                    disabled={off}
                    onChange={(e) => dispatch({ type: 'setDiamondBossParam', id: def.id, param: p.id, boss: b, value: e.target.value })}
                  >
                    {choices.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </fieldset>
      );
    }
  }
}

/**
 * The relink patch file a mod links (Kaizo Graham: fusecv's graham_kaizo .tar): where it comes from, or why the mod
 * cannot run yet, and a picker for the player's own copy (checked against the published file's SHA-256). Loading a
 * file changes no setting, so the picker also works on a page locked by a share link.
 */
function RelinkPatchPanel({ def, variant }: { def: DsModDef; variant: string }) {
  useSyncExternalStore(subscribeRelinkPatches, relinkPatchesVersion, relinkPatchesVersion);
  const [bundle, setBundle] = useState<{ state: 'loading' } | { state: 'done'; failed: string[] }>({ state: 'loading' });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadBundledRelinkPatches().then(
      (r) => live && setBundle({ state: 'done', failed: r.failed }),
      (e: unknown) => live && setBundle({ state: 'done', failed: [e instanceof Error ? e.message : String(e)] }),
    );
    return () => {
      live = false;
    };
  }, []);
  const fileId = def.relinkPatch!.files[variant];
  const known = fileId ? knownRelinkPatch(fileId) : undefined;
  if (!known) return null;
  const stored = relinkPatchFile(known.id);
  const pick = async (f: File) => {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const c = checkRelinkPatchFile(f.name, bytes, known.id);
    if (!c.ok) {
      setError(c.error);
      return;
    }
    addRelinkPatchFile({ name: f.name, bytes }, 'user');
    setError(null);
  };
  return (
    <div className="ds-relink-file" data-ds-relink={def.id}>
      {stored ? (
        <p className="small" data-ds-relink-state="ready">
          Using {known.author}’s <span className="mono">{known.fileName}</span> ({stored.source === 'bundled' ? 'included in this build' : `your file ${stored.name}`}; its SHA-256 is the
          published file’s).{' '}
          {stored.source === 'user' && (
            <button type="button" className="btn btn-small btn-quiet" data-ds={`${def.id}.relinkFile.remove`} onClick={() => removeUserRelinkPatchFile(known.id)}>
              Remove
            </button>
          )}
        </p>
      ) : bundle.state === 'loading' ? (
        <p className="small muted" data-ds-relink-state="loading">
          Looking for {known.fileName} in this build…
        </p>
      ) : (
        <Notice tone="warning">
          <p data-ds-relink-state="missing">
            Needs {known.author}’s <span className="mono">{known.fileName}</span>, which this build does not include: load your copy here. Until then
            generating with {def.title} on stops with this message.
            {bundle.failed.length > 0 && ` (${bundle.failed.join('; ')})`}
          </p>
        </Notice>
      )}
      {!stored && (
        <label className="file-pick">
          <input
            type="file"
            className="sr-only"
            data-ds={`${def.id}.relinkFile`}
            accept=".tar,application/x-tar,application/octet-stream"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void pick(f);
              e.target.value = '';
            }}
          />
          <span className="btn btn-small btn-secondary" aria-hidden="true">
            Load {known.fileName}…
          </span>
          <span className="sr-only">Load {known.author}’s {known.fileName}</span>
        </label>
      )}
      {error && (
        <p className="field-note field-note-warn" role="alert" data-ds-relink-error={def.id}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Notes a mod row shows while another mod is on (none since the Balore challenge was retired on 2026-10-22). */
const NOTES_WHILE: Partial<Record<DsModId, { when: DsModId; text: string }>> = {};

function ModRow({ def, settings, locked, dispatch }: { def: DsModDef; settings: ReturnType<typeof normalizeDiamondSettings>; locked: boolean; dispatch: Dispatch<Action> }) {
  const m = settings.mods[def.id];
  // a public build without the author's permission: a mod whose every code module is left out is unavailable (the
  // engine would change nothing); a challenge with it as one optional part loses just that part (its parameter shows
  // "Off (not included)")
  const stubbed = stubbedModules(def);
  const notIncluded = stubbed.length > 0 && stubbed.length === def.modules.length;
  // switched off by another mod that is on (Graham always faster while Kaizo Graham is on)
  const excluded = def.excludedBy?.find((x) => settings.mods[x.by].enabled) ?? null;
  const whileNote = NOTES_WHILE[def.id];
  const vendorParam = stubbed.length > 0 && !notIncluded ? (def.optionalModules?.[stubbed[0]!] ?? null) : null;
  const unavailableText = 'Not included in this build: this part is derived from Xanthus’s work and no permission is recorded yet.';
  // a retired parameter (Double Balore's placement and mirror) is never shown: it always keeps its default
  const params = def.params.filter((p) => !p.retired && (DIAMOND_TEST_UI || !p.testOnly));
  const toggleId = `ds-${def.id}-on`;
  const st = dsModStatus(def.id);
  return (
    <div className={'ds-mod' + (m.enabled ? ' is-on' : '') + (def.experimental ? ' is-experimental' : '')} data-ds-mod={def.id}>
      <div className="ds-mod-head">
        <label className="switch" htmlFor={toggleId}>
          <input
            id={toggleId}
            type="checkbox"
            role="switch"
            data-ds={`${def.id}.enabled`}
            checked={m.enabled && !notIncluded && !excluded}
            disabled={locked || notIncluded || excluded !== null}
            onChange={(e) => dispatch({ type: 'setDiamondMod', id: def.id, enabled: e.target.checked })}
          />
          <span className="switch-track" aria-hidden="true" />
          <span>{def.title}</span>
        </label>
        <StatusBadges id={def.id} />
        {def.experimental && <span className="tag tag-warn">experimental</span>}
        {def.testOnly && <span className="tag tag-dev">{def.practice ? 'practice build (-DSTEST)' : 'test build only'}</span>}
      </div>
      <p className="ds-summary small">{def.summary}</p>
      {notIncluded && (
        <p className="field-note field-note-warn" data-ds-not-included={def.id}>
          This build does not include its code (derived from Xanthus’s work; no permission recorded yet), so it cannot be switched on.
        </p>
      )}
      {excluded && (
        <p className="field-note field-note-warn" data-ds-excluded={def.id}>
          {excluded.note}
        </p>
      )}
      {whileNote && m.enabled && settings.mods[whileNote.when].enabled && (
        <p className="field-note small" data-ds-while={`${def.id}.${whileNote.when}`}>
          {whileNote.text}
        </p>
      )}
      {def.relinkPatch && m.enabled && <RelinkPatchPanel def={def} variant={String(m.params[def.relinkPatch.param])} />}
      <details className="ds-more">
        <summary>{DIAMOND_TEST_UI ? 'How it works and where to test it' : 'How it works'}</summary>
        <p className="small">{def.description}</p>
        {def.listText && (
          <p className="small muted">
            DiamondSoul list item {def.listItem}: “{def.listText}”.
          </p>
        )}
        {/* The boss gym, the test steps and the test log are for testers: dev builds only (the gym itself is test-only). */}
        {DIAMOND_TEST_UI && (
          <>
            <p className="small muted" data-ds-gym={def.id}>
              {gymRoute(def)}
            </p>
            <p className="small muted" data-ds-howto={def.id}>
              Step-by-step test and what counts as a pass: docs/DIAMONDSOUL.md, section “{def.listItem !== null ? `${def.listItem}. ` : ''}
              {def.title}”.
            </p>
          </>
        )}
        <p className="small muted" data-ds-status-note={def.id}>
          Test status: {DS_TEST_STATUS_LABEL[st.status]}
          {DIAMOND_TEST_UI && st.note ? `. ${st.note}` : '.'}
        </p>
      </details>
      {def.credits.length > 0 && (
        <p className="ds-credit small" data-ds-credit={def.id}>
          Credit: {def.credits.map((c) => `${c.who} (${c.what})`).join('; ')}
        </p>
      )}
      {m.enabled && !notIncluded && params.length > 0 && (
        <div className="ds-params">
          {params.map((p) => (
            <ParamControl key={p.id} def={def} p={p} value={m.params[p.id]!} disabled={locked} unavailable={p.id === vendorParam ? unavailableText : null} dispatch={dispatch} />
          ))}
          <button
            type="button"
            className="btn btn-small btn-quiet"
            data-ds={`${def.id}.reset`}
            disabled={locked}
            title="Puts this mod's parameters back to their defaults; the mod stays on."
            onClick={() => dispatch({ type: 'resetDiamondMod', id: def.id })}
          >
            Reset {def.title} to its defaults
          </button>
        </div>
      )}
    </div>
  );
}

export function DiamondCard({ diamond, locked, dispatch }: { diamond: DiamondSettings | null; locked: boolean; dispatch: Dispatch<Action> }) {
  const n = normalizeDiamondSettings(diamond);
  const on = n.enabled;
  const presets = DIAMOND_PRESETS.filter((p) => DIAMOND_TEST_UI || !p.devOnly);
  const matched = matchDiamondPreset(diamond);
  const enabledMods = DS_MODS.filter((d) => n.mods[d.id].enabled && !d.retired && (DIAMOND_TEST_UI || !d.testOnly || d.practice));
  const implemented = enabledMods.filter((d) => dsModStatus(d.id).implemented);
  // presets never change the boss gym: name it next to the preset so the select does not look like a plain preset
  // while the output is a -DSTEST practice build
  const gymOn = n.mods.gym.enabled;
  const gymSuffix = gymOn && n.enabled ? ' + boss gym' : '';
  const practice = DS_MODS.filter((d) => d.group === 'practice' && !d.retired);

  return (
    <section className={'card card-diamond' + (on ? '' : ' is-off')} aria-labelledby="diamond-h">
      <div className="card-head">
        <h2 id="diamond-h">
          DiamondSoul <span className="tag tag-warn">experimental</span>
        </h2>
        <label className="switch" htmlFor="ds-master">
          <input id="ds-master" type="checkbox" role="switch" data-ds="master" checked={on} disabled={locked} onChange={(e) => dispatch({ type: 'setDiamondEnabled', enabled: e.target.checked })} />
          <span className="switch-track" aria-hidden="true" />
          <span>Use DiamondSoul</span>
        </label>
      </div>
      <p className="muted small">
        Harder boss fights and other twists from the DiamondSoul list, added after the randomizer and the QoL patch. The DiamondSoul preset,
        the page’s default, switches its ruleset on, and each mod is a separate switch. Kaizo Graham is fusecv’s patch, and the windy and bouncy arenas
        are ported from Xanthus’s Aria of Sorrow Reprise. <span data-ds="status-sentence">{testStatusSentence()}</span>
      </p>

      <div className="field">
        <div className="field-label">
          <label htmlFor="ds-preset">DiamondSoul preset</label>
        </div>
        <select
          id="ds-preset"
          data-ds="preset"
          value={matched?.id ?? ''}
          disabled={locked}
          onChange={(e) => e.target.value && dispatch({ type: 'applyDiamondPreset', id: e.target.value })}
        >
          {!matched && <option value="">Custom DiamondSoul settings{gymSuffix}</option>}
          {presets.map((p) => (
            <option key={p.id} value={p.id} title={p.description}>
              {p.label}
              {p.devOnly ? ' (dev)' : ''}
              {matched?.id === p.id ? gymSuffix : ''}
            </option>
          ))}
        </select>
        {matched && <p className="field-note small">{matched.description}</p>}
        {gymOn && n.enabled && (
          <p className="field-note small field-note-warn" data-ds="preset-gym-note">
            The boss gym stays on whichever preset you pick (presets and the combined presets never change it
            {DIAMOND_TEST_UI
              ? ', except the boss test presets: the Kaizo Graham one sets it to Graham, the Double Balore (stacked) one to Balore, the Death phase 2 sickles one to Death, the Legion one to Legion'
              : ''}
            ), so the ROM is a -DSTEST practice build.{' '}
            <button type="button" className="btn btn-small btn-quiet" data-ds="gym-off" disabled={locked} onClick={() => dispatch({ type: 'setDiamondMod', id: 'gym', enabled: false })}>
              Turn the gym off
            </button>
          </p>
        )}
      </div>

      {!on && <p className="field-note">DiamondSoul is off: the ROM is exactly what the randomizer and the QoL patch make.</p>}
      {on && (
        <>
          <p className="small" data-ds="count">
            {enabledMods.length === 0
              ? 'No mod is switched on yet, so the ROM is unchanged.'
              : `${enabledMods.length} mod${enabledMods.length > 1 ? 's' : ''} on${implemented.length < enabledMods.length ? `, ${enabledMods.length - implemented.length} not implemented yet (they change nothing)` : ''}.`}
          </p>
          {n.mods.gym.enabled && (
            <Notice tone="warning">
              <p>Practice build: the ROM gets the boss gym and the name ends in -DSTEST. Never use it for races.</p>
            </Notice>
          )}
          {DS_GROUPS.filter((g) => (g.id !== 'test' || DIAMOND_TEST_UI) && g.id !== 'practice').map((g) => {
            // a retired mod (Double Balore (second round)) has no row: it is never on
            const mods = DS_MODS.filter((d) => d.group === g.id && !d.retired);
            if (!mods.length) return null;
            return (
              <fieldset key={g.id} className="ds-group" data-ds-group={g.id}>
                <legend>{g.title}</legend>
                {mods.map((d) => (
                  <ModRow key={d.id} def={d} settings={n} locked={locked} dispatch={dispatch} />
                ))}
              </fieldset>
            );
          })}
          <div className="ds-param ds-param-bool ds-restamp">
            <label className="check" htmlFor="ds-restamp">
              <input
                id="ds-restamp"
                type="checkbox"
                data-ds="restamp"
                checked={n.restampMarkers}
                disabled={locked}
                onChange={(e) => dispatch({ type: 'setDiamondRestamp', on: e.target.checked })}
              />
              <span>Naming-screen markers show the DiamondSoul settings</span>
            </label>
            <HelpTip id="ds-restamp-help" label="Naming-screen markers">
              When a DiamondSoul mod changed the ROM, the twelve marker icons on the name-entry screen are recomputed over the finished ROM, so players with
              different DiamondSoul settings see different markers. The palette mod never changes them.
            </HelpTip>
          </div>
          {/* The boss gym, last and small: practice for the boss challenges (a -DSTEST ROM, never for races). */}
          {practice.length > 0 && (
            <fieldset className="ds-group ds-practice" data-ds-group="practice">
              <legend>Practice</legend>
              {practice.map((d) => (
                <ModRow key={d.id} def={d} settings={n} locked={locked} dispatch={dispatch} />
              ))}
            </fieldset>
          )}
        </>
      )}
    </section>
  );
}
