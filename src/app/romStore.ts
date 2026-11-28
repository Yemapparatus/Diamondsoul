// Opt-in local copy of the user's ROM in IndexedDB (this browser only; nothing is ever uploaded).
// Every call fails soft: private windows and blocked storage simply behave as "nothing stored".

const DB_NAME = 'aos-combined-rando';
const STORE = 'rom';
const KEY = 'rom';

export interface StoredRom {
  name: string;
  bytes: Uint8Array;
}

export function isRomStoreAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      let result: T;
      req.onsuccess = () => {
        result = req.result;
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error ?? req.error ?? new Error('IndexedDB request failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } finally {
    db.close();
  }
}

export async function loadStoredRom(): Promise<StoredRom | null> {
  if (!isRomStoreAvailable()) return null;
  try {
    const v = (await withStore('readonly', (s) => s.get(KEY))) as { name?: unknown; bytes?: unknown } | undefined;
    if (!v || typeof v.name !== 'string' || !(v.bytes instanceof ArrayBuffer)) return null;
    return { name: v.name, bytes: new Uint8Array(v.bytes) };
  } catch {
    return null;
  }
}

/** Resolves true when the ROM was stored. */
export async function saveStoredRom(rom: StoredRom): Promise<boolean> {
  if (!isRomStoreAvailable()) return false;
  try {
    const bytes = rom.bytes.slice().buffer as ArrayBuffer;
    await withStore('readwrite', (s) => s.put({ name: rom.name, bytes, savedAt: Date.now() }, KEY));
    return true;
  } catch {
    return false;
  }
}

export async function clearStoredRom(): Promise<void> {
  if (!isRomStoreAvailable()) return;
  try {
    await withStore('readwrite', (s) => s.delete(KEY));
  } catch {
    // nothing stored or storage blocked: either way nothing is left to clear
  }
}
