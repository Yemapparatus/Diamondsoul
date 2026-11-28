# verifier ui

I found no byte differences. Six required configurations and nine extra ones, generated in the real browser through the UI and the Fuse Web Worker, are byte-identical to the original tools composed by hand. The extras cover both patch orders, a non-clean ROM, IPS files before and after randomizing, a malformed IPS file, relink with SDK tars, a locked link and the production build. Every Fuse option and value, every preset and every QoL control is present and works. Links, locking, IndexedDB, Patches, layout at 360 and 768 px, and keyboard use mostly hold up.

The defects I found:
- **High (security, dev workflow):** the pinned Vite 5.4.10 dev server serves any local file, including the user's ROM, with Access-Control-Allow-Origin: *. The README recommends running this server for normal use.
- **Medium (missing option):** Fuse's Patches view lets you expand tar archives and remove members marked `removable`; this UI cannot.
- **Low:**
  - Tournament2022 is shown and recorded as SGLive2021 (the two presets are identical).
  - Preset labels ignore patch order, so a QoL-first ROM is called 'IronSoul'.
  - In the Overview view, arrow-keying a select through its default value removes the row and loses keyboard focus.
  - Ban tables show decimal IDs where the original shows hex.
  - The result is not marked out of date after loading a different ROM.
  - Several help and notice texts are wrong or misleading.
  - The two order-related compatibility messages send the user back and forth.
  - The QoL-first file name differs from the originals while the docs say it matches.
  - 33 buttons are all named 'Apply'.
  - QoL on the main thread freezes the page for 50–160 ms and its progress text never shows.

Throwaway scripts are in tools/verify/ui-verifier/ (compose-size.cjs, compose-ips.cjs, relink-oracle.cjs, serve-dist.cjs). Oracle outputs, the modified ROM and the build I tested are under the scratchpad's ui-verifier folder.

## Findings
### UI-SEC-1 [high/confirmed] (docs-build) Dev server (pinned vite 5.4.10) serves any local file, including the user's ROM, with Access-Control-Allow-Origin: *
package.json pins "vite": "5.4.10", and the README quick start is `npm run dev`. With the dev server on localhost:5173 I ran: curl -H "Origin: https://evil.example" "http://localhost:5173/@fs/C:/Users/Admin/Desktop/GameROMs/Castlevania%20-%20Aria%20of%20Sorrow%20(USA).gba?import&raw??". It returned HTTP 200 with 164,007,503 bytes (the whole ROM as a JS string export) and the header Access-Control-Allow-Origin: *. The same bypass works for files outside the project: /@fs/C:/Windows/win.ini?import&raw?? returned 200 with the file contents and ACAO *. /.dev-rom-path also returns 200 with ACAO *, which reveals the user's local ROM path (C:/Users/Admin/...). These are the known Vite issues CVE-2025-24010 (permissive CORS, fixed in 5.4.12) and CVE-2025-30208/31125/31486/32395/46565 (fs.deny bypasses, fixed in 5.4.15-5.4.19). /__dev/rom itself does not send ACAO (its middleware runs before the CORS middleware). The server behaviour is confirmed with curl. Whether a third-party website can read it from the browser depends on the browser's local-network-access policy, which I did not test cross-origin.

Fix: Upgrade vite to >=5.4.19 (or a patched 6.x) together with a compatible vitest. In vite.config.ts set server.cors to false or to an explicit localhost origin, add '.dev-rom-path' to server.fs.deny, and keep server.host on localhost. Mention in the README that the dev server must not run while browsing untrusted sites until this is fixed.

### UI-PATCH-1 [medium/confirmed] (ui) Fuse Patches view: tar members cannot be listed, expanded or removed (Fuse Update 88 `removable` members)
On Fuse's page, .tar entries expand with +/- and the X removes single members marked `removable` (docs/re/fuse-settings.md:91 and :461, Update 88). Our PatchesPanel (src/app/components/PatchesPanel.tsx FileDrop) lists whole files only, with one remove button per file. docs/RELINK.md:184 says: 'Not reproduced: the page's per-member removal of removable archive members and the expand/collapse UI.' So a configuration you can make on Fuse's page (a tar with a removable member removed) cannot be made here, which breaks the 'every option exposed' requirement. I checked that the SDK sample tars contain no `removable` members, so no existing test covers this.

Fix: In relink mode, expand each tar using loadRelinkFiles() entries. Show its members and their removable flag, and allow removing removable members, as Fuse's page does. Pass the remaining objects to relinkObjects and make the share xp hint mention the removal.

### UI-PRESET-1 [low/confirmed] (core) Choosing 'Fuse: Tournament2022' shows and records 'Fuse: SGLive2021' (identical presets)
docs/re/fuse-settings.json has identical value maps for SGLive2021 and Tournament2022. In the page I set #preset to fuse:Tournament2022. The select then showed 'Fuse: SGLive2021' (value fuse:SGLive2021) with SGLive2021's description. The Generate summary said 'PRESET Fuse: SGLive2021'. In 'Compare all presets', SGLive2021 is marked Current while Tournament2022 still offers 'Apply', which then does nothing visible. The spoiler's 'Preset:' line comes from matchCombinedPreset (src/core/pipeline.ts spoilerHeader), so it would also say SGLive2021.

Fix: Remember the preset id the user picked while the settings still match it, and only fall back to matchCombinedPreset after an edit or a link load. Alternatively, label the shared entry 'SGLive2021 / Tournament2022'.

### UI-PRESET-2 [low/confirmed] (core) Preset label ignores patch order, so a QoL-first ROM is labelled 'IronSoul' in the UI and the spoiler
matchCombinedPreset (src/core/presets.ts) does not compare order. I chose IronSoul, seed 2147483647, then 'QoL, then Fuse'. The select and summary still show 'IronSoul', and the spoiler header says 'Preset: IronSoul' with 'Patch order: QoL patch, then Fuse randomizer'. The ROM (5bd2a19e…) differs from the IronSoul ruleset's Fuse-first ROM (511b190c…, combo-oracle A.gba). Racers comparing 'IronSoul seed X' could end up with different ROMs.

Fix: Only match a combined preset when the order equals the preset's order, or show '<preset> (QoL first)' in the select, the summary and the spoiler.

### UI-A11Y-1 [low/confirmed] (ui) Overview view: arrow-keying a non-Basic select through its default value deletes the row and drops focus to <body>
In the default Overview tab I focused #fo-Overview-weight (CopperSoul 2026, value 0) and pressed ArrowUp 4 times: 1.0 → 1.5 → 2.0 → 2.5. At the default value the row is removed from Overview, document.activeElement becomes BODY and the share link has weight=2.5. A keyboard user cannot reach 3.0/3.5 from Overview and loses their place. Fuse's Overview is also dynamic, but our page makes Overview the default view and adds tab focus management.

Fix: Keep an Overview row mounted while it has focus (or until the view changes), or move focus to the next row or the tab panel when a row disappears.

### UI-BAN-1 [low/confirmed] (ui) Ban tables show decimal IDs, while the original QoL page shows hex; searching a hex ID finds nothing
docs/re/qol-options.md §13 says the original shows IDs in hex ('0A Giant Worm', '1A White Dragon'). Our yellow table shows '10 Giant Worm' and '26 White Dragon'. Typing '1A' into 'Search Yellow souls' gives 0 rows; '26' finds White Dragon. Users working from the original page, or from community ban lists that use its IDs, will see different numbers.

Fix: Display IDs as two-digit uppercase hex like the original (optionally with decimal too), and accept hex in filterEnumEntries.

### UI-GEN-1 [low/confirmed] (ui) Generated result is not marked out of date when a different ROM is loaded
settingsKey (src/app/App.tsx) covers the settings and patch files but not the ROM. I generated aosrand_555.gba (CRC32 da08c8ea) from the production build, then loaded other.gba (one byte flipped) through the file input. The old 'ROM ready … Download ROM' block stayed without the 'Settings changed since this ROM was made' note, even though Generate is now disabled pending the unknown-ROM confirmation.

Fix: Add rom.identity.crc32 (or clear gen state) to the stale check when the ROM changes or is unloaded.

### UI-TEXT-1 [low/confirmed] (ui) Several UI texts are wrong or misleading about the rules
(a) Patches > Before randomizing: 'Applied in this order to the clean ROM, before Fuse randomizes it.' In 'QoL, then Fuse' order the Before patches go onto the QoL-patched ROM: my in-page B run (644b95e8…) matches original QoL → Fuse with Before patches. (b) The ROM card says 'Both original tools would only warn', and the pipeline warning says 'Both original tools only warn'. The QoL patcher does no validation or warning at all (docs/re/qol-options.md §2: 'Validation: None'). (c) Importing the user's plain Fuse link (no seed=) shows 'the seed and randomizer options were loaded' and quietly resets the seed from 31337 to 0. (d) With a truncated 4 MiB ROM, GENERATION_FAILED says 'Try another seed or change a setting', but the cause is the ROM. (e) For SGLive2023_Backdash the description says 'no Panther', but the preset has panther=Vanilla, which our own Panther help describes as 'left where the game normally has it' (NeverExists would be 'no Panther'). Item (e) is marked likely; (a)-(d) were reproduced in the page.

Fix: (a) Make the note depend on the order ('…to the input ROM, or to the QoL-patched ROM when QoL runs first'). (b) Say 'Fuse only warns; the QoL patcher does not check'. (c) Say 'the link has no seed, so the seed is now 0 (as on Fuse's page)'. (d) When the ROM is not clean, point at the ROM first. (e) Reword to 'Panther at its vanilla source'.

### UI-COMPAT-1 [low/confirmed] (core) The compatibility advice contradicts itself between the two patch orders
With CopperSoul 2026 and the QoL IronSoul preset, the Checks list warns that weaponstat removes the [X] ban marks and offers the fix 'Apply QoL first'. Clicking it replaces the warning with the note 'Use Fuse first unless you need QoL-first output' and the fix 'Apply Fuse first'. The user is sent back and forth with no statement of which order the ruleset uses.

Fix: In the weaponstat warning, state the trade-off: QoL first keeps the marks but no longer matches Fuse-first players. Suppress the QoL-first note when it was just reached through that fix, or merge the two messages.

### UI-NAME-1 [low/confirmed] (docs-build) QoL-first output file name differs from the originals composed in that order, but the docs say it is the same
docs/SHARE-LINKS.md and docs/ARCHITECTURE.md say the file is named aosrand_<seed>_(csqol).gba, 'what the two originals produce'. In QoL → Fuse order the last tool is Fuse, which names the file aosrand_<seed>.gba. My compose script got Bname aosrand_9.gba from fuse-headless. tests/e2e.test.ts:200 rewrites the oracle's B file name to append _(csqol) so that it matches ours. The ROM bytes are identical.

Fix: Either keep the nicer name and correct the docs and test comment (call it a deliberate difference), or use aosrand_<seed>.gba for qol-then-fuse.

### UI-A11Y-2 [low/confirmed] (ui) 'Compare all presets' has 33 buttons that are all named just 'Apply'
With details open, all 33 buttons in .preset-list have the accessible name 'Apply' (1 unique name). They have no aria-label or aria-describedby tying them to the preset, so screen-reader users browsing buttons hear 'Apply' 33 times.

Fix: Use aria-label={`Apply ${p.label}`} (and `${p.label} (current)` for the current one).

### UI-PERF-1 [low/confirmed] (ui) QoL runs on the main thread: measured freezes of 50-160 ms, and the QoL progress text never appears
Long tasks during Generate: CopperSoul 2026 118 ms (first run) and 102 ms; CopperSoul 2024 82 ms; IronSoul QoL-first 52 ms; custom Shanoa/Doppelganger/bans 51 ms. A 10 ms setInterval heartbeat saw a 159 ms maximum gap with every QoL feature on and every ban set. The observed phases were only 'Loading the engines' → 'Randomizing with Fuse' → done; 'Applying the CopperSoul QoL patch…' never painted in either order. This is already listed as a known gap; the measured pause is short. Note the pane was hidden, so wall-clock timings may be throttled; long-task durations are CPU time.

Fix: Run createQolEngine inside the existing worker (or a second worker), or at least yield one frame (await a requestAnimationFrame or setTimeout) after onPhase('qol') so the status paints.

## Checks passed
- All six required in-page configurations (dev server, Web Worker path, real ROM) match tools/re/combo-oracle.js run --engine real --fuse-engine ui by SHA-1 and CRC32: CopperSoul 2026 seed 1 c3bddf0a…/daa4ea37 = A.gba; seed -5 85bc6037…/3d01f8f7 = A; CopperSoul 2024 seed 77 4fec3b7b…/73db25bc = A; IronSoul seed 2147483647 QoL-then-Fuse 5bd2a19e…/210af7cf = B; Fuse-only SGLive2025_StatSpiral seed 4242 439d57db…/643baadb = F; custom QoL (CopperSoul + Shanoa + HP 999/LCK 50 typed + Doppelganger + extra bans Killer Fish/Black Panther/Undine/Claimh Solais/Excalibur/Rune Ring) seed 31337 d2152b01…/38fff61b = A
- Extra byte-exact runs, all equal to the originals: custom config in QoL-first order 36f2192a = B; every QoL flag plus every ban plus Shanoa plus Mute in QoL-first order b1c9f65a = B; non-clean ROM (1 byte flipped, oracle --debug-skip-checksum) seed 9 A f6c77f8f / B 996a5e07; IPS p1+p2 before and after.ips after (dropped via synthetic DragEvent), CopperSoul 2026 seed 555: A 5bf4aa50 / B 644b95e8 (fuse-headless ui with userPatches plus qol-headless, composed by hand); bad.ips without header: F 44d0c386 with Fuse's InvalidHeader warning shown; relink with 2 SDK tars dropped in reverse name order: F 01d4dbb1 = fuse-headless engine ui; locked page-load link (IronSoul seed max, order=qf): 5bd2a19e
- Production build (vite build into the scratchpad, served by a throwaway static server): the locked CopperSoul 2026 seed 1 link gives c3bddf0a; relink in the worker gives 01d4dbb1; ?devrom is ignored in production
- All 40 Fuse options present exactly once outside Overview, split Basic 9 / Advanced 17 / Obscure 14, with every value from docs/re/fuse-settings.json in Fuse's order; every value of every option round-trips into the share link; Overview is dynamic (19 options for CopperSoul 2026); 33 presets in the select (3 combined + 30 Fuse)
- All 32 QoL controls present (data-qol ids); ban tables have 59/45/55/24/35 rows; Mina and Hammer each have values 0/1/2; Shanoa sets 280/50/10/0/11/9; stat clamps HP 99999 → 30000 (live hint '→ 30000') and STR -5 → 0; Mute BGM is stored in localStorage and survives presets and Reset QoL settings
- The user's Fuse link (no seed, legacy doublechaos, bigtoss=false) imported in the page gives a Fuse share part identical to what the original Fuse UI shows (tools/re/fuse-ui-harness.js parse); the QoL link imports as the IronSoul QoL settings and keeps the randomizer settings
- Locking: a page-load link with seed=123 and v=20250101 locks seed, preset, options, QoL and order; ROM, patches and Generate stay usable; the version-mismatch notice shows; Unlock clears the address-bar query; imports never lock
- ROM states: with no ROM, Generate is disabled with a reason; an unknown ROM (via DataTransfer on the file input) shows CRC32/checksum warnings and needs 'Use this ROM anyway'; a truncated 4 MiB ROM shows a size note and a readable GENERATION_FAILED error with Fuse's console lines in Details
- IndexedDB: 'Remember' stores {name, 8 MiB}; reload restores it with the 'from this browser' tag; 'Forget stored ROM' empties the store (I left the store empty and removed the localStorage key I had set)
- Patches: the format radios are disabled while files are listed and enabled again after all are removed; QoL plus relink blocks Generate and its fix buttons work; share link gets xp=relink; spoiler lists relink objects in link order
- Layout: no horizontal overflow (scrollWidth == clientWidth) at 360 px and 768 px across all five tabs with every details open, an 80-character file name and a result shown; viewport reset to desktop afterwards
- Keyboard: logical tab order starting with the skip link, visible focus outlines, ARIA tabs with ArrowRight/End; no duplicate ids or dangling aria refs; every control has an accessible name; Copy works with a real click (with a programmatic click it shows the fallback text)
- Console: no new errors or React warnings across about 20 generations and reloads (the 5 'missing )' SyntaxErrors in the log predate my session and their count never changed)
