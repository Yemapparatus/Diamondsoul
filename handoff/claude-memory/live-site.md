---
name: live-site
description: The public DiamondSoul Randomizer is live at https://diamondsoul.pages.dev (Cloudflare Pages Direct Upload, owned by the site owner)
metadata:
  type: reference
---

The public site is https://diamondsoul.pages.dev/ (live since 2026-10-24). The site owner owns the Cloudflare Pages
project "diamondsoul" (Direct Upload, no Git). The address is permanent: share links and spoilers carry it.

The owner does every upload: rebuild with `npm run build:public`, scan with `node tools/release/scan-dist.mjs <root>`,
then Workers & Pages > the project > "Create a new deployment" > Production, and drag the whole `dist-public` folder
there (each upload is a full deployment).

To verify a deploy without a ROM: open the live site in the browser pane, fetch every file with `cache: 'no-store'`
and compare its sha256 with the build, then post `{type:'probe', id:1}` to the Fuse worker
(`assets/fuse.worker-*.js`, module worker): its reply carries bundleSha256 and the version.

Related: [[no-heavy-background-test-runs]]
