# vendor/diamond/: DiamondSoul templates derived from third-party work

| File | What | Author of the original | Status |
|---|---|---|---|
| `roomEffects.json` | Byte templates of the windy / bouncy boss arenas, assembled by `tools/build-diamond.mjs` from `src-asm/diamond/roomEffects/` (our port of the room modifiers in Xanthus's "Castlevania: Aria of Sorrow Reprise", published in `aos_patches`). | Xanthus | The repository has no licence; published with Xanthus's permission, recorded 2026-10-23 (component `diamond-xanthus-room-effects` in `vendor/PERMISSIONS.json`, build alias `@vendor/diamond`). |

The file is generated: do not edit it by hand; change the assembly source and run `node tools/build-diamond.mjs`
(`--check` verifies it). `vendor-stub/diamond/roomEffects.json` is the public-build stand-in (`stub: true`, no code):
with it the room-effect switches are greyed out and the engine refuses them with "not included in this build".
