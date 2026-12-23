import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { isServerWaking, subscribeServerWaking, type Me } from '../api';
import { Avatar } from './Avatar';

export function Wordmark({ small }: { small?: boolean }) {
  return (
    <span className={`wordmark${small ? ' wordmark--small' : ''}`} aria-label="Lowque">
      <span aria-hidden="true">
        LOW<span className="pill pill--yellow wordmark__pill">QUE</span>
      </span>
    </span>
  );
}

export function MeChip({ me }: { me: Me }) {
  return (
    <Link to="/glow-up" className="me-chip" aria-label={`${me.displayName}, ${me.streak} day streak. Glow up your avatar`}>
      <Avatar {...me.avatar} size={30} />
      <span className="me-chip__name">{me.displayName}</span>
      {me.streak > 0 && <span className="me-chip__streak">{me.streak}d</span>}
    </Link>
  );
}

/** True while some API call has been pending for a few seconds (the free backend is booting). */
export function useServerWaking(): boolean {
  return useSyncExternalStore(subscribeServerWaking, isServerWaking, isServerWaking);
}

export function Loading({ label = 'counting the lonely ones', dark }: { label?: string; dark?: boolean }) {
  const waking = useServerWaking();
  return (
    <div className={`state-box${dark ? ' state-box--dark' : ''}`} role="status" aria-live="polite">
      <div className="bouncy" aria-hidden="true">
        <span /> <span /> <span />
      </div>
      {waking ? (
        <>
          <p className="state-box__title">waking up the server...</p>
          <p className="state-box__detail">free hosting, big dreams. this can take up to a minute.</p>
        </>
      ) : (
        <p>{label}...</p>
      )}
    </div>
  );
}

export function ErrorBox({ message, onRetry, dark }: { message?: string; onRetry?: () => void; dark?: boolean }) {
  return (
    <div className={`state-box${dark ? ' state-box--dark' : ''}`} role="alert">
      <p className="state-box__title">Something went sideways.</p>
      {message && <p className="state-box__detail">{message}</p>}
      {onRetry && (
        <button type="button" className="btn btn--yellow" onClick={onRetry}>
          try again
        </button>
      )}
    </div>
  );
}

/** Accessible bottom sheet: Escape or backdrop closes, focus moves inside. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, button, [href], [tabindex]:not([tabindex="-1"])');
    (first ?? ref.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={ref}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="sheet__head">
          <h2 className="sheet__title">{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function HowItWorks({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="how it works" onClose={onClose}>
      <ol className="rules">
        <li>
          <span className="rules__n">1</span>
          <span>
            Pick one whole number a day. <span className="pill pill--yellow">No take-backs.</span>
          </span>
        </li>
        <li>
          <span className="rules__n">2</span>
          <span>
            The <span className="pill pill--yellow">lowest number nobody else picked</span> wins 1,000 coins and the banner.
          </span>
        </li>
        <li>
          <span className="rules__n">3</span>
          <span>Picking closes 11 PM IST. Reveal at 11:11 PM. Other solo numbers earn coins too.</span>
        </li>
      </ol>
      <button type="button" className="btn btn--pink btn--block" onClick={onClose}>
        got it
      </button>
    </Sheet>
  );
}

export function BackLink({ to = '/', dark }: { to?: string; dark?: boolean }) {
  return (
    <Link to={to} className={`back-link${dark ? ' back-link--dark' : ''}`} aria-label="Back to the game">
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </Link>
  );
}

export function BackspaceIcon() {
  return (
    <svg viewBox="0 0 32 24" width="30" height="22" aria-hidden="true">
      <path d="M10 3h18a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H10L2 12z" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round" />
      <path d="M15 8l8 8M23 8l-8 8" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}
