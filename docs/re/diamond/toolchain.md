# DiamondSoul toolchain: armips, plus byte templates with relocation holes

## Decision

DiamondSoul patches are written for **armips** (Kingcom), and `tools/re/diamond/asm-build.mjs` turns the armips
output into **byte templates with relocation holes**, in the same style as `vendor/qol/templates.json`. The browser
engine only fills in holes, so the web app never needs an assembler.

Why armips:

* Every reference implementation we learn from is armips source: Xanthus's windy, bouncy, low gravity, hyper mode,
  attack shuffle and XanHooks (`research/aos_patches-main/asm source`). Ports stay close to the originals.
* It is a single small portable exe (585 KB) with no runtime dependencies. It provides `.area` size guards, `.create`
  per-output files, `-equ`/`-strequ` parameters and `-sym2` symbol output, which is all the template builder needs.
* The patches are small Thumb routines (hooks, per-frame logic, table edits). C would help only for the largest
  features. The GNU Arm toolchain stays an option for those (see below), and the template builder does not depend
  on the assembler.

Not installed: **Arm GNU Toolchain 15.2.rel1** (`arm-gnu-toolchain-15.2.rel1-mingw-w64-x86_64-arm-none-eabi.zip`,
295,922,350 bytes, SHA-256 `7936cac895611023ffb22a64b8e426098c7104cb689778c1894572ca840b9ece` from
`developer.arm.com/-/media/Files/downloads/gnu/15.2.rel1/binrel/<file>.sha256asc`). It is a ~300 MB download, about
1.5 GB unpacked, and drive C: has ~5.2 GB free. Downloading it needs the user's go-ahead, so it was left out. Install
it only when a feature really needs C. Then compile with `-mthumb -mcpu=arm7tdmi -Os -ffreestanding -fno-builtin
-mlong-calls` (vanilla code is out of BL range, see "BL range" below), link twice at two bases, and feed both
images to the same two-base diff.

## Installed on Windows: armips v0.11.0 (portable, `.tools/armips/v0.11.0/`)

| Item | Value |
|---|---|
| Source | Official release asset of `github.com/Kingcom/armips`, tag v0.11.0: `armips-v0.11.0-windows-x86.7z` |
| Provenance | Not downloaded in this session. The user's own copy of that asset was found in `C:\Users\Admin\Downloads`. Its size, **192,012 bytes**, equals the size the GitHub API reports for the release asset (the two copies there are byte-identical). The 7z contains only `Readme.md` and `armips.exe` (built 2020-05-10). |
| Checksums | GitHub publishes **no digest** for this asset (API `digest: null`). Recorded locally: archive SHA-256 `ead4c8282867255c9e47cd8855383422d82e31908721405a5b7191b95125262b`, `armips.exe` SHA-256 `02c589ae509a7706bf73d0507949ff722288f1d2deea67a13f33c741bc8696ba` |
| Licence | MIT (armips) |
| Runs | Console only (`armips assembler v0.11.0 (May 10 2020 13:29:21) by Kingcom`), no window |
| Known limit | Cannot create files at paths longer than MAX_PATH (260). The scratchpad path is 244+ chars, so `asm-build.mjs` lets armips write short names in the nearest short-enough directory and moves them with node |
| Newer build | `C:\armips` is the user's git clone of the official repo at `7cd53910` (2025-01-10, "Fix buffer overflows in CDirectiveData::writeTempData"). It can be built with the installed CMake and Visual Studio if a newer armips is ever needed. That is not needed for our own sources. |

`.tools/` is git-ignored. Reinstall with
`7z x <armips-v0.11.0-windows-x86.7z> -o.tools/armips/v0.11.0`.

## Linux and other platforms: armips v0.11.0 built from source (`.tools/armips/v0.11.0/<platform>/`)

Since 2026-10-25, when the project moved to a Linux machine. The release has only a Windows build, so
`node tools/re/diamond/armips-build.mjs` builds the same tag from source:

* Source: `git clone --depth 1 --branch v0.11.0 https://github.com/Kingcom/armips.git` (no submodules). The script
  requires commit `156f78f6bccfc07498578ac491ce7fe2a1e807a6` (`refs/tags/v0.11.0^{}`, "Change version to 0.11",
  2020-05-10, the day the release's armips.exe was built), tree `40c4f9b3956aae4d8ce4c5420b1974aa37583e24` and a
  clean working tree before and after the build.
* Build: CMake, Release, target `armips-bin`, `--parallel <half the CPUs>`; the source is not changed. GCC 13 and later
  no longer include `<limits>` through other headers, and `Core/ExpressionFunctions.cpp` uses `std::numeric_limits`
  without including it, so the build passes `-include limits`. `-DCMAKE_POLICY_VERSION_MINIMUM=3.5` lets CMake 4 accept
  the project's `cmake_minimum_required(VERSION 2.8)`.
* Installed: `armips`, `LICENSE.armips-MIT.txt` and `BUILD-INFO.json` (the pin, sha256, size, version banner,
  compiler). `--check` verifies the hash, the pin and the banner.
* Every tool and test takes armips from `tools/tool-paths.mjs` (`ARMIPS`); `$ARMIPS` still overrides it for
  `tools/build-diamond.mjs`. The MAX_PATH workaround in `asm-build.mjs` is harmless there.
* Verified on the Linux machine (2026-10-25, GCC 13.3.0, CMake 3.28.3): the build takes 12 s; `armips` sha256
  `1d9609569a26f2ca3c19afbf8b642c654d873ec300b3713a8f064c4acf1d3325`, banner `armips assembler v0.11.0`;
  `npm run ds:check` reports "DiamondSoul templates are up to date" for all 17 modules, so the Linux build assembles
  every DiamondSoul source to the same bytes as the release's armips.exe did.

## Source conventions (`tools/re/diamond/asm/`)

* `ds_vanilla.inc` holds vanilla RAM/ROM labels and entity offsets, each checked against the ROM (aos-kb.md). Use
  `.definelabel` for addresses that code uses and `equ` for addresses a directive needs (`.create`/`.org` cannot
  see `.definelabel` labels: armips 0.11 reports "Undefined label" for them).
* One `.create OUT_<NAME>, <addr>` per output: code/data blocks at `DS_ROM_BASE + n`, plus one per vanilla site.
  `DS_ROM_BASE` and `DS_RAM_BASE` come from the build script (`-equ`). Put an `.area <max>` guard (with no fill) on
  every block.
* **BL range.** Thumb BL reaches +-4 MiB. DiamondSoul code at `0x087B0000` cannot BL into vanilla code
  (`0x080000C0`-`0x080E0334`), and vanilla code cannot BL into it. So:
  * call vanilla code from DS code with `ldr r1,=Func|1 ; bl ds_call_r1` (`ds_call_r1: bx r1`), or with the game's
    `CallFuncInR1` `0x080DA7A4` (not reachable either, so keep a local veneer);
  * enter DS code from vanilla through a **pointer** (function pointer in a table or a literal pool such as
    `0x08043104`), an 8-byte `ldr rX,=target ; bx rX ; .word` stub (needs a dead register and 4-byte alignment;
    this is how Fuse does it), or a BL to a trampoline in the BL-reachable pool `0x08107000`-`0x081075BF`
    (free-space.json `blTrampolines`).
* Preserve r4-r7 and lr. A frame hook gets the HP-display entity in r0 and must leave the vanilla behaviour first
  (call `HPDisplayUpdate` `0x0804306D` before anything else).

## Template build: `node tools/re/diamond/asm-build.mjs <src.asm> --out <dir> [--rom <clean rom> --patched <test.gba>]`

1. Builds three times. A: `DS_ROM_BASE=0x087B0000`, `DS_RAM_BASE=0x0203F000`. B: ROM base +0x1000. C: RAM base
   +0x100.
2. Diffs the outputs. A 4-byte word that moves by +0x1000 between A and B becomes `{u32(ds:<label>[+off][|1])}`. One
   that moves by +0x100 between A and C becomes `{u32(dsram+<off>)}`. A differing BL pair becomes
   `{bl(<target>)}`. Any other difference aborts the build ("unexplained difference"), so a template can never
   silently bake in a base address.
3. Writes `<stem>.template.json`: per output `site` (fixed address or `DS_ROM_BASE+off`), `len`, `holes`, `hex`. It
   also writes the build-A binaries and `<stem>.A.sym2`.
4. **Self-check.** It re-instantiates every template for A, B and C with the same hole resolver the browser engine
   will use, and compares the result with armips's own bytes. Any mismatch aborts.
5. Optionally writes a patched copy of the ROM (build A) for manual emulator tests. It refuses if the target free
   space is not zero.

## Proof: hello-world hook (2026-10-18)

`tools/re/diamond/asm/hello_hook.asm` is a per-frame dispatcher on the HP-display update pointer `0x08043104` with
a 4-entry hook table (0 = mod off). Hook 0 increments a u32 at `0x0203F000` every in-game frame and refills HP while
L+R are held.

```
node tools/re/diamond/asm-build.mjs tools/re/diamond/asm/hello_hook.asm --out <scratchpad>/ds-hello \
     --rom "<clean AoS USA ROM>" --patched <scratchpad>/ds-hello/hello-hook-test.gba
```

Result (all checks passed):

| Output | Site | Bytes | Holes |
|---|---|---|---|
| `hello_hook/hook` | `0x08043104` | 4 | `{u32(ds:ds_frame_dispatch|1)}` (= `0x087B0019` in build A) |
| `hello_hook/code` | `DS_ROM_BASE+0x0` | 124 | `+0x08 {u32(ds:ds_hello_hook|1)}` (hook table), `+0x64 {u32(ds:ds_hook_table)}`, `+0x68 {u32(dsram+0x0)}` |

Excerpt of the build-A disassembly (`tools/re/thumb-disasm.js`):

```
ds_frame_dispatch:
  0x87B0018  push {r4, r5, r6, r7, lr}
  0x87B001A  movs r7, r0
  0x87B001C  ldr r1, [pc, #64]   @ =0x804306D  (vanilla HPDisplayUpdate)
  0x87B001E  bl 0x87B0040        <ds_call_r1>  (bx r1)
  0x87B0022  ldr r4, [pc, #64]   @ =0x87B0008  (hook table)
```

The patched test ROM differs from the clean ROM in 99 bytes, all inside `0x08043104`-`0x08043107` and
`0x087B0000`-`0x087B007B`. Its SHA-256 is `88a05ed7...c9b5`, and it lives in the scratchpad only. Not yet done:
**run it in an emulator**. In mGBA, the u32 at `0x0203F000` should count up while the game runs (not while paused),
and holding L+R should refill HP.

## Mapping to the engine

`src/engines/diamond` (not touched here) would apply these steps after Fuse and the QoL:

1. Allocate templates in the DiamondSoul block `0x087B0000`-`0x087CFFFF` in a fixed mod order (deterministic
   addresses, like the QoL pools).
2. Resolve `ds:` labels from the per-template symbol offsets shipped next to the hex. `asm-build.mjs` keeps
   `<stem>.A.sym2` for that; a vendor-style extractor can turn it into `{label: offset}`.
3. Write site templates (pointer swaps, stubs) only for enabled mods. A disabled mod leaves its hook-table entry 0
   and its vanilla site untouched, which keeps every mod switchable.
4. Write per-mod parameters (for example the Death spawn mask or swarm counts) into the header block that the code
   reads, so the browser can tune values without re-assembling.
