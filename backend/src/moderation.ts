// Word filter (English, Hindi, Hinglish basics) and banner-message / display-name validation.

// Distinctive words: blocked if they appear anywhere in the normalised, letters-only text.
const STRONG = [
  // English
  'fuck', 'fuk', 'fck', 'shit', 'bitch', 'cunt', 'dick', 'pussy', 'whore', 'slut', 'bastard',
  'asshole', 'arsehole', 'nigger', 'nigga', 'faggot', 'retard', 'rapist', 'motherf', 'wanker',
  'bollock', 'twat', 'porn', 'penis', 'vagina', 'boob', 'blowjob', 'dildo', 'hitler', 'nazi',
  // Hindi / Hinglish (romanised)
  'chutiya', 'chutia', 'chootiya', 'madarchod', 'maderchod', 'madarjat', 'behenchod', 'bhenchod',
  'benchod', 'bhosdi', 'bhosda', 'bhosad', 'lund', 'lauda', 'lavda', 'lawda', 'laude', 'lode',
  'gaand', 'gandu', 'randi', 'raand', 'harami', 'haramkhor', 'kamina', 'kutta', 'kutti', 'kuttiya',
  'jhaat', 'jhant', 'chod', 'chudai', 'chuchi', 'tatte', 'suar', 'saala', 'saali', 'bsdk', 'mc', 'bc',
  // Devanagari
  'चूतिया', 'चुतिया', 'मादरचोद', 'बहनचोद', 'भोसड़ी', 'लंड', 'लौड़ा', 'गांड', 'गाँड', 'गांडू', 'रंडी',
  'हरामी', 'कमीना', 'कुत्ता', 'कुत्ती', 'साला', 'साली', 'चोद',
];

// Short/ambiguous words: blocked only as whole tokens (avoids "class", "assassin", "Scunthorpe").
const TOKEN_ONLY = new Set([
  'ass', 'arse', 'cum', 'fag', 'hoe', 'tit', 'tits', 'sex', 'kill', 'die', 'mc', 'bc', 'bkl', 'mkc',
  'lodu', 'loda', 'chut', 'gand', 'rand', 'kutta', 'suar', 'ullu', 'pig',
]);

// Very short STRONG entries would match inside innocent words; treat them as token-only instead.
const STRONG_SUBSTR = STRONG.filter((w) => !/^[a-z]+$/.test(w) || w.length >= 4);
for (const w of STRONG) if (/^[a-z]+$/.test(w) && w.length < 4) TOKEN_ONLY.add(w);
// 'lode' & 'chod' are 4 letters but too common inside other words ("explode", "lodestar")
const SUBSTR_EXCEPTIONS = new Set(['lode', 'suar', 'kutta', 'saala', 'saali', 'tatte']);
for (const w of SUBSTR_EXCEPTIONS) TOKEN_ONLY.add(w);
const STRONG_FINAL = STRONG_SUBSTR.filter((w) => !SUBSTR_EXCEPTIONS.has(w));

// Innocent words that contain a blocked substring.
const ALLOWLIST = ['scunthorpe', 'dickens', 'dickinson', 'penistone', 'shitake', 'shiitake', 'cocktail', 'hancock'];

const LEET: Record<string, string> = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i', '|': 'i',
};

function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[0-9@$!|]/g, (c) => LEET[c] ?? c);
}

/** Split into tokens, including camelCase / snake_case boundaries. */
function tokens(text: string): string[] {
  const split = text
    .normalize('NFKC')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]/g, ' ');
  return normalise(split)
    .split(/[^\p{L}\p{M}]+/u)
    .filter(Boolean);
}

export function containsBlockedWord(text: string): boolean {
  const norm = normalise(text);
  // letters only, with repeated letters collapsed ("fuuuck" -> "fuck")
  let collapsed = norm.replace(/[^\p{L}\p{M}]+/gu, '');
  for (const ok of ALLOWLIST) collapsed = collapsed.split(ok).join('');
  const squashed = collapsed.replace(/(.)\1+/gu, '$1');
  for (const w of STRONG_FINAL) {
    if (collapsed.includes(w) || squashed.includes(w)) return true;
  }
  for (const t of tokens(text)) {
    if (TOKEN_ONLY.has(t) || TOKEN_ONLY.has(t.replace(/(.)\1+/gu, '$1'))) return true;
  }
  return false;
}

// ---- banner messages ----

export const MESSAGE_MAX = 60;

const LINK_RE =
  /(https?:|ftp:|www\.|:\/\/|\b[a-z0-9-]+\s*(\.|\[dot\]|\(dot\)|\sdot\s)\s*(com|in|net|org|io|co|me|ly|gg|xyz|info|biz|app|dev|link|site|online|club|shop|live|tv|us|uk|ai)\b)/i;
const EMAIL_RE = /[^\s@]+\s*(@|\[at\]|\(at\))\s*[^\s@]+\.[^\s@]+/i;

function hasPhone(text: string): boolean {
  // 7+ digits, allowing spaces, dashes, dots, parentheses and a leading + between them.
  const runs = text.match(/[+(]?\d[\d\s().-]*/g) ?? [];
  return runs.some((r) => (r.match(/\d/g)?.length ?? 0) >= 7);
}

export type MessageCheck =
  | { ok: true; message: string }
  | { ok: false; code: 'message_invalid' | 'message_blocked'; reason: string };

export function checkBannerMessage(input: unknown): MessageCheck {
  if (typeof input !== 'string') return { ok: false, code: 'message_invalid', reason: 'message must be text' };
  const message = input.replace(/\s+/g, ' ').trim();
  if (message.length === 0) return { ok: false, code: 'message_invalid', reason: 'message is empty' };
  if ([...message].length > MESSAGE_MAX)
    return { ok: false, code: 'message_invalid', reason: `max ${MESSAGE_MAX} characters` };
  if (LINK_RE.test(message)) return { ok: false, code: 'message_invalid', reason: 'no links' };
  if (EMAIL_RE.test(message)) return { ok: false, code: 'message_invalid', reason: 'no emails' };
  if (hasPhone(message)) return { ok: false, code: 'message_invalid', reason: 'no phone numbers' };
  if (containsBlockedWord(message)) return { ok: false, code: 'message_blocked', reason: 'keep it friendly' };
  return { ok: true, message };
}

// ---- display names ----

export const NAME_RE = /^[A-Za-z0-9_]{3,20}$/;

export type NameCheck =
  | { ok: true; name: string }
  | { ok: false; code: 'invalid_name' | 'name_blocked'; reason: string };

export function checkDisplayName(input: unknown): NameCheck {
  if (typeof input !== 'string') return { ok: false, code: 'invalid_name', reason: 'name must be text' };
  const name = input.trim();
  if (!NAME_RE.test(name))
    return { ok: false, code: 'invalid_name', reason: '3-20 letters, digits or underscores' };
  if (containsBlockedWord(name)) return { ok: false, code: 'name_blocked', reason: 'pick a friendlier name' };
  return { ok: true, name };
}
