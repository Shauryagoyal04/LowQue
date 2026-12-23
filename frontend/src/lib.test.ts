import { describe, expect, it } from 'vitest';
import {
  appendDigit,
  backspace,
  closedRevealTarget,
  dotCount,
  dotKind,
  formatCountdown,
  formatRoundDate,
  myResultLine,
  routerBasename,
  shareText,
  siteUrl,
} from './lib';
import { makeResults } from './test/mockApi';

describe('number entry rules', () => {
  it('appends digits up to 9', () => {
    let v = '';
    for (const d of '1234567890123') v = appendDigit(v, d);
    expect(v).toBe('123456789');
  });
  it('refuses a leading zero but allows inner zeros', () => {
    expect(appendDigit('', '0')).toBe('');
    expect(appendDigit('1', '0')).toBe('10');
  });
  it('ignores non-digits', () => {
    expect(appendDigit('1', 'a')).toBe('1');
    expect(appendDigit('1', '12')).toBe('1');
  });
  it('backspace removes the last digit', () => {
    expect(backspace('123')).toBe('12');
    expect(backspace('')).toBe('');
  });
});

describe('formatCountdown', () => {
  it('formats HH:MM:SS', () => {
    expect(formatCountdown(0)).toBe('00:00:00');
    expect(formatCountdown(59_000)).toBe('00:00:59');
    expect(formatCountdown(3_723_000)).toBe('01:02:03');
    expect(formatCountdown(23 * 3600_000 + 59 * 60_000 + 59_000)).toBe('23:59:59');
  });
  it('rounds partial seconds up and never goes negative', () => {
    expect(formatCountdown(1)).toBe('00:00:01');
    expect(formatCountdown(999)).toBe('00:00:01');
    expect(formatCountdown(-5000)).toBe('00:00:00');
  });
  it('handles more than a day', () => {
    expect(formatCountdown(25 * 3600_000)).toBe('25:00:00');
  });
});

describe('formatRoundDate', () => {
  it('turns a round id into "13 Dec"', () => {
    expect(formatRoundDate('2026-12-13')).toBe('13 Dec');
    expect(formatRoundDate('2027-01-05')).toBe('5 Jan');
  });
});

describe('dotCount', () => {
  it('is literal when the crowd is small', () => {
    expect(dotCount(0, 7)).toBe(0);
    expect(dotCount(1, 7)).toBe(1);
    expect(dotCount(7, 7)).toBe(7);
    expect(dotCount(12, 12)).toBe(12);
  });
  it('caps at 12 dots and log-scales big crowds', () => {
    expect(dotCount(312, 312)).toBe(12);
    expect(dotCount(5000, 5000)).toBe(12);
    expect(dotCount(1, 312)).toBe(1);
    const mid = dotCount(20, 312);
    expect(mid).toBeGreaterThan(1);
    expect(mid).toBeLessThan(12);
    // monotonic
    let prev = 0;
    for (let c = 1; c <= 312; c++) {
      const d = dotCount(c, 312);
      expect(d).toBeGreaterThanOrEqual(prev);
      expect(d).toBeLessThanOrEqual(12);
      prev = d;
    }
  });
  it('never exceeds 12 even with bad max', () => {
    expect(dotCount(50, 10)).toBe(12);
  });
});

describe('dotKind', () => {
  it('ranks winner > mine > unique > crowd', () => {
    expect(dotKind(7, 1, 7, 7)).toBe('winner');
    expect(dotKind(14, 7, 7, 14)).toBe('mine');
    expect(dotKind(9, 1, 7, 14)).toBe('unique');
    expect(dotKind(1, 300, 7, 14)).toBe('crowd');
  });
});

describe('results copy', () => {
  it('my line variants', () => {
    expect(myResultLine(null)).toBe('You sat this one out.');
    expect(myResultLine({ number: 14, count: 7, tier: null, coins: 0, streak: 1 })).toBe('You said 14. So did six others.');
    expect(myResultLine({ number: 3, count: 2, tier: null, coins: 0, streak: 1 })).toBe('You said 3. So did one other.');
    expect(myResultLine({ number: 7, count: 1, tier: 1, coins: 1000, streak: 1 })).toBe('You won!');
    expect(myResultLine({ number: 9, count: 1, tier: 2, coins: 100, streak: 1 })).toBe('Solo! +100');
    expect(myResultLine({ number: 31, count: 1, tier: 3, coins: 10, streak: 1 })).toBe('Solo! +10');
    expect(myResultLine({ number: 2, count: 41, tier: null, coins: 0, streak: 1 })).toBe('You said 2. So did 40 others.');
  });
  it('share text', () => {
    expect(shareText(makeResults(), 'lowque.app')).toBe('Lowque 13 Dec: I picked 14. Crowded. lowque.app');
    expect(shareText(makeResults({ mine: null }), 'lowque.app')).toBe('Lowque 13 Dec: the loneliest number was 7. lowque.app');
    expect(shareText(makeResults({ mine: { number: 9, count: 1, tier: 2, coins: 100, streak: 1 } }), 'lowque.app')).toBe(
      'Lowque 13 Dec: I picked 9. Solo. lowque.app',
    );
  });
  it('share text links to the app under its base path by default', () => {
    expect(siteUrl('/LowQue/')).toBe(`${window.location.origin}/LowQue/`);
    expect(siteUrl('/')).toBe(`${window.location.origin}/`);
    expect(shareText(makeResults({ mine: null, winner: null }))).toBe(`Lowque 13 Dec: nobody was lonely. ${window.location.origin}/`);
  });
});

describe('routerBasename', () => {
  it('strips the trailing slash from Vite BASE_URL', () => {
    expect(routerBasename('/')).toBe('/');
    expect(routerBasename('/LowQue/')).toBe('/LowQue');
    expect(routerBasename('/LowQue')).toBe('/LowQue');
    expect(routerBasename('./')).toBe('/');
  });
});

describe('closedRevealTarget', () => {
  it('keeps a reveal within 11 minutes, steps back a day otherwise', () => {
    const now = Date.parse('2026-12-14T17:35:00Z'); // 23:05 IST
    const today = Date.parse('2026-12-14T17:41:00Z');
    expect(closedRevealTarget(today, now)).toBe(today);
    expect(closedRevealTarget(today + 86_400_000, now)).toBe(today);
  });
});
