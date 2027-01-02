import type { PureCoachAdvice } from '../engine/coachGuide';
import { createSolverContext, createSolverState, applyStep } from '../engine/humanSolver';
import type {
  DifficultyTier,
  HumanSolveResult,
  PuzzleDefinition,
  PuzzleRating,
  SolverStep,
  VariantConstraints,
  VariantType,
} from '../engine/types';
import type { WorkerRequest, WorkerResponse } from '../engine/worker';
import { createInitialScoreState } from './scoring';
import type { PuzzleScoreState } from './scoring';

export type InputMode = 'normal' | 'corner' | 'center' | 'color';
export type ThemeMode = 'paper' | 'sepia' | 'dark';
export type ErrorCheckMode = 'conflicts' | 'solution' | 'off';

export interface BoardSnapshot {
  values: number[];
  corners: number[];
  centers: number[];
  colors: number[][];
  eliminatedMasks: number[];
}

export interface Checkpoint {
  id: string;
  name: string;
  createdAt: number;
  filledCount: number;
  snapshot: BoardSnapshot;
}

export interface AppSettings {
  theme: ThemeMode;
  autoCleanMarks: boolean;
  preventWrongDigit: boolean;
  errorCheckMode: ErrorCheckMode;
  highlightSameDigit: boolean;
  showRemainingCounts: boolean;
  digitFirstMode: boolean;
}

export interface CategoryStat {
  solved: number;
  bestSec: number | null;
  totalSec: number;
  bestScore: number;
}

export interface AppStats {
  totalSolved: number;
  streak: number;
  careerPoints: number;
  highScore: number;
  byKey: Record<string, CategoryStat>;
}

/**
 * Unified progressive Coach -> Hint -> Solution helper state.
 * Stage 1: Broad scanning direction & CTC habit (Free, zero spoilers)
 * Stage 2: Technique explanation & mindset (Free, still zero spoilers — offers push to Spotlight)
 * Stage 3: Exact cell spotlight & SVG chain links (−35 pts — offers push to Convert to Solution)
 * Stage 4: Full logical deduction & Apply Step (−75 pts)
 */
export interface UnifiedHelperState {
  active: boolean;
  stage: 1 | 2 | 3 | 4;
  maxPaidStage: 0 | 3 | 4;
  advice: PureCoachAdvice | null;
  step: SolverStep | null;
  conflictCell?: number;
  message?: string;
}

export interface SolverPlaybackState {
  active: boolean;
  steps: SolverStep[];
  index: number;
  previewStepIndex: number;
  snapshots: { values: number[]; cands: number[] }[];
  playing: boolean;
  rating?: PuzzleRating;
}

export interface PersistedSession {
  puzzle: PuzzleDefinition;
  board: BoardSnapshot;
  checkpoints: Checkpoint[];
  elapsedSec: number;
  completed: boolean;
  crossedCombos: Record<string, boolean>;
  score: PuzzleScoreState;
}

const STORAGE_SETTINGS = 'crypticgrid_settings_v1';
const STORAGE_STATS = 'crypticgrid_stats_v1';
const STORAGE_SESSION = 'crypticgrid_session_v1';
const STORAGE_BUFFER = 'crypticgrid_buffer_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'paper',
  autoCleanMarks: true,
  preventWrongDigit: true,
  errorCheckMode: 'conflicts',
  highlightSameDigit: true,
  showRemainingCounts: true,
  digitFirstMode: false,
};

export function createEmptySnapshot(givens: number[]): BoardSnapshot {
  return {
    values: [...givens],
    corners: new Array<number>(81).fill(0),
    centers: new Array<number>(81).fill(0),
    colors: Array.from({ length: 81 }, () => []),
    eliminatedMasks: new Array<number>(81).fill(0),
  };
}

export function cloneSnapshot(s: BoardSnapshot): BoardSnapshot {
  return {
    values: [...s.values],
    corners: [...s.corners],
    centers: [...s.centers],
    colors: s.colors.map((arr) => [...arr]),
    eliminatedMasks: [...s.eliminatedMasks],
  };
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
  } catch {
    // ignore quota errors
  }
}

export function loadStats(): AppStats {
  try {
    const raw = localStorage.getItem(STORAGE_STATS);
    if (!raw) {
      return { totalSolved: 0, streak: 0, careerPoints: 0, highScore: 0, byKey: {} };
    }
    const parsed = JSON.parse(raw) as Partial<AppStats>;
    const byKey: Record<string, CategoryStat> = {};
    for (const [k, v] of Object.entries(parsed.byKey ?? {})) {
      byKey[k] = {
        solved: v.solved ?? 0,
        bestSec: v.bestSec ?? null,
        totalSec: v.totalSec ?? (v.bestSec != null && v.solved ? v.bestSec * v.solved : 0),
        bestScore: v.bestScore ?? 0,
      };
    }
    return {
      totalSolved: parsed.totalSolved ?? 0,
      streak: parsed.streak ?? 0,
      careerPoints: parsed.careerPoints ?? 0,
      highScore: parsed.highScore ?? 0,
      byKey,
    };
  } catch {
    return { totalSolved: 0, streak: 0, careerPoints: 0, highScore: 0, byKey: {} };
  }
}

export function saveStats(stats: AppStats): void {
  try {
    localStorage.setItem(STORAGE_STATS, JSON.stringify(stats));
  } catch {
    // ignore
  }
}

export function loadSession(): PersistedSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedSession;
    if (!parsed?.puzzle?.givens || parsed.puzzle.givens.length !== 81) return null;
    if (!parsed.score) parsed.score = createInitialScoreState();
    return parsed;
  } catch {
    return null;
  }
}

export function saveSession(session: PersistedSession): void {
  try {
    localStorage.setItem(STORAGE_SESSION, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function bufferKey(variant: VariantType, difficulty: DifficultyTier): string {
  return `${variant}:${difficulty}`;
}

export function loadPuzzleBuffer(): Record<string, PuzzleDefinition[]> {
  try {
    const raw = localStorage.getItem(STORAGE_BUFFER);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function savePuzzleBuffer(buf: Record<string, PuzzleDefinition[]>): void {
  try {
    localStorage.setItem(STORAGE_BUFFER, JSON.stringify(buf));
  } catch {
    try {
      const trimmed: Record<string, PuzzleDefinition[]> = {};
      for (const [k, list] of Object.entries(buf)) {
        if (list.length > 0) trimmed[k] = list.slice(0, 1);
      }
      localStorage.setItem(STORAGE_BUFFER, JSON.stringify(trimmed));
    } catch {
      // ignore
    }
  }
}

export function buildSolverPlayback(
  givens: number[],
  variant: VariantType,
  constraints: VariantConstraints,
  human: HumanSolveResult
): SolverPlaybackState {
  const ctx = createSolverContext(variant, constraints);
  const state = createSolverState(givens, ctx);
  const snapshots: { values: number[]; cands: number[] }[] = [
    { values: [...state.values], cands: [...state.cands] },
  ];

  for (const step of human.steps) {
    applyStep(state, step, ctx);
    snapshots.push({ values: [...state.values], cands: [...state.cands] });
  }

  return {
    active: true,
    steps: human.steps,
    index: 0,
    previewStepIndex: human.steps.length > 0 ? 0 : -1,
    snapshots,
    playing: false,
    rating: human.rating,
  };
}

export class PuzzleWorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<
    string,
    { resolve: (res: WorkerResponse) => void; reject: (err: Error) => void }
  >();
  private counter = 0;

  constructor() {
    try {
      this.worker = new Worker(new URL('../engine/worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const res = event.data;
        const entry = this.pending.get(res.requestId);
        if (!entry) return;
        this.pending.delete(res.requestId);
        if (res.type === 'error') {
          entry.reject(new Error(res.message));
        } else {
          entry.resolve(res);
        }
      };
      this.worker.onerror = (err) => {
        console.error('Worker error:', err);
      };
    } catch {
      this.worker = null;
    }
  }

  private send(req: WorkerRequest): Promise<WorkerResponse> {
    if (!this.worker) {
      return Promise.reject(new Error('Web Worker unavailable'));
    }
    return new Promise((resolve, reject) => {
      this.pending.set(req.requestId, { resolve, reject });
      this.worker!.postMessage(req);
    });
  }

  async generate(
    variant: VariantType,
    difficulty: DifficultyTier,
    seed?: number
  ): Promise<PuzzleDefinition> {
    const requestId = `gen-${++this.counter}`;
    const res = await this.send({
      type: 'generate',
      requestId,
      variant,
      difficulty,
      seed,
    });
    if (res.type !== 'generated') throw new Error('Unexpected worker response');
    return res.puzzle;
  }

  async solveCustom(
    givens: number[],
    variant: VariantType,
    constraints?: VariantConstraints
  ): Promise<{
    solutionCount: number;
    solution?: number[];
    human?: HumanSolveResult;
  }> {
    const requestId = `custom-${++this.counter}`;
    const res = await this.send({
      type: 'solveCustom',
      requestId,
      givens,
      variant,
      constraints,
    });
    if (res.type !== 'customSolved') throw new Error('Unexpected worker response');
    return {
      solutionCount: res.solutionCount,
      solution: res.solution,
      human: res.human,
    };
  }
}

export function formatTime(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Converts corner (Snyder) marks to center marks for the specified empty cells.
 * - 'merge': preserves any existing center marks (centers |= corners) and clears corners.
 * - 'replace': replaces existing center marks with the corner marks and clears corners.
 * Returns the number of cells converted.
 */
export function convertCornerMarksToCenter(
  board: BoardSnapshot,
  cells: Iterable<number>,
  mode: 'merge' | 'replace' = 'merge'
): number {
  let converted = 0;
  for (const i of cells) {
    if (i < 0 || i >= 81) continue;
    if (board.values[i] !== 0) continue;
    const cm = board.corners[i];
    if (cm === 0) continue;
    if (mode === 'replace') {
      board.centers[i] = cm;
    } else {
      board.centers[i] |= cm;
    }
    board.corners[i] = 0;
    converted++;
  }
  return converted;
}

export interface MarksSanityReport {
  missingCenterCells: number[];
  staleMarkCells: number[];
  totalCenterMarked: number;
}

/**
 * Spoiler-free sanity check for CTC pencil marks:
 * - missingCenterCells: empty cells with non-empty center marks that no longer include the cell's true solution digit.
 * - staleMarkCells: empty cells whose corner or center marks include a digit already placed in one of their peers.
 * Never exposes which digit is missing!
 */
export function checkMarksSanity(
  givens: number[],
  solution: number[],
  board: BoardSnapshot,
  peers: number[][]
): MarksSanityReport {
  const missingCenterCells: number[] = [];
  const staleMarkCells: number[] = [];
  let totalCenterMarked = 0;
  const hasSolution = solution.length === 81;

  for (let i = 0; i < 81; i++) {
    if (board.values[i] !== 0 || givens[i] !== 0) continue;

    const cm = board.centers[i];
    const km = board.corners[i];

    if (cm !== 0) {
      totalCenterMarked++;
      if (hasSolution) {
        const solBit = 1 << (solution[i] - 1);
        if ((cm & solBit) === 0) {
          missingCenterCells.push(i);
        }
      }
    }

    const combined = cm | km;
    if (combined !== 0) {
      let peerMask = 0;
      for (const p of peers[i]) {
        const pv = board.values[p];
        if (pv > 0) peerMask |= 1 << (pv - 1);
      }
      if ((combined & peerMask) !== 0) {
        staleMarkCells.push(i);
      }
    }
  }

  return { missingCenterCells, staleMarkCells, totalCenterMarked };
}
