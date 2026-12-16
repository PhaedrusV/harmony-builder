/** Text and byte helpers for the PDF writer (no DOM; unit-tested). */

/** cp1252 characters outside Latin-1 (0x80–0x9F). */
const CP1252_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

/** Can the standard PDF fonts (WinAnsiEncoding) show this character? */
export function isWinAnsi(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || c === 0x09 || c === 0x0a || CP1252_EXTRA.includes(ch);
}

/**
 * jsPDF 4.2 writes `/Ordering (Identity-H)` in the CIDSystemInfo of embedded
 * TrueType fonts; the PDF spec's value is `(Identity)` (poppler warns
 * "Unknown character collection"). Patched in place with trailing spaces so
 * every byte offset in the xref table stays valid.
 */
export function fixCidOrdering(pdf: string): string {
  return pdf.split('/Ordering (Identity-H)').join('/Ordering (Identity)  ');
}
