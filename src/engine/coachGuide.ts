import { boxOf, colOf, rowOf } from './geometry';
import { getCoachHint } from './humanSolver';
import { findTechniqueDoc } from './techniques';
import type { PuzzleDefinition, SolverStep } from './types';

export interface PureCoachAdvice {
  kind: 'advice' | 'solved' | 'conflict';
  /** Stage 1: broad scanning direction (zero cell coordinates, zero answer digit) */
  direction: string;
  /** Stage 2: technique mindset & how to spot it (still zero answer cell or solution!) */
  strategy: string;
  /** Optional technique name so the player can open the Field Guide */
  techniqueName?: string;
  /** Practical Snyder / center marking / coloring habit tip based on current board */
  markingTip: string;
  /** Broad region highlight ONLY (e.g., an entire band/chute or single broad box — never pinpoints the answer cell!) */
  broadHintLabel: string;
}

function bandName(r: number): string {
  if (r < 3) return 'top band (Rows 1–3)';
  if (r < 6) return 'middle band (Rows 4–6)';
  return 'bottom band (Rows 7–9)';
}

function stackName(c: number): string {
  if (c < 3) return 'left chute (Columns 1–3)';
  if (c < 6) return 'middle chute (Columns 4–6)';
  return 'right chute (Columns 7–9)';
}

function pickMarkingTip(
  step: SolverStep,
  hasCornerMarks: boolean,
  hasCenterMarks: boolean,
  hasColors: boolean,
  variant: PuzzleDefinition['variant']
): string {
  if (variant === 'whispers' && !hasColors) {
    return 'CTC Habit: Use the **Color** tool with two contrasting shades to mark Low {1–4} vs. High {6–9} polarity along every green Whisper line.';
  }
  if (variant === 'killer' && !hasCenterMarks) {
    return 'CTC Habit: Tap any dashed cage to open the **Cage Combinations bar** above the keypad, then jot tight 2–3 digit combos as **Center** marks.';
  }
  if (step.category === 'basic' && !hasCornerMarks) {
    return 'CTC Habit: Switch to **Corner (Snyder)** mode and scan digits 1→9, marking digits that have only 2 spots in a 3×3 box.';
  }
  if (
    (step.category === 'subset' || step.category === 'wing' || step.category === 'uniqueness') &&
    !hasCenterMarks
  ) {
    return 'CTC Habit: Bivalue cells are key here — switch to **Center** mode on constrained cells with only 2–3 options so pairs and wings pop out.';
  }
  if (step.category === 'chain' && !hasColors) {
    return 'CTC Habit: Try **Color** mode with two tints (e.g. Sky & Apricot) to trace alternating strong links without losing track in your head.';
  }
  if (step.category === 'forcing') {
    return 'CTC Habit: Before testing a deep chain, drop a **Checkpoint** in Marks & Saves so you can explore freely and jump back in one tap.';
  }
  return 'CTC Habit: Tap any placed digit on the grid to grey out every peer it already sees — open spots for that digit will stand out immediately!';
}

function buildBroadDirection(step: SolverStep, puzzle: PuzzleDefinition): {
  direction: string;
  broadHintLabel: string;
} {
  const focus = step.focusCells[0] ?? 40;
  const r = rowOf(focus);
  const c = colOf(focus);
  const b = boxOf(focus);

  // Extract involved digit for single-digit scanning patterns WITHOUT stating where it goes!
  const singleDigit =
    step.category === 'fish' ||
    step.technique === 'Simple Coloring (Wrap)' ||
    step.technique === 'Simple Coloring (Trap)' ||
    step.technique === 'Pointing Pair' ||
    step.technique === 'Pointing Triple' ||
    step.technique === 'Box-Line Reduction'
      ? (step.eliminations[0]?.digit ?? step.placements[0]?.digit ?? 0)
      : 0;

  if (step.category === 'variant') {
    switch (puzzle.variant) {
      case 'killer':
        if (step.technique.includes('Rule of 45')) {
          return {
            broadHintLabel: 'Rule of 45 Scan',
            direction: `Count the cage totals across rows, columns, or boxes in the **${bandName(r)}** — one house almost adds up cleanly to **45**!`,
          };
        }
        return {
          broadHintLabel: 'Cage Math Focus',
          direction: `Inspect the tightest dashed cages around the **${bandName(r)}** and **${stackName(c)}** — check which digits are forced or impossible in their sum combinations.`,
        };
      case 'thermo':
        return {
          broadHintLabel: 'Thermometer Bounds',
          direction: `Trace one of the thermometers touching the **${bandName(r)}** from both the bulb upward and the tip downward — its valid range tightens further.`,
        };
      case 'whispers':
        return {
          broadHintLabel: 'Whisper Parity',
          direction: `Follow the green German Whisper line passing through the **${bandName(r)}** — check high/low alternation and remember 4 only touches 9, and 6 only touches 1.`,
        };
      case 'kropki':
        return {
          broadHintLabel: 'Kropki Dot Scan',
          direction: `Look closely at the white/black dots near the **${bandName(r)}** and **${stackName(c)}** — check whether every candidate on one side still has a valid partner on the other.`,
        };
      case 'anti-knight':
      case 'anti-king':
        return {
          broadHintLabel: `${puzzle.variant === 'anti-knight' ? 'Knight' : 'King'} Vision`,
          direction: `Check the extra **${puzzle.variant === 'anti-knight' ? 'chess knight' : 'chess king'}** peers around the **${bandName(r)}** — a digit’s restricted spots in one house block an outside cell.`,
        };
      case 'diagonal':
        return {
          broadHintLabel: 'Diagonal Sweep',
          direction: `Don’t forget the two main **diagonals**! Scan how they intersect Box ${b + 1} and the **${bandName(r)}**.`,
        };
    }
  }

  if (step.technique === 'Full House') {
    return {
      broadHintLabel: `Almost Full House`,
      direction: `Do a quick sweep of your nearly-completed rows, columns, and boxes around the **${bandName(r)}** — one house has just a single empty cell remaining!`,
    };
  }

  if (step.technique === 'Naked Single') {
    return {
      broadHintLabel: `Busy Intersection`,
      direction: `Look for a heavily constrained cell inside the **${bandName(r)}** and **${stackName(c)}** — count 1 through 9 against its row, column, and box peers.`,
    };
  }

  if (step.technique === 'Hidden Single') {
    return {
      broadHintLabel: `Snyder Scan`,
      direction: `Try cross-hatching digits across the **${bandName(r)}** (especially around **Box ${b + 1}**). One digit has been squeezed down to a single legal home in a house!`,
    };
  }

  if (singleDigit > 0) {
    return {
      broadHintLabel: `Focus on Digit ${singleDigit}`,
      direction: `Tap a placed **${singleDigit}** to highlight all cells it sees, then study the remaining open spots for **${singleDigit}** across the **${bandName(r)}** and **${stackName(c)}**.`,
    };
  }

  if (step.category === 'subset') {
    return {
      broadHintLabel: `Closed Subset`,
      direction: `Inspect the candidate sets inside the **${bandName(r)}** or **${stackName(c)}** — a small group of cells shares a locked subset of digits.`,
    };
  }

  if (step.category === 'wing') {
    return {
      broadHintLabel: `Bivalue Wing Pattern`,
      direction: `Scan your **bivalue cells** (cells with exactly 2 candidates), starting near the **${bandName(r)}** — a bent triple or twin-pair pattern is forming.`,
    };
  }

  if (step.category === 'uniqueness') {
    return {
      broadHintLabel: `Deadly Pattern Check`,
      direction: `Look for a rectangle of bivalue pairs spanning two boxes — uniqueness gives you a crisp shortcut without heavy chaining!`,
    };
  }

  return {
    broadHintLabel: `Advanced Chain`,
    direction: `Look for conjugate pairs (digits with only 2 spots in a house) and bivalue cells starting near the **${bandName(r)}** — an alternating strong/weak chain opens the grid.`,
  };
}

function buildStrategyCoaching(step: SolverStep): string {
  const doc = findTechniqueDoc(step.technique);
  if (doc) {
    return `Look for a **${doc.name}**: ${doc.summary} ${doc.ctcTip}`;
  }

  switch (step.category) {
    case 'basic':
      return `Use **${step.technique}**: cross-hatch rows and columns against each 3×3 box to find where a digit is uniquely forced.`;
    case 'subset':
      return `Look for a **${step.technique}**: when N cells in a house contain only N candidates total (or N digits only fit in N cells), lock them together and trim outside marks.`;
    case 'fish':
      return `Look for a **${step.technique}**: focus on one digit at a time and check how its candidate rows and columns line up or link via conjugate pairs.`;
    case 'wing':
      return `Look for a **${step.technique}**: connect a pivot cell to two bivalue pincers (or link two matching bivalue cells via a strong link) and check their common peers.`;
    case 'chain':
      return `Try **${step.technique}**: alternate between strong links (either-or pairs) and weak links (peer conflicts) to see which candidate gets trapped by both ends.`;
    case 'forcing':
      return `Try a **${step.technique}**: pick a tight bivalue cell, save a Checkpoint, and trace what each of its two options forces via singles — look for a contradiction or shared consequence.`;
    default:
      return `Apply **${step.technique}** using the variant’s special rule alongside standard row/column/box scanning.`;
  }
}

/**
 * Generates strictly non-spoiler CTC coaching based on the live puzzle state.
 * Never reveals the target cell coordinate or solution digit!
 */
export function getPureCoachAdvice(
  puzzle: PuzzleDefinition,
  values: number[],
  corners: number[],
  centers: number[],
  colors: number[][],
  eliminatedMasks: number[]
): PureCoachAdvice {
  const hasCornerMarks = corners.some((m) => m !== 0);
  const hasCenterMarks = centers.some((m) => m !== 0);
  const hasColors = colors.some((c) => c.length > 0);

  const hint = getCoachHint(puzzle, values, eliminatedMasks);

  if (hint.kind === 'solved') {
    return {
      kind: 'solved',
      broadHintLabel: 'Complete',
      direction: 'Every cell is filled — nice work!',
      strategy: 'You’ve completed the grid cleanly.',
      markingTip: 'Try stepping up a difficulty tier or exploring a new CTC variant next!',
    };
  }

  if (hint.kind === 'conflict') {
    return {
      kind: 'conflict',
      broadHintLabel: 'Conflict Detected',
      direction: 'Something on the board has created a logical dead end — double-check your recent entries or restore a Checkpoint.',
      strategy: 'Look for a house missing a home for one digit, or a cell with zero legal candidates left.',
      markingTip: 'Use **Undo** or **Marks & Saves → Checkpoints** to step back safely.',
    };
  }

  if (hint.kind === 'none') {
    return {
      kind: 'advice',
      broadHintLabel: 'Deep Bifurcation',
      direction: 'This position is deeply intertwined — look for your tightest bivalue cell and explore what both options imply.',
      strategy: 'Save a Checkpoint first, pick a cell with 2 candidates, and color the forced chain of consequences for each option.',
      markingTip: 'CTC Habit: **Checkpoints** let you test a coloring hypothesis cleanly with zero risk.',
    };
  }

  const step = hint.step;
  const { direction, broadHintLabel } = buildBroadDirection(step, puzzle);
  const strategy = buildStrategyCoaching(step);
  const markingTip = pickMarkingTip(
    step,
    hasCornerMarks,
    hasCenterMarks,
    hasColors,
    puzzle.variant
  );

  return {
    kind: 'advice',
    broadHintLabel,
    direction,
    strategy,
    techniqueName: step.technique,
    markingTip,
  };
}
