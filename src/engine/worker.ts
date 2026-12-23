import { solveFast } from './backtrack';
import { generatePuzzle } from './generator';
import { solveHuman } from './humanSolver';
import type {
  DifficultyTier,
  HumanSolveResult,
  PuzzleDefinition,
  VariantConstraints,
  VariantType,
} from './types';

export type WorkerRequest =
  | {
      type: 'generate';
      requestId: string;
      variant: VariantType;
      difficulty: DifficultyTier;
      seed?: number;
    }
  | {
      type: 'solveCustom';
      requestId: string;
      givens: number[];
      variant: VariantType;
      constraints?: VariantConstraints;
    };

export type WorkerResponse =
  | {
      type: 'generated';
      requestId: string;
      puzzle: PuzzleDefinition;
    }
  | {
      type: 'customSolved';
      requestId: string;
      solutionCount: number;
      solution?: number[];
      human?: HumanSolveResult;
    }
  | {
      type: 'error';
      requestId: string;
      message: string;
    };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'generate') {
      const puzzle = generatePuzzle(msg.variant, msg.difficulty, msg.seed);
      const res: WorkerResponse = {
        type: 'generated',
        requestId: msg.requestId,
        puzzle,
      };
      self.postMessage(res);
    } else if (msg.type === 'solveCustom') {
      const fast = solveFast(msg.givens, msg.variant, msg.constraints ?? {}, 2, 200000);
      if (fast.count === 0) {
        self.postMessage({
          type: 'customSolved',
          requestId: msg.requestId,
          solutionCount: 0,
        } satisfies WorkerResponse);
        return;
      }
      const human = solveHuman(msg.givens, msg.variant, msg.constraints ?? {}, {
        allowForcing: true,
        maxSteps: 500,
      });
      self.postMessage({
        type: 'customSolved',
        requestId: msg.requestId,
        solutionCount: fast.count,
        solution: fast.solutions[0],
        human,
      } satisfies WorkerResponse);
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : String(err),
    } satisfies WorkerResponse);
  }
};
