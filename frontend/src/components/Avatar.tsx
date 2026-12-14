import type { AvatarParts } from '../api';

export const COLOURS: Record<string, string> = {
  lime: '#CFF24A',
  yellow: '#FFE14A',
  pale: '#FFF1A8',
  pink: '#FF5C9A',
  white: '#FFFFFF',
};
const INK = '#0F3D2E';

const colour = (name: string, fallback: string) => COLOURS[name] ?? fallback;

export interface AvatarProps extends Partial<AvatarParts> {
  size?: number;
  /** Accessible name; omit for decorative avatars next to a visible name. */
  label?: string;
  className?: string;
}

export function Avatar({ bg = 'lime', face = 'yellow', hat = 'none', eyes = 'dot', size = 64, label, className }: AvatarProps) {
  const a11y = label ? { role: 'img' as const, 'aria-label': label } : { 'aria-hidden': true as const };
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      data-hat={hat}
      data-eyes={eyes}
      data-bg={bg}
      data-face={face}
      {...a11y}
    >
      <circle cx={32} cy={32} r={31} fill={colour(bg, COLOURS.lime)} stroke={INK} strokeWidth={2} />
      <path
        d="M14 42c0-13 8-23 18-23s18 10 18 23v8c0 4-3 6-6 6H20c-3 0-6-2-6-6z"
        fill={colour(face, COLOURS.yellow)}
        stroke={INK}
        strokeWidth={2.5}
      />
      {eyes === 'happy' ? (
        <path data-part="eyes-happy" d="M22.5 38q3.5-5 7 0M34.5 38q3.5-5 7 0" fill="none" stroke={INK} strokeWidth={2.5} strokeLinecap="round" />
      ) : eyes === 'shades' ? (
        <g data-part="eyes-shades">
          <path d="M19 33h26" stroke={INK} strokeWidth={2.5} />
          <rect x={20} y={33} width={11} height={7} rx={2.5} fill={INK} />
          <rect x={33} y={33} width={11} height={7} rx={2.5} fill={INK} />
        </g>
      ) : (
        <g data-part="eyes-dot">
          <circle cx={26} cy={37} r={3} fill={INK} />
          <circle cx={38} cy={37} r={3} fill={INK} />
        </g>
      )}
      <circle cx={21} cy={45} r={2.6} fill={COLOURS.pink} opacity={0.8} />
      <circle cx={43} cy={45} r={2.6} fill={COLOURS.pink} opacity={0.8} />
      <path d="M28 46q4 4 8 0" fill="none" stroke={INK} strokeWidth={2.5} strokeLinecap="round" />
      {hat === 'crown' && (
        <g data-part="hat-crown">
          <path d="M20 23l3-12 9 7 9-7 3 12z" fill={COLOURS.yellow} stroke={INK} strokeWidth={2.2} strokeLinejoin="round" />
          <circle cx={32} cy={18} r={2.4} fill={COLOURS.pink} />
        </g>
      )}
      {hat === 'cap' && (
        <g data-part="hat-cap">
          <path d="M16 26c1-10 8-14 16-14s15 4 16 14z" fill={COLOURS.pink} stroke={INK} strokeWidth={2.2} strokeLinejoin="round" />
          <path d="M44 26h10" stroke={INK} strokeWidth={3} strokeLinecap="round" />
        </g>
      )}
      {hat === 'bow' && (
        <g data-part="hat-bow">
          <path d="M44 18l-9-6v12zM44 18l9-6v12z" fill={COLOURS.pink} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
          <circle cx={44} cy={18} r={2.6} fill={COLOURS.yellow} />
        </g>
      )}
      {hat === 'sprout' && (
        <g data-part="hat-sprout">
          <path
            d="M32 19c0-7 5-11 12-11 0 7-5 11-12 11zM32 19c0-5-3-8-8-8 0 5 3 8 8 8z"
            fill={COLOURS.lime}
            stroke={INK}
            strokeWidth={2}
            strokeLinejoin="round"
          />
        </g>
      )}
    </svg>
  );
}

export function AvatarOf({ avatar, size, label }: { avatar?: Partial<AvatarParts> | null; size?: number; label?: string }) {
  return <Avatar {...(avatar ?? {})} size={size} label={label} />;
}
