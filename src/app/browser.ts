// Small browser-only utilities (downloads, clipboard, the remembered Mute BGM choice). All fail soft.

export function downloadBytes(bytes: Uint8Array | string, filename: string, type = 'application/octet-stream'): void {
  const blob = new Blob([bytes], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Resolves true when the text reached the clipboard. */
export async function copyText(text: string, fallbackInput?: HTMLInputElement | HTMLTextAreaElement | null): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the selection fallback (e.g. plain http on a LAN address)
  }
  if (!fallbackInput) return false;
  try {
    fallbackInput.focus();
    fallbackInput.select();
    return document.execCommand('copy');
  } catch {
    return false;
  }
}

// Like the QoL page, Mute BGM is remembered per browser rather than per settings (docs/re/qol-options.md §4.1).
const MUTE_KEY = 'aos-combined-rando:muteBGM';

export function readStoredMute(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeStoredMute(mute: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, mute ? 'true' : 'false');
  } catch {
    // storage blocked: the choice simply is not remembered
  }
}

/** Page URL without query or fragment: the base of share links. */
export function pageBaseUrl(): string {
  if (typeof location === 'undefined') return '';
  return location.origin + location.pathname;
}

export function currentSearch(): string {
  return typeof location === 'undefined' ? '' : location.search;
}

/** Drops the query from the address bar (after "Unlock", so a reload does not lock the page again). */
export function clearAddressQuery(): void {
  try {
    history.replaceState(history.state, '', location.pathname + location.hash);
  } catch {
    // ignore (sandboxed frames)
  }
}
