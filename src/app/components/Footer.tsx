// Credits (src/app/credits.ts, also shown in the strip under the header), links to the original tools, the build notice.

import { MADE_POSSIBLE_NAMES, SITE_CREDITS, SITE_DISCLAIMER, SITE_MORE_CREDITS, SITE_NAME } from '../credits';

const isPublicBuild = typeof __PUBLIC_BUILD__ !== 'undefined' && __PUBLIC_BUILD__;

/** `publicBuild`: the build's own flag unless a test passes one. */
export function Footer({ publicBuild = isPublicBuild }: { publicBuild?: boolean }) {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <section aria-labelledby="credits-h">
          <h2 id="credits-h">Credits</h2>
          <ul className="credits">
            {SITE_CREDITS.map((c) => (
              <li key={c.who}>
                <strong>{c.who}</strong>
                {c.aka ? ` (${c.aka})` : ''} made{' '}
                {c.url ? (
                  <a href={c.url} target="_blank" rel="noreferrer">
                    {c.made}
                  </a>
                ) : (
                  c.made
                )}
                . {c.used}
              </li>
            ))}
            {SITE_MORE_CREDITS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="notice-h">
          <h2 id="notice-h">{publicBuild ? 'About this site' : 'Private build'}</h2>
          <p>
            {publicBuild
              ? `${SITE_NAME} is a fan project. It is made possible via the work of ${MADE_POSSIBLE_NAMES}, and it is not made, endorsed or supported by them or by the other people credited here. Please don’t contact the original authors about problems with this site.`
              : 'This is a private build for personal use. It is not made or endorsed by the original authors. Please don’t contact the original authors about problems with this site.'}
          </p>
          <p>{SITE_DISCLAIMER}</p>
          <p className="muted small">
            Castlevania: Aria of Sorrow belongs to Konami. Use your own legally dumped ROM. It never leaves your device: all work happens in this browser,
            and the game’s own graphics that some options need are read from your ROM, not shipped with this site.
          </p>
        </section>
      </div>
    </footer>
  );
}
