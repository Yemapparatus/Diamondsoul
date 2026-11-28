// Help for one control: a "?" button that shows the text as a tooltip on hover/focus and pins it open below
// the control on click (touch screens have no hover). One text element serves both and is the button's description.

import { useState, type ReactNode } from 'react';

export function HelpTip({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className={'help' + (open ? ' is-open' : '')}>
      <button
        type="button"
        className="help-btn"
        aria-label={`About ${label}`}
        aria-expanded={open}
        aria-controls={id}
        aria-describedby={id}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
      >
        ?
      </button>
      <span id={id} role="note" className="help-text">
        {children}
      </span>
    </span>
  );
}

export function Notice({ tone, children, onDismiss }: { tone: 'info' | 'warning' | 'error' | 'ok'; children: ReactNode; onDismiss?: () => void }) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : undefined}>
      <span className="notice-icon" aria-hidden="true">
        {tone === 'error' ? '✕' : tone === 'warning' ? '!' : tone === 'ok' ? '✓' : 'i'}
      </span>
      <div className="notice-body">{children}</div>
      {onDismiss && (
        <button type="button" className="btn-icon" onClick={onDismiss} aria-label="Dismiss">
          ×
        </button>
      )}
    </div>
  );
}
