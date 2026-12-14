/** 12-bit pitch-class set masks (bit n = pitch class n). */
export type PcMask = number;

export const FULL_MASK: PcMask = 0xfff;

export const pc = (midi: number): number => ((midi % 12) + 12) % 12;
export const bit = (p: number): PcMask => 1 << (((p % 12) + 12) % 12);
export const has = (mask: PcMask, p: number): boolean => (mask & bit(p)) !== 0;

export function maskOf(pcs: Iterable<number>): PcMask {
  let m = 0;
  for (const p of pcs) m |= bit(p);
  return m;
}

export function pcsOf(mask: PcMask): number[] {
  const out: number[] = [];
  for (let p = 0; p < 12; p++) if (mask & (1 << p)) out.push(p);
  return out;
}

export function popcount(mask: PcMask): number {
  let m = mask & FULL_MASK;
  let c = 0;
  while (m) {
    m &= m - 1;
    c++;
  }
  return c;
}

/** Transpose a mask up by n semitones. */
export function rotate(mask: PcMask, n: number): PcMask {
  const k = ((n % 12) + 12) % 12;
  return ((mask << k) | (mask >>> (12 - k))) & FULL_MASK;
}

export const isSubset = (sub: PcMask, sup: PcMask): boolean => (sub & ~sup & FULL_MASK) === 0;
