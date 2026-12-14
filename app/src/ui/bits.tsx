// Small shared pieces: page head, notices, buttons with busy state, copy field, toast, error text.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { ApiError } from '../lib/api';

export function PageHead({ title, intro, back, children }: { title: string; intro?: string; back?: { href: string; label: string }; children?: ReactNode }) {
  // Each screen names itself in the tab title.
  useEffect(() => {
    document.title = `${title} · Pocket`;
    return () => {
      document.title = 'Pocket';
    };
  }, [title]);
  return (
    <div className="page-head">
      {back && (
        <a className="back" href={back.href}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {back.label}
        </a>
      )}
      <h1>{title}</h1>
      {intro && <p>{intro}</p>}
      {children}
    </div>
  );
}

export function Busy({ busy, children, ...rest }: { busy: boolean; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} aria-busy={busy || undefined} disabled={busy || rest.disabled}>
      {busy && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function errorText(e: unknown, t: ReturnType<typeof useI18n>['t']): string {
  const lang = document.documentElement.lang || 'en';
  if (e instanceof ApiError) {
    if (e.code === 'offline') return t('common.offline');
    if (e.code === 'budget_used') return t('common.budget', { time: resetTime() });
    if (e.code === 'ai_unavailable' || e.code === 'timeout') return t('common.ai_down');
    if (e.status === 429) return t('common.rate_limited');
    if (e.status === 404 || e.status === 401) return t('trips.not_found');
    if (e.status === 409) return t('common.conflict');
    if (e.status === 403) return t('common.view_only');
    // Server messages are written in English, so other languages get the plain message only.
    return t('common.error', { detail: lang === 'en' ? e.message || e.code : '' }).trim();
  }
  return t('common.error', { detail: lang === 'en' ? ((e as Error)?.message ?? '') : '' }).trim();
}

function resetTime(): string {
  const d = new Date();
  d.setUTCHours(24, 0, 0, 0);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function Notice({ kind = 'info', children, role }: { kind?: 'info' | 'warn' | 'danger' | 'ok'; children: ReactNode; role?: 'alert' | 'status' }) {
  return (
    <div className={`notice notice--${kind}`} role={role}>
      <div>{children}</div>
    </div>
  );
}

export function CopyField({ label, value, help, id }: { label: string; value: string; help?: string; id: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const el = document.getElementById(id) as HTMLInputElement | null;
      el?.select();
      document.execCommand?.('copy');
    }
    setDone(true);
    setTimeout(() => setDone(false), 1800);
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="copyline">
        <input id={id} className="input" readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn btn--small" onClick={copy}>
          {done ? t('common.copied') : t('common.copy')}
        </button>
      </div>
      {help && <span className="help">{help}</span>}
    </div>
  );
}

export function Toast({ text, onDone }: { text: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!text) return;
    const h = setTimeout(onDone, 2200);
    return () => clearTimeout(h);
  }, [text, onDone]);
  // The live region is always on the page, so screen readers announce the text when it arrives.
  return (
    <div role="status" aria-live="polite" className="toast-region">
      {text && <div className="toast">{text}</div>}
    </div>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  const { t } = useI18n();
  return (
    <div aria-busy="true" aria-label={t('common.loading')}>
      <div className="skel skel--block" />
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skel skel--line" style={{ width: `${90 - i * 15}%` }} />
      ))}
    </div>
  );
}

export function Dialog({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="sheet-dialog" aria-label={label} onClose={onClose} onCancel={onClose}>
      <div className="sheet stack">{children}</div>
    </dialog>
  );
}

export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <rect x="3" y="6" width="26" height="22" rx="7" fill="var(--color-accent)" />
      <path d="M3 13h26" stroke="var(--color-accent-ink)" strokeWidth="2.5" />
      <rect x="3" y="6" width="26" height="22" rx="7" fill="none" stroke="var(--color-accent-ink)" strokeWidth="2" />
    </svg>
  );
}
