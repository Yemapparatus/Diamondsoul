// Step 1: the ROM. Drop zone + file picker, identity (CRC32, Fuse checksum, clean/unknown badge), opt-in local copy.

import { useState, type DragEvent } from 'react';
import { CLEAN_USA_CRC32, CLEAN_USA_FUSE_CHECKSUM, crc32Hex, hex32 } from '../../core';
import { formatSize } from '../helpers';
import type { RomController } from '../useRom';
import { Notice } from './Help';

export function RomCard({ ctl }: { ctl: RomController }) {
  const { rom } = ctl;
  const [dragging, setDragging] = useState(false);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = e.dataTransfer.files;
    // Like both originals, exactly one file is read.
    if (files.length >= 1) void ctl.loadFile(files[0]!);
  };
  const dragProps = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop,
  };

  const picker = (label: string, primary: boolean) => (
    <label className={'file-pick' + (primary ? ' file-pick-primary' : '')}>
      <input
        type="file"
        className="sr-only"
        accept=".gba,.bin,.agb,application/octet-stream"
        data-qol="rom"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void ctl.loadFile(f);
          e.target.value = '';
        }}
      />
      <span className="btn btn-secondary" aria-hidden="true">
        {label}
      </span>
      <span className="sr-only">{label}</span>
    </label>
  );

  return (
    <section className="card" aria-labelledby="rom-h" {...(rom ? dragProps : {})}>
      <div className="card-head">
        <h2 id="rom-h">
          <span className="step">1</span> Game ROM
        </h2>
        {rom && <RomBadge clean={rom.identity.isCleanUsa} />}
      </div>

      {!rom && (
        <div className={'dropzone' + (dragging ? ' is-dragging' : '')} {...dragProps}>
          <p className="dropzone-title">Drop your Aria of Sorrow ROM here</p>
          <p className="muted">Castlevania: Aria of Sorrow (USA), .gba. It is read on this device only and never uploaded.</p>
          {picker('Choose ROM file…', true)}
          {ctl.busy && <p className="muted" role="status">Reading…</p>}
        </div>
      )}

      {rom && (
        <div className="rom-info">
          <p className="rom-name">
            <span className="mono">{rom.name}</span>
            {rom.source === 'stored' && <span className="tag">from this browser</span>}
            {rom.source === 'dev' && <span className="tag tag-dev">dev server</span>}
          </p>
          <dl className="facts">
            <div>
              <dt>CRC32</dt>
              <dd className={'mono ' + (rom.identity.crc32Ok ? 'ok' : 'bad')}>{rom.identity.crc32Hex}</dd>
            </div>
            <div>
              <dt>Fuse checksum</dt>
              <dd className={'mono ' + (rom.identity.fuseChecksumOk ? 'ok' : 'bad')}>{rom.identity.fuseChecksumHex}</dd>
            </div>
            <div>
              <dt>Size</dt>
              <dd>{formatSize(rom.identity.size)}</dd>
            </div>
          </dl>
          {!rom.identity.isCleanUsa && (
            <Notice tone="warning">
              <p>
                This is not the clean USA ROM (expected CRC32 <span className="mono">{crc32Hex(CLEAN_USA_CRC32)}</span>, Fuse checksum{' '}
                <span className="mono">{hex32(CLEAN_USA_FUSE_CHECKSUM)}</span>). Fuse’s page only shows a warning and the QoL patcher does not check
                the ROM at all, but the result may not work or may differ from other players' ROMs.
              </p>
              {rom.identity.warnings
                .filter((w) => w.startsWith('ROM size'))
                .map((w) => (
                  <p key={w}>{w}</p>
                ))}
              <label className="check">
                <input type="checkbox" checked={ctl.confirmUnclean} onChange={(e) => ctl.setConfirmUnclean(e.target.checked)} />
                <span>Use this ROM anyway</span>
              </label>
            </Notice>
          )}
          <div className="row-wrap">
            <label className="check">
              <input
                type="checkbox"
                checked={ctl.stored}
                disabled={!ctl.storeAvailable}
                onChange={(e) => void ctl.setRemember(e.target.checked)}
              />
              <span>Remember this ROM in this browser</span>
            </label>
            {ctl.stored && (
              <button type="button" className="btn btn-quiet" onClick={() => void ctl.clearStored()}>
                Forget stored ROM
              </button>
            )}
          </div>
          <p className="muted small">
            {ctl.storeAvailable
              ? 'The copy stays in this browser’s IndexedDB and loads automatically next time. It is never uploaded.'
              : 'This browser does not allow local storage here, so the ROM cannot be remembered.'}
          </p>
          <div className="row-wrap">
            {picker('Load a different ROM…', false)}
            <button type="button" className="btn btn-quiet" onClick={ctl.unload}>
              Unload
            </button>
          </div>
        </div>
      )}
      {ctl.error && <Notice tone="error">{ctl.error}</Notice>}
    </section>
  );
}

function RomBadge({ clean }: { clean: boolean }) {
  return clean ? (
    <span className="badge badge-ok" title="CRC32 and Fuse checksum match the clean USA ROM">
      ✓ Clean USA ROM
    </span>
  ) : (
    <span className="badge badge-warn" title="Checksums do not match the clean USA ROM">
      ! Unknown ROM
    </span>
  );
}
