// The loaded ROM: file picker / drop, the opt-in IndexedDB copy, and (dev server only) ?devrom.

import { useCallback, useEffect, useRef, useState } from 'react';
import { identifyRom, type RomIdentity } from '../core';
import { MAX_ROM_BYTES, formatSize } from './helpers';
import { clearStoredRom, isRomStoreAvailable, loadStoredRom, saveStoredRom } from './romStore';

export interface LoadedRom {
  name: string;
  bytes: Uint8Array;
  identity: RomIdentity;
  source: 'file' | 'stored' | 'dev';
}

export interface RomController {
  rom: LoadedRom | null;
  busy: boolean;
  error: string | null;
  /** A copy is kept in IndexedDB (the "remember" checkbox). */
  stored: boolean;
  storeAvailable: boolean;
  /** The user confirmed generating with a ROM that is not the clean USA dump. */
  confirmUnclean: boolean;
  setConfirmUnclean(v: boolean): void;
  loadFile(file: File): Promise<void>;
  setRemember(v: boolean): Promise<void>;
  clearStored(): Promise<void>;
  unload(): void;
}

export function useRom(): RomController {
  const [rom, setRom] = useState<LoadedRom | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stored, setStored] = useState(false);
  const [confirmUnclean, setConfirmUnclean] = useState(false);
  const [storeAvailable] = useState(isRomStoreAvailable);
  const started = useRef(false);
  const storedRef = useRef(stored);
  storedRef.current = stored;

  const accept = useCallback((name: string, bytes: Uint8Array, source: LoadedRom['source']) => {
    setRom({ name, bytes, identity: identifyRom(bytes), source });
    setConfirmUnclean(false);
    setError(null);
  }, []);

  useEffect(() => {
    // Runs once (StrictMode mounts effects twice in development).
    if (started.current) return;
    started.current = true;
    void (async () => {
      setBusy(true);
      let haveRom = false;
      try {
        if (import.meta.env.DEV && new URLSearchParams(location.search).has('devrom')) {
          // DEV ONLY: vite.config.ts serves the file named by env AOS_ROM; production builds drop this branch.
          try {
            const res = await fetch('/__dev/rom', { cache: 'no-store' });
            if (res.ok) {
              accept('AOS_ROM (dev server)', new Uint8Array(await res.arrayBuffer()), 'dev');
              haveRom = true;
            } else setError(`?devrom: the dev server answered HTTP ${res.status} (is AOS_ROM set?)`);
          } catch (e) {
            setError(`?devrom: ${(e as Error).message}`);
          }
        }
        const saved = await loadStoredRom();
        if (saved) {
          setStored(true);
          if (!haveRom) accept(saved.name, saved.bytes, 'stored');
        }
      } finally {
        setBusy(false);
      }
    })();
  }, [accept]);

  const loadFile = useCallback(
    async (file: File) => {
      if (file.size > MAX_ROM_BYTES) {
        setError(`${file.name} is ${formatSize(file.size)}; a GBA ROM is at most 32 MiB.`);
        return;
      }
      setBusy(true);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        accept(file.name, bytes, 'file');
        // "Remember" stays on for the new file.
        if (storedRef.current) setStored(await saveStoredRom({ name: file.name, bytes }));
      } catch (e) {
        setError(`Could not read ${file.name}: ${(e as Error).message}`);
      } finally {
        setBusy(false);
      }
    },
    [accept],
  );

  const setRemember = useCallback(
    async (v: boolean) => {
      if (v) {
        if (!rom) return;
        const ok = await saveStoredRom({ name: rom.name, bytes: rom.bytes });
        setStored(ok);
        if (!ok) setError('This browser refused to store the ROM (private window or storage blocked).');
      } else {
        await clearStoredRom();
        setStored(false);
      }
    },
    [rom],
  );

  const clearStored = useCallback(async () => {
    await clearStoredRom();
    setStored(false);
  }, []);

  const unload = useCallback(() => {
    setRom(null);
    setConfirmUnclean(false);
    setError(null);
  }, []);

  return { rom, busy, error, stored, storeAvailable, confirmUnclean, setConfirmUnclean, loadFile, setRemember, clearStored, unload };
}
