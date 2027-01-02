import { describe, expect, it } from 'vitest';
import { isBoardValid, solveFast } from '../backtrack';
import { generatePuzzle } from '../generator';
import { solveHuman } from '../humanSolver';
import {
  CRAZY_SEED_BANK,
  EXPERT_SEED_BANK,
  HARD_SEED_BANK,
  SHOWCASE_PRESETS,
  parsePuzzleString,
} from '../presets';
import type { DifficultyTier, VariantType } from '../types';

describe('Sudoku Backtrack & Human-Logic Solver', () => {
  it('verifies all showcase presets have unique solutions and solve human-logically', () => {
    for (const preset of SHOWCASE_PRESETS) {
      const givens = parsePuzzleString(preset.puzzle81);
      expect(givens).not.toBeNull();
      const fast = solveFast(givens!, 'classic', {}, 2, 250000);
      expect(fast.count, `Preset ${preset.id} should have unique solution`).toBe(1);
      const human = solveHuman(givens!, 'classic', {}, { allowForcing: true });
      expect(human.solved, `Preset ${preset.id} should solve via human solver`).toBe(true);
      expect(human.finalValues).toEqual(fast.solutions[0]);
    }
  });

  it('verifies all seed banks are valid and uniquely solvable', () => {
    const allSeeds = [...HARD_SEED_BANK, ...EXPERT_SEED_BANK, ...CRAZY_SEED_BANK];
    for (const s of allSeeds) {
      const g = parsePuzzleString(s)!;
      const fast = solveFast(g, 'classic', {}, 2, 250000);
      expect(fast.count).toBe(1);
    }
  });

  it('generates unique valid Classic puzzles from Beginner to Crazy Advanced', () => {
    const tiers: DifficultyTier[] = ['beginner', 'easy', 'medium', 'hard', 'expert', 'crazy'];
    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i];
      const p = generatePuzzle('classic', tier, 1001 + i * 37);
      expect(isBoardValid(p.solution, 'classic')).toBe(true);
      const check = solveFast(p.givens, 'classic', {}, 2, 200000);
      expect(check.count, `Classic ${tier} must be unique`).toBe(1);
      expect(check.solutions[0]).toEqual(p.solution);
      expect(p.rating).toBeDefined();
      if (tier === 'crazy') {
        expect(p.rating!.maxScore).toBeGreaterThanOrEqual(160);
      }
    }
  });

  it('generates unique valid puzzles across all 7 CTC variants', () => {
    const variants: VariantType[] = [
      'anti-knight',
      'anti-king',
      'diagonal',
      'killer',
      'thermo',
      'kropki',
      'whispers',
    ];
    for (let i = 0; i < variants.length; i++) {
      const variant = variants[i];
      const p = generatePuzzle(variant, 'medium', 4242 + i * 19);
      expect(isBoardValid(p.solution, variant, p.constraints), `${variant} solution valid`).toBe(
        true
      );
      const check = solveFast(p.givens, variant, p.constraints, 2, 200000);
      expect(check.count, `${variant} must be uniquely solvable`).toBe(1);
      expect(check.solutions[0]).toEqual(p.solution);
    }
  }, 15000);
});

import { getPureCoachAdvice } from '../coachGuide';
import {
  createInitialScoreState,
  finalizeCompletionScore,
  getLogicRank,
  scoreCorrectPlacement,
  scoreHintPenalty,
  scoreMistakePenalty,
} from '../../app/scoring';

describe('Spoiler-Free CTC Coach & Creative Scoring', () => {
  it('CTC Coach gives directional & technique guidance without leaking cell coordinates', () => {
    const p = generatePuzzle('classic', 'medium', 7777);
    const advice = getPureCoachAdvice(
      p,
      p.givens,
      new Array(81).fill(0),
      new Array(81).fill(0),
      Array.from({ length: 81 }, () => []),
      new Array(81).fill(0)
    );
    expect(advice.kind).toBe('advice');
    expect(advice.direction.length).toBeGreaterThan(15);
    expect(advice.strategy.length).toBeGreaterThan(15);
    // Must NEVER leak exact answer cell coordinates like r3c5
    expect(advice.direction).not.toMatch(/\br[1-9]c[1-9]\b/i);
    expect(advice.strategy).not.toMatch(/\br[1-9]c[1-9]\b/i);
  });

  it('scores placements, house clears, mistake penalties, faster-than-avg bonuses, and ranks', () => {
    const p = generatePuzzle('classic', 'hard', 8888);
    const score = createInitialScoreState();
    const values = [...p.givens];
    const emptyIdx = values.findIndex((v) => v === 0);

    // Correct placement awards positive points and builds streak
    values[emptyIdx] = p.solution[emptyIdx];
    const gainEv = scoreCorrectPlacement(score, p, values, emptyIdx, values[emptyIdx]);
    expect(gainEv).not.toBeNull();
    expect(score.points).toBeGreaterThan(0);
    expect(score.streak).toBe(1);

    // Re-entering same cell doesn't farm base points
    const ptsBefore = score.points;
    scoreCorrectPlacement(score, p, values, emptyIdx, values[emptyIdx]);
    expect(score.points).toBe(ptsBefore);

    // Mistake applies escalating penalty and resets streak
    const pen1 = scoreMistakePenalty(score, p);
    expect(pen1.delta).toBeLessThan(0);
    expect(score.mistakes).toBe(1);
    expect(score.streak).toBe(0);

    // Hint penalty deducts transparent cost
    const hintPen = scoreHintPenalty(score, 2);
    expect(hintPen.delta).toBe(-35);

    // Completion bonuses reward beating par and personal average time
    const breakdown = finalizeCompletionScore(score, p, 300, 480, 360);
    const labels = breakdown.map((b) => b.label);
    expect(labels).toContain('Beat Par Time');
    expect(labels).toContain('Faster Than Your Avg');
    expect(labels).toContain('New Personal Best!');
    expect(getLogicRank(12000).title).toBe('Fish Hunter');
  });
});

import { convertCornerMarksToCenter, createEmptySnapshot } from '../../app/state';
import { digitsToMask } from '../geometry';

describe('Corner-to-Center Mark Conversion', () => {
  it('merges corner marks into existing center marks and clears corners without touching filled cells', () => {
    const givens = new Array(81).fill(0);
    givens[0] = 5; // filled cell
    const board = createEmptySnapshot(givens);
    board.corners[0] = digitsToMask([1, 2]); // should be ignored since filled
    board.corners[1] = digitsToMask([2, 7]);
    board.centers[1] = 0;
    board.corners[2] = digitsToMask([3, 8]);
    board.centers[2] = digitsToMask([1, 3]);

    const converted = convertCornerMarksToCenter(board, [0, 1, 2, 3], 'merge');
    expect(converted).toBe(2);
    expect(board.corners[0]).toBe(digitsToMask([1, 2])); // untouched
    expect(board.corners[1]).toBe(0);
    expect(board.centers[1]).toBe(digitsToMask([2, 7]));
    expect(board.corners[2]).toBe(0);
    expect(board.centers[2]).toBe(digitsToMask([1, 3, 8])); // merged cleanly!
  });

  it('replaces existing center marks when replace mode is chosen', () => {
    const board = createEmptySnapshot(new Array(81).fill(0));
    board.corners[4] = digitsToMask([2, 7]);
    board.centers[4] = digitsToMask([1, 2, 5, 7, 9]);

    const converted = convertCornerMarksToCenter(board, [4], 'replace');
    expect(converted).toBe(1);
    expect(board.corners[4]).toBe(0);
    expect(board.centers[4]).toBe(digitsToMask([2, 7]));
  });
});

import { checkMarksSanity } from '../../app/state';
import { buildPeerSets } from '../geometry';

describe('Spoiler-Free Check My Marks Sanity Check', () => {
  it('flags missing true candidates in center marks and stale peer marks while ignoring non-exhaustive corner marks', () => {
    const p = generatePuzzle('classic', 'easy', 5150);
    const { peers } = buildPeerSets('classic');
    const board = createEmptySnapshot(p.givens);

    // Find 3 empty cells
    const empties: number[] = [];
    for (let i = 0; i < 81 && empties.length < 3; i++) {
      if (p.givens[i] === 0) empties.push(i);
    }
    const [cMissing, cValidCenter, cCornerOnly] = empties;

    // 1. Center marks missing the true solution digit -> MUST be flagged!
    const trueDigit = p.solution[cMissing];
    const wrongDigit = (trueDigit % 9) + 1;
    board.centers[cMissing] = digitsToMask([wrongDigit]);

    // 2. Center marks containing the true solution digit -> clean!
    board.centers[cValidCenter] = digitsToMask([p.solution[cValidCenter], (p.solution[cValidCenter] % 9) + 1]);

    // 3. Corner-only mark that omits the true digit -> NOT flagged as missing center (Snyder is box-level, not exhaustive!)
    board.corners[cCornerOnly] = digitsToMask([(p.solution[cCornerOnly] % 9) + 1]);

    // Also add a stale mark on cValidCenter matching one of its placed peer values
    const placedPeerVal = peers[cValidCenter].map((idx) => board.values[idx]).find((v) => v > 0);
    if (placedPeerVal) {
      board.corners[cValidCenter] |= digitsToMask([placedPeerVal]);
    }

    const report = checkMarksSanity(p.givens, p.solution, board, peers);
    expect(report.missingCenterCells).toEqual([cMissing]);
    expect(report.missingCenterCells).not.toContain(cCornerOnly);
    if (placedPeerVal) {
      expect(report.staleMarkCells).toContain(cValidCenter);
    }
  });
});
