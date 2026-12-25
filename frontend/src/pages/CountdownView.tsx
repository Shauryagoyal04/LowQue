import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { GameState } from '../api';
import { HowItWorks, MeChip, Wordmark } from '../components/Bits';
import { useCountdown, useServerNow } from '../hooks';
import { closedRevealTarget, formatCountdown } from '../lib';

const LINES = ['Counting the lonely ones...', 'Checking for twins...', 'Separating the crowds...', 'Finding the loner...'];

export function CountdownView({ state, reload, tooLate = false }: { state: GameState; reload: () => void; tooLate?: boolean }) {
  const [rules, setRules] = useState(false);
  const now = useServerNow(state.now);
  const target = closedRevealTarget(Date.parse(state.openRound.revealAt), Date.parse(state.now));
  const remaining = useCountdown(target, now, reload);
  const line = LINES[Math.floor(now / 4000) % LINES.length];
  return (
    <div className="screen screen--lime">
      <main className="column countdown">
        <header className="topbar">
          <Wordmark />
          <MeChip me={state.me} />
        </header>
        {tooLate && (
          <p className="form-error center" role="alert">
            Too late. Picking closed at 11:00 PM, so that one didn't count.
          </p>
        )}
        <p className="countdown__kicker">picking is closed. reveal in</p>
        <p className="countdown__clock mono" role="timer" aria-live="off" aria-label={`reveal in ${formatCountdown(remaining)}`}>
          {formatCountdown(remaining)}
        </p>
        <p className="countdown__line" aria-live="polite">
          <span className="pill pill--yellow">{line}</span>
        </p>
        {state.myPick !== null ? (
          <p className="muted center">
            you said <strong>{state.myPick}</strong>. fingers crossed.
          </p>
        ) : (
          <p className="muted center">you sat this one out. next round opens at 11:11 PM.</p>
        )}
        <footer className="footer">
          <span>reveal at 11:11 PM IST</span>
          <span className="footer__end">
            <Link to="/stats" className="footer-link">
              stats
            </Link>
            <button type="button" className="help-btn" aria-label="How it works" onClick={() => setRules(true)}>
              ?
            </button>
          </span>
        </footer>
      </main>
      {rules && <HowItWorks onClose={() => setRules(false)} />}
    </div>
  );
}
