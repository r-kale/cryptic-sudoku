import type { KillerCage, VariantConstraints, VariantType } from './types';

export const ALL_MASK = 0x1ff; // 9 bits: bits 0..8 represent digits 1..9

export function digitBit(d: number): number {
  return 1 << (d - 1);
}

export function popcount(mask: number): number {
  let m = mask;
  let c = 0;
  while (m) {
    m &= m - 1;
    c++;
  }
  return c;
}

export function firstDigit(mask: number): number {
  for (let d = 1; d <= 9; d++) {
    if (mask & (1 << (d - 1))) return d;
  }
  return 0;
}

export function maskToDigits(mask: number): number[] {
  const res: number[] = [];
  for (let d = 1; d <= 9; d++) {
    if (mask & (1 << (d - 1))) res.push(d);
  }
  return res;
}

export function digitsToMask(digits: number[]): number {
  let m = 0;
  for (const d of digits) {
    if (d >= 1 && d <= 9) m |= 1 << (d - 1);
  }
  return m;
}

export function rowOf(cell: number): number {
  return (cell / 9) | 0;
}

export function colOf(cell: number): number {
  return cell % 9;
}

export function boxOf(cell: number): number {
  return (((cell / 9) | 0) / 3 | 0) * 3 + (((cell % 9) / 3) | 0);
}

export function cellIndex(r: number, c: number): number {
  return r * 9 + c;
}

export function rcName(cell: number): string {
  return `r${rowOf(cell) + 1}c${colOf(cell) + 1}`;
}

export function formatCells(cells: number[]): string {
  return cells.map(rcName).join(', ');
}

export function formatDigits(digits: number[]): string {
  return digits.join('/');
}

export interface House {
  id: string;
  kind: 'row' | 'col' | 'box' | 'diag' | 'cage';
  index: number;
  label: string;
  cells: number[];
}

export const ROWS: number[][] = Array.from({ length: 9 }, (_, r) =>
  Array.from({ length: 9 }, (_, c) => r * 9 + c)
);

export const COLS: number[][] = Array.from({ length: 9 }, (_, c) =>
  Array.from({ length: 9 }, (_, r) => r * 9 + c)
);

export const BOXES: number[][] = Array.from({ length: 9 }, (_, b) => {
  const br = ((b / 3) | 0) * 3;
  const bc = (b % 3) * 3;
  const cells: number[] = [];
  for (let dr = 0; dr < 3; dr++) {
    for (let dc = 0; dc < 3; dc++) {
      cells.push((br + dr) * 9 + (bc + dc));
    }
  }
  return cells;
});

export const MAIN_DIAG: number[] = Array.from({ length: 9 }, (_, i) => i * 9 + i);
export const ANTI_DIAG: number[] = Array.from({ length: 9 }, (_, i) => i * 9 + (8 - i));

export const CLASSIC_HOUSES: House[] = [
  ...ROWS.map((cells, i) => ({
    id: `R${i + 1}`,
    kind: 'row' as const,
    index: i,
    label: `Row ${i + 1}`,
    cells,
  })),
  ...COLS.map((cells, i) => ({
    id: `C${i + 1}`,
    kind: 'col' as const,
    index: i,
    label: `Column ${i + 1}`,
    cells,
  })),
  ...BOXES.map((cells, i) => ({
    id: `B${i + 1}`,
    kind: 'box' as const,
    index: i,
    label: `Box ${i + 1}`,
    cells,
  })),
];

export const DIAGONAL_HOUSES: House[] = [
  ...CLASSIC_HOUSES,
  { id: 'D1', kind: 'diag', index: 0, label: 'Main Diagonal (↘)', cells: MAIN_DIAG },
  { id: 'D2', kind: 'diag', index: 1, label: 'Anti-Diagonal (↙)', cells: ANTI_DIAG },
];

export function getHouses(variant: VariantType): House[] {
  return variant === 'diagonal' ? DIAGONAL_HOUSES : CLASSIC_HOUSES;
}

const KNIGHT_DELTAS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];

const KING_DELTAS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

export const CLASSIC_PEERS: number[][] = Array.from({ length: 81 }, (_, idx) => {
  const r = rowOf(idx);
  const c = colOf(idx);
  const b = boxOf(idx);
  const set = new Set<number>();
  for (const x of ROWS[r]) if (x !== idx) set.add(x);
  for (const x of COLS[c]) if (x !== idx) set.add(x);
  for (const x of BOXES[b]) if (x !== idx) set.add(x);
  return [...set];
});

export const KNIGHT_PEERS: number[][] = Array.from({ length: 81 }, (_, idx) => {
  const r = rowOf(idx);
  const c = colOf(idx);
  const res: number[] = [];
  for (const [dr, dc] of KNIGHT_DELTAS) {
    const nr = r + dr;
    const nc = c + dc;
    if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) res.push(nr * 9 + nc);
  }
  return res;
});

export const KING_PEERS: number[][] = Array.from({ length: 81 }, (_, idx) => {
  const r = rowOf(idx);
  const c = colOf(idx);
  const res: number[] = [];
  for (const [dr, dc] of KING_DELTAS) {
    const nr = r + dr;
    const nc = c + dc;
    if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) res.push(nr * 9 + nc);
  }
  return res;
});

export function buildPeerSets(
  variant: VariantType,
  constraints?: VariantConstraints
): { peers: number[][]; peerLookup: Uint8Array[] } {
  const peers: number[][] = Array.from({ length: 81 }, (_, idx) => {
    const set = new Set<number>(CLASSIC_PEERS[idx]);
    if (variant === 'anti-knight') {
      for (const p of KNIGHT_PEERS[idx]) set.add(p);
    } else if (variant === 'anti-king') {
      for (const p of KING_PEERS[idx]) set.add(p);
    } else if (variant === 'diagonal') {
      const r = rowOf(idx);
      const c = colOf(idx);
      if (r === c) {
        for (const x of MAIN_DIAG) if (x !== idx) set.add(x);
      }
      if (r + c === 8) {
        for (const x of ANTI_DIAG) if (x !== idx) set.add(x);
      }
    }
    return [...set];
  });

  if (constraints?.cages) {
    for (const cage of constraints.cages) {
      for (const a of cage.cells) {
        for (const b of cage.cells) {
          if (a !== b && !peers[a].includes(b)) {
            peers[a].push(b);
          }
        }
      }
    }
  }

  const peerLookup = peers.map((list) => {
    const arr = new Uint8Array(81);
    for (const p of list) arr[p] = 1;
    return arr;
  });

  return { peers, peerLookup };
}

export function sees(a: number, b: number, peerLookup: Uint8Array[]): boolean {
  return a !== b && peerLookup[a][b] === 1;
}

export function commonPeers(
  cells: number[],
  peerLookup: Uint8Array[]
): number[] {
  if (cells.length === 0) return [];
  const res: number[] = [];
  for (let i = 0; i < 81; i++) {
    let ok = true;
    for (const c of cells) {
      if (peerLookup[c][i] !== 1) {
        ok = false;
        break;
      }
    }
    if (ok) res.push(i);
  }
  return res;
}

/**
 * Generates all strictly-increasing distinct digit tuples of length `size`
 * summing to `targetSum`, optionally restricted to `allowedMask` (9-bit mask)
 * and requiring `requiredMask` digits.
 */
export function getKillerCombinations(
  size: number,
  targetSum: number,
  allowedMask: number = ALL_MASK
): number[][] {
  const results: number[][] = [];
  const current: number[] = [];

  function dfs(startDigit: number, remainingCount: number, remainingSum: number) {
    if (remainingCount === 0) {
      if (remainingSum === 0) results.push([...current]);
      return;
    }
    // Lower/upper bound pruning
    const minPossible = (remainingCount * (2 * startDigit + remainingCount - 1)) / 2;
    const maxPossible = (remainingCount * (19 - remainingCount)) / 2;
    if (remainingSum < minPossible || remainingSum > maxPossible) return;

    for (let d = startDigit; d <= 9; d++) {
      if (!(allowedMask & digitBit(d))) continue;
      if (d > remainingSum) break;
      current.push(d);
      dfs(d + 1, remainingCount - 1, remainingSum - d);
      current.pop();
    }
  }

  dfs(1, size, targetSum);
  return results;
}

/**
 * Given a killer cage and the current values & candidate masks on the board,
 * computes exact valid assignments (respecting cell candidate masks and distinctness)
 * and returns:
 *  - possibleMaskPerCell[k]: union of valid digits for cage.cells[k]
 *  - requiredDigitsMask: digits that MUST appear in every valid assignment of the remaining empty cells
 *  - combos: unique sorted digit sets that can fill the empty cells of this cage
 */
export function analyzeKillerCage(
  cage: KillerCage,
  values: number[],
  cands: number[]
): {
  emptyCells: number[];
  remainingSum: number;
  possibleMaskPerCell: number[];
  requiredMask: number;
  validCombos: number[][];
} {
  let usedSum = 0;
  let usedMask = 0;
  const emptyCells: number[] = [];
  for (const c of cage.cells) {
    if (values[c] > 0) {
      usedSum += values[c];
      usedMask |= digitBit(values[c]);
    } else {
      emptyCells.push(c);
    }
  }

  const remainingSum = cage.sum - usedSum;
  const n = emptyCells.length;
  const possibleMaskPerCell = new Array<number>(n).fill(0);
  if (n === 0) {
    return {
      emptyCells,
      remainingSum,
      possibleMaskPerCell,
      requiredMask: 0,
      validCombos: [],
    };
  }

  let requiredMask = ALL_MASK;
  let foundAny = false;
  const comboSet = new Set<number>();
  const assign = new Array<number>(n).fill(0);

  function search(idx: number, sumLeft: number, takenMask: number) {
    if (idx === n) {
      if (sumLeft === 0) {
        foundAny = true;
        let comboBits = 0;
        for (let i = 0; i < n; i++) {
          const b = digitBit(assign[i]);
          possibleMaskPerCell[i] |= b;
          comboBits |= b;
        }
        requiredMask &= comboBits;
        comboSet.add(comboBits);
      }
      return;
    }
    const rem = n - idx;
    if (sumLeft < (rem * (rem + 1)) / 2 || sumLeft > (rem * (19 - rem)) / 2) return;
    const cell = emptyCells[idx];
    let avail = cands[cell] & ~usedMask & ~takenMask;
    while (avail) {
      const bit = avail & -avail;
      avail ^= bit;
      const d = Math.clz32(bit) ^ 31; // 0..8 -> digit is d+1
      const digit = d + 1;
      if (digit > sumLeft) break;
      assign[idx] = digit;
      search(idx + 1, sumLeft - digit, takenMask | bit);
    }
  }

  search(0, remainingSum, 0);

  const validCombos = [...comboSet]
    .map((m) => maskToDigits(m))
    .sort((a, b) => {
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return a[i] - b[i];
      }
      return 0;
    });

  return {
    emptyCells,
    remainingSum,
    possibleMaskPerCell,
    requiredMask: foundAny ? requiredMask : 0,
    validCombos,
  };
}

/** Deterministic PRNG (Mulberry32) */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(arr: T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
