import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { GameState } from '../api';
import { Avatar } from '../components/Avatar';
import { BannerStrip } from '../components/BannerStrip';
import { HowItWorks, MeChip, Sheet, Wordmark } from '../components/Bits';
import { SignIn } from '../components/SignIn';
import { useCountdown, useServerNow } from '../hooks';
import { formatCountdown, formatInt } from '../lib';

interface Props {
  state: GameState;
  number: number;
  streakBonus?: number;
  reload: () => void;
}

export function PickedView({ state, number, streakBonus, reload }: Props) {
  const [signIn, setSignIn] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const now = useServerNow(state.now);
  const remaining = useCountdown(Date.parse(state.openRound.revealAt), now, reload);
  const digits = String(number);

  return (
    <div className="screen screen--lime">
      <BannerStrip banner={state.banner} me={state.me} lastRoundId={state.lastRoundId} onUpdated={reload} />
      <main className="column">
        <header className="topbar">
          <Wordmark />
          <MeChip me={state.me} />
        </header>
        <h1 className="tagline">
          Locked in. <span className="pill pill--yellow">No take-backs.</span>
        </h1>
        <div className="locked" aria-label={`your number: ${digits}, locked`}>
          <span aria-hidden="true" className={digits.length > 6 ? 'big-number__digits--long' : digits.length > 3 ? 'big-number__digits--mid' : undefined}>
            {digits.split('').map((d, i) => (
              <span key={i} className={`big-number__digit ${i % 2 ? 'is-white' : 'is-yellow'}`}>
                {d}
              </span>
            ))}
          </span>
          <span className="stamp" aria-hidden="true">
            LOCKED
          </span>
        </div>
        {streakBonus ? (
          <p className="bonus" role="status">
            streak bonus <span className="pill pill--yellow">+{streakBonus}</span>
          </p>
        ) : null}
        <section className="dark-card">
          <p className="dark-card__label">If you win, this is you on the banner:</p>
          <div className="dark-card__row">
            <Avatar {...state.me.avatar} size={52} />
            <div>
              <p className="dark-card__name">
                {state.me.displayName} won with <span className="pill pill--yellow">{digits}</span>
              </p>
              <p className="dark-card__quote">(say something)</p>
            </div>
          </div>
        </section>
        <div className="btn-row">
          <Link to="/glow-up" className="btn btn--yellow">
            Glow up
          </Link>
          {state.me.isGuest && (
            <button type="button" className="btn btn--pink" onClick={() => setSignIn(true)}>
              Save with Google
            </button>
          )}
        </div>
        <p className="muted center">Back at 11:11 PM. Pray nobody copies you.</p>
        <footer className="footer">
          <span>
            reveal in <strong className="mono">{formatCountdown(remaining)}</strong>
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
      {signIn && (
        <Sheet title="save your streak" onClose={() => setSignIn(false)}>
          <p className="muted">Keep your coins and streak on every device.</p>
          <SignIn
            onSignedIn={() => {
              setSignIn(false);
              reload();
            }}
          />
        </Sheet>
      )}
      {showRules && <HowItWorks onClose={() => setShowRules(false)} />}
    </div>
  );
}
