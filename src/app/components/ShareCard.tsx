// Share link (copy) and "Import link" (our links, plain Fuse links, plain QoL links).

import { useMemo, useRef, useState, type Dispatch, type FormEvent } from 'react';
import type { CombinedSettings } from '../../engines/types';
import { encodeShareUrl, parseShareUrl } from '../../core';
import { copyText, pageBaseUrl } from '../browser';
import { DIAMOND_TEST_UI, linkNoticesFor, type Action, type Notice as NoticeData } from '../state';
import { Notice } from './Help';

export function ShareCard({
  settings,
  removedMembers = 0,
  locked,
  dispatch,
}: {
  settings: CombinedSettings;
  /** Archive members removed in the Patches view (they are not in the link either). */
  removedMembers?: number;
  locked: boolean;
  dispatch: Dispatch<Action>;
}) {
  const url = useMemo(() => encodeShareUrl(settings, pageBaseUrl()), [settings]);
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle');
  const [text, setText] = useState('');
  const [notices, setNotices] = useState<NoticeData[]>([]);
  const linkRef = useRef<HTMLInputElement>(null);
  const hasFiles = settings.patches.mode !== 'none';

  const copy = async () => {
    setCopied((await copyText(url, linkRef.current)) ? 'ok' : 'fail');
    setTimeout(() => setCopied('idle'), 2500);
  };

  const onImport = (e: FormEvent) => {
    e.preventDefault();
    let link;
    try {
      link = parseShareUrl(text, { allowDiamondTest: DIAMOND_TEST_UI });
    } catch (err) {
      setNotices([{ tone: 'warning', text: `That does not look like a link: ${(err as Error).message}` }]);
      return;
    }
    const out = linkNoticesFor(link, 'import', { palette: settings.palette ?? 'vanilla' });
    if (link.kind !== 'empty') {
      dispatch({ type: 'applyLink', link, source: 'import' });
      out.unshift({ tone: 'info', text: 'Settings loaded from the link.' });
      setText('');
    }
    setNotices(out);
  };

  return (
    <section className="card" aria-labelledby="share-h">
      <div className="card-head">
        <h2 id="share-h">Share</h2>
      </div>
      <label className="field-label" htmlFor="share-url">
        Share link
      </label>
      <div className="share-row">
        <input id="share-url" ref={linkRef} className="mono" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn btn-secondary" onClick={() => void copy()}>
          {copied === 'ok' ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="muted small" role="status">
        {copied === 'fail' ? 'Copying failed; select the link and copy it by hand. ' : ''}
        Opens this page with the same seed and settings (locked, so everyone gets the same ROM). The randomizer part of the link also works on Fuse’s beta
        page and the QoL part on the QoL patcher’s page.
        {hasFiles ? ' Patch files cannot travel in a link; share them separately.' : ''}
        {hasFiles && removedMembers > 0
          ? ` You removed ${removedMembers === 1 ? 'one archive member' : `${removedMembers} archive members`} in the Patches view; tell the others which, or they will get a different ROM.`
          : ''}
      </p>

      <form onSubmit={onImport} className="import">
        <label className="field-label" htmlFor="import-url">
          Import a link
        </label>
        <div className="share-row">
          <input
            id="import-url"
            className="mono"
            value={text}
            disabled={locked}
            placeholder="Paste a link from this page, Fuse or the QoL patcher"
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary" disabled={locked || !text.trim()}>
            Import
          </button>
        </div>
        {locked && <p className="field-note">Unlock the settings to import another link.</p>}
        {notices.map((n, i) => (
          <Notice key={i} tone={n.tone}>
            {n.text}
          </Notice>
        ))}
      </form>
    </section>
  );
}
