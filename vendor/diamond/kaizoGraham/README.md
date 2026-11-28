# vendor/diamond/kaizoGraham/: fusecv's Kaizo Graham patch files

The DiamondSoul mod **Kaizo Graham (fusecv)** links fusecv's relink objects into the ROM, unchanged, through the
relink adapter (`src/engines/diamond/relinkAdapter`, docs/DIAMONDSOUL.md "Kaizo Graham"). It takes the patch file
from this folder: every `*.tar` here is bundled into every build (`@vendor/diamond/kaizoGraham`) and used when its
SHA-256 is one of the published files below. Put the published file here as is; nothing has to be generated.

| File | SHA-256 | What | Published |
|---|---|---|---|
| `graham_kaizo20250930.tar` (31,232 bytes) | `f60723321a3673becd621dfa6abe5d5ffd2d06cae5cf81d555d2948f7dbb6a6e` | final version: Graham's second-form fireball patterns plus first-form tweaks (5 objects, the C sources, the build script) | fusecv, community Discord, 2025-10-01 |
| `graham2_kaizo20250927.tar` | `7add06f4b8bcf85f913fe04311847eb803e88c089cd883fa5bfdd67af78398bb` | earlier version: second form only. **Not here yet**: put it here to use the "second form only (0927)" version | fusecv, community Discord, 2025-09-27 |

The SHA-256 values are the content hashes of the Discord attachments (they are part of the archive paths), so a file
with that hash is the published file. `graham_kaizo20250930.tar` here is the copy kept in `research/kemono/files/`,
checked against that hash.

**Licence / permission.** fusecv's code: no licence. Published with fusecv's permission, recorded 2026-10-23 (component
`diamond-fusecv-kaizo-graham` in `vendor/PERMISSIONS.json`, build alias `@vendor/diamond/kaizoGraham`), so the public
site ships the 0930 file. A partial build without the permission gets `vendor-stub/diamond/kaizoGraham/` (no patch
file): the card then asks the player to load their own copy, which is checked against the same SHA-256 values.

`README.md` is ours.
