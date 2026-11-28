# vendor-stub/diamond/

Public-build stand-ins for `vendor/diamond/` (same file names, no third-party material). `roomEffects.json` has
`stub: true` and no templates: the DiamondSoul engine then refuses the windy/bouncy mods with a "not included in this
build" error, and the DiamondSoul card shows them disabled. Written by `tools/build-diamond.mjs` together with the
real file.
