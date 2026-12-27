import {
  ANTI_DIAG,
  BOXES,
  COLS,
  MAIN_DIAG,
  ROWS,
  boxOf,
  colOf,
  rowOf,
} from '../engine/geometry';
import type {
  DifficultyTier,
  PuzzleDefinition,
  VariantType,
} from '../engine/types';

export interface ScoreBreakdownItem {
  label: string;
  detail: string;
  points: number;
}

export interface ScoreEvent {
  delta: number;
  label: string;
  kind: 'gain' | 'bonus' | 'penalty';
}

export interface PuzzleScoreState {
  points: number;
  mistakes: number;
  streak: number;
  bestStreak: number;
  hintsUsed: number;
  coachUsed: number;
  scoredCells: number[]; // cell indices already awarded base placement points (prevents erase/refill farming)
  completedHouses: string[]; // e.g. R0, C3, B4, D0, D1, DIG7, CAGE2
  usedMarks: boolean;
  finalBreakdown?: ScoreBreakdownItem[];
}

export interface LogicRank {
  title: string;
  minPoints: number;
  nextTitle: string | null;
  nextMinPoints: number | null;
}

const RANKS: { title: string; minPoints: number }[] = [
  { title: 'Apprentice', minPoints: 0 },
  { title: 'Snyder Scout', minPoints: 1500 },
  { title: 'Pattern Spotter', minPoints: 4500 },
  { title: 'Fish Hunter', minPoints: 10000 },
  { title: 'Wing Weaver', minPoints: 20000 },
  { title: 'Chain Architect', minPoints: 38000 },
  { title: 'Cryptic Grandmaster', minPoints: 65000 },
];

export function getLogicRank(careerPoints: number): LogicRank {
  let idx = 0;
  for (let i = RANKS.length - 1; i >= 0; i--) {
    if (careerPoints >= RANKS[i].minPoints) {
      idx = i;
      break;
    }
  }
  const next = RANKS[idx + 1] ?? null;
  return {
    title: RANKS[idx].title,
    minPoints: RANKS[idx].minPoints,
    nextTitle: next?.title ?? null,
    nextMinPoints: next?.minPoints ?? null,
  };
}

const TIER_MULTIPLIER: Record<DifficultyTier, number> = {
  beginner: 1.0,
  easy: 1.25,
  medium: 1.6,
  hard: 2.1,
  expert: 2.8,
  crazy: 3.8,
};

const VARIANT_BONUS_MULT: Record<VariantType, number> = {
  classic: 1.0,
  diagonal: 1.15,
  'anti-king': 1.2,
  'anti-knight': 1.3,
  kropki: 1.25,
  thermo: 1.3,
  whispers: 1.35,
  killer: 1.4,
};

/** Realistic Par times in seconds for Speed Bonus calculation */
export function getParTimeSeconds(
  variant: VariantType,
  difficulty: DifficultyTier
): number {
  const base: Record<DifficultyTier, number> = {
    beginner: 210, // 3:30
    easy: 330, // 5:30
    medium: 540, // 9:00
    hard: 840, // 14:00
    expert: 1320, // 22:00
    crazy: 2100, // 35:00
  };
  const vFactor =
    variant === 'classic'
      ? 1.0
      : variant === 'killer'
        ? 1.35
        : variant === 'whispers' || variant === 'thermo'
          ? 1.2
          : 1.15;
  return Math.round(base[difficulty] * vFactor);
}

export function getStreakMultiplier(streak: number): number {
  if (streak >= 16) return 2.5;
  if (streak >= 10) return 2.0;
  if (streak >= 6) return 1.5;
  if (streak >= 3) return 1.25;
  return 1.0;
}

export function createInitialScoreState(): PuzzleScoreState {
  return {
    points: 0,
    mistakes: 0,
    streak: 0,
    bestStreak: 0,
    hintsUsed: 0,
    coachUsed: 0,
    scoredCells: [],
    completedHouses: [],
    usedMarks: false,
  };
}

/**
 * Awards points for placing a verified correct digit, plus House / Cage / Digit completion combos!
 */
export function scoreCorrectPlacement(
  score: PuzzleScoreState,
  puzzle: PuzzleDefinition,
  values: number[],
  cell: number,
  digit: number
): ScoreEvent | null {
  const mult = TIER_MULTIPLIER[puzzle.difficulty] * VARIANT_BONUS_MULT[puzzle.variant];
  let totalDelta = 0;
  const bonusTags: string[] = [];

  // Base placement points (awarded once per cell so erase/refill cannot farm points)
  if (!score.scoredCells.includes(cell)) {
    score.scoredCells.push(cell);
    score.streak += 1;
    if (score.streak > score.bestStreak) score.bestStreak = score.streak;
    const streakMult = getStreakMultiplier(score.streak);
    totalDelta += Math.round(18 * mult * streakMult);
  }

  // Check newly completed houses & digit sets
  const r = rowOf(cell);
  const c = colOf(cell);
  const b = boxOf(cell);
  const checkHouse = (id: string, cells: number[], label: string, basePts: number) => {
    if (score.completedHouses.includes(id)) return;
    if (cells.every((idx) => values[idx] > 0)) {
      score.completedHouses.push(id);
      totalDelta += Math.round(basePts * mult);
      bonusTags.push(label);
    }
  };

  checkHouse(`R${r}`, ROWS[r], `Row ${r + 1}`, 45);
  checkHouse(`C${c}`, COLS[c], `Col ${c + 1}`, 45);
  checkHouse(`B${b}`, BOXES[b], `Box ${b + 1}`, 50);

  if (puzzle.variant === 'diagonal') {
    if (r === c) checkHouse('D0', MAIN_DIAG, 'Main Diagonal', 60);
    if (r + c === 8) checkHouse('D1', ANTI_DIAG, 'Anti-Diagonal', 60);
  }

  if (puzzle.constraints.cages) {
    const cageIdx = puzzle.constraints.cages.findIndex((cg) => cg.cells.includes(cell));
    if (cageIdx >= 0) {
      const cage = puzzle.constraints.cages[cageIdx];
      checkHouse(`CAGE${cageIdx}`, cage.cells, `${cage.sum}-Cage`, 40);
    }
  }

  if (puzzle.constraints.thermos) {
    puzzle.constraints.thermos.forEach((line, idx) => {
      if (line.includes(cell)) {
        checkHouse(`THERMO${idx}`, line, 'Thermo', 45);
      }
    });
  }

  if (puzzle.constraints.whispers) {
    puzzle.constraints.whispers.forEach((line, idx) => {
      if (line.includes(cell)) {
        checkHouse(`WHISP${idx}`, line, 'Whisper Line', 45);
      }
    });
  }

  // All 9 of this digit placed!
  const digKey = `DIG${digit}`;
  if (!score.completedHouses.includes(digKey)) {
    let count = 0;
    for (let i = 0; i < 81; i++) if (values[i] === digit) count++;
    if (count === 9) {
      score.completedHouses.push(digKey);
      totalDelta += Math.round(65 * mult);
      bonusTags.push(`All ${digit}s`);
    }
  }

  // Multi-clear combo kicker!
  if (bonusTags.length >= 2) {
    totalDelta += Math.round(35 * bonusTags.length * mult);
  }

  if (totalDelta === 0) return null;

  score.points += totalDelta;
  const label =
    bonusTags.length >= 2
      ? `Chain Clear (${bonusTags.slice(0, 2).join(' + ')}) +${totalDelta}`
      : bonusTags.length === 1
        ? `${bonusTags[0]} Clear! +${totalDelta}`
        : score.streak >= 6
          ? `Flow ×${getStreakMultiplier(score.streak)} +${totalDelta}`
          : `+${totalDelta}`;

  return {
    delta: totalDelta,
    label,
    kind: bonusTags.length > 0 ? 'bonus' : 'gain',
  };
}

/**
 * Applies escalating penalty when a wrong digit is blocked & resets flow streak.
 */
export function scoreMistakePenalty(
  score: PuzzleScoreState,
  puzzle: PuzzleDefinition
): ScoreEvent {
  score.mistakes += 1;
  score.streak = 0;
  const tierFactor = Math.min(2.0, TIER_MULTIPLIER[puzzle.difficulty] * 0.65);
  const rawPenalty =
    score.mistakes === 1 ? 50 : score.mistakes === 2 ? 80 : 110;
  const penalty = Math.round(rawPenalty * tierFactor);
  score.points = Math.max(0, score.points - penalty);

  return {
    delta: -penalty,
    label: `Wrong digit −${penalty}`,
    kind: 'penalty',
  };
}

/**
 * Applies transparent point cost for using the Solve Bulb (stages 1, 2, 3).
 * Note: The guide-only Coach has ZERO point penalty!
 */
export function scoreHintPenalty(
  score: PuzzleScoreState,
  stage: 1 | 2 | 3
): ScoreEvent {
  const cost = stage === 1 ? 15 : stage === 2 ? 35 : 75;
  score.hintsUsed += 1;
  if (stage === 3) score.streak = 0;
  score.points = Math.max(0, score.points - cost);
  return {
    delta: -cost,
    label: stage === 3 ? `Solution revealed −${cost}` : `Solve hint −${cost}`,
    kind: 'penalty',
  };
}

/**
 * Computes itemized end-of-puzzle completion bonuses (Par Speed, Faster Than Your Avg,
 * Personal Best, Flawless Accuracy, Unassisted Logic, CTC Craft) and adds them to score.points!
 */
export function finalizeCompletionScore(
  score: PuzzleScoreState,
  puzzle: PuzzleDefinition,
  elapsedSec: number,
  prevAvgSec: number | null,
  prevBestSec: number | null
): ScoreBreakdownItem[] {
  const mult = TIER_MULTIPLIER[puzzle.difficulty] * VARIANT_BONUS_MULT[puzzle.variant];
  const items: ScoreBreakdownItem[] = [
    {
      label: 'Grid & Clear Score',
      detail: `Peak flow streak: ${score.bestStreak}`,
      points: score.points,
    },
  ];

  let bonusTotal = 0;

  // 1. Par Time Speed Bonus
  const parSec = getParTimeSeconds(puzzle.variant, puzzle.difficulty);
  if (elapsedSec < parSec) {
    const ratio = (parSec - elapsedSec) / parSec;
    const speedPts = Math.round((80 + ratio * 380) * mult);
    bonusTotal += speedPts;
    const saved = parSec - elapsedSec;
    items.push({
      label: 'Beat Par Time',
      detail: `${Math.floor(saved / 60)}m ${saved % 60}s under target`,
      points: speedPts,
    });
  }

  // 2. Better Than Personal Average Time Bonus!
  if (prevAvgSec !== null && elapsedSec < prevAvgSec) {
    const diff = Math.round(prevAvgSec - elapsedSec);
    const avgPts = Math.round((120 + Math.min(180, diff * 1.2)) * mult);
    bonusTotal += avgPts;
    items.push({
      label: 'Faster Than Your Avg',
      detail: `${diff}s quicker than your category average`,
      points: avgPts,
    });
  }

  // 3. New Personal Best Bonus
  if (prevBestSec !== null && elapsedSec < prevBestSec) {
    const pbPts = Math.round(180 * mult);
    bonusTotal += pbPts;
    items.push({
      label: 'New Personal Best!',
      detail: 'Fastest solve in this category',
      points: pbPts,
    });
  }

  // 4. Flawless Zero-Mistake Bonus
  if (score.mistakes === 0) {
    const accPts = Math.round(200 * mult);
    bonusTotal += accPts;
    items.push({
      label: 'Flawless Accuracy',
      detail: 'Zero wrong digits attempted',
      points: accPts,
    });
  }

  // 5. Pure Unassisted Logic Bonus (no Solve Bulb used)
  if (score.hintsUsed === 0) {
    const puristPts = Math.round((score.coachUsed === 0 ? 180 : 110) * mult);
    bonusTotal += puristPts;
    items.push({
      label: score.coachUsed === 0 ? 'Pure Solo Master' : 'Coach-Guided Logic',
      detail:
        score.coachUsed === 0
          ? 'No hints or coach used'
          : 'Solved without revealing answers',
      points: puristPts,
    });
  }

  // 6. CTC Craft Bonus (used pencil marks or coloring on Medium+)
  if (score.usedMarks && puzzle.difficulty !== 'beginner') {
    const craftPts = Math.round(75 * mult);
    bonusTotal += craftPts;
    items.push({
      label: 'CTC Craftsmanship',
      detail: 'Used Snyder marks / coloring',
      points: craftPts,
    });
  }

  score.points += bonusTotal;
  score.finalBreakdown = items;
  return items;
}
