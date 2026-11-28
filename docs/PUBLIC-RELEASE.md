# Public release

The public site is **DiamondSoul Randomizer**: `npm run build:public` builds it into `dist-public/`, a static folder
for any web server. Its default preset is **DiamondSoul** (`DEFAULT_PRESET_ID`, `src/core/presets.ts`).

## Permissions

Every third-party component in `vendor/PERMISSIONS.json` has `permissionGranted: true`, recorded on 2026-10-23 as
confirmed by the site owner. Each `permissionRecord.evidence` can take a link or a quote of the permission; add them
when you have them. One exception: Masked Dedede's permission for their version of Symphony of the Colors (component
`palette-symphony-of-the-colors-alt`) is **not confirmed yet**. That version ships under JonataGuitar's permission for
v1.0, which it is based on, by the site owner's decision of 2026-11-08 (its `permissionRecord` says so, with
`notConfirmed`). Its `permissionGranted` stays `true` on purpose: `false` would stub both palettes of
`@vendor/palettes` in the public build, the default one included.

| Creator | Components | What the site ships |
|---|---|---|
| **fusecv** | fuse-engine, fuse-relink-data, diamond-fusecv-kaizo-graham | the randomizer bundle, unmodified; the relinker's BL / pointer site lists extracted from it; the Kaizo Graham patch `graham_kaizo20250930.tar`, unmodified (its relink objects, C sources and build script as published) |
| **dacoyaqi** | qol-templates, qol-shanoa-assets | the QoL patcher's code templates, tables and graphics; the Shanoa graphics only as the bytes the patcher changes (see "Konami's bytes") |
| **JonataGuitar** | palette-symphony-of-the-colors | the palette mod Symphony of the Colors v1.0, the unmodified BPS patch |
| **Masked Dedede**, based on v1.0 by **JonataGuitar** | palette-symphony-of-the-colors-alt | the palette mod Symphony of the Colors (Masked Dedede’s version), the default palette: its colors as an IPS and the changed pixels of 50 sprite sheets (no Konami bytes). Shipped under JonataGuitar's permission for v1.0; Masked Dedede's permission not confirmed yet |
| **Xanthus** | diamond-xanthus-room-effects | the windy / bouncy boss arenas, our port of the room modifiers of Aria of Sorrow Reprise. (The same component also covers Xanthus's Ghidra labels `docs/re/diamond/aos-symbols.json` and the prototype port; they matter only if the source is published.) |

Permission is not endorsement. The page's "About this site" says the site is made possible via their work and is
not made, endorsed or supported by them or by the other people credited, and asks players not to contact them about
problems; its disclaimer (the site owner's wording) names the contact for problems: Yemapparatus on Discord. The page
does not state the permissions themselves.

## Credits on the site

* A **"Made possible by"** strip right under the header names fusecv, dacoyaqi, JonataGuitar, Masked Dedede, Xanthus
  and abyssonym with their work (links to fusecv's and dacoyaqi's sites) and links to the full credits. The footer's
  "made possible via the work of" names everyone whose work ships (`SiteCredit.shipped`; it says nothing about
  permission).
* The **footer** has the full credits (what each made and what the site uses of it, and LagoLunatic's DSVEdit), the
  "About this site" text and the disclaimer.
* Both come from one list, `src/app/credits.ts` (`SITE_CREDITS`, `SITE_DISCLAIMER`). The cards repeat the credits
  where the work is used (the Fuse and QoL cards link the originals, the DiamondSoul card names fusecv and Xanthus,
  each mod row has its credit line, the Palette card credits JonataGuitar and Masked Dedede: "palette mod by Masked
  Dedede, based on v1.0 by JonataGuitar" for Masked Dedede's version).
* By the site owner's decision (2026-10-23) the site does not credit Jupiter or the speed-roll proposers: not on
  the page, in `CREDITS.txt`, in the spoiler or in the ROM's credit text.
* `CREDITS.txt` (from `public/`) ships next to `index.html` with the same credits and the third-party notices.
* The spoiler log has its Credits section, and the ROM itself carries the DiamondSoul credit text (third-party credits
  first).

## What the build contains

| File | What it is |
|---|---|
| `index.html`, `assets/index-*.js`, `assets/*.css` | the page |
| `assets/aosrando-opt-bundle-*.js` | fusecv's bundle, byte for byte (its sha256 is checked when it loads) |
| `assets/fuse.worker-*.js`, `assets/qol.worker-*.js` | the module workers; the QoL worker holds dacoyaqi's templates, tables and the Shanoa diff |
| `assets/symphony-of-the-colors-v1.0-*.bps` | JonataGuitar's patch, byte for byte |
| `assets/symphony-of-the-colors-alt-*.ips`, `assets/symphony-of-the-colors-alt.sheets-*.json` | Masked Dedede's version of Symphony of the Colors (based on JonataGuitar's v1.0): the IPS of its colors and its sprite sheet edits, as vendored (`scan-dist.mjs` checks both SHA-256s against `vendor/PERMISSIONS.json`) |
| `assets/graham_kaizo20250930-*.tar` | fusecv's Kaizo Graham patch, byte for byte |
| `CREDITS.txt`, `favicon.svg`, `.nojekyll` | credits and notices, the icon, a marker GitHub Pages needs |

No source maps (`sourcemap: !isPublic` in `vite.config.ts`), no ROM, no dev-only code paths: `/__dev/rom`, `?devrom`,
the test presets and test-only options exist only in the dev server. The **boss gym** is the one exception, by the
site owner's choice (2026-10-23): a small "Boss gym" switch at the bottom of the DiamondSoul card, for practising the
boss challenges; a ROM with it is a practice build named `-DSTEST`, never for races. The DiamondSoul card shows each
mod's test status but not the internal test log, the gym route or the doc pointers (dev builds only).

Presets added for the release: **DVD Coppersoul** (CopperSoul 2026 plus Spiral DVD Chaos alone).

### Konami's bytes

The QoL patcher writes 87 Shanoa graphics blobs. About 90 % of their bytes are the game ROM's own at the same address.
The site ships only the bytes the patcher changes (`vendor/qol/shanoa-s2-diff.json`, made by
`tools/extract-qol-shanoa-diff.mjs`, 38,685 of 387,776 bytes) and rebuilds each blob from the player's clean ROM,
checking its CRC32 (`QolVendor.shanoaBlobs`); the output is byte-identical to the patcher's (tests/qol.test.ts). A ROM
that differs there gets a clear refusal for Play as Shanoa instead of other bytes. The full blobs
(`vendor/qol/shanoa-s2.json`) are never bundled and never published (`privatePaths`, `neverPublish`). The QoL code
templates hold 3,909 literal bytes, of which one 32-byte run repeats a few instructions of the game's own code (a
patch re-states the code it replaces).

## Release checks

Run before uploading a build (docs/TESTING.md: before a public build, `check:full -- --exhaustive` and
`check:reference`):

1. `npm run typecheck` (`build:public` does not typecheck).
2. `npm run check:full`, then `npm run check:full -- --exhaustive` and `npm run check:reference`.
3. `npm run check:matrix -- --matrices ruleset --tier quick` (the DiamondSoul ruleset in the headless emulator).
4. `npm run build:public`.
5. Scan `dist-public/` with `node tools/release/scan-dist.mjs <project root>` (reads the clean ROM from `AOS_ROM` or
   `.dev-rom-path`; prints names and counts only): the three third-party files match the sha256 values in
   `vendor/PERMISSIONS.json`; no `.map`, `.gba` or `.sav` file; no `__dev/rom`, local path or stub content; no window
   of the ROM's Shanoa graphics, raw or base64.
6. Open the built page (`vite preview --outDir dist-public`, the `public-preview` entry of `.claude/launch.json`):
   the DiamondSoul preset and the Symphony palette are selected, the credits strip shows, no "Private build", no
   console errors; then generate one ROM with a clean ROM through the file picker.

## Hosting

* **Any static host, any path.** All asset and worker URLs are relative (`base: './'`) and the page keeps its state
  in the query string, so no rewrite rules or 404 fallback are needed.
* **Serve the files unchanged.** Turn off the host's JS minification or rewriting: the Fuse bundle is checked against
  its sha256 when it loads, and a changed file makes every Generate fail.
* **A Content-Security-Policy**, if the host sets one, must allow `'unsafe-eval'` for the Fuse worker (the adapter
  compiles the bundle with `new Function`) and `worker-src 'self'`.
* **Use an origin of its own.** The ROM a player chooses to remember is kept in the origin's IndexedDB, which every
  page on the same origin can read. A GitHub Pages project site shares `<user>.github.io` with every other project
  page of that account; prefer a custom domain or subdomain, or a user/organization page used only for this site.
* **Pick the final address before sharing.** Share links and every spoiler log contain the page's address; moving the
  site later leaves the old links pointing at the old place.
* **The contact for problems** is in the footer's disclaimer (`SITE_DISCLAIMER` in `src/app/credits.ts`): change it
  there and rebuild.

### Cloudflare Pages (recommended; checked against Cloudflare's docs on 2026-10-24)

Free, no bandwidth meter, its own origin (`https://<name>.pages.dev`), no CSP and no injected scripts by default, and
a drag-and-drop upload of the built folder. (Netlify's free plan is credit-based, and a used-up allowance takes every
project offline until the next month; new Netlify projects also inject a badge script and rewrite HTML links ("Pretty
URLs") until both are switched off.)

1. Sign up at https://dash.cloudflare.com/sign-up (free plan, no card, no domain needed) and confirm the email.
2. **Workers & Pages** > **Create application**. The screen opens on Workers: choose the Pages entry ("Looking to deploy
   Pages? Get started", or "Drag and drop your files" > **Get started**), not Git, a template or "Hello World".
3. Project name: it becomes `https://<name>.pages.dev` and **cannot be changed later** (share links and spoilers carry
   it). Lowercase letters, digits and hyphens.
4. Drag the whole `dist-public` folder onto the upload box (or a zip whose top level holds `index.html`), wait until
   every file shows as uploaded, then **Deploy site**.
5. Leave **Web Analytics** off (project > Metrics): when on, it injects a script into the HTML.
6. Share only the root address. The per-deployment `https://<hash>.<name>.pages.dev` and preview addresses are other
   origins (a remembered ROM is not there), and a deep path like `/foo/bar` breaks the page's relative URLs.

**Updates:** rebuild (`npm run build:public`), then project > **Create a new deployment** > Production, drag the whole new
`dist-public` (every upload is a complete deployment, not a patch) > **Save and Deploy**. Earlier deployments stay listed
for a rollback. With a custom domain later, turn off that zone's Rocket Loader, Email Address Obfuscation and
Automatic HTTPS Rewrites (they rewrite pages).

## Share links after the release

The release raised the DiamondSoul link version to `dv=7` (src/core/version.ts): links from the private play-tests
decode to the same settings and warn that the ROM may differ. From now on every change of a layer we own that gives a
different ROM for the same link bumps `dv`, experimental mods included (docs/SHARE-LINKS.md).

## How a public build picks its files

`PUBLIC_BUILD=1` (what `npm run build:public` sets) resolves the vendor imports per component
(`vendorAliases` in `vite.config.ts`):

| Import prefix | Components (`buildAlias`) | With permission | Without |
|---|---|---|---|
| `@vendor/fuse` | fuse-engine | `vendor/fuse/aosrando-opt-bundle.js` | stub: the Fuse adapter reports `NOT_INCLUDED` |
| `@vendor/fuse/relink-data` | fuse-relink-data | `vendor/fuse/relink-data/` | stub: relinking fails with "not included in this build" |
| `@vendor/qol` | qol-templates **and** qol-shanoa-assets | `vendor/qol/` (the Shanoa graphics from `shanoa-s2-diff.json`) | stub: `createQolEngine()` throws `QOL_STUB_MESSAGE` |
| `@vendor/diamond` | diamond-xanthus-room-effects | `vendor/diamond/` | stub: the DiamondSoul engine refuses the windy / bouncy mod (`NOT_INCLUDED`), the boss challenges keep their swarms but lose their arena part (a warning), and the card greys those switches out |
| `@vendor/diamond/kaizoGraham` | diamond-fusecv-kaizo-graham | `vendor/diamond/kaizoGraham/` | stub folder without a patch file: Kaizo Graham asks for the player's copy |
| `@vendor/palettes` | palette-symphony-of-the-colors **and** palette-symphony-of-the-colors-alt | `vendor/palettes/` | stubs for both palettes (not patch files) if either component lacks a permission: the palette provider reports `NOT_INCLUDED`; for JonataGuitar's v1.0 the Palette section asks for the user's own `.bps` file, checked against the same CRC32s; Masked Dedede's version (the default palette) is reported as not included in this build, with no file to choose (none was published) |

Any other path under `@vendor` resolves to `vendor-stub/` in a public build. `npm run build:public` insists on every
permission, so the public page never ships with a part missing by accident. A deliberate partial build is
`PUBLIC_BUILD=1 npx vite build` (no guard): it includes exactly the components with a recorded permission.

If a permission is ever withdrawn, set that component's `permissionGranted` back to `false` and rebuild with
`PUBLIC_BUILD=1 npx vite build`; the alternatives:
* Fuse: keep the engine out of the build and let users supply the bundle themselves, or finish porting Fuse's stages (the hybrid plan).
* QoL: replace `vendor/qol` templates with our own assembly; drop Shanoa/Doppelganger graphics.
* DiamondSoul room effects: write our own windy / bouncy modifiers (new constants and logic) or ship without them.
* Kaizo Graham: players load their own copy of the patch in the DiamondSoul card.
* Palette mod: nothing to change; users who have JonataGuitar's patch pick it in the Palette section.
* Masked Dedede's version of the palette (if they decline): both palettes share `@vendor/palettes`, so setting its
  component to `false` stubs JonataGuitar's v1.0 too. Remove it from the registry and the vendor folder instead (and
  move the DiamondSoul preset back to `symphony`), or give it an import prefix of its own first.

## Publishing the source too

Publish a copy without the paths in `vendor/PERMISSIONS.json` `privatePaths` that are never published or lack a
permission: the downloaded originals in `research/`, ROMs, oracle outputs and raw QoL dumps in `tools/re/out-*/`,
`vendor/qol/shanoa-s2.json`, and the build outputs `dist/` and `dist-public/`. `node tools/check-public-release.mjs
--repo <copy>` lists anything that must still go. Xanthus's Ghidra labels and the prototype port are covered by the
recorded permission only as far as that permission reaches; confirm it before publishing the source.
