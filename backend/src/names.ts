import crypto from 'node:crypto';

// Adjective + Noun + 2 digits, e.g. CosmicMango42. Max length 9 + 9 + 2 = 20.
export const ADJECTIVES = [
  'Cosmic', 'Sunny', 'Lucky', 'Fuzzy', 'Brave', 'Quiet', 'Zesty', 'Mellow', 'Sneaky', 'Jolly',
  'Bouncy', 'Witty', 'Swift', 'Clever', 'Breezy', 'Cheeky', 'Dreamy', 'Snappy', 'Spicy', 'Lonely',
  'Peppy', 'Plucky', 'Shiny', 'Groovy', 'Nimble', 'Chill', 'Wild', 'Mighty', 'Tiny', 'Giant',
  'Golden', 'Minty', 'Sleepy', 'Frosty', 'Turbo', 'Velvet', 'Neon', 'Stellar', 'Humble', 'Daring',
];

export const NOUNS = [
  'Mango', 'Panda', 'Otter', 'Comet', 'Pickle', 'Falcon', 'Lychee', 'Tiger', 'Koala', 'Pebble',
  'Rocket', 'Walrus', 'Biscuit', 'Cactus', 'Pigeon', 'Samosa', 'Jalebi', 'Peacock', 'Mongoose', 'Parrot',
  'Noodle', 'Yeti', 'Gecko', 'Lotus', 'Chai', 'Badger', 'Kiwi', 'Muffin', 'Nebula', 'Pretzel',
  'Squid', 'Turnip', 'Waffle', 'Zebra', 'Llama', 'Monsoon', 'Pepper', 'Quokka', 'Sparrow', 'Ladoo',
];

function pick<T>(arr: T[]): T {
  return arr[crypto.randomInt(arr.length)];
}

export function randomName(): string {
  return `${pick(ADJECTIVES)}${pick(NOUNS)}${String(crypto.randomInt(100)).padStart(2, '0')}`;
}

/** Shorter words + 4 digits, still <= 20 chars (used when random names keep colliding). */
export function fallbackName(): string {
  return `${pick(ADJECTIVES)}${pick(NOUNS)}`.slice(0, 16) + String(crypto.randomInt(10000)).padStart(4, '0');
}

/** Generate a name not rejected by isTaken (case-insensitive uniqueness is the caller's concern). */
export function generateUniqueName(isTaken: (name: string) => boolean): string {
  for (let i = 0; i < 200; i++) {
    const n = randomName();
    if (!isTaken(n)) return n;
  }
  // Extremely unlikely fallback: shorter words + random digits, still <= 20 chars.
  for (;;) {
    const n = fallbackName();
    if (!isTaken(n)) return n;
  }
}
