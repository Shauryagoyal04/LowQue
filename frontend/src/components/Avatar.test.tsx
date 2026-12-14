import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Avatar } from './Avatar';

describe('Avatar', () => {
  it('renders the base face with the mapped colours', () => {
    const { container } = render(<Avatar bg="pink" face="white" size={40} />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 64 64');
    expect(svg.getAttribute('width')).toBe('40');
    expect(svg.querySelector('circle')!.getAttribute('fill')).toBe('#FF5C9A');
    expect(svg.querySelector('path')!.getAttribute('fill')).toBe('#FFFFFF');
  });

  it.each(['crown', 'cap', 'bow', 'sprout'] as const)('renders hat %s', (hat) => {
    const { container } = render(<Avatar hat={hat} />);
    expect(container.querySelector(`[data-part="hat-${hat}"]`)).not.toBeNull();
    for (const other of ['crown', 'cap', 'bow', 'sprout'].filter((h) => h !== hat)) {
      expect(container.querySelector(`[data-part="hat-${other}"]`)).toBeNull();
    }
  });

  it('renders no hat for none', () => {
    const { container } = render(<Avatar hat="none" />);
    expect(container.querySelector('[data-part^="hat-"]')).toBeNull();
  });

  it.each(['dot', 'happy', 'shades'] as const)('renders eyes %s', (eyes) => {
    const { container } = render(<Avatar eyes={eyes} />);
    expect(container.querySelector(`[data-part="eyes-${eyes}"]`)).not.toBeNull();
    expect(container.querySelectorAll('[data-part^="eyes-"]')).toHaveLength(1);
  });

  it('uses the spec crown path', () => {
    const { container } = render(<Avatar hat="crown" />);
    expect(container.querySelector('[data-part="hat-crown"] path')!.getAttribute('d')).toBe('M20 23l3-12 9 7 9-7 3 12z');
  });

  it('is decorative unless labelled', () => {
    const a = render(<Avatar />);
    expect(a.container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    const b = render(<Avatar label="me" />);
    expect(b.getByRole('img', { name: 'me' })).toBeInTheDocument();
  });
});
