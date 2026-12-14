import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Me, Results } from '../api';
import { Avatar } from '../components/Avatar';
import { Wordmark } from '../components/Bits';
import { dotCount, dotKind, formatCoins, formatInt, formatRoundDate, myResultLine, shareText } from '../lib';

const CHART_MAX_N = 20;

export function DotChart({ results }: { results: Results }) {
  const cols = results.histogram.filter((h) => h.n >= 1 && h.n <= CHART_MAX_N).sort((a, b) => a.n - b.n);
  const maxCount = cols.reduce((m, c) => Math.max(m, c.count), 0);
  const winner = results.winner?.number ?? null;
  const mine = results.mine?.number ?? null;
  return (
    <figure className="dots">
      <div className="dots__chart" role="list" aria-label="picks for numbers 1 to 20">
        {cols.map((c) => {
          const kind = dotKind(c.n, c.count, winner, mine);
          const dots = dotCount(c.count, maxCount);
          return (
            <div
              key={c.n}
              className={`dots__col dots__col--${kind}`}
              role="listitem"
              aria-label={`${c.n}: ${c.count} ${c.count === 1 ? 'person' : 'people'}${kind === 'winner' ? ', winner' : ''}${
                c.n === mine ? ', you' : ''
              }`}
              data-n={c.n}
              data-dots={dots}
            >
              {Array.from({ length: dots }, (_, i) => (
                <span key={i} className={`dot dot--${kind}`} />
              ))}
            </div>
          );
        })}
      </div>
      <div className="dots__axis" aria-hidden="true">
        {cols.map((c) => (
          <span key={c.n} className={c.n === winner ? 'is-winner' : c.n === mine ? 'is-mine' : undefined}>
            {c.n}
          </span>
        ))}
      </div>
      <figcaption>one dot, one person. a tower means a crowd.</figcaption>
    </figure>
  );
}

interface Props {
  isLatest?: boolean;
  results: Results;
  me?: Me | null;
  onPickTomorrow: () => void;
}

export function ResultsView({ results, me, onPickTomorrow, isLatest = true }: Props) {
  const [copied, setCopied] = useState<null | 'ok' | 'fail'>(null);
  const w = results.winner;

  async function brag() {
    const text = shareText(results);
    try {
      await navigator.clipboard.writeText(text);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  }

  return (
    <div className="screen screen--dark">
      <main className="column results">
        <header className="topbar topbar--dark">
          <Wordmark small />
          <span className="results__date">
            {formatRoundDate(results.roundId)} · {formatInt(results.players)} played
          </span>
        </header>

        {w ? (
          <section className="winner" aria-label="winner">
            <p className="winner__kicker">the loneliest number was</p>
            <p className="winner__number">{w.number}</p>
            <Avatar {...w.avatar} size={104} />
            <p className="winner__name">{w.displayName}</p>
            {w.message && <p className="winner__quote">"{w.message}"</p>}
            <span className="pill pill--yellow">+1,000 coins</span>
          </section>
        ) : (
          <section className="winner winner--none" aria-label="no winner">
            <p className="winner__kicker">the loneliest number was</p>
            <p className="winner__number winner__number--none">?</p>
            <h1 className="winner__nobody">Nobody was lonely {isLatest ? 'last night' : 'that night'}.</h1>
            <p className="soft">every number had a twin. no banner tonight.</p>
          </section>
        )}

        <DotChart results={results} />
        {results.over50 > 0 && <p className="soft small center">+{formatInt(results.over50)} went over 50. brave.</p>}

        {results.paid.length > 0 && (
          <section className="chips" aria-label="also solo, plus 100 each">
            <p className="chips__title">also solo, +100 each</p>
            <ul>
              {results.paid.map((p) => (
                <li key={`${p.number}-${p.displayName}`} className="chip">
                  <Avatar {...p.avatar} size={26} />
                  <span className="chip__num">{p.number}</span>
                  <span className="chip__name">{p.displayName}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="myline" aria-label="your result">
          {me && <Avatar {...me.avatar} size={44} />}
          <p className={results.mine?.tier ? 'myline__text is-win' : 'myline__text'}>{myResultLine(results.mine)}</p>
          {results.mine?.tier === 1 && <span className="pill pill--yellow">+{formatCoins(results.mine.coins || 1000)}</span>}
        </section>

        <button type="button" className="btn btn--lime btn--lock" onClick={onPickTomorrow}>
          PICK FOR TOMORROW
        </button>
        <nav className="results__links">
          <button type="button" className="link-btn" onClick={() => void brag()}>
            brag
          </button>
          <Link to="/stats" className="link-btn">
            nerd stats
          </Link>
        </nav>
        <p className="soft small center" role="status" aria-live="polite">
          {copied === 'ok' ? 'copied. go flex.' : copied === 'fail' ? "couldn't copy. screenshot it." : ''}
        </p>
      </main>
    </div>
  );
}
