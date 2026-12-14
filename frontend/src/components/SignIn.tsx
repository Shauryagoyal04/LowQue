import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';

interface GoogleId {
  accounts: {
    id: {
      initialize: (opts: { client_id: string; callback: (r: { credential: string }) => void }) => void;
      renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
    };
  };
}
declare global {
  interface Window {
    google?: GoogleId;
  }
}

const GSI_SRC = 'https://accounts.google.com/gsi/client';
let gsiPromise: Promise<GoogleId> | null = null;

function loadGsi(): Promise<GoogleId> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  if (gsiPromise) return gsiPromise;
  gsiPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GSI_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => (window.google ? resolve(window.google) : reject(new Error('gsi missing')));
    s.onerror = () => {
      gsiPromise = null;
      reject(new Error('gsi failed'));
    };
    document.head.appendChild(s);
  });
  return gsiPromise;
}

export function signInErrorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'google_not_configured') return 'Google sign-in is not set up on this server yet.';
    if (e.status === 404 || e.status === 403) return 'Dev sign-in is switched off on this server.';
    if (e.code === 'rate_limited') return 'Easy there. Try again in a minute.';
    if (e.message) return e.message;
  }
  return 'Sign-in hiccup. Try again?';
}

export function SignIn({ onSignedIn, clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID }: { onSignedIn: () => void; clientId?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const btnRef = useRef<HTMLDivElement>(null);
  const done = useRef(onSignedIn);
  done.current = onSignedIn;

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    loadGsi()
      .then((g) => {
        if (cancelled || !btnRef.current) return;
        g.accounts.id.initialize({
          client_id: clientId,
          callback: async ({ credential }) => {
            setBusy(true);
            setError(null);
            try {
              await api.googleSignIn(credential);
              done.current();
            } catch (e) {
              setError(signInErrorText(e));
            } finally {
              setBusy(false);
            }
          },
        });
        g.accounts.id.renderButton(btnRef.current, { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with' });
      })
      .catch(() => !cancelled && setError('Could not load Google sign-in.'));
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  if (clientId) {
    return (
      <div className="signin">
        <div ref={btnRef} className="signin__google" />
        {busy && <p className="muted">signing you in...</p>}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }
  return <DevSignIn onSignedIn={onSignedIn} />;
}

function DevSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim()) return setError('Need an email.');
    setBusy(true);
    setError(null);
    try {
      await api.devSignIn(email.trim(), name.trim() || email.trim().split('@')[0]);
      onSignedIn();
    } catch (err) {
      setError(signInErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="signin signin--dev" onSubmit={submit} aria-label="Dev sign in">
      <p className="muted">No Google client id set. Using dev sign-in.</p>
      <label className="field">
        <span>email</span>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
      </label>
      <label className="field">
        <span>name</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn--pink btn--block" disabled={busy}>
        {busy ? 'signing in...' : 'Dev sign in'}
      </button>
    </form>
  );
}
