---
name: project-tool-locations
description: "Node.js, armips and the mGBA runner live in the project's hidden .tools folder, not on PATH; the ROM path is in .dev-rom-path"
metadata:
  type: reference
---

The project has no system Node.js on PATH (on the old Windows PC). Use `<project>/.tools/node/node.exe` (v22) for
every `node ...` command (vitest: `.tools/node/node.exe node_modules/vitest/vitest.mjs run <files>`; check tool:
prepend `<project>/.tools/node` to PATH). armips is `.tools/armips/v0.11.0/`, the headless mGBA runner
`.tools/mgba/0.10.5/bin/aos-runner-1.1.0.exe` (Windows builds; on another OS rebuild them: docs/EMULATOR-TESTS.md,
tools/emu/build.mjs). The clean ROM path is in `<project>/.dev-rom-path` (set `AOS_ROM` from it for ROM tests); the
ROM itself never goes into the project.

Python cannot open files under very long paths on Windows (MAX_PATH); keep the project and scratch work in a short
folder. The old PC used `D:\AriaShowcaseWork` for scratch work (analysis outputs, emulator ROMs); it did not move.

Related: [[no-heavy-background-test-runs]]
