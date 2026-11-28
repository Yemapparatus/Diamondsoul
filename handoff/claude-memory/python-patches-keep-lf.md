---
name: python-patches-keep-lf
description: "Windows Python text-mode writes CRLF; patch project files with newline='' or vitest breaks on .mjs shebangs"
metadata:
  type: feedback
---

When patching project files with a Python script on Windows, always open with `encoding="utf-8", newline=""` for
both read and write (or use the Edit tool). Plain text-mode `open()` turns every line ending into CRLF.

**Why:** on 2026-10-22 that silently converted ~37 files to CRLF; vite-node (vitest) then failed to import any
`tools/emu/scripts/*.mjs` whose `#!/usr/bin/env node` line ended in `\r\n` ("SyntaxError: Invalid or unexpected token"
at the dynamic import). The project's files are LF. Git Bash `grep -c $'\r$'` is not a reliable check; count
`b"\r\n"` in Python instead.

**How to apply:** use `tools/release/patchlib.py` (exact-string replace, asserts no CRLF on save); after any bulk
edit, scan recently modified files for CRLF. See [[project-tool-locations]].
