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
  errorCheckMode: ErrorCheckMode;
  highlightSameDigit: boolean;
  showRemainingCounts: boolean;
  digitFirstMode: boolean;
}

export interface CategoryStat {
  solved: number;
  bestSec: number | null;
}

export interface AppStats {
  totalSolved: number;
  streak: number;
  byKey: Record<string, CategoryStat>;
}

export interface CoachState {
  active: boolean;
  level: 1 | 2 | 3;
  step: SolverStep | null;
  conflictCell?: number;
  message?: string;
}

export interface SolverPlaybackState {
  active: boolean;
  steps: SolverStep[];
  index: number; // 0 = initial board before step 0, k = after applying k steps (highlighting step k-1 or upcoming step k)
  previewStepIndex: number; // which step is currently highlighted on the board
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
}

const STORAGE_SETTINGS = 'crypticgrid_settings_v1';
const STORAGE_STATS = 'crypticgrid_stats_v1';
const STORAGE_SESSION = 'crypticgrid_session_v1';
const STORAGE_BUFFER = 'crypticgrid_buffer_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'paper',
  autoCleanMarks: true,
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
    if (!raw) return { totalSolved: 0, streak: 0, byKey: {} };
    return JSON.parse(raw);
  } catch {
    return { totalSolved: 0, streak: 0, byKey: {} };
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
    // Trim oldest entries if storage gets tight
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

/**
 * Promise-based client around our Puzzle Web Worker.
 * Automatically falls back cleanly if Worker creation fails.
 */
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
