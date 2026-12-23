import {
  ALL_MASK,
  buildPeerSets,
  digitBit,
  popcount,
  shuffle,
} from './geometry';
import type { VariantConstraints, VariantType } from './types';

export interface FastSolveResult {
  count: number;
  solutions: number[][];
}

interface ConstraintIndex {
  peers: number[][];
  cellToCage: Int16Array;
  cages: { cells: number[]; sum: number }[];
  thermoNeighbors: { cell: number; dir: 1 | -1 }[][]; // dir=1 means neighbor must be > this, dir=-1 means neighbor < this
  kropkiNeighbors: { cell: number; kind: 'white' | 'black' }[][];
  whisperNeighbors: number[][];
}

function buildConstraintIndex(
  variant: VariantType,
  constraints?: VariantConstraints
): ConstraintIndex {
  const { peers } = buildPeerSets(variant, constraints);
  const cellToCage = new Int16Array(81).fill(-1);
  const cages = constraints?.cages ?? [];
  cages.forEach((cage, idx) => {
    for (const c of cage.cells) cellToCage[c] = idx;
  });

  const thermoNeighbors: { cell: number; dir: 1 | -1 }[][] = Array.from(
    { length: 81 },
    () => []
  );
  if (constraints?.thermos) {
    for (const line of constraints.thermos) {
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i];
        const b = line[i + 1];
        thermoNeighbors[a].push({ cell: b, dir: 1 });
        thermoNeighbors[b].push({ cell: a, dir: -1 });
      }
    }
  }

  const kropkiNeighbors: { cell: number; kind: 'white' | 'black' }[][] =
    Array.from({ length: 81 }, () => []);
  if (constraints?.kropki) {
    for (const dot of constraints.kropki) {
      kropkiNeighbors[dot.a].push({ cell: dot.b, kind: dot.kind });
      kropkiNeighbors[dot.b].push({ cell: dot.a, kind: dot.kind });
    }
  }

  const whisperNeighbors: number[][] = Array.from({ length: 81 }, () => []);
  if (constraints?.whispers) {
    for (const line of constraints.whispers) {
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i];
        const b = line[i + 1];
        whisperNeighbors[a].push(b);
        whisperNeighbors[b].push(a);
      }
    }
  }

  return {
    peers,
    cellToCage,
    cages,
    thermoNeighbors,
    kropkiNeighbors,
    whisperNeighbors,
  };
}

/**
 * Computes legal candidate bitmask for `cell` given current `board` and constraints.
 */
export function computeCellMask(
  cell: number,
  board: number[],
  idx: ConstraintIndex
): number {
  let mask = ALL_MASK;

  // Standard + Variant peer exclusion (includes Anti-Knight, Anti-King, Diagonal, Killer cage uniqueness)
  for (const p of idx.peers[cell]) {
    const v = board[p];
    if (v > 0) mask &= ~digitBit(v);
  }
  if (!mask) return 0;

  // Thermo monotonic checks against placed neighbors
  for (const tn of idx.thermoNeighbors[cell]) {
    const nv = board[tn.cell];
    if (nv > 0) {
      if (tn.dir === 1) {
        // neighbor > cell => cell < nv => keep bits 0..(nv-2)
        mask &= (1 << (nv - 1)) - 1;
      } else {
        // neighbor < cell => cell > nv => keep bits nv..8
        mask &= ALL_MASK ^ ((1 << nv) - 1);
      }
      if (!mask) return 0;
    }
  }

  // Kropki checks against placed neighbors
  for (const kn of idx.kropkiNeighbors[cell]) {
    const nv = board[kn.cell];
    if (nv > 0) {
      let allowed = 0;
      if (kn.kind === 'white') {
        if (nv > 1) allowed |= digitBit(nv - 1);
        if (nv < 9) allowed |= digitBit(nv + 1);
      } else {
        if (nv * 2 <= 9) allowed |= digitBit(nv * 2);
        if (nv % 2 === 0) allowed |= digitBit(nv / 2);
      }
      mask &= allowed;
      if (!mask) return 0;
    } else if (kn.kind === 'black') {
      // Black dot endpoints can only ever be 1,2,3,4,6,8
      mask &= 0b010101111;
      if (!mask) return 0;
    }
  }

  // German Whispers: |a - b| >= 5
  const wNeighbors = idx.whisperNeighbors[cell];
  if (wNeighbors.length > 0) {
    // 5 can never sit on a German Whisper line of length >= 2
    mask &= ~digitBit(5);
    for (const wn of wNeighbors) {
      const nv = board[wn];
      if (nv > 0) {
        let allowed = 0;
        for (let d = 1; d <= 9; d++) {
          if (Math.abs(d - nv) >= 5) allowed |= digitBit(d);
        }
        mask &= allowed;
        if (!mask) return 0;
      }
    }
  }

  // Killer cage sum bounds check
  const cageId = idx.cellToCage[cell];
  if (cageId >= 0) {
    const cage = idx.cages[cageId];
    let sumSoFar = 0;
    let emptyOther = 0;
    for (const c of cage.cells) {
      if (c === cell) continue;
      if (board[c] > 0) sumSoFar += board[c];
      else emptyOther++;
    }
    const remTarget = cage.sum - sumSoFar;
    if (emptyOther === 0) {
      if (remTarget < 1 || remTarget > 9) return 0;
      mask &= digitBit(remTarget);
    } else {
      const minRest = (emptyOther * (emptyOther + 1)) / 2;
      const maxRest = (emptyOther * (19 - emptyOther)) / 2;
      const minD = Math.max(1, remTarget - maxRest);
      const maxD = Math.min(9, remTarget - minRest);
      if (minD > maxD) return 0;
      let rangeMask = 0;
      for (let d = minD; d <= maxD; d++) rangeMask |= digitBit(d);
      mask &= rangeMask;
    }
  }

  return mask;
}

/**
 * Checks whether a full or partial board respects all variant constraints without conflicts.
 */
export function isBoardValid(
  board: number[],
  variant: VariantType,
  constraints?: VariantConstraints
): boolean {
  const idx = buildConstraintIndex(variant, constraints);
  for (let i = 0; i < 81; i++) {
    const v = board[i];
    if (v === 0) continue;
    for (const p of idx.peers[i]) {
      if (board[p] === v) return false;
    }
    for (const tn of idx.thermoNeighbors[i]) {
      const nv = board[tn.cell];
      if (nv > 0) {
        if (tn.dir === 1 && !(v < nv)) return false;
        if (tn.dir === -1 && !(v > nv)) return false;
      }
    }
    for (const kn of idx.kropkiNeighbors[i]) {
      const nv = board[kn.cell];
      if (nv > 0) {
        if (kn.kind === 'white' && Math.abs(v - nv) !== 1) return false;
        if (kn.kind === 'black' && !(v === 2 * nv || nv === 2 * v)) return false;
      }
    }
    for (const wn of idx.whisperNeighbors[i]) {
      const nv = board[wn];
      if (nv > 0 && Math.abs(v - nv) < 5) return false;
    }
  }
  if (constraints?.cages) {
    for (const cage of constraints.cages) {
      let sum = 0;
      let filled = 0;
      let seen = 0;
      for (const c of cage.cells) {
        const v = board[c];
        if (v > 0) {
          if (seen & digitBit(v)) return false;
          seen |= digitBit(v);
          sum += v;
          filled++;
        }
      }
      if (filled === cage.cells.length && sum !== cage.sum) return false;
      if (sum > cage.sum) return false;
    }
  }
  return true;
}

/**
 * Fast MRV backtracking solver supporting all 8 variants.
 * Counts up to `limit` solutions (use limit=2 to verify uniqueness).
 * Optionally stops early if `maxNodes` is exceeded (returns count = -1 to signal timeout).
 */
export function solveFast(
  givens: number[],
  variant: VariantType,
  constraints?: VariantConstraints,
  limit = 2,
  maxNodes = 250000
): FastSolveResult {
  const board = [...givens];
  if (!isBoardValid(board, variant, constraints)) {
    return { count: 0, solutions: [] };
  }

  // Ultra-fast incremental bitmask + unit-propagation solver for peer-only variants
  if (
    variant === 'classic' ||
    variant === 'diagonal' ||
    variant === 'anti-knight' ||
    variant === 'anti-king'
  ) {
    return solvePeerVariantFast(board, variant, limit, maxNodes);
  }

  const idx = buildConstraintIndex(variant, constraints);

  // Pre-tighten thermo static bounds (min distance from bulb, max distance from tip)
  const staticMask = new Int32Array(81).fill(ALL_MASK);
  if (constraints?.thermos) {
    for (const line of constraints.thermos) {
      const len = line.length;
      for (let i = 0; i < len; i++) {
        const minD = i + 1;
        const maxD = 9 - (len - 1 - i);
        let m = 0;
        for (let d = minD; d <= maxD; d++) m |= digitBit(d);
        staticMask[line[i]] &= m;
      }
    }
  }

  const solutions: number[][] = [];
  let count = 0;
  let nodes = 0;
  let aborted = false;

  function dfs() {
    if (count >= limit || aborted) return;
    if (++nodes > maxNodes) {
      aborted = true;
      return;
    }

    // MRV selection: find empty cell with fewest valid candidates
    let bestCell = -1;
    let bestMask = 0;
    let bestCount = 10;

    for (let i = 0; i < 81; i++) {
      if (board[i] !== 0) continue;
      const m = computeCellMask(i, board, idx) & staticMask[i];
      if (m === 0) return; // dead end
      const pc = popcount(m);
      if (pc < bestCount) {
        bestCount = pc;
        bestCell = i;
        bestMask = m;
        if (pc === 1) break;
      }
    }

    if (bestCell === -1) {
      count++;
      solutions.push([...board]);
      return;
    }

    let m = bestMask;
    while (m) {
      const b = m & -m;
      m ^= b;
      const d = (Math.clz32(b) ^ 31) + 1;
      board[bestCell] = d;
      dfs();
      board[bestCell] = 0;
      if (count >= limit || aborted) return;
    }
  }

  dfs();

  return {
    count: aborted ? -1 : count,
    solutions,
  };
}

const PEER_CACHE = new Map<VariantType, number[][]>();

function getCachedPeers(variant: VariantType): number[][] {
  let p = PEER_CACHE.get(variant);
  if (!p) {
    p = buildPeerSets(variant).peers;
    PEER_CACHE.set(variant, p);
  }
  return p;
}

function solvePeerVariantFast(
  initialBoard: number[],
  variant: VariantType,
  limit: number,
  maxNodes: number
): FastSolveResult {
  const peers = getCachedPeers(variant);
  const cands = new Int32Array(81).fill(ALL_MASK);
  const vals = new Int8Array(81);

  function assign(vArr: Int8Array, cArr: Int32Array, cell: number, digit: number): boolean {
    const bit = 1 << (digit - 1);
    if (!(cArr[cell] & bit)) return false;
    vArr[cell] = digit;
    cArr[cell] = 0;

    // Queue of naked singles to propagate
    const queue: number[] = [];
    for (const p of peers[cell]) {
      const prev = cArr[p];
      if (prev & bit) {
        const next = prev ^ bit;
        if (next === 0) return false;
        cArr[p] = next;
        if ((next & (next - 1)) === 0) {
          queue.push(p);
        }
      }
    }

    let qIdx = 0;
    while (qIdx < queue.length) {
      const sc = queue[qIdx++];
      if (vArr[sc] !== 0) continue;
      const sm = cArr[sc];
      if (sm === 0) return false;
      const sd = (Math.clz32(sm) ^ 31) + 1;
      vArr[sc] = sd;
      cArr[sc] = 0;
      for (const p of peers[sc]) {
        const prev = cArr[p];
        if (prev & sm) {
          const next = prev ^ sm;
          if (next === 0) return false;
          cArr[p] = next;
          if ((next & (next - 1)) === 0) {
            queue.push(p);
          }
        }
      }
    }
    return true;
  }

  for (let i = 0; i < 81; i++) {
    const d = initialBoard[i];
    if (d > 0) {
      if (vals[i] === d) continue;
      if (vals[i] !== 0) return { count: 0, solutions: [] };
      if (!assign(vals, cands, i, d)) {
        return { count: 0, solutions: [] };
      }
    }
  }

  const solutions: number[][] = [];
  let count = 0;
  let nodes = 0;
  let aborted = false;

  function search(vArr: Int8Array, cArr: Int32Array) {
    if (count >= limit || aborted) return;
    if (++nodes > maxNodes) {
      aborted = true;
      return;
    }

    let bestCell = -1;
    let bestCount = 10;
    for (let i = 0; i < 81; i++) {
      if (vArr[i] !== 0) continue;
      const pc = popcount(cArr[i]);
      if (pc === 0) return;
      if (pc < bestCount) {
        bestCount = pc;
        bestCell = i;
        if (pc === 2) break;
      }
    }

    if (bestCell === -1) {
      count++;
      solutions.push(Array.from(vArr));
      return;
    }

    let m = cArr[bestCell];
    while (m) {
      const b = m & -m;
      m ^= b;
      const d = (Math.clz32(b) ^ 31) + 1;
      const nextV = new Int8Array(vArr);
      const nextC = new Int32Array(cArr);
      if (assign(nextV, nextC, bestCell, d)) {
        search(nextV, nextC);
      }
      if (count >= limit || aborted) return;
    }
  }

  search(vals, cands);

  return {
    count: aborted ? -1 : count,
    solutions,
  };
}

/**
 * Generates a valid complete solved 9×9 grid respecting Classic, Diagonal,
 * Anti-Knight, or Anti-King rules using randomized MRV backtracking.
 */
export function generateCompleteGrid(
  variant: VariantType,
  rng: () => number
): number[] {
  const peerVariant: VariantType =
    variant === 'anti-knight' || variant === 'anti-king' || variant === 'diagonal'
      ? variant
      : 'classic';

  // Retry loop with node budget in case randomized order hits a tough branch
  for (let attempt = 0; attempt < 40; attempt++) {
    const board = new Array<number>(81).fill(0);
    const { peers } = buildPeerSets(peerVariant);

    // Seed first row randomly for classic/anti-king; or diagonal/box for anti-knight/diagonal
    const firstDigits = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], rng);
    if (peerVariant === 'diagonal') {
      // Seed main diagonal
      for (let i = 0; i < 9; i++) board[i * 9 + i] = firstDigits[i];
    } else if (peerVariant === 'classic') {
      // Seed diagonal boxes 0, 4, 8 independently — guaranteed valid and super fast!
      const b0 = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], rng);
      const b4 = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], rng);
      const b8 = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], rng);
      for (let k = 0; k < 9; k++) {
        board[((k / 3) | 0) * 9 + (k % 3)] = b0[k];
        board[(3 + ((k / 3) | 0)) * 9 + (3 + (k % 3))] = b4[k];
        board[(6 + ((k / 3) | 0)) * 9 + (6 + (k % 3))] = b8[k];
      }
    } else {
      // Seed row 0 for anti-knight / anti-king
      for (let c = 0; c < 9; c++) board[c] = firstDigits[c];
    }

    let nodes = 0;
    const maxNodes = peerVariant === 'anti-knight' ? 60000 : 25000;

    function fill(): boolean {
      if (++nodes > maxNodes) return false;
      let bestCell = -1;
      let bestMask = 0;
      let bestCount = 10;

      for (let i = 0; i < 81; i++) {
        if (board[i] !== 0) continue;
        let m = ALL_MASK;
        for (const p of peers[i]) {
          const v = board[p];
          if (v > 0) m &= ~digitBit(v);
        }
        if (m === 0) return false;
        const pc = popcount(m);
        if (pc < bestCount) {
          bestCount = pc;
          bestCell = i;
          bestMask = m;
          if (pc === 1) break;
        }
      }

      if (bestCell === -1) return true;

      const digits: number[] = [];
      for (let d = 1; d <= 9; d++) {
        if (bestMask & digitBit(d)) digits.push(d);
      }
      const order = digits.length > 1 ? shuffle(digits, rng) : digits;
      for (const d of order) {
        board[bestCell] = d;
        if (fill()) return true;
        board[bestCell] = 0;
      }
      return false;
    }

    if (fill()) return board;
  }

  // Fallback: known valid Anti-Knight (also valid Classic & Anti-King? Let's generate classic fallback)
  // Actually for Anti-Knight, cyclic shift pattern by 3 & 5 or a verified Anti-Knight grid:
  // Wait: let's guarantee success by retrying without initial seeding if needed.
  const board = new Array<number>(81).fill(0);
  const { peers } = buildPeerSets(peerVariant);
  function fillAny(): boolean {
    let bestCell = -1;
    let bestMask = 0;
    let bestCount = 10;
    for (let i = 0; i < 81; i++) {
      if (board[i] !== 0) continue;
      let m = ALL_MASK;
      for (const p of peers[i]) {
        const v = board[p];
        if (v > 0) m &= ~digitBit(v);
      }
      if (m === 0) return false;
      const pc = popcount(m);
      if (pc < bestCount) {
        bestCount = pc;
        bestCell = i;
        bestMask = m;
        if (pc === 1) break;
      }
    }
    if (bestCell === -1) return true;
    const digits: number[] = [];
    for (let d = 1; d <= 9; d++) if (bestMask & digitBit(d)) digits.push(d);
    for (const d of shuffle(digits, rng)) {
      board[bestCell] = d;
      if (fillAny()) return true;
      board[bestCell] = 0;
    }
    return false;
  }
  fillAny();
  return board;
}
