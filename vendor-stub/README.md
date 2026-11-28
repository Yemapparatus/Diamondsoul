# vendor-stub/

Public-build stand-ins for vendor/ (same file names, no third-party material). A public build (`PUBLIC_BUILD=1`)
uses them for every component without a recorded permission in vendor/PERMISSIONS.json (per import prefix:
`@vendor/fuse`, `@vendor/fuse/relink-data`, `@vendor/qol`, `@vendor/palettes`, `@vendor/diamond`; see `vendorAliases` in vite.config.ts).
The engines recognise them and fail with a clear "not included in this build" error:

* `fuse/aosrando-opt-bundle.js`: stub marker; the Fuse adapter reports `NOT_INCLUDED`.
* `fuse/relink-data/relink-data.json`: empty site lists; the relinker throws "Relink data ... is not included in this build".
* `qol/*.json`: `stub: true`; `createQolEngine()` throws "QoL templates not included in this build".
* `palettes/symphony-of-the-colors-v1.0.bps`: a short text file starting with `aos-vendor-stub:palette`, deliberately
  not a BPS patch; the palette provider reports `NOT_INCLUDED`, and the page's Palette section asks for the user's
  own copy of JonataGuitar's `.bps` file (checked against the same CRC32s as the bundled one).
* `palettes/symphony-of-the-colors-alt.ips` (the same kind of text file, not an IPS patch) and
  `palettes/symphony-of-the-colors-alt.sheets.json` (`stub: true`, no sheets), written by
  `tools/extract-palette-ips.mjs`: the provider reports `NOT_INCLUDED`, and the Palette section says the mod is not
  in this build (no file of it was published, so there is no copy to choose).
* `diamond/roomEffects.json`: `stub: true`, no templates, and `diamond/availability.json` says `stub`: the DiamondSoul
  engine refuses the windy / bouncy mod (`NOT_INCLUDED`) and leaves the arena part of the boss challenges out with a
  warning; the DiamondSoul card shows those switches disabled with the reason (both written by `tools/build-diamond.mjs`).
