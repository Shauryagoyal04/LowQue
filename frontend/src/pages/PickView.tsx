import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, type GameState, type PickResponse } from '../api';
import { BannerStrip } from '../components/BannerStrip';
import { BackspaceIcon, HowItWorks, MeChip, Wordmark } from '../components/Bits';
import { useCountdown, useServerNow } from '../hooks';
import { appendDigit, backspace, formatCountdown, formatInt } from '../lib';

export function NumberDisplay({ value, label }: { value: string; label?: string }) {
  return (
    <div className="big-number" aria-live="polite" aria-atomic="true" aria-label={label ?? (value ? `your number: ${value}` : 'no number yet')}>
      {value === '' ? (
        <span className="big-number__digit big-number__digit--q" aria-hidden="true">
          ?
        </span>
      ) : (
        <span aria-hidden="true" className={value.length > 6 ? 'big-number__digits--long' : value.length > 3 ? 'big-number__digits--mid' : undefined}>
          {value.split('').map((d, i) => (
            <span key={i} className={`big-number__digit ${i % 2 ? 'is-white' : 'is-yellow'}`}>
              {d}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

export function Keypad({ onDigit, onClear, onBackspace }: { onDigit: (d: string) => void; onClear: () => void; onBackspace: () => void }) {
  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  return (
    <div className="keypad" role="group" aria-label="number keypad">
      {digits.map((d, i) => (
        <button key={d} type="button" className={`key ${i % 2 ? 'key--yellow' : 'key--white'}`} onClick={() => onDigit(d)}>
          {d}
        </button>
      ))}
      <button type="button" className="key key--soft key--word" onClick={onClear}>
        clear
      </button>
      <button type="button" className="key key--white" onClick={() => onDigit('0')}>
        0
      </button>
      <button type="button" className="key key--soft" onClick={onBackspace} aria-label="Backspace">
        <BackspaceIcon />
      </button>
    </div>
  );
}

export function pickErrorText(e: unknown): string {
  if (e instanceof ApiError) {
    switch (e.code) {
      case 'round_closed':
        return 'Too late. Picking just closed.';
      case 'already_picked':
        return 'You already locked one in today.';
      case 'invalid_number':
        return 'Whole numbers only, 1 to 999999999.';
      case 'rate_limited':
        return 'Easy, tiger. Try again in a minute.';
      case 'network_error':
        return 'No signal. Try again?';
    }
  }
  return "Couldn't lock that. Try again?";
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}

interface Props {
  onTooLate?: () => void;
  state: GameState;
  onLocked: (r: PickResponse) => void;
  reload: () => void;
}

export function PickView({ state, onLocked, reload, onTooLate }: Props) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const now = useServerNow(state.now);
  const remaining = useCountdown(Date.parse(state.openRound.closesAt), now, reload);

  const digit = useCallback((d: string) => {
    setError(null);
    setValue((v) => appendDigit(v, d));
  }, []);
  const clear = useCallback(() => setValue(''), []);
  const back = useCallback(() => setValue((v) => backspace(v)), []);

  const valueRef = useRef(value);
  valueRef.current = value;
  const busyRef = useRef(false);

  const lock = useCallback(async () => {
    const v = valueRef.current;
    if (!v || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await api.pick(v);
      onLocked(res);
    } catch (e) {
      setError(pickErrorText(e));
      if (e instanceof ApiError && e.code === 'round_closed') onTooLate?.();
      if (e instanceof ApiError && (e.code === 'round_closed' || e.code === 'already_picked')) reload();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [onLocked, reload, onTooLate]);

  useEffect(() => {
    if (showRules) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        digit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        back();
      } else if (e.key === 'Escape' || e.key === 'Delete') {
        clear();
      } else if (e.key === 'Enter') {
        // A focused button handles Enter itself (click); don't lock twice.
        if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement) return;
        e.preventDefault();
        void lock();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [digit, back, clear, lock, showRules]);

  return (
    <div className="screen screen--lime">
      <BannerStrip banner={state.banner} me={state.me} lastRoundId={state.lastRoundId} onUpdated={reload} />
      <main className="column">
        <header className="topbar">
          <Wordmark />
          <MeChip me={state.me} />
        </header>
        <h1 className="tagline">
          Go low. Stay <span className="pill pill--yellow">lonely.</span>
        </h1>
        <NumberDisplay value={value} />
        <Keypad onDigit={digit} onClear={clear} onBackspace={back} />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className={`btn btn--lock ${value ? 'btn--pink' : 'btn--soft'}`}
          onClick={() => void lock()}
          disabled={!value || busy}
        >
          {busy ? 'LOCKING...' : value ? `LOCK ${value}!` : 'PICK A NUMBER'}
        </button>
        <footer className="footer">
          <span>
            closes in <strong className="mono">{formatCountdown(remaining)}</strong>
          </span>
          <span>{formatInt(state.openRound.players)} playing</span>
          <span className="footer__end">
            <Link to="/stats" className="footer-link">
              stats
            </Link>
            <button type="button" className="help-btn" aria-label="How it works" onClick={() => setShowRules(true)}>
              ?
            </button>
          </span>
        </footer>
      </main>
      {showRules && <HowItWorks onClose={() => setShowRules(false)} />}
    </div>
  );
}
