// Root component: state, layout and the wiring between the cards. docs/UI.md has the component map.

import { useEffect, useMemo, useReducer, useRef } from 'react';
import { analyzeCompatibility, encodeShareQuery, matchCombinedPreset, paletteMod } from '../core';
import { clearAddressQuery, currentSearch, readStoredMute, writeStoredMute } from './browser';
import { CreditsStrip } from './components/CreditsStrip';
import { SITE_NAME } from './credits';
import { DiamondCard } from './components/DiamondCard';
import { FuseCard } from './components/FuseCard';
import { Footer } from './components/Footer';
import { GenerateCard } from './components/GenerateCard';
import { Notice } from './components/Help';
import { OrderCard } from './components/OrderCard';
import { PaletteCard } from './components/PaletteCard';
import { QolCard } from './components/QolCard';
import { RomCard } from './components/RomCard';
import { SetupCard } from './components/SetupCard';
import { ShareCard } from './components/ShareCard';
import { rollSeed } from './helpers';
import { countRemovedMembers, effectiveRemovals } from './relinkMembers';
import { appReducer, initialState, toCombined } from './state';
import { usePaletteBundle } from './usePaletteBundle';
import { useRom } from './useRom';
import './app.css';

const isPublicBuild = typeof __PUBLIC_BUILD__ !== 'undefined' && __PUBLIC_BUILD__;

/** The page header: the site's name, and the private-build badge outside public builds (a prop, so tests see both). */
export function SiteHeader({ publicBuild = isPublicBuild }: { publicBuild?: boolean }) {
  return (
    <header className="site-header">
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
          <circle cx="16" cy="16" r="15" className="brand-ring" />
          <path d="M20.5 6.5a10 10 0 1 0 0 19 8 8 0 1 1 0-19Z" className="brand-moon" />
          <circle cx="21.5" cy="12" r="2.2" className="brand-soul" />
        </svg>
        <div>
          <h1>{SITE_NAME}</h1>
          <p className="tagline">An Aria of Sorrow randomizer: Fuse’s randomizer, the CopperSoul QoL patch and the DiamondSoul ruleset in one step</p>
        </div>
      </div>
      {!publicBuild && (
        <span className="badge badge-private" title="Not a public release">
          Private build
        </span>
      )}
    </header>
  );
}

export interface AppProps {
  /** location.search to start from (default: the page's own). */
  initialSearch?: string;
  /** Remembered Mute BGM choice (default: read from localStorage). */
  storedMute?: boolean;
  /** The seed the page opens at unless its link has `seed=` (default: a new random one, rolled like Roll). */
  seed?: number;
}

export function App({ initialSearch, storedMute, seed }: AppProps) {
  const [state, dispatch] = useReducer(appReducer, undefined, () =>
    initialState(initialSearch ?? currentSearch(), storedMute ?? readStoredMute(), seed ?? rollSeed()),
  );
  const rom = useRom();
  const combined = useMemo(() => toCombined(state), [state]);
  const compat = useMemo(() => analyzeCompatibility(combined), [combined]);
  const matched = useMemo(() => matchCombinedPreset(combined, state.presetId), [combined, state.presetId]);
  const settingsKey = useMemo(() => {
    const files = [...state.ipsBefore, ...state.ipsAfter].map((f) => `${f.name}:${f.bytes.length}`);
    const relink = state.relinkObjects.map((f) => `${f.name}:${f.bytes.length}:-${effectiveRemovals(f).join('.')}`);
    return `${encodeShareQuery(combined)}|${state.patchFormat}|${[...files, ...relink].join(',')}`;
  }, [combined, state.ipsBefore, state.ipsAfter, state.relinkObjects, state.patchFormat]);
  const removedMembers = useMemo(() => (state.patchFormat === 'relink' ? countRemovedMembers(state.relinkObjects) : 0), [state.patchFormat, state.relinkObjects]);
  const blocking = compat.find((w) => w.severity === 'error');
  const locked = state.lock !== null;
  const mod = paletteMod(state.palette);
  const { bundle: paletteBundle, retry: retryPaletteBundle } = usePaletteBundle(mod);
  // Only a mod the author published as a file takes the user's own copy (PaletteMod.originalFileName).
  const paletteFile = mod?.originalFileName ? state.paletteFile : null;
  // The palette mod is on and this build has no patch file (and the user has not chosen their copy): Generate waits.
  const paletteFileNeeded = mod && paletteBundle.state === 'missing' && !paletteFile ? mod : null;

  // Remember Mute BGM whenever it changes after page load (the value an opened link brings in is not stored).
  const lastMute = useRef(state.qol.muteBGM);
  useEffect(() => {
    if (lastMute.current === state.qol.muteBGM) return;
    lastMute.current = state.qol.muteBGM;
    writeStoredMute(state.qol.muteBGM);
  }, [state.qol.muteBGM]);

  return (
    <div className="app">
      <a className="skip-link" href="#generate">
        Skip to Generate
      </a>
      <SiteHeader />
      <CreditsStrip />

      {(state.lock || state.linkNotices.length > 0) && (
        <div className="banner-area">
          {state.lock && (
            <div className="lock-banner" role="region" aria-label="Settings locked by link">
              <div>
                <p>
                  <strong>Settings locked by link.</strong> The seed and every option come from the link this page was opened with, so everyone using it
                  gets the same ROM. You can still load a ROM, add patch files
                  {paletteFileNeeded?.originalFileName ? `, choose the ${paletteFileNeeded.name} .bps file (this build does not include it)` : ''} and generate.
                </p>
                {/* The Fuse version mismatch itself is one of the link notices below (core parse warning). */}
                {state.lock.versionMismatch && (
                  <p className="small">This link comes from another Fuse version (see below); ask for a new link if the ROMs must match.</p>
                )}
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  dispatch({ type: 'unlock' });
                  clearAddressQuery();
                }}
              >
                Unlock to edit
              </button>
            </div>
          )}
          {state.linkNotices.length > 0 && (
            <div className="link-notices">
              {state.linkNotices.map((n, i) => (
                <Notice key={i} tone={n.tone} onDismiss={i === 0 ? () => dispatch({ type: 'dismissLinkNotices' }) : undefined}>
                  {n.text}
                </Notice>
              ))}
            </div>
          )}
        </div>
      )}

      <main className="layout">
        <div className="col-main">
          <RomCard ctl={rom} />
          <SetupCard seed={state.fuse.seed} settings={combined} presetId={state.presetId} matched={matched} locked={locked} dispatch={dispatch} />
          <FuseCard state={state} dispatch={dispatch} />
          <QolCard state={state} dispatch={dispatch} />
          <DiamondCard diamond={state.diamond} locked={locked} dispatch={dispatch} />
          <PaletteCard
            palette={state.palette}
            paletteFile={state.paletteFile}
            bundle={paletteBundle}
            onRetry={retryPaletteBundle}
            locked={locked}
            dispatch={dispatch}
          />
        </div>
        <aside className="col-side" aria-label="Order, generate and share">
          <OrderCard order={state.order} qolEnabled={state.qolEnabled} locked={locked} warnings={compat} dispatch={dispatch} />
          <div id="generate">
            <GenerateCard
              rom={rom}
              settings={combined}
              settingsKey={settingsKey}
              presetId={state.presetId}
              paletteFile={paletteFile}
              paletteFileNeeded={paletteFileNeeded !== null}
              blockedReason={blocking ? `Blocked combination: ${blocking.suggestion}` : null}
              locked={locked}
              dispatch={dispatch}
            />
          </div>
          <ShareCard settings={combined} removedMembers={removedMembers} locked={locked} dispatch={dispatch} />
        </aside>
      </main>
      <Footer />
    </div>
  );
}
