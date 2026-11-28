# The oracle cache

The tests compare our code with the original tools, run by the oracles in `tools/re/`. The originals are pinned and
deterministic, so for unchanged inputs they always give the same output. The oracle cache keeps that output and
serves it again. This is docs/speedup/PLAN.md rank 13, under user decision D1.

* **Our code always runs live.** Only the original tools' outputs are cached.
* **Each run re-checks a sample live.** About 5 % of cache hits are run live again and compared.
* **The reference run uses no cache.** `check:reference` sets `AOS_REFERENCE=1`, which turns the cache off.

Code: `tools/re/cache/oracle-cache.cjs` holds the mechanism, and the wrappers sit next to it. Tests:
`tests/oracle-cache.test.ts`.

## 1. What is cached

| Wrapper (use it instead of the original) | Cached | Always live |
|---|---|---|
| `tools/re/cache/fuse-headless.cjs` | `generate()`, engines `ui` and `direct`: a successful run and the page's own failure (`GENERATION_FAILED`: the randomizer threw; it is rebuilt as a `FuseHeadlessError` with the same code, message and report) | `rollNew`, `trace`, the debug checksum skip (option or `FUSE_DEBUG_SKIP_CHECKSUM`), a custom `bundlePath`, an `onConsole` callback, every other failure (checksum refusal, bad arguments, timeouts) |
| `tools/re/cache/relink-oracle.cjs` | `relinkOracle()`: every returned result, including the relinker failures it reports in `error` / `loadErrors` | a thrown error; `internals()` |
| `tools/re/cache/combo-oracle.cjs` | `runCombo()` with engine `real` | engine `synth`: no ROM, and its synthetic base is 8 MiB of random bytes |
| `tools/re/cache/qol-headless.cjs` | `patchViaUI()`: one new page per call, about 1 s | `patch()`: a live call (25 ms) is cheaper than a cache hit (29 ms) once the input CRC32 is memoized (PLAN rank 1). It is still available as `patchCached()` |

Every other export of a wrapper is the original's own function. `tools/re/fuse-ui-harness.js` is not wrapped: it
drives a page session step by step (`createFuse`, `loadRom`, `choosePreset`, ...), so it has no single request and
output to key.

Tests that use the wrappers: `e2e`, `pipeline`, `relink`, `fuse` (IPS part), `fuse-relink-rebase`, `qol-fuse`, `qol`
(its two `patchViaUI` calls), `diamond-relinkAdapter-bytes` and `diamond-relinkAdapter-sdk`.

## 2. The key (guardrail G3)

The key is the sha256 of a canonical JSON of everything the call reads. The inputs are computed, not listed by hand:

* **Code.** `scanDeps()` scans the wrapper's sources for `require()` and follows them. It hashes every file it
  reaches: the wrapper, `oracle-cache.cjs`, the oracle, and the oracle's local modules, for example
  `combo-oracle.js` → `fuse-rom-writes.js` → `thumb-disasm.js`.
* **Data.** A file named by a `path.join(ROOT|__dirname|<constant>, '…')` literal is read by the code, so it is
  hashed as data: the Fuse and QoL bundles, `addrlist-b.txt`, `fuse-settings.json`, and so on.
* **Packages.** For each package the code loads (jsdom, acorn), the key holds `name@version` and the sha256 of the
  lock file next to it (`tools/package-lock.json`, which also pins jsdom's own dependencies).
* **Environment.** The key holds every variable the scanned files read: `process.env.X`, the variables read through
  an alias such as `const e = process.env`, and every SCREAMING_SNAKE literal of a file that reads `process.env`
  dynamically (`FUSE_CHECKSUM_POLICY`, `FUSE_DEBUG_SKIP_CHECKSUM`, …).
  * Exception: the cache and memo switches (`AOS_REFERENCE`, `AOS_CACHE*`, `AOS_*_CACHE*`, `AOS_*_MEMO*`) never
    change an output, so they are left out.
* **Versions.** The Node major version and `ORACLE_CACHE_SCHEMA`. Bump the schema on any change to the meaning of a
  wrapper.
* **The request.** The whole request is in the key:
  * byte arrays as their type, length and sha1;
  * every other field as canonical JSON, with sorted keys (a field set to `undefined` differs from a missing one);
  * `userPatches` and the relink `samples` included.

  A request that cannot be keyed (a callback or a class instance) runs live.

A file whose content changes, even by one space of whitespace, gives new keys. The old entries are simply never hit
again, and the size cap removes them. Paths in the key are relative to the project. A snapshot of the tree
(`tools/check/snapshot.mjs`) therefore gives the same keys and shares the cache.

## 3. The entries (guardrail G4)

There is one file per key: `<cache>/oracle/<oracle>/<key[0..1]>/<key>.aosc`.

The file holds three parts, in order:

1. the line `AOSORC1`;
2. the sha256 of the body;
3. the body, compressed with deflate.

The body holds a JSON header (the key, the key material for audits, the time the live run took, the outcome and the
value) and the bytes. Each byte array of a result is stored as one of three encodings, whichever is smallest:

| Encoding | How it is stored | Used for |
|---|---|---|
| `diff` | the changed ranges against the input, at the same offsets | about 20 KB for a Fuse output |
| `moves` | copies from other offsets of the input, rsync-like, plus the literal bytes between them | the relinker shifts most of the ROM: about 145 KB instead of 4.4 MB |
| `raw` | the bytes themselves | the rest |

An array can also be stored against an earlier array of the same result. The combo oracle's five ROMs take 20 KB in
all. Each array also carries the sha1 of its full bytes.

An entry is a **miss**, never a pass, when any of these holds:

* its sha256 does not match;
* it does not parse;
* its schema, oracle or key differ;
* a rebuilt array fails its sha1.

The call then runs live, a warning names the file, the bad file is deleted, and the live result replaces it. A hit
costs 30-110 ms: hashing the input for the key, reading and inflating, rebuilding, and re-hashing the output.

## 4. Modes and the spot check (guardrail G5, decision D1)

The environment is read at every call:

| Setting | Effect |
|---|---|
| `AOS_REFERENCE=1` or `AOS_CACHE=off` | off: exactly the original calls |
| `AOS_ORACLE_CACHE=use` (default; else the value of `AOS_CACHE`) | hits are served from the cache, with the spot check below |
| `AOS_ORACLE_CACHE=off` | off |
| `AOS_ORACLE_CACHE=refresh` | always live; the result replaces the entry |
| `AOS_ORACLE_CACHE=verify` | every hit is also run live and must be equal (misses are stored as in `use`); the run takes the time of an uncached run |
| `AOS_ORACLE_CACHE_RATE` (else `AOS_CACHE_VERIFY_RATE`, default `0.05`) | the share of hits re-run live in mode `use` |
| `AOS_ORACLE_CACHE_SEED` (default: today's UTC date; `random` = a new seed per process) | the seed of the spot check's draw: sha256(seed, oracle, key, n-th hit of that key in the process) |
| `AOS_CACHE_DIR`, `AOS_ORACLE_CACHE_MAX_GB` | where the cache lives (below); its size cap (default 1, never above `AOS_CACHE_MAX_GB`) |

Some fields always differ between runs, so they are never compared: Fuse's `log.timings`, error stack traces, and the
combo oracle's `ms`.

* **Logging.** Every comparison, from the spot check or from mode `verify`, is logged to
  `<cache>/oracle/verify.jsonl`. The line holds the time, oracle, key, reason, seed, rate, result and the first
  difference.
* **A mismatch fails the call** with an `OracleCacheMismatchError` (code `ORACLE_CACHE_MISMATCH`). Both results are
  kept in `<cache>/oracle-mismatch/<oracle>/<key>-<time>/`, and the entry is deleted.
* **A live re-run that fails in a way that is not an outcome** (for example a timeout) fails the call, exactly as a
  live run would.

## 5. Where it lives, size, statistics, clearing

The entries are derived from the ROM, so the cache lives outside the project:

* **Folder:** `<cache root>/oracle`. The cache root is `AOS_CACHE_DIR`, else
  `%LOCALAPPDATA%\aos-diamondsoul-cache` on Windows, `$XDG_CACHE_HOME/aos-diamondsoul-cache`, else `~/.cache/aos-diamondsoul-cache` elsewhere.
* **A root inside the project is refused.** The cache then turns itself off, with a warning.
* **Size cap.** The least recently used entries are deleted first; "used" is the file time, and a hit touches its
  entry. Entries written in the last 10 minutes are kept. The cap is checked at the first write of each process and
  after every 64 MiB written. `tools/lib/cache-root.mjs` also applies the overall cap after every check command.
* **Typical size:** about 20 KB per Fuse or combo entry, 145 KB per relink entry and 3 KB per QoL page. A full run
  stores roughly 10-25 MB.

Statistics:

* Each process writes its counters to `<cache>/oracle/stats/`: hits, misses, stores, spot checks, mismatches,
  corrupt entries, calls run live by design, and the live time saved.
* `node tools/re/cache/oracle-cache.cjs --stats [--since <ISO time>]` sums them into one line, for example
  `oracle 412 hit / 18 miss / 21 verified / 0 mismatch / 0 corrupt`.
* `--verify-log` prints the spot checks.
* With no option, the script lists the entries per oracle.

Clearing, while no check runs:

```
npm run check:cache -- --clear oracle            # the entries
node tools/re/cache/oracle-cache.cjs --clear     # the entries, the statistics and the kept mismatches
```

Or delete `%LOCALAPPDATA%\aos-diamondsoul-cache\oracle` (and `oracle-mismatch`) in Explorer, or
`~/.cache/aos-diamondsoul-cache/oracle` on Linux.

## 6. Measurements (2026-10-21)

All runs used 2 vitest workers on the same 6 files: `e2e`, `relink`, `pipeline`, `fuse-relink-rebase`,
`diamond-relinkAdapter-bytes` and `qol-fuse`. Each run held its cpu slots. The first four runs had the machine to
themselves; another agent's runs shared it from run 5 on.

| Run | Mode | Wall | Summed file time | Oracle calls |
|---|---|---|---|---|
| 1 | `off` (today's behaviour) | 496 s | 657 s | 256 live |
| 2 | `use`, empty cache | 528 s | 945 s | 256 misses, all stored (about 22 MB of entries) |
| 3 | `use`, warm | **202 s** | **327 s** | 256 hits, 11 spot-checked live, 0 mismatches |
| 4 | `verify`, warm | 592 s | 766 s | 256 hits, **256 verified live, 0 mismatches** |

* All four runs gave identical test IDs and statuses (251 tests).
* Run 2 has a higher summed time than run 1, because the order differed. In run 1, `e2e` ran mostly alone. In run 2
  it ran beside the other files.

Per call, live against a hit (median of 7 hits; under load from another agent's run):

| Call | Live | Hit |
|---|---|---|
| Fuse `direct` | 4.4 s | 40 ms |
| Fuse `ui` | 2.5 s | 43 ms |
| Fuse `ui` with 4 relink tars | 3.5 s | 61 ms |
| `relinkOracle` with 4 tars | 2.1 s | 37 ms |
| `patchViaUI` | 1.0 s | 33 ms |
| `runCombo` (engine `real`) | 10.6 s | 176 ms |
| QoL `patch()` | 25 ms idle, 51 ms under load | 29 ms idle, 38 ms under load |

QoL `patch()` is the reason it stays live: a hit is no faster on an idle machine, and its thousands of random requests
would each need an entry.

Other checks:

* **The other wired files.** In the oracle tests of `fuse` (IPS), `qol` (`patchViaUI`) and
  `diamond-relinkAdapter-sdk`, every hit matched live in mode `verify`.
* **Snapshots.** A `check:quick` run in a snapshot (`%TEMP%\aos-snap\…`) got 43 hits and no misses: the keys are the
  same as in the tree.

## 7. Proofs and when the originals still run

`tests/oracle-cache.test.ts` checks the mechanism without a ROM:

* round trips;
* the three byte encodings, with Maps, Sets, `undefined`, `-0`, Buffers and `$` keys;
* five kinds of corruption, each a miss with a warning;
* the LRU cap;
* a root inside the project being refused;
* key sensitivity: every request field, and a fixture oracle's code, helper, data file, package version, lock file
  and environment, each changed on its own, give a new key, while the cache switches do not;
* the computed dependencies of the four real wrappers;
* that the wrappers keep the originals' other exports;
* the calls that run live;
* the cacheable and non-cacheable failures;
* every mode, verify-mode evidence, the spot-check rate and its log.

With `AOS_ROM`, it also checks a sample of real calls: cached result = live result, byte for byte. The sample is
Fuse `direct` and `ui` with an IPS patch, the relinker, the QoL page and the combo oracle.

The originals still run live in these cases:

* on every cache miss;
* on about 5 % of the hits in every run;
* on every call in `AOS_ORACLE_CACHE=verify`;
* on every call of the reference run before each hand-off to the user (`check:reference`).
