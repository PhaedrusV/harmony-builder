/** Minimal XML text helpers for the MusicXML writer. */

export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export type Attrs = Record<string, string | number | undefined>;

function attrs(a?: Attrs): string {
  if (!a) return '';
  return Object.entries(a)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => ` ${k}="${esc(String(v))}"`)
    .join('');
}

/** <tag attrs>text</tag> */
export const el = (tag: string, text: string | number, a?: Attrs): string =>
  `<${tag}${attrs(a)}>${esc(String(text))}</${tag}>`;

/** <tag attrs/> */
export const empty = (tag: string, a?: Attrs): string => `<${tag}${attrs(a)}/>`;

/** <tag attrs>children</tag> (children already serialized) */
export const node = (tag: string, children: string[], a?: Attrs): string =>
  `<${tag}${attrs(a)}>${children.join('')}</${tag}>`;

/** Pretty-print a compact XML string (one element per line, two-space indent). */
export function pretty(xml: string): string {
  const out: string[] = [];
  let depth = 0;
  const re = /(<[^>]+>)([^<]*)/g;
  const tokens: Array<{ tag: string; text: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) tokens.push({ tag: m[1]!, text: m[2]! });
  for (let i = 0; i < tokens.length; i++) {
    const { tag, text } = tokens[i]!;
    const next = tokens[i + 1];
    if (tag.startsWith('<?') || tag.startsWith('<!')) {
      out.push(tag);
    } else if (tag.startsWith('</')) {
      depth--;
      out.push('  '.repeat(depth) + tag);
    } else if (tag.endsWith('/>')) {
      out.push('  '.repeat(depth) + tag);
    } else if (next && next.tag.startsWith('</') && text.length >= 0 && !text.includes('\n') && next.tag.slice(2, -1) === tag.slice(1).split(/[\s>]/)[0]) {
      out.push('  '.repeat(depth) + tag + text + next.tag);
      i++;
    } else {
      out.push('  '.repeat(depth) + tag);
      depth++;
    }
  }
  return out.join('\n') + '\n';
}
