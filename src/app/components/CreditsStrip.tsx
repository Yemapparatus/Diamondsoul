// The credits strip under the header: who made what this site runs, before any setting (docs/UI.md "Credits").
// The footer has the full credits, from the same list (src/app/credits.ts).

import { SITE_CREDITS } from '../credits';

export function CreditsStrip() {
  return (
    <section className="credits-strip" aria-labelledby="made-by-h">
      <h2 id="made-by-h" className="credits-strip-h">
        Made possible by
      </h2>
      <ul className="credits-strip-list">
        {SITE_CREDITS.map((c) => (
          <li key={c.who}>
            <strong>{c.who}</strong>{' '}
            <span className="credits-strip-work">
              {c.url ? (
                <a href={c.url} target="_blank" rel="noreferrer">
                  {c.title}
                </a>
              ) : (
                c.title
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="credits-strip-note">
        <a href="#credits-h">Full credits</a>
      </p>
    </section>
  );
}
