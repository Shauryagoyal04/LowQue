import { api, type Stats } from '../api';
import { Avatar } from '../components/Avatar';
import { BackLink, ErrorBox, Loading, Wordmark } from '../components/Bits';
import { useLoad } from '../hooks';
import { formatCoins, formatInt, formatRoundDate } from '../lib';

function plural(n: number, one: string, many = `${one}s`) {
  return `${formatInt(n)} ${n === 1 ? one : many}`;
}

export function youSentence(me: Stats['me']): string {
  if (me.played === 0) return "You haven't played yet. The keypad misses you.";
  const parts = [`You played ${plural(me.played, 'round')}`];
  parts.push(me.wins > 0 ? `won ${plural(me.wins, 'time')}` : 'won zero (so far)');
  if (me.bestFinish !== null && me.wins === 0) parts.push(`best finish #${me.bestFinish}`);
  let s = parts.join(', ') + '.';
  s += ` Best streak ${plural(me.bestStreak, 'day')}. ${formatCoins(me.coinsEarned)} coins earned.`;
  if (me.uniqueCount > 0) s += ` Solo ${plural(me.uniqueCount, 'time')}.`;
  if (me.favouriteRange) s += ` Comfort zone: ${me.favouriteRange}.`;
  return s;
}

export function StatsPage() {
  const stats = useLoad(() => api.stats(), []);
  const me = useLoad(() => api.me(), []);
  const s = stats.data;

  return (
    <div className="screen screen--pale">
      <main className="column stats">
        <header className="topbar">
          <BackLink />
          <Wordmark small />
          <span className="topbar__spacer" />
        </header>
        <h1 className="page-title">
          Nerd <span className="pill pill--yellow">stats</span>
        </h1>
        {!s && stats.error && <ErrorBox message={stats.error.message} onRetry={() => void stats.reload()} />}
        {!s && !stats.error && <Loading label="crunching numbers" />}
        {s && (
          <>
            <section className="records" aria-label="records">
              <Record n={s.mostCrowded?.number} line={s.mostCrowded ? `${plural(s.mostCrowded.count, 'person', 'people')} picked it last round. groupthink.` : null} title="most crowded" />
              <Record n={s.recordLow?.number} line={s.recordLow ? `lowest winner ever, ${formatRoundDate(s.recordLow.roundId)}. legend.` : null} title="record low" />
              <Record n={s.luckiest?.number} line={s.luckiest ? `won ${plural(s.luckiest.wins, 'time')}. suspicious.` : null} title="luckiest" />
              <Record n={s.cursed?.number} line={s.cursed ? `picked ${plural(s.cursed.picks, 'time')}. never won. cursed.` : null} title="cursed" />
            </section>

            <section className="panel" aria-label="where everyone goes">
              <h2 className="section-title">Where everyone goes</h2>
              <Heatmap heatmap={s.heatmap} />
              <p className="muted small">1 to 100, all time. bigger dot, bigger crowd.</p>
            </section>

            <section className="panel" aria-label="the last two weeks">
              <h2 className="section-title">The last two weeks</h2>
              {s.recentWinners.length === 0 ? (
                <p className="muted">no reveals yet.</p>
              ) : (
                <ol className="timeline">
                  {s.recentWinners.map((r) => (
                    <li key={r.roundId} className={r.number === null ? 'is-none' : undefined}>
                      <span className="timeline__num">{r.number ?? '-'}</span>
                      <span className="timeline__date">{formatRoundDate(r.roundId)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className="panel" aria-label="hall of fame">
              <h2 className="section-title">Hall of fame</h2>
              {s.hallOfFame.length === 0 ? (
                <p className="muted">empty. for now.</p>
              ) : (
                <ul className="fame">
                  {s.hallOfFame.map((h) => (
                    <li key={h.roundId}>
                      <Avatar {...h.avatar} size={36} />
                      <span className="fame__name">{h.displayName}</span>
                      <span className="pill pill--yellow">{h.number}</span>
                      <span className="fame__date">{formatRoundDate(h.roundId)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="you-card" aria-label="you">
              <Avatar {...(me.data?.avatar ?? {})} size={64} />
              <div>
                <p className="you-card__name">{me.data?.displayName ?? 'you'}</p>
                <p className="you-card__text">{youSentence(s.me)}</p>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function Record({ n, line, title }: { n: number | undefined; line: string | null; title: string }) {
  return (
    <div className="record">
      <span className="record__n">{n ?? '-'}</span>
      <div>
        <p className="record__title">{title}</p>
        <p className="record__line">{line ?? 'not enough data yet.'}</p>
      </div>
    </div>
  );
}

function Heatmap({ heatmap }: { heatmap: Stats['heatmap'] }) {
  const byN = new Map(heatmap.map((h) => [h.n, h.count]));
  const max = Math.max(1, ...heatmap.map((h) => h.count));
  return (
    <div className="heatmap" role="list" aria-label="all-time picks, 1 to 100">
      {Array.from({ length: 100 }, (_, i) => {
        const n = i + 1;
        const c = byN.get(n) ?? 0;
        const scale = c === 0 ? 0.12 : 0.25 + 0.75 * Math.sqrt(c / max);
        return (
          <span key={n} className="heatmap__cell" role="listitem" aria-label={`${n}: ${c} picks`} title={`${n}: ${c}`}>
            <span className="heatmap__dot" style={{ transform: `scale(${scale.toFixed(3)})` }} />
          </span>
        );
      })}
    </div>
  );
}
