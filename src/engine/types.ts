export type VariantType =
  | 'classic'
  | 'anti-knight'
  | 'anti-king'
  | 'diagonal'
  | 'killer'
  | 'thermo'
  | 'kropki'
  | 'whispers';

export type DifficultyTier =
  | 'beginner'
  | 'easy'
  | 'medium'
  | 'hard'
  | 'expert'
  | 'crazy';

export interface KillerCage {
  cells: number[];
  sum: number;
}

export interface KropkiDot {
  a: number;
  b: number;
  kind: 'white' | 'black';
}

export interface VariantConstraints {
  cages?: KillerCage[];
  thermos?: number[][];
  kropki?: KropkiDot[];
  whispers?: number[][];
}

export interface PuzzleRating {
  maxTier: DifficultyTier;
  maxScore: number;
  totalScore: number;
  stepCount: number;
  techniques: Record<string, number>;
}

export interface PuzzleDefinition {
  id: string;
  seed: number;
  variant: VariantType;
  difficulty: DifficultyTier;
  givens: number[];
  solution: number[];
  constraints: VariantConstraints;
  rating?: PuzzleRating;
  title?: string;
  isCustom?: boolean;
}

export interface SolverPlacement {
  cell: number;
  digit: number;
}

export interface SolverElimination {
  cell: number;
  digit: number;
}

export interface SolverLink {
  fromCell: number;
  fromDigit: number;
  toCell: number;
  toDigit: number;
  type: 'strong' | 'weak';
}

export type TechniqueCategory =
  | 'variant'
  | 'basic'
  | 'subset'
  | 'fish'
  | 'wing'
  | 'uniqueness'
  | 'chain'
  | 'forcing';

export interface SolverStep {
  technique: string;
  category: TechniqueCategory;
  tier: DifficultyTier;
  score: number;
  placements: SolverPlacement[];
  eliminations: SolverElimination[];
  focusCells: number[];
  secondaryCells?: number[];
  colorGroups?: {
    a: number[];
    b: number[];
    digit?: number;
  };
  links?: SolverLink[];
  hints: {
    level1: string;
    level2: string;
    level3: string;
  };
}

export interface SolverState {
  values: number[];
  cands: number[];
}

export interface HumanSolveResult {
  solved: boolean;
  steps: SolverStep[];
  rating: PuzzleRating;
  finalValues: number[];
  finalCands: number[];
}

export interface VariantMeta {
  id: VariantType;
  name: string;
  shortName: string;
  tagline: string;
  rules: string[];
  difficulties: DifficultyTier[];
}

export interface DifficultyMeta {
  id: DifficultyTier;
  label: string;
  shortLabel: string;
  minScore: number;
  description: string;
}

export const DIFFICULTY_META: Record<DifficultyTier, DifficultyMeta> = {
  beginner: {
    id: 'beginner',
    label: 'Beginner',
    shortLabel: 'Beginner',
    minScore: 10,
    description: 'Full House, Naked Singles, and friendly Hidden Singles.',
  },
  easy: {
    id: 'easy',
    label: 'Easy',
    shortLabel: 'Easy',
    minScore: 22,
    description: 'Snyder scanning, Hidden Singles, and Locked Candidates (Pointing & Claiming).',
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    shortLabel: 'Medium',
    minScore: 40,
    description: 'Naked & Hidden Pairs and Triples alongside Snyder marks.',
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    shortLabel: 'Hard',
    minScore: 70,
    description: 'Quads, X-Wing, Skyscraper, 2-String Kite, and Empty Rectangle.',
  },
  expert: {
    id: 'expert',
    label: 'Expert',
    shortLabel: 'Expert',
    minScore: 110,
    description: 'Swordfish, XY-Wing, XYZ-Wing, W-Wing, Unique Rectangles, BUG+1, Remote Pairs.',
  },
  crazy: {
    id: 'crazy',
    label: 'Crazy Advanced',
    shortLabel: 'Crazy',
    minScore: 160,
    description: 'Finned Fish, Jellyfish, Simple Coloring, X-Cycles, XY-Chains, AIC, ALS-XZ & Forcing Chains.',
  },
};

export const VARIANT_META: Record<VariantType, VariantMeta> = {
  classic: {
    id: 'classic',
    name: 'Classic 9×9',
    shortName: 'Classic',
    tagline: 'Pure logic from Singles to AICs',
    rules: [
      'Place digits 1–9 once in every row, column, and 3×3 box.',
    ],
    difficulties: ['beginner', 'easy', 'medium', 'hard', 'expert', 'crazy'],
  },
  'anti-knight': {
    id: 'anti-knight',
    name: 'Anti-Knight',
    shortName: 'Anti-Knight',
    tagline: 'No equal digits a chess knight’s move apart',
    rules: [
      'Normal Sudoku rules apply.',
      'Cells separated by a chess knight’s move (2×1) cannot contain the same digit.',
    ],
    difficulties: ['beginner', 'medium', 'hard', 'crazy'],
  },
  'anti-king': {
    id: 'anti-king',
    name: 'Anti-King',
    shortName: 'Anti-King',
    tagline: 'No equal digits diagonally adjacent',
    rules: [
      'Normal Sudoku rules apply.',
      'Cells separated by a chess king’s move (including diagonally adjacent cells) cannot contain the same digit.',
    ],
    difficulties: ['beginner', 'medium', 'hard', 'crazy'],
  },
  diagonal: {
    id: 'diagonal',
    name: 'Diagonal (X)',
    shortName: 'Diagonal',
    tagline: 'Both main diagonals hold 1–9',
    rules: [
      'Normal Sudoku rules apply.',
      'Both main diagonals (top-left to bottom-right and top-right to bottom-left) must each contain digits 1–9 without repetition.',
    ],
    difficulties: ['beginner', 'medium', 'hard', 'crazy'],
  },
  killer: {
    id: 'killer',
    name: 'Killer Sudoku',
    shortName: 'Killer',
    tagline: 'Sum cages & Rule of 45',
    rules: [
      'Normal Sudoku rules apply.',
      'Digits inside each dashed cage must sum to the small number in its top-left corner and cannot repeat within a cage.',
    ],
    difficulties: ['beginner', 'medium', 'hard', 'crazy'],
  },
  thermo: {
    id: 'thermo',
    name: 'Thermo Sudoku',
    shortName: 'Thermo',
    tagline: 'Strictly increasing thermometers',
    rules: [
      'Normal Sudoku rules apply.',
      'Along every thermometer, digits must strictly increase starting from the circular bulb end toward the tip.',
    ],
    difficulties: ['beginner', 'medium', 'hard', 'crazy'],
  },
  kropki: {
    id: 'kropki',
    name: 'Kropki Dots',
    shortName: 'Kropki',
    tagline: 'Consecutive white & 1:2 ratio black dots',
    rules: [
      'Normal Sudoku rules apply.',
      'Cells separated by a white dot are consecutive (differ by 1).',
      'Cells separated by a black dot have a 1:2 ratio (one is double the other). Not all possible dots are necessarily shown.',
    ],
    difficulties: ['beginner', 'medium', 'hard', 'crazy'],
  },
  whispers: {
    id: 'whispers',
    name: 'German Whispers',
    shortName: 'Whispers',
    tagline: 'Adjacent digits on green lines differ by ≥ 5',
    rules: [
      'Normal Sudoku rules apply.',
      'Adjacent digits along a green German Whisper line must differ by at least 5 (e.g., 1–6, 2–7, 3–8, 4–9). Therefore 5 can never appear on a line!',
    ],
    difficulties: ['beginner', 'medium', 'hard', 'crazy'],
  },
};

export const TIER_ORDER: DifficultyTier[] = [
  'beginner',
  'easy',
  'medium',
  'hard',
  'expert',
  'crazy',
];

export function tierRank(tier: DifficultyTier): number {
  return TIER_ORDER.indexOf(tier);
}

export function scoreToTier(score: number): DifficultyTier {
  if (score >= 160) return 'crazy';
  if (score >= 110) return 'expert';
  if (score >= 70) return 'hard';
  if (score >= 40) return 'medium';
  if (score >= 22) return 'easy';
  return 'beginner';
}
