/**
 * Canvas palettes for the light and dark themes (§11: quiet; the only
 * color-coding is part colors and the two highlight tints).
 */
export interface Palette {
  bg: string;
  ghost: string;
  chromaticRow: string;
  slot: string;
  rowLine: string;
  octaveLine: string;
  beatLine: string;
  snapLine: string;
  barLine: string;
  spanLine: string;
  text: string;
  muted: string;
  accent: string;
  /** Declared chord tones (§4.3, the sketch's highlighter yellow). */
  band: string;
  /** Tones of a derived (undeclared) chord: the same tint, fainter. */
  bandDerived: string;
  /** Extensions added by notes: the second tint. */
  extension: string;
  laneBg: string;
  spanFill: string;
  spanBorder: string;
  noteText: string;
}

export const LIGHT: Palette = {
  bg: '#fbfaf7',
  ghost: '#f1efea',
  chromaticRow: '#f2f0eb',
  slot: '#ece9e2',
  rowLine: '#e9e6df',
  octaveLine: '#c9c4b9',
  beatLine: '#e6e2da',
  snapLine: '#f0ede7',
  barLine: '#a9a397',
  spanLine: '#8f897d',
  text: '#26251f',
  muted: '#8a857b',
  accent: '#111111',
  band: 'rgba(250, 221, 40, 0.55)',
  bandDerived: 'rgba(250, 221, 40, 0.22)',
  extension: 'rgba(251, 146, 60, 0.42)',
  laneBg: '#f6f4ef',
  spanFill: '#ffffff',
  spanBorder: '#d6d1c6',
  noteText: '#ffffff',
};

export const DARK: Palette = {
  bg: '#16171a',
  ghost: '#1c1d21',
  chromaticRow: '#1d1f23',
  slot: '#222428',
  rowLine: '#24262a',
  octaveLine: '#43464c',
  beatLine: '#26282d',
  snapLine: '#1f2125',
  barLine: '#5a5d64',
  spanLine: '#6e7178',
  text: '#e9e7e3',
  muted: '#8f8c86',
  accent: '#f5f5f5',
  band: 'rgba(234, 200, 40, 0.32)',
  bandDerived: 'rgba(234, 200, 40, 0.13)',
  extension: 'rgba(251, 146, 60, 0.30)',
  laneBg: '#1b1c20',
  spanFill: '#202227',
  spanBorder: '#34363c',
  noteText: '#111111',
};

/** Near-black part colors are lightened in the dark theme so they stay visible. */
export function partColor(color: string, dark: boolean): string {
  if (!dark) return color;
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) return color;
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((h) => parseInt(h, 16));
  const lum = (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255;
  return lum < 0.2 ? '#e6e4df' : color;
}

export function resolveDark(theme: 'system' | 'light' | 'dark'): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches;
}
