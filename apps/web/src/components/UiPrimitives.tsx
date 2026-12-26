import React, { useEffect, useRef } from 'react';
import { Icon, type IconName } from './Icons.js';

export function StatusBanner({
  tone,
  icon,
  heading,
  body,
  live = 'polite',
  action,
}: {
  tone: 'success' | 'waiting' | 'blocked' | 'neutral';
  icon: IconName;
  heading: string;
  body?: string;
  live?: 'polite' | 'assertive' | 'off';
  action?: React.ReactNode;
}) {
  const cls =
    tone === 'success'
      ? 'status-box status-success'
      : tone === 'waiting'
        ? 'status-box status-waiting'
        : tone === 'blocked'
          ? 'status-box status-blocked'
          : 'status-box';
  return (
    <div
      className={cls}
      role={tone === 'blocked' ? 'alert' : 'status'}
      aria-live={live}
    >
      <Icon name={icon} size={22} />
      <div className="status-text">
        <div style={{ fontWeight: 700 }}>{heading}</div>
        {body && <div className="support-text" style={{ marginTop: 2 }}>{body}</div>}
        {action && <div style={{ marginTop: 10 }}>{action}</div>}
      </div>
    </div>
  );
}

/**
 * Focusable error summary matching `ui-ux-pro-max` WCAG form validation contract.
 */
export function ErrorSummary({
  errors,
}: {
  errors: { field: string; message: string }[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (errors.length > 0) ref.current?.focus();
  }, [errors]);

  if (errors.length === 0) return null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      aria-labelledby="kwik-error-summary-title"
      className="status-box status-blocked"
      style={{ marginBottom: 16 }}
    >
      <Icon name="stop" size={20} />
      <div className="status-text">
        <div id="kwik-error-summary-title" style={{ fontWeight: 700 }}>
          Fix {errors.length === 1 ? 'this detail' : `these ${errors.length} details`} before continuing
        </div>
        <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
          {errors.map((e, i) => (
            <li key={`${e.field}-${i}`}>
              <a href={`#field-${e.field}`} style={{ color: 'var(--kwik-red)' }}>
                {e.message}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * Accessible modal sheet with focus move on open, Escape close, Tab trap, and focus return on close!
 * (Per `ui-ux-pro-max` modal accessibility rule & E01.)
 */
export function AccessibleSheet({
  open,
  titleId,
  onClose,
  children,
}: {
  open: boolean;
  titleId: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    const focusables = () =>
      Array.from(
        sheetRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      );
    const first = focusables()[0];
    if (first) first.focus();
    else sheetRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab') {
        const list = focusables();
        if (list.length === 0) return;
        const firstEl = list[0]!;
        const lastEl = list[list.length - 1]!;
        if (e.shiftKey && document.activeElement === firstEl) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      openerRef.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="modal-sheet"
      >
        {children}
      </div>
    </div>
  );
}

export function CountStat({ label, value, hero = false, note }: { label: string; value: number | string; hero?: boolean; note?: string }) {
  return (
    <div className={hero ? 'metric-tile metric-tile-hero' : 'metric-tile'}>
      <div className="muted-text">{label}</div>
      <div className="metric-num tabular">{value}</div>
      {note && <div className="muted-text" style={{ marginTop: 4 }}>{note}</div>}
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="surface-block stack-12">
      <div>
        <h3>{title}</h3>
        <p className="support-text" style={{ marginBottom: 0 }}>{body}</p>
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}

export function VerificationPill({ status }: { status: 'verified' | 'unverified_student' | 'suspended' }) {
  if (status === 'verified') {
    return (
      <span className="pill pill-green">
        <Icon name="shield" size={14} /> Verified host
      </span>
    );
  }
  if (status === 'suspended') {
    return (
      <span className="pill pill-red">
        <Icon name="stop" size={14} /> Suspended
      </span>
    );
  }
  return (
    <span className="pill pill-amber">
      <Icon name="warning" size={14} /> Student-run (unverified)
    </span>
  );
}
