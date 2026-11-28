// vitest setup file (vite.config.ts test.setupFiles): every Fuse instance a test creates is compiled through the V8
// code cache of src/engines/fuse/node-code-cache.ts (docs/FUSE-ENGINE.md §9). Outputs are unchanged; the cache only
// saves compile time. AOS_FUSE_V8_CACHE=off, AOS_CACHE=off or AOS_REFERENCE=1 keep today's `new Function` path.

import { installFuseCodeCache } from '../../src/engines/fuse/node-code-cache';

installFuseCodeCache();
