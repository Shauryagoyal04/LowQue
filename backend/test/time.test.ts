import { describe, expect, it } from 'vitest';
import {
  addDays,
  closesAt,
  defaultViewAt,
  ist,
  istParts,
  isRevealed,
  isValidRoundId,
  lastRevealedRoundIdAt,
  opensAt,
  phaseAt,
  previousRoundId,
  revealAt,
  roundIdAt,
} from '../src/time.js';
import { now, resetNow, setNow } from '../src/clock.js';

const D = '2026-12-14';

describe('istParts', () => {
  it('converts UTC instants to IST date', () => {
    expect(istParts(new Date('2026-12-13T18:29:59.999Z')).date).toBe('2026-12-13');
    expect(istParts(new Date('2026-12-13T18:30:00.000Z')).date).toBe('2026-12-14'); // IST midnight
    expect(istParts(new Date('2026-12-14T17:30:00.000Z')).msOfDay).toBe(23 * 3600_000);
  });
});

describe('round boundaries', () => {
  it('22:59:59.999 is open for today', () => {
    const t = ist(D, '22:59:59.999');
    expect(phaseAt(t)).toBe('open');
    expect(roundIdAt(t)).toBe(D);
    expect(defaultViewAt(t)).toBe('pick');
    expect(lastRevealedRoundIdAt(t)).toBe('2026-12-13');
  });

  it('23:00:00.000 is closed', () => {
    const t = ist(D, '23:00:00.000');
    expect(phaseAt(t)).toBe('closed');
    expect(roundIdAt(t)).toBe(D);
    expect(defaultViewAt(t)).toBe('countdown');
    expect(lastRevealedRoundIdAt(t)).toBe('2026-12-13');
  });

  it('23:10:59.999 is still closed', () => {
    const t = ist(D, '23:10:59.999');
    expect(phaseAt(t)).toBe('closed');
    expect(defaultViewAt(t)).toBe('countdown');
    expect(isRevealed(D, t)).toBe(false);
  });

  it('23:11:00 reveals today and opens tomorrow', () => {
    const t = ist(D, '23:11:00.000');
    expect(phaseAt(t)).toBe('open');
    expect(roundIdAt(t)).toBe('2026-12-15');
    expect(lastRevealedRoundIdAt(t)).toBe(D);
    expect(isRevealed(D, t)).toBe(true);
    expect(defaultViewAt(t)).toBe('results');
  });

  it('results view until midnight, pick view after', () => {
    expect(defaultViewAt(ist(D, '23:59:59.999'))).toBe('results');
    expect(roundIdAt(ist(D, '23:59:59.999'))).toBe('2026-12-15');
    const mid = ist('2026-12-15', '00:00:00.000');
    expect(defaultViewAt(mid)).toBe('pick');
    expect(phaseAt(mid)).toBe('open');
    expect(roundIdAt(mid)).toBe('2026-12-15');
    expect(lastRevealedRoundIdAt(mid)).toBe(D);
  });

  it('early morning is pick view for today', () => {
    const t = ist(D, '06:00:00.000');
    expect(defaultViewAt(t)).toBe('pick');
    expect(roundIdAt(t)).toBe(D);
  });

  it('closesAt / revealAt / opensAt are IST 23:00 / 23:11 / previous 23:11', () => {
    expect(closesAt(D).toISOString()).toBe('2026-12-14T17:30:00.000Z');
    expect(revealAt(D).toISOString()).toBe('2026-12-14T17:41:00.000Z');
    expect(opensAt(D).toISOString()).toBe('2026-12-13T17:41:00.000Z');
  });

  it('handles month and year rollover', () => {
    expect(previousRoundId('2027-01-01')).toBe('2026-12-31');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(roundIdAt(ist('2026-12-31', '23:30:00.000'))).toBe('2027-01-01');
  });

  it('validates round ids', () => {
    expect(isValidRoundId('2026-12-14')).toBe(true);
    expect(isValidRoundId('2026-02-30')).toBe(false);
    expect(isValidRoundId('2026-1-1')).toBe(false);
    expect(isValidRoundId('latest')).toBe(false);
  });
});

describe('clock', () => {
  it('setNow / resetNow / FAKE_NOW', () => {
    setNow('2026-01-01T00:00:00Z');
    expect(now().toISOString()).toBe('2026-01-01T00:00:00.000Z');
    resetNow();
    process.env.FAKE_NOW = '2025-05-05T05:05:05.000Z';
    expect(now().toISOString()).toBe('2025-05-05T05:05:05.000Z');
    delete process.env.FAKE_NOW;
    expect(Math.abs(now().getTime() - Date.now())).toBeLessThan(1000);
  });
});
