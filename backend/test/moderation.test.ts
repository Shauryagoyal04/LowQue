import { describe, expect, it } from 'vitest';
import { checkBannerMessage, checkDisplayName, containsBlockedWord } from '../src/moderation.js';
import { ADJECTIVES, NOUNS, generateUniqueName, randomName } from '../src/names.js';

describe('word filter', () => {
  it('blocks English, Hindi and Hinglish basics incl. obfuscation', () => {
    for (const s of ['fuck you', 'F.U.C.K', 'fuuuuck', 'sh1t', 'you bitch', 'chutiya', 'madarchod', 'BHENCHOD', 'gandu', 'randi', 'चूतिया', 'saala kutta', 'bc yaar', 'mc']) {
      expect(containsBlockedWord(s), s).toBe(true);
    }
  });
  it('does not block innocent words', () => {
    for (const s of ['class act', 'assassin', 'Scunthorpe', 'first try', 'explode', 'lucky seven', 'Bangalore', 'grass', 'shiitake']) {
      expect(containsBlockedWord(s), s).toBe(false);
    }
  });
});

describe('banner message', () => {
  it('accepts a normal message and trims it', () => {
    expect(checkBannerMessage('  first try  ')).toEqual({ ok: true, message: 'first try' });
    expect(checkBannerMessage('x'.repeat(60)).ok).toBe(true);
  });
  it('rejects bad input', () => {
    const cases: [unknown, string][] = [
      ['', 'message_invalid'],
      ['   ', 'message_invalid'],
      [42, 'message_invalid'],
      ['x'.repeat(61), 'message_invalid'],
      ['visit http://foo', 'message_invalid'],
      ['go to www.example', 'message_invalid'],
      ['mysite.com rocks', 'message_invalid'],
      ['mysite.in', 'message_invalid'],
      ['shop dot net', 'message_invalid'],
      ['mail me a@b.co', 'message_invalid'],
      ['call 98765 43210', 'message_invalid'],
      ['+91-98-765-4321', 'message_invalid'],
      ['1234567', 'message_invalid'],
      ['fuck this', 'message_blocked'],
      ['chutiya log', 'message_blocked'],
    ];
    for (const [m, code] of cases) {
      const r = checkBannerMessage(m);
      expect(r.ok, String(m)).toBe(false);
      if (!r.ok) expect(r.code, String(m)).toBe(code);
    }
  });
  it('allows short numbers', () => {
    expect(checkBannerMessage('won with 7, 123456 next').ok).toBe(true);
  });
});

describe('display names', () => {
  it('validates format', () => {
    expect(checkDisplayName('ab')).toMatchObject({ ok: false, code: 'invalid_name' });
    expect(checkDisplayName('a'.repeat(21))).toMatchObject({ ok: false, code: 'invalid_name' });
    expect(checkDisplayName('has space')).toMatchObject({ ok: false, code: 'invalid_name' });
    expect(checkDisplayName('emoji😀')).toMatchObject({ ok: false, code: 'invalid_name' });
    expect(checkDisplayName('Lucky_Seven7')).toEqual({ ok: true, name: 'Lucky_Seven7' });
    expect(checkDisplayName('BigChutiya')).toMatchObject({ ok: false, code: 'name_blocked' });
  });
});

describe('name generator', () => {
  it('produces Adjective+Noun+2 digits', () => {
    for (let i = 0; i < 50; i++) expect(randomName()).toMatch(/^[A-Z][a-z]+[A-Z][a-z]+\d{2}$/);
  });
  it('every possible generated name is valid and passes the filter', () => {
    for (const a of ADJECTIVES)
      for (const n of NOUNS)
        for (let d = 0; d < 100; d += 1) {
          const name = `${a}${n}${String(d).padStart(2, '0')}`;
          const c = checkDisplayName(name);
          if (!c.ok) throw new Error(`generated name rejected: ${name}`);
        }
  });
  it('avoids taken names', () => {
    const taken = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const n = generateUniqueName((x) => taken.has(x.toLowerCase()));
      expect(taken.has(n.toLowerCase())).toBe(false);
      taken.add(n.toLowerCase());
    }
  });
});
