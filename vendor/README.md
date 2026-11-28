# vendor/: third-party material (NOT ours)

Nothing in this directory was written by this project. It is kept separate so that a public release includes a
component only when its author's permission is recorded; all are recorded since 2026-10-23, except Masked Dedede's
for their version of Symphony of the Colors, which is not confirmed yet (it ships under JonataGuitar's permission for
v1.0, which it is based on: the site owner's decision of 2026-11-08). See `PERMISSIONS.json` and
`docs/PUBLIC-RELEASE.md`.

| Path | What | Author | Source |
|---|---|---|---|
| `fuse/aosrando-opt-bundle.js` | Unmodified copy of Fuse's randomizer page bundle, the beta build (1,945,925 bytes, sha256 `91937f97...51bf`, page version 20260913; fusecv pointed the site owner to it on 2026-10-24). It replaced page version 20260531 (sha256 `5f0ece88...de7d`), whose copy stays in `research/fuse-20260531/` | fusecv | https://aosrando.surge.sh/beta/ |
| `fuse/relink-data/{relink-data.json, manifest.json}` | Fuse's BL-site and pointer-site lists for the relinker (webpack modules 24/25 of the bundle; 23/24 in page version 20260531, with the same lists), extracted by `tools/extract-fuse-relink-data.mjs` (`--check` verifies them) | fusecv | https://aosrando.surge.sh/beta/ |
| `qol/{templates.json, data.json, shanoa-s2.json, manifest.json}` | Code/data templates, tables and graphics extracted from the CopperSoul QoL patcher bundle (sha256 `2a3abb45...3b7d`) by `tools/extract-qol-vendor.mjs` (`--check` verifies them). `shanoa-s2.json` (the Shanoa blobs, about 90 % the game ROM's own bytes) is never bundled or published | dacoyaqi | https://coppersoulqol.surge.sh/ |
| `qol/shanoa-s2-diff.json` | The Shanoa blobs reduced to the bytes the patcher changes (plus each blob's CRC32), made by `tools/extract-qol-shanoa-diff.mjs` from `shanoa-s2.json` and the clean ROM (`--check` verifies it); the engine takes the rest from the player's ROM | dacoyaqi | derived from the above |
| `diamond/{roomEffects.json, availability.json}` | DiamondSoul's windy / bouncy boss-arena templates, assembled by `tools/build-diamond.mjs` from `src-asm/diamond/roomEffects/` (our port of the room modifiers in Xanthus's 'Castlevania: Aria of Sorrow Reprise'; the code is ours, the logic and constants are Xanthus's); `availability.json` tells the UI that this build includes the module (details: `diamond/README.md`) | Xanthus (the original modifiers) | `aos_patches` (no licence; component `diamond-xanthus-room-effects`) |
| `diamond/kaizoGraham/graham_kaizo20250930.tar` | Byte-identical copy of fusecv's Kaizo Graham relink patch as published (31,232 bytes, sha256 `f6072332...6a6e`, the attachment's content hash; the compiled objects, C sources and build script). The DiamondSoul mod "Kaizo Graham (fusecv)" links the objects unchanged (`diamond/kaizoGraham/README.md`). The phase-2-only `graham2_kaizo20250927.tar` goes in the same folder when supplied | fusecv | community Discord, 2025-10-01 (component `diamond-fusecv-kaizo-graham`, alias `@vendor/diamond/kaizoGraham`) |
| `palettes/symphony-of-the-colors-v1.0.bps` | Byte-identical copy of the palette mod "Symphony of the Colors" v1.0, published as `Castlevania - AoS (USA) - Symphony of the Colors by Jonata Guitar v1.0.bps` (141,702 bytes, sha256 `03de3b16...9a2c`; BPS for the clean USA ROM, CRC32 `35536183` to `00d0fddf`). Applied by the Palette option (`docs/PALETTES.md`) | JonataGuitar | JonataGuitar's release (with "Castlevania Aria of Sorrow - Recolor by JonataGuitar ReadMe v2.txt") |
| `palettes/symphony-of-the-colors-alt.{ips, sheets.json}` | The palette mod "Symphony of the Colors (Masked Dedede’s version)", based on v1.0 (the recolor JupiterClimb plays with; v1.0 with 2,617 more colors changed and one more sprite sheet edited), extracted by `tools/extract-palette-ips.mjs` from the site owner's ROM with it applied (`--check` verifies them, given that ROM): the IPS holds every byte it changes outside the sprite sheets (23,439 bytes, sha256 `c26bda98...d753`), `sheets.json` the decompressed bytes it changes in 50 compressed sprite sheets (sha256 `5b56a7a1...91fb`); the rest of each sheet comes from the player's ROM. Clean USA ROM CRC32 `35536183` in, `5962ae94` out. The default palette since 2026-11-06 | Masked Dedede (this version), based on v1.0 by JonataGuitar; Masked Dedede's permission not confirmed yet | the site owner's ROM (no patch file of it was published) |

Do not edit these files by hand; regenerate them from `research/` with the extractor scripts (Masked Dedede's version of the
palette from the owner's ROM: `node tools/extract-palette-ips.mjs --from <ROM>`). The Symphony of the Colors patch and the
Kaizo Graham tar are not generated: they are the authors' files, copied unchanged (`tests/palette.test.ts` and `tests/diamond-kaizoGraham.test.ts` check their SHA-256). The `diamond/`
files are generated from our assembly sources (`node tools/build-diamond.mjs`, `--check` verifies them).

`vendor-stub/` mirrors this layout with placeholder files that contain no third-party material. A public build
(`PUBLIC_BUILD=1`) resolves each component's import prefix (`buildAlias` in `PERMISSIONS.json`: `@vendor/fuse`,
`@vendor/fuse/relink-data`, `@vendor/qol`, `@vendor/palettes`, `@vendor/diamond`, `@vendor/diamond/kaizoGraham`) to this directory when every component behind the
prefix has a recorded permission (for `@vendor/qol`: both QoL components) and to
`vendor-stub/` otherwise, so the engines without permission fail with a clear "not included in this build" message
instead of generating (`vendorAliases` in `vite.config.ts`).

Outside this directory the project keeps more third-party material for development only: the downloaded originals in
`research/` and the QoL reverse-engineering dumps in `docs/re/`. `PERMISSIONS.json` lists every such path under
`privatePaths`; `node tools/check-public-release.mjs --repo <copy>` checks that a copy of the repository leaves them out.
