export type Slot = 'bg' | 'face' | 'hat' | 'eyes';
export const SLOTS: Slot[] = ['bg', 'face', 'hat', 'eyes'];

export interface Avatar {
  bg: string;
  face: string;
  hat: string;
  eyes: string;
}

export const DEFAULT_AVATAR: Avatar = { bg: 'lime', face: 'yellow', hat: 'none', eyes: 'dot' };

export interface CatalogItem {
  id: string;
  slot: Slot;
  value: string;
  price: number; // 0 = free
}

const RAW: [Slot, string, number][] = [
  ['bg', 'lime', 0], ['bg', 'yellow', 0], ['bg', 'pale', 0], ['bg', 'pink', 60],
  ['face', 'yellow', 0], ['face', 'white', 0], ['face', 'lime', 0], ['face', 'pink', 60],
  ['hat', 'none', 0], ['hat', 'sprout', 0], ['hat', 'cap', 50], ['hat', 'bow', 80], ['hat', 'crown', 300],
  ['eyes', 'dot', 0], ['eyes', 'happy', 0], ['eyes', 'shades', 120],
];

export const CATALOG: CatalogItem[] = RAW.map(([slot, value, price]) => ({ id: `${slot}:${value}`, slot, value, price }));

export function findItem(id: string): CatalogItem | undefined {
  return CATALOG.find((i) => i.id === id);
}
