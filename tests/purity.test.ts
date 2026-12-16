/**
 * §0: the theory engine (and the model + MusicXML generator it feeds) is pure
 * TypeScript with no UI dependencies. Only these external packages may be
 * imported from src/engine, src/model and src/export.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ALLOWED = new Set(['tonal']);
const ROOTS = ['src/engine', 'src/model', 'src/export', 'src/playback'];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('engine purity', () => {
  for (const root of ROOTS) {
    it(`${root} imports nothing but relative modules and ${[...ALLOWED].join(', ')}`, () => {
      for (const f of files(join(__dirname, '..', root))) {
        const src = readFileSync(f, 'utf8');
        for (const m of src.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s+['"]([^'"]+)['"]/gm)) {
          const spec = m[1]!;
          if (spec.startsWith('.')) continue;
          expect(ALLOWED.has(spec), `${f} imports ${spec}`).toBe(true);
        }
        expect(src, `${f} touches the DOM`).not.toMatch(/\b(document|window)\./);
      }
    });
  }
});
