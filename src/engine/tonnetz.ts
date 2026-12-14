/**
 * Tonnetz distances (§5.4).
 *
 *  - PLR distance: neo-Riemannian P/L/R moves between major/minor triads
 *    (BFS over the 24 triads).
 *  - Root-lattice distance: fewest steps of P5 (±7), M3 (±4), m3 (±3) between
 *    two pitch classes.
 */

/** Triad id: root*2 + (minor ? 1 : 0). */
export const triadId = (root: number, minor: boolean): number => (((root % 12) + 12) % 12) * 2 + (minor ? 1 : 0);

function plrNeighbors(id: number): number[] {
  const root = id >> 1;
  const minor = (id & 1) === 1;
  if (!minor) {
    return [
      triadId(root, true), // P: C → c
      triadId(root + 9, true), // R: C → a
      triadId(root + 4, true), // L: C → e
    ];
  }
  return [
    triadId(root, false), // P: c → C
    triadId(root + 3, false), // R: a → C
    triadId(root + 8, false), // L: e → C
  ];
}

function bfsTable(n: number, neighbors: (i: number) => number[]): Uint8Array {
  const table = new Uint8Array(n * n).fill(255);
  for (let s = 0; s < n; s++) {
    table[s * n + s] = 0;
    const queue = [s];
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi]!;
      const d = table[s * n + cur]!;
      for (const nb of neighbors(cur)) {
        if (table[s * n + nb] === 255) {
          table[s * n + nb] = d + 1;
          queue.push(nb);
        }
      }
    }
  }
  return table;
}

const PLR = bfsTable(24, plrNeighbors);
const ROOTS = bfsTable(12, (p) => [7, -7, 4, -4, 3, -3].map((s) => (((p + s) % 12) + 12) % 12));

export function plrDistance(aRoot: number, aMinor: boolean, bRoot: number, bMinor: boolean): number {
  return PLR[triadId(aRoot, aMinor) * 24 + triadId(bRoot, bMinor)]!;
}

export function rootLatticeDistance(a: number, b: number): number {
  return ROOTS[(((a % 12) + 12) % 12) * 12 + (((b % 12) + 12) % 12)]!;
}
