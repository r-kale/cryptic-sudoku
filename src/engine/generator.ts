import { generateCompleteGrid, solveFast } from './backtrack';
import {
  colOf,
  createRng,
  rowOf,
  shuffle,
} from './geometry';
import { solveHuman } from './humanSolver';
import {
  CRAZY_SEED_BANK,
  EXPERT_SEED_BANK,
  HARD_SEED_BANK,
  parsePuzzleString,
} from './presets';
import type {
  DifficultyTier,
  KillerCage,
  KropkiDot,
  PuzzleDefinition,
  VariantConstraints,
  VariantType,
} from './types';

function makeId(variant: VariantType, difficulty: DifficultyTier, seed: number): string {
  return `${variant}-${difficulty}-${(seed >>> 0).toString(36)}`;
}

/**
 * Applies a full random Sudoku-preserving isomorphism (digit relabeling 9!,
 * row/col band & chute permutations, and optional transpose) to a Classic 81-cell grid.
 * Preserves exact logical difficulty and uniqueness while creating trillions of distinct grids!
 */
export function permuteClassicGrid(grid: number[], rng: () => number): number[] {
  const digitMap = [0, ...shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], rng)];
  const bandOrder = shuffle([0, 1, 2], rng);
  const stackOrder = shuffle([0, 1, 2], rng);
  const rowOrder: number[] = [];
  const colOrder: number[] = [];
  for (const b of bandOrder) {
    for (const r of shuffle([0, 1, 2], rng)) rowOrder.push(b * 3 + r);
  }
  for (const s of stackOrder) {
    for (const c of shuffle([0, 1, 2], rng)) colOrder.push(s * 3 + c);
  }
  const transpose = rng() < 0.5;
  const out = new Array<number>(81).fill(0);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const sr = rowOrder[r];
      const sc = colOrder[c];
      const v = grid[sr * 9 + sc];
      const dr = transpose ? c : r;
      const dc = transpose ? r : c;
      out[dr * 9 + dc] = v > 0 ? digitMap[v] : 0;
    }
  }
  return out;
}

function classicScoreBand(difficulty: DifficultyTier): [number, number] {
  switch (difficulty) {
    case 'beginner':
      return [10, 18];
    case 'easy':
      return [22, 38];
    case 'medium':
      return [40, 68];
    case 'hard':
      return [70, 108];
    case 'expert':
      return [110, 158];
    case 'crazy':
      return [160, 999];
  }
}

function classicTargetGivens(difficulty: DifficultyTier): number {
  switch (difficulty) {
    case 'beginner':
      return 38;
    case 'easy':
      return 32;
    case 'medium':
      return 28;
    case 'hard':
      return 25;
    case 'expert':
      return 23;
    case 'crazy':
      return 21;
  }
}

function generateClassicPuzzle(
  difficulty: DifficultyTier,
  seed: number,
  rng: () => number
): PuzzleDefinition {
  const [minScore, maxScore] = classicScoreBand(difficulty);
  const minGivens = classicTargetGivens(difficulty);
  const maxAttempts =
    difficulty === 'beginner' || difficulty === 'easy'
      ? 8
      : difficulty === 'medium'
        ? 10
        : 8;

  let bestCandidate: PuzzleDefinition | null = null;
  let bestDist = Infinity;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const solution = generateCompleteGrid('classic', rng);
    const givens = [...solution];
    let filled = 81;

    if (difficulty === 'beginner' || difficulty === 'easy' || difficulty === 'medium') {
      // 180-degree symmetric removal for clean classic aesthetics
      const halfCells = shuffle(
        Array.from({ length: 41 }, (_, i) => i),
        rng
      );

      for (const c of halfCells) {
        if (filled <= minGivens) break;
        const sym = 80 - c;
        const v1 = givens[c];
        const v2 = givens[sym];
        if (v1 === 0) continue;

        givens[c] = 0;
        if (sym !== c) givens[sym] = 0;

        const check = solveFast(givens, 'classic', {}, 2, 20000);
        if (check.count === 1) {
          filled -= sym === c ? 1 : 2;
        } else {
          givens[c] = v1;
          if (sym !== c) givens[sym] = v2;
        }
      }
    } else {
      // Full minimal dig unlocks genuine Fish, Wings, Coloring, Chains & AICs!
      const order = shuffle(
        Array.from({ length: 81 }, (_, i) => i),
        rng
      );
      for (const c of order) {
        const v = givens[c];
        givens[c] = 0;
        if (solveFast(givens, 'classic', {}, 2, 18000).count !== 1) {
          givens[c] = v;
        }
      }
    }

    const human = solveHuman(givens, 'classic', {}, { allowForcing: difficulty === 'crazy' });
    const score = human.rating.maxScore;

    const cand: PuzzleDefinition = {
      id: makeId('classic', difficulty, seed),
      seed,
      variant: 'classic',
      difficulty,
      givens,
      solution,
      constraints: {},
      rating: human.rating,
    };

    if (score >= minScore && score <= maxScore && human.solved) {
      return cand;
    }

    const dist = score < minScore ? minScore - score : score - maxScore;
    if (dist < bestDist) {
      bestDist = dist;
      bestCandidate = cand;
    }
  }

  // For Hard / Expert / Crazy, if fresh random digging didn't land squarely in the upper tier,
  // permute a verified extreme structural seed (trillions of unique grids!) and human-verify it!
  if (
    (!bestCandidate || bestCandidate.rating!.maxScore < minScore) &&
    (difficulty === 'hard' || difficulty === 'expert' || difficulty === 'crazy')
  ) {
    const bank =
      difficulty === 'crazy'
        ? CRAZY_SEED_BANK
        : difficulty === 'expert'
          ? EXPERT_SEED_BANK
          : HARD_SEED_BANK;
    const raw = bank[Math.floor(rng() * bank.length)];
    const parsed = parsePuzzleString(raw);
    if (parsed) {
      const permuted = permuteClassicGrid(parsed, rng);
      const fast = solveFast(permuted, 'classic', {}, 2, 150000);
      if (fast.count === 1) {
        const human = solveHuman(permuted, 'classic', {}, { allowForcing: true });
        return {
          id: makeId('classic', difficulty, seed),
          seed,
          variant: 'classic',
          difficulty,
          givens: permuted,
          solution: fast.solutions[0],
          constraints: {},
          rating: human.rating,
        };
      }
    }
  }

  return bestCandidate!;
}

// ============================================================================
// PEER-VARIANT GENERATOR (Anti-Knight, Anti-King, Diagonal)
// ============================================================================

function variantTargetBand(difficulty: DifficultyTier): [number, number] {
  switch (difficulty) {
    case 'beginner':
    case 'easy':
      return [10, 26];
    case 'medium':
      return [26, 65];
    case 'hard':
      return [56, 120];
    case 'expert':
    case 'crazy':
      return [95, 999];
  }
}

function generatePeerVariantPuzzle(
  variant: 'anti-knight' | 'anti-king' | 'diagonal',
  difficulty: DifficultyTier,
  seed: number,
  rng: () => number
): PuzzleDefinition {
  const [minScore, maxScore] = variantTargetBand(difficulty);
  const targetMinGivens =
    difficulty === 'beginner'
      ? variant === 'anti-knight'
        ? 30
        : 34
      : difficulty === 'medium'
        ? 25
        : difficulty === 'hard'
          ? 20
          : 15;

  let best: PuzzleDefinition | null = null;
  let bestDist = Infinity;
  const attempts = difficulty === 'crazy' ? 8 : 6;

  for (let a = 0; a < attempts; a++) {
    const solution = generateCompleteGrid(variant, rng);
    const givens = [...solution];
    let filled = 81;

    const order = shuffle(
      Array.from({ length: 81 }, (_, i) => i),
      rng
    );

    for (const c of order) {
      if (filled <= targetMinGivens) break;
      const v = givens[c];
      givens[c] = 0;
      const check = solveFast(givens, variant, {}, 2, 35000);
      if (check.count === 1) {
        filled--;
      } else {
        givens[c] = v;
      }
    }

    const human = solveHuman(givens, variant, {}, { allowForcing: true });
    const score = human.rating.maxScore;
    const cand: PuzzleDefinition = {
      id: makeId(variant, difficulty, seed),
      seed,
      variant,
      difficulty,
      givens,
      solution,
      constraints: {},
      rating: human.rating,
    };

    if (score >= minScore && score <= maxScore) return cand;
    const dist = score < minScore ? minScore - score : score - maxScore;
    if (dist < bestDist) {
      bestDist = dist;
      best = cand;
    }
  }

  return best!;
}

// ============================================================================
// CONSTRAINT-BASED VARIANTS (Killer, Thermo, Kropki, German Whispers)
// ============================================================================

function orthogonalNeighbors(cell: number): number[] {
  const r = rowOf(cell);
  const c = colOf(cell);
  const res: number[] = [];
  if (r > 0) res.push((r - 1) * 9 + c);
  if (r < 8) res.push((r + 1) * 9 + c);
  if (c > 0) res.push(r * 9 + (c - 1));
  if (c < 8) res.push(r * 9 + (c + 1));
  return res;
}

function kingNeighbors(cell: number): number[] {
  const r = rowOf(cell);
  const c = colOf(cell);
  const res: number[] = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) res.push(nr * 9 + nc);
    }
  }
  return res;
}

/**
 * Ensures uniqueness for any constraint-based puzzle by starting from `initialGivens`
 * and adding givens ONLY at cells where two competing solutions differ, then optionally
 * pruning redundant givens to match target difficulty!
 */
function ensureUniqueAndPrune(
  solution: number[],
  initialGivens: number[],
  variant: VariantType,
  constraints: VariantConstraints,
  minGivensAfterPrune: number,
  rng: () => number
): number[] {
  const givens = [...initialGivens];

  for (let guard = 0; guard < 55; guard++) {
    const res = solveFast(givens, variant, constraints, 2, 50000);
    if (res.count === 1) break;
    if (res.count === 2) {
      // Pick a cell where solutions[0] and solutions[1] differ!
      const diffs: number[] = [];
      for (let i = 0; i < 81; i++) {
        if (givens[i] === 0 && res.solutions[0][i] !== res.solutions[1][i]) {
          diffs.push(i);
        }
      }
      if (diffs.length === 0) break;
      const pick = diffs[Math.floor(rng() * diffs.length)];
      givens[pick] = solution[pick];
    } else {
      // Timeout or too open: reveal 2 random empty cells to narrow search space rapidly
      const empty = Array.from({ length: 81 }, (_, i) => i).filter((i) => givens[i] === 0);
      if (empty.length === 0) break;
      const picked = shuffle(empty, rng).slice(0, 2);
      for (const p of picked) givens[p] = solution[p];
    }
  }

  // Prune redundant givens down to minGivensAfterPrune
  let filled = givens.filter((v) => v > 0).length;
  const filledCells = shuffle(
    Array.from({ length: 81 }, (_, i) => i).filter((i) => givens[i] > 0),
    rng
  );
  for (const c of filledCells) {
    if (filled <= minGivensAfterPrune) break;
    const v = givens[c];
    givens[c] = 0;
    const check = solveFast(givens, variant, constraints, 2, 35000);
    if (check.count === 1) {
      filled--;
    } else {
      givens[c] = v;
    }
  }

  return givens;
}

function generateKillerPuzzle(
  difficulty: DifficultyTier,
  seed: number,
  rng: () => number
): PuzzleDefinition {
  const solution = generateCompleteGrid('classic', rng);
  const visited = new Uint8Array(81);
  const cages: KillerCage[] = [];

  const maxCageSize =
    difficulty === 'beginner' ? 3 : difficulty === 'medium' ? 4 : 4;
  const allowSingles = difficulty === 'beginner';

  const cellOrder = shuffle(
    Array.from({ length: 81 }, (_, i) => i),
    rng
  );

  for (const start of cellOrder) {
    if (visited[start]) continue;
    const wantSize = allowSingles
      ? rng() < 0.14
        ? 1
        : rng() < 0.55
          ? 2
          : 3
      : rng() < 0.42
        ? 2
        : rng() < 0.82
          ? 3
          : maxCageSize;

    const cageCells = [start];
    const usedDigits = new Set<number>([solution[start]]);
    visited[start] = 1;

    while (cageCells.length < wantSize) {
      // Gather unvisited orthogonal neighbors of current cage that don't repeat a digit
      const frontier: number[] = [];
      for (const cc of cageCells) {
        for (const nb of orthogonalNeighbors(cc)) {
          if (!visited[nb] && !usedDigits.has(solution[nb]) && !frontier.includes(nb)) {
            frontier.push(nb);
          }
        }
      }
      if (frontier.length === 0) break;
      const nxt = frontier[Math.floor(rng() * frontier.length)];
      cageCells.push(nxt);
      usedDigits.add(solution[nxt]);
      visited[nxt] = 1;
    }

    cageCells.sort((a, b) => a - b);
    const sum = cageCells.reduce((acc, c) => acc + solution[c], 0);
    cages.push({ cells: cageCells, sum });
  }

  // Merge awkward orphan 1-cell cages into adjacent valid cages for medium/hard/crazy
  if (!allowSingles) {
    for (let i = cages.length - 1; i >= 0; i--) {
      if (cages[i].cells.length !== 1) continue;
      const orphan = cages[i].cells[0];
      const orphanVal = solution[orphan];
      const nbs = orthogonalNeighbors(orphan);
      const targetIdx = cages.findIndex(
        (cg, idx) =>
          idx !== i &&
          cg.cells.length < 5 &&
          cg.cells.some((x) => nbs.includes(x)) &&
          !cg.cells.some((x) => solution[x] === orphanVal)
      );
      if (targetIdx >= 0) {
        cages[targetIdx].cells.push(orphan);
        cages[targetIdx].cells.sort((a, b) => a - b);
        cages[targetIdx].sum += orphanVal;
        cages.splice(i, 1);
      }
    }
  }

  const constraints: VariantConstraints = { cages };
  const initialGivens = new Array<number>(81).fill(0);
  if (difficulty === 'beginner') {
    // Seed 14 friendly givens so beginners ease right into cage math
    for (const c of shuffle(Array.from({ length: 81 }, (_, i) => i), rng).slice(0, 14)) {
      initialGivens[c] = solution[c];
    }
  } else if (difficulty === 'medium') {
    for (const c of shuffle(Array.from({ length: 81 }, (_, i) => i), rng).slice(0, 5)) {
      initialGivens[c] = solution[c];
    }
  }

  const minKeep =
    difficulty === 'beginner' ? 14 : difficulty === 'medium' ? 4 : 0;
  const givens = ensureUniqueAndPrune(
    solution,
    initialGivens,
    'killer',
    constraints,
    minKeep,
    rng
  );
  const human = solveHuman(givens, 'killer', constraints, { allowForcing: true });

  return {
    id: makeId('killer', difficulty, seed),
    seed,
    variant: 'killer',
    difficulty,
    givens,
    solution,
    constraints,
    rating: human.rating,
  };
}

function generateThermoPuzzle(
  difficulty: DifficultyTier,
  seed: number,
  rng: () => number
): PuzzleDefinition {
  const solution = generateCompleteGrid('classic', rng);
  const used = new Uint8Array(81);
  const thermos: number[][] = [];
  const targetCount = difficulty === 'beginner' ? 9 : difficulty === 'medium' ? 8 : 7;

  // Prefer starting bulbs on lower digits (1..4) so we get juicy long thermometers!
  const starts = shuffle(
    Array.from({ length: 81 }, (_, i) => i).filter((i) => solution[i] <= 4),
    rng
  );

  for (const start of starts) {
    if (thermos.length >= targetCount) break;
    if (used[start]) continue;

    const wantLen = 4 + Math.floor(rng() * 3); // 4..6 cells
    const path = [start];
    const localUsed = new Set<number>([start]);

    while (path.length < wantLen) {
      const cur = path[path.length - 1];
      const curVal = solution[cur];
      const cands = kingNeighbors(cur).filter(
        (nb) => !used[nb] && !localUsed.has(nb) && solution[nb] > curVal
      );
      if (cands.length === 0) break;
      // Favor gentle increments (+1 or +2) so thermometers grow longer!
      cands.sort((a, b) => solution[a] - solution[b]);
      const pickPool = cands.slice(0, Math.min(2, cands.length));
      const nxt = pickPool[Math.floor(rng() * pickPool.length)];
      path.push(nxt);
      localUsed.add(nxt);
    }

    if (path.length >= 3) {
      thermos.push(path);
      for (const c of path) used[c] = 1;
    }
  }

  const constraints: VariantConstraints = { thermos };
  const seedCount =
    difficulty === 'beginner' ? 24 : difficulty === 'medium' ? 14 : difficulty === 'hard' ? 8 : 4;
  const initialGivens = new Array<number>(81).fill(0);
  for (const c of shuffle(Array.from({ length: 81 }, (_, i) => i), rng).slice(0, seedCount)) {
    initialGivens[c] = solution[c];
  }

  const minKeep =
    difficulty === 'beginner' ? 24 : difficulty === 'medium' ? 13 : difficulty === 'hard' ? 7 : 0;
  const givens = ensureUniqueAndPrune(
    solution,
    initialGivens,
    'thermo',
    constraints,
    minKeep,
    rng
  );
  const human = solveHuman(givens, 'thermo', constraints, { allowForcing: true });

  return {
    id: makeId('thermo', difficulty, seed),
    seed,
    variant: 'thermo',
    difficulty,
    givens,
    solution,
    constraints,
    rating: human.rating,
  };
}

function generateKropkiPuzzle(
  difficulty: DifficultyTier,
  seed: number,
  rng: () => number
): PuzzleDefinition {
  const solution = generateCompleteGrid('classic', rng);
  const allWhite: KropkiDot[] = [];
  const allBlack: KropkiDot[] = [];

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const a = r * 9 + c;
      const right = c < 8 ? r * 9 + (c + 1) : -1;
      const down = r < 8 ? (r + 1) * 9 + c : -1;
      for (const b of [right, down]) {
        if (b < 0) continue;
        const va = solution[a];
        const vb = solution[b];
        const isBlack = va === 2 * vb || vb === 2 * va;
        const isWhite = Math.abs(va - vb) === 1;
        if (isBlack && isWhite) {
          // (1, 2) pair can be either; favor black slightly for iconic CTC feel!
          if (rng() < 0.65) allBlack.push({ a, b, kind: 'black' });
          else allWhite.push({ a, b, kind: 'white' });
        } else if (isBlack) {
          allBlack.push({ a, b, kind: 'black' });
        } else if (isWhite) {
          allWhite.push({ a, b, kind: 'white' });
        }
      }
    }
  }

  const wantBlack = difficulty === 'beginner' ? 14 : difficulty === 'medium' ? 12 : 10;
  const wantWhite = difficulty === 'beginner' ? 18 : difficulty === 'medium' ? 14 : 11;
  const kropki: KropkiDot[] = [
    ...shuffle(allBlack, rng).slice(0, wantBlack),
    ...shuffle(allWhite, rng).slice(0, wantWhite),
  ];

  const constraints: VariantConstraints = { kropki };
  const seedCount =
    difficulty === 'beginner' ? 24 : difficulty === 'medium' ? 14 : difficulty === 'hard' ? 8 : 3;
  const initialGivens = new Array<number>(81).fill(0);
  for (const c of shuffle(Array.from({ length: 81 }, (_, i) => i), rng).slice(0, seedCount)) {
    initialGivens[c] = solution[c];
  }

  const minKeep =
    difficulty === 'beginner' ? 23 : difficulty === 'medium' ? 13 : difficulty === 'hard' ? 7 : 0;
  const givens = ensureUniqueAndPrune(
    solution,
    initialGivens,
    'kropki',
    constraints,
    minKeep,
    rng
  );
  const human = solveHuman(givens, 'kropki', constraints, { allowForcing: true });

  return {
    id: makeId('kropki', difficulty, seed),
    seed,
    variant: 'kropki',
    difficulty,
    givens,
    solution,
    constraints,
    rating: human.rating,
  };
}

function generateWhispersPuzzle(
  difficulty: DifficultyTier,
  seed: number,
  rng: () => number
): PuzzleDefinition {
  const solution = generateCompleteGrid('classic', rng);
  const used = new Uint8Array(81);
  const whispers: number[][] = [];
  const targetLines = difficulty === 'beginner' ? 7 : 6;

  // Start on cells with extreme digits (1, 2, 8, 9) that have rich >=5 neighbors
  const starts = shuffle(
    Array.from({ length: 81 }, (_, i) => i).filter(
      (i) => solution[i] !== 5 && (solution[i] <= 3 || solution[i] >= 7)
    ),
    rng
  );

  for (const start of starts) {
    if (whispers.length >= targetLines) break;
    if (used[start]) continue;

    const wantLen = 4 + Math.floor(rng() * 4); // 4..7 cells
    const path = [start];
    const localUsed = new Set<number>([start]);

    while (path.length < wantLen) {
      const cur = path[path.length - 1];
      const curVal = solution[cur];
      const cands = kingNeighbors(cur).filter(
        (nb) =>
          !used[nb] &&
          !localUsed.has(nb) &&
          solution[nb] !== 5 &&
          Math.abs(solution[nb] - curVal) >= 5
      );
      if (cands.length === 0) break;
      const nxt = cands[Math.floor(rng() * cands.length)];
      path.push(nxt);
      localUsed.add(nxt);
    }

    if (path.length >= 3) {
      whispers.push(path);
      for (const c of path) used[c] = 1;
    }
  }

  const constraints: VariantConstraints = { whispers };
  const seedCount =
    difficulty === 'beginner' ? 24 : difficulty === 'medium' ? 14 : difficulty === 'hard' ? 8 : 4;
  const initialGivens = new Array<number>(81).fill(0);
  for (const c of shuffle(Array.from({ length: 81 }, (_, i) => i), rng).slice(0, seedCount)) {
    initialGivens[c] = solution[c];
  }

  const minKeep =
    difficulty === 'beginner' ? 23 : difficulty === 'medium' ? 13 : difficulty === 'hard' ? 7 : 0;
  const givens = ensureUniqueAndPrune(
    solution,
    initialGivens,
    'whispers',
    constraints,
    minKeep,
    rng
  );
  const human = solveHuman(givens, 'whispers', constraints, { allowForcing: true });

  return {
    id: makeId('whispers', difficulty, seed),
    seed,
    variant: 'whispers',
    difficulty,
    givens,
    solution,
    constraints,
    rating: human.rating,
  };
}

// ============================================================================
// PUBLIC GENERATOR ENTRYPOINT
// ============================================================================

export function generatePuzzle(
  variant: VariantType,
  difficulty: DifficultyTier,
  seed: number = Math.floor(Math.random() * 0xffffffff)
): PuzzleDefinition {
  const rng = createRng(seed);

  switch (variant) {
    case 'classic':
      return generateClassicPuzzle(difficulty, seed, rng);
    case 'anti-knight':
    case 'anti-king':
    case 'diagonal':
      return generatePeerVariantPuzzle(variant, difficulty, seed, rng);
    case 'killer':
      return generateKillerPuzzle(difficulty, seed, rng);
    case 'thermo':
      return generateThermoPuzzle(difficulty, seed, rng);
    case 'kropki':
      return generateKropkiPuzzle(difficulty, seed, rng);
    case 'whispers':
      return generateWhispersPuzzle(difficulty, seed, rng);
  }
}
