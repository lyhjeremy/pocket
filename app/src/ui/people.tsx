// Member avatars and the balance bars on the trip receipt.

const HUES = [96, 152, 250, 22, 300, 62, 190, 340];

/** A stable colour per member, from their place in the trip's member list. */
export function hueFor(index: number): number {
  return HUES[((index % HUES.length) + HUES.length) % HUES.length];
}

export function initials(name: string): string {
  const s = name.trim();
  if (!s) return '?';
  const first = [...s][0];
  // CJK names: the first character reads better than two letters.
  if (/[㐀-鿿가-힯぀-ヿ]/.test(first)) return first;
  const parts = s.split(/\s+/).filter(Boolean);
  const two = parts.length > 1 ? [...parts[0]][0] + [...parts[parts.length - 1]][0] : [...s].slice(0, 2).join('');
  return two.toUpperCase();
}

export function Avatar({ name, index, size = 'md' }: { name: string; index: number; size?: 'sm' | 'md' }) {
  return (
    <span className={`av av--${size}`} style={{ ['--av-h' as string]: hueFor(index) }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

/** A bar from the centre line: right and green for money owed to the person, left and red for money they owe. */
export function BalanceBar({ value, max }: { value: number; max: number }) {
  const w = max > 0 ? Math.max(Math.abs(value) / max, value === 0 ? 0 : 0.03) * 50 : 0;
  return (
    <span className="bbar" aria-hidden="true">
      <i className={value >= 0 ? 'pos' : 'neg'} style={value >= 0 ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }} />
    </span>
  );
}
