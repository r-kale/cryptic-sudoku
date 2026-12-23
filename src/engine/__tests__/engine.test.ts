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
  });
});
