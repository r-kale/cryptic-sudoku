import {
  ALL_MASK,
  BOXES,
  COLS,
  ROWS,
  analyzeKillerCage,
  boxOf,
  buildPeerSets,
  colOf,
  commonPeers,
  digitBit,
  firstDigit,
  formatCells,
  formatDigits,
  getHouses,
  maskToDigits,
  popcount,
  rcName,
  rowOf,
  sees,
} from './geometry';
import type { House } from './geometry';
import {
  scoreToTier,
  tierRank,
} from './types';
import type {
  DifficultyTier,
  HumanSolveResult,
  PuzzleDefinition,
  PuzzleRating,
  SolverElimination,
  SolverLink,
  SolverState,
  SolverStep,
  VariantConstraints,
  VariantType,
} from './types';

interface SolverContext {
  variant: VariantType;
  constraints: VariantConstraints;
  houses: House[];
  peers: number[][];
  peerLookup: Uint8Array[];
}

export function createSolverContext(
  variant: VariantType,
  constraints: VariantConstraints = {}
): SolverContext {
  const { peers, peerLookup } = buildPeerSets(variant, constraints);
  return {
    variant,
    constraints,
    houses: getHouses(variant),
    peers,
    peerLookup,
  };
}

/**
 * Initializes candidate masks from filled cell values using direct peer exclusion
 * (classic + anti-knight/anti-king/diagonal/killer-cage peers).
 * Variant rules like Thermo/Kropki/Whispers/Killer sums are intentionally deduced
 * step-by-step by the human solver so players receive explicit explanations for them!
 */
export function createSolverState(
  values: number[],
  ctx: SolverContext,
  extraEliminated?: number[]
): SolverState {
  const vals = [...values];
  const cands = new Array<number>(81).fill(0);

  for (let i = 0; i < 81; i++) {
    if (vals[i] > 0) {
      cands[i] = 0;
    } else {
      let m = ALL_MASK;
      for (const p of ctx.peers[i]) {
        const pv = vals[p];
        if (pv > 0) m &= ~digitBit(pv);
      }
      if (extraEliminated) {
        m &= ~extraEliminated[i];
      }
      cands[i] = m;
    }
  }

  return { values: vals, cands };
}

export function applyStep(
  state: SolverState,
  step: SolverStep,
  ctx: SolverContext
): void {
  for (const p of step.placements) {
    state.values[p.cell] = p.digit;
    state.cands[p.cell] = 0;
    const bit = digitBit(p.digit);
    for (const peer of ctx.peers[p.cell]) {
      state.cands[peer] &= ~bit;
    }
  }
  for (const e of step.eliminations) {
    state.cands[e.cell] &= ~digitBit(e.digit);
  }
}

export function isSolved(state: SolverState): boolean {
  for (let i = 0; i < 81; i++) {
    if (state.values[i] === 0) return false;
  }
  return true;
}

export function hasContradiction(state: SolverState, ctx: SolverContext): number | null {
  for (let i = 0; i < 81; i++) {
    if (state.values[i] === 0 && state.cands[i] === 0) return i;
    if (state.values[i] > 0) {
      for (const p of ctx.peers[i]) {
        if (state.values[p] === state.values[i]) return i;
      }
    }
  }
  return null;
}

// ============================================================================
// PHASE 0: BASIC SINGLES (Full House, Naked Single, Hidden Single)
// ============================================================================

function findFullHouse(state: SolverState, ctx: SolverContext): SolverStep | null {
  for (const h of ctx.houses) {
    let emptyCell = -1;
    let emptyCount = 0;
    for (const c of h.cells) {
      if (state.values[c] === 0) {
        emptyCell = c;
        emptyCount++;
        if (emptyCount > 1) break;
      }
    }
    if (emptyCount === 1 && state.cands[emptyCell] !== 0 && popcount(state.cands[emptyCell]) === 1) {
      const digit = firstDigit(state.cands[emptyCell]);
      return {
        technique: 'Full House',
        category: 'basic',
        tier: 'beginner',
        score: 10,
        placements: [{ cell: emptyCell, digit }],
        eliminations: [],
        focusCells: [emptyCell],
        secondaryCells: h.cells.filter((c) => c !== emptyCell),
        hints: {
          level1: `Look at ${h.label} — it’s almost completely filled!`,
          level2: `**Full House** in ${h.label}: only ${rcName(emptyCell)} is still empty.`,
          level3: `${h.label} already contains 8 digits, leaving **${digit}** as the only missing digit for **${rcName(emptyCell)}**.`,
        },
      };
    }
  }
  return null;
}

function findNakedSingle(state: SolverState, ctx: SolverContext): SolverStep | null {
  for (let i = 0; i < 81; i++) {
    if (state.values[i] === 0 && popcount(state.cands[i]) === 1) {
      const digit = firstDigit(state.cands[i]);
      const blockingPeers = ctx.peers[i].filter((p) => state.values[p] > 0);
      return {
        technique: 'Naked Single',
        category: 'basic',
        tier: 'beginner',
        score: 12,
        placements: [{ cell: i, digit }],
        eliminations: [],
        focusCells: [i],
        secondaryCells: blockingPeers.slice(0, 8),
        hints: {
          level1: `Check Box ${boxOf(i) + 1} (around Row ${rowOf(i) + 1}) — one cell has only a single legal digit left.`,
          level2: `**Naked Single** at **${rcName(i)}**: every other digit is eliminated by its peers.`,
          level3: `All digits except **${digit}** already appear in ${rcName(i)}’s row, column, box${ctx.variant !== 'classic' ? ', or variant peers' : ''}. Therefore **${rcName(i)} = ${digit}**.`,
        },
      };
    }
  }
  return null;
}

function findHiddenSingle(state: SolverState, ctx: SolverContext): SolverStep | null {
  // Prioritize boxes first (true Snyder notation flow!), then rows, cols, diagonals
  const orderedHouses = [
    ...ctx.houses.filter((h) => h.kind === 'box'),
    ...ctx.houses.filter((h) => h.kind !== 'box'),
  ];

  for (const h of orderedHouses) {
    for (let d = 1; d <= 9; d++) {
      const bit = digitBit(d);
      let found = -1;
      let count = 0;
      for (const c of h.cells) {
        if (state.values[c] === d) {
          count = -1;
          break;
        }
        if (state.values[c] === 0 && (state.cands[c] & bit)) {
          found = c;
          count++;
          if (count > 1) break;
        }
      }
      if (count === 1) {
        const isBox = h.kind === 'box';
        return {
          technique: h.kind === 'diag' ? 'Diagonal Hidden Single' : 'Hidden Single',
          category: h.kind === 'diag' ? 'variant' : 'basic',
          tier: 'beginner',
          score: isBox ? 15 : 18,
          placements: [{ cell: found, digit: d }],
          eliminations: [],
          focusCells: [found],
          secondaryCells: h.cells.filter((c) => c !== found),
          hints: {
            level1: `Scan for digit **${d}** inside ${h.label}.`,
            level2: `**Hidden Single** for **${d}** in ${h.label}: only one cell can still hold ${d}.`,
            level3: `In ${h.label}, every other empty cell is prevented from holding ${d}, so **${rcName(found)}** is the only place for **${d}**.`,
          },
        };
      }
    }
  }
  return null;
}

// ============================================================================
// PHASE 1: VARIANT-SPECIFIC HUMAN DEDUCTIONS
// ============================================================================

function findVariantDeduction(state: SolverState, ctx: SolverContext): SolverStep | null {
  const { constraints } = ctx;

  // 1A. Killer Cage Single (1 empty cell remaining)
  if (constraints.cages) {
    for (const cage of constraints.cages) {
      let sum = 0;
      let empty = -1;
      let emptyCount = 0;
      for (const c of cage.cells) {
        if (state.values[c] > 0) sum += state.values[c];
        else {
          empty = c;
          emptyCount++;
        }
      }
      if (emptyCount === 1) {
        const digit = cage.sum - sum;
        if (digit >= 1 && digit <= 9 && (state.cands[empty] & digitBit(digit))) {
          return {
            technique: 'Killer Cage Single',
            category: 'variant',
            tier: 'beginner',
            score: 16,
            placements: [{ cell: empty, digit }],
            eliminations: [],
            focusCells: [empty],
            secondaryCells: cage.cells.filter((c) => c !== empty),
            hints: {
              level1: `Check the **${cage.sum}-cage** containing ${rcName(empty)}.`,
              level2: `**Killer Cage Single** in the ${cage.sum}-cage: only ${rcName(empty)} is empty.`,
              level3: `The other cells in the ${cage.sum}-cage already sum to ${sum}, forcing **${rcName(empty)} = ${digit}**.`,
            },
          };
        }
      }
    }
  }

  // 1B. Thermo Monotonic Bounds Propagation
  if (constraints.thermos) {
    for (let tIdx = 0; tIdx < constraints.thermos.length; tIdx++) {
      const line = constraints.thermos[tIdx];
      const elims: SolverElimination[] = [];
      const affected = new Set<number>();

      // Forward pass (bulb -> tip): each cell must be > min of previous cell
      let prevMin = 0;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        const minAllowed = prevMin + 1;
        if (state.values[c] > 0) {
          prevMin = state.values[c];
        } else {
          const digits = maskToDigits(state.cands[c]);
          for (const d of digits) {
            if (d < minAllowed) {
              elims.push({ cell: c, digit: d });
              affected.add(c);
            }
          }
          const legalMin = digits.find((d) => d >= minAllowed) ?? minAllowed;
          prevMin = legalMin;
        }
      }

      // Backward pass (tip -> bulb): each cell must be < max of next cell
      let nextMax = 10;
      for (let i = line.length - 1; i >= 0; i--) {
        const c = line[i];
        const maxAllowed = nextMax - 1;
        if (state.values[c] > 0) {
          nextMax = state.values[c];
        } else {
          const digits = maskToDigits(state.cands[c]);
          for (const d of digits) {
            if (d > maxAllowed && !elims.some((e) => e.cell === c && e.digit === d)) {
              elims.push({ cell: c, digit: d });
              affected.add(c);
            }
          }
          const legalMax = [...digits].reverse().find((d) => d <= maxAllowed) ?? maxAllowed;
          nextMax = legalMax;
        }
      }

      if (elims.length > 0) {
        const focus = [...affected];
        return {
          technique: 'Thermo Range Bounds',
          category: 'variant',
          tier: 'easy',
          score: 22,
          placements: [],
          eliminations: elims,
          focusCells: focus,
          secondaryCells: line.filter((c) => !affected.has(c)),
          hints: {
            level1: `Check the thermometer starting at bulb **${rcName(line[0])}** — minimum and maximum values tighten along the line.`,
            level2: `**Thermo Bounds** along thermometer ${rcName(line[0])} → ${rcName(line[line.length - 1])}: digits must strictly increase from bulb to tip.`,
            level3: `Propagating minimum values forward from bulb ${rcName(line[0])} and maximum values backward from tip ${rcName(line[line.length - 1])} eliminates ${elims.length} impossible candidate${elims.length > 1 ? 's' : ''} in ${formatCells(focus)}.`,
          },
        };
      }
    }
  }

  // 1C. German Whispers (No-5 + Neighbor Diff >= 5 + Polarity)
  if (constraints.whispers) {
    // First: eliminate 5s on any whisper line
    const fiveElims: SolverElimination[] = [];
    const fiveLines = new Set<number>();
    for (const line of constraints.whispers) {
      if (line.length < 2) continue;
      for (const c of line) {
        if (state.values[c] === 0 && (state.cands[c] & digitBit(5))) {
          if (!fiveElims.some((e) => e.cell === c)) {
            fiveElims.push({ cell: c, digit: 5 });
            line.forEach((x) => fiveLines.add(x));
          }
        }
      }
    }
    if (fiveElims.length > 0) {
      return {
        technique: 'Whisper No-5 Rule',
        category: 'variant',
        tier: 'easy',
        score: 20,
        placements: [],
        eliminations: fiveElims,
        focusCells: fiveElims.map((e) => e.cell),
        secondaryCells: [...fiveLines],
        hints: {
          level1: `Remember the golden rule of German Whispers: which single digit can NEVER sit on a green line?`,
          level2: `**Whisper No-5 Rule**: no digit in 1–9 differs from **5** by at least 5.`,
          level3: `Because adjacent digits on a German Whisper line must differ by ≥ 5, **5** has no valid neighbor and can be removed from every cell on a whisper line (${formatCells(fiveElims.map((e) => e.cell))}).`,
        },
      };
    }

    // Second: pairwise neighbor range pruning (|a - b| >= 5)
    for (const line of constraints.whispers) {
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i];
        const b = line[i + 1];
        const maskA = state.values[a] > 0 ? digitBit(state.values[a]) : state.cands[a];
        const maskB = state.values[b] > 0 ? digitBit(state.values[b]) : state.cands[b];
        const elims: SolverElimination[] = [];

        if (state.values[a] === 0) {
          for (const da of maskToDigits(maskA)) {
            let hasPartner = false;
            for (const db of maskToDigits(maskB)) {
              if (Math.abs(da - db) >= 5) {
                hasPartner = true;
                break;
              }
            }
            if (!hasPartner) elims.push({ cell: a, digit: da });
          }
        }
        if (state.values[b] === 0) {
          for (const db of maskToDigits(maskB)) {
            let hasPartner = false;
            for (const da of maskToDigits(maskA)) {
              if (Math.abs(da - db) >= 5) {
                hasPartner = true;
                break;
              }
            }
            if (!hasPartner) elims.push({ cell: b, digit: db });
          }
        }
        if (elims.length > 0) {
          return {
            technique: 'German Whisper Step',
            category: 'variant',
            tier: 'easy',
            score: 26,
            placements: [],
            eliminations: elims,
            focusCells: [a, b],
            secondaryCells: line.filter((c) => c !== a && c !== b),
            links: [{ fromCell: a, fromDigit: 0, toCell: b, toDigit: 0, type: 'strong' }],
            hints: {
              level1: `Look at adjacent whisper cells **${rcName(a)}** and **${rcName(b)}** — they must differ by at least 5.`,
              level2: `**German Whisper Step** between ${rcName(a)} and ${rcName(b)}: check which candidates lack a valid partner (|a − b| ≥ 5).`,
              level3: `Along the whisper link ${rcName(a)}–${rcName(b)}, low digits {1,2,3,4} must alternate with high digits {6,7,8,9} and differ by ≥ 5, eliminating ${elims.map((e) => `${e.digit} from ${rcName(e.cell)}`).join(', ')}.`,
            },
          };
        }
      }
    }
  }

  // 1D. Kropki Dots (White consecutive / Black 1:2 ratio)
  if (constraints.kropki) {
    for (const dot of constraints.kropki) {
      const { a, b, kind } = dot;
      const maskA = state.values[a] > 0 ? digitBit(state.values[a]) : state.cands[a];
      const maskB = state.values[b] > 0 ? digitBit(state.values[b]) : state.cands[b];
      const okPair = (x: number, y: number) =>
        kind === 'white' ? Math.abs(x - y) === 1 : x === 2 * y || y === 2 * x;

      const elims: SolverElimination[] = [];
      if (state.values[a] === 0) {
        for (const da of maskToDigits(maskA)) {
          if (!maskToDigits(maskB).some((db) => okPair(da, db))) {
            elims.push({ cell: a, digit: da });
          }
        }
      }
      if (state.values[b] === 0) {
        for (const db of maskToDigits(maskB)) {
          if (!maskToDigits(maskA).some((da) => okPair(da, db))) {
            elims.push({ cell: b, digit: db });
          }
        }
      }
      if (elims.length > 0) {
        const label = kind === 'white' ? 'White Kropki Dot' : 'Black Kropki Dot';
        const ruleText =
          kind === 'white'
            ? 'must be consecutive (differ by 1)'
            : 'must be in a 1:2 ratio (only {1,2,3,4,6,8} can pair)';
        return {
          technique: label,
          category: 'variant',
          tier: 'easy',
          score: 24,
          placements: [],
          eliminations: elims,
          focusCells: [a, b],
          links: [{ fromCell: a, fromDigit: 0, toCell: b, toDigit: 0, type: 'strong' }],
          hints: {
            level1: `Inspect the **${kind} dot** between ${rcName(a)} and ${rcName(b)}.`,
            level2: `**${label}** on ${rcName(a)}–${rcName(b)}: these two cells ${ruleText}.`,
            level3: `Because ${rcName(a)} and ${rcName(b)} ${ruleText}, candidates without a matching partner are eliminated: ${elims.map((e) => `${e.digit} from ${rcName(e.cell)}`).join(', ')}.`,
          },
        };
      }
    }
  }

  // 1E. Killer Rule of 45 (Single Innie / Single Outie on any Row, Col, or Box!)
  if (constraints.cages && constraints.cages.length > 0) {
    const cageByCell = new Int16Array(81).fill(-1);
    constraints.cages.forEach((cg, idx) => {
      for (const c of cg.cells) cageByCell[c] = idx;
    });

    for (const h of ctx.houses) {
      if (h.kind === 'diag') continue;
      const inHouse = new Set(h.cells);
      const containedCages = new Set<number>();
      const overlappingCages = new Set<number>();
      let uncoveredCells: number[] = [];

      for (const c of h.cells) {
        const cid = cageByCell[c];
        if (cid === -1) {
          uncoveredCells.push(c);
          continue;
        }
        const cage = constraints.cages[cid];
        if (cage.cells.every((x) => inHouse.has(x))) {
          containedCages.add(cid);
        } else {
          overlappingCages.add(cid);
        }
      }

      // Case 1: Single Innie (all cells in house covered by internal cages EXCEPT 1 empty cell)
      if (overlappingCages.size === 0 && uncoveredCells.length === 1) {
        // Not typical when full board is tiled, handled below with partial overlap too
      }
      // General Innie: contained cages + filled uncovered cells leave exactly 1 empty cell inside h
      const coveredSet = new Set<number>();
      let knownSum = 0;
      for (const cid of containedCages) {
        knownSum += constraints.cages[cid].sum;
        for (const c of constraints.cages[cid].cells) coveredSet.add(c);
      }
      const leftover = h.cells.filter((c) => !coveredSet.has(c));
      const leftoverEmpty = leftover.filter((c) => state.values[c] === 0);
      if (leftoverEmpty.length === 1) {
        const knownLeftoverSum = leftover
          .filter((c) => state.values[c] > 0)
          .reduce((acc, c) => acc + state.values[c], 0);
        const digit = 45 - knownSum - knownLeftoverSum;
        const target = leftoverEmpty[0];
        if (digit >= 1 && digit <= 9 && (state.cands[target] & digitBit(digit))) {
          return {
            technique: 'Killer Rule of 45 (Innie)',
            category: 'variant',
            tier: 'medium',
            score: 36,
            placements: [{ cell: target, digit }],
            eliminations: [],
            focusCells: [target],
            secondaryCells: h.cells.filter((c) => c !== target),
            hints: {
              level1: `Apply the **Rule of 45** (every house sums to 45) to ${h.label}!`,
              level2: `**Rule of 45 Innie** in ${h.label}: cages and known digits account for every cell except **${rcName(target)}**.`,
              level3: `${h.label} sums to 45. The fully enclosed cages and placed digits inside it sum to ${knownSum + knownLeftoverSum}, so the remaining innie **${rcName(target)} = 45 − ${knownSum + knownLeftoverSum} = ${digit}**.`,
            },
          };
        }
      }

      // Case 2: Single Outie (all cells in h are covered by contained + overlapping cages, and all cells sticking OUTSIDE h are known except 1 empty outie!)
      if (uncoveredCells.length === 0 && overlappingCages.size > 0) {
        const unionCages = [...containedCages, ...overlappingCages];
        let totalCageSum = 0;
        const outsideCells: number[] = [];
        for (const cid of unionCages) {
          totalCageSum += constraints.cages[cid].sum;
          for (const c of constraints.cages[cid].cells) {
            if (!inHouse.has(c)) outsideCells.push(c);
          }
        }
        const outsideEmpty = outsideCells.filter((c) => state.values[c] === 0);
        if (outsideEmpty.length === 1) {
          const outsideKnown = outsideCells
            .filter((c) => state.values[c] > 0)
            .reduce((acc, c) => acc + state.values[c], 0);
          const digit = totalCageSum - 45 - outsideKnown;
          const target = outsideEmpty[0];
          if (digit >= 1 && digit <= 9 && (state.cands[target] & digitBit(digit))) {
            return {
              technique: 'Killer Rule of 45 (Outie)',
              category: 'variant',
              tier: 'medium',
              score: 38,
              placements: [{ cell: target, digit }],
              eliminations: [],
              focusCells: [target],
              secondaryCells: h.cells,
              hints: {
                level1: `Look at all cages covering ${h.label} and see what pokes outside (Rule of 45)!`,
                level2: `**Rule of 45 Outie** from ${h.label}: the cages covering ${h.label} extend to a single unsolved cell **${rcName(target)}**.`,
                level3: `The cages covering ${h.label} total ${totalCageSum}. Subtracting 45 for ${h.label}${outsideKnown > 0 ? ` and ${outsideKnown} for known outside digits` : ''} forces the outie **${rcName(target)} = ${digit}**.`,
              },
            };
          }
        }
      }
    }

    // 1F. Killer Cage Combination Pruning & Locked Cage Candidates
    for (const cage of constraints.cages) {
      if (cage.cells.length > 6) continue;
      const analysis = analyzeKillerCage(cage, state.values, state.cands);
      if (analysis.emptyCells.length === 0 || analysis.validCombos.length === 0) continue;

      const elims: SolverElimination[] = [];
      for (let i = 0; i < analysis.emptyCells.length; i++) {
        const cell = analysis.emptyCells[i];
        const impossible = state.cands[cell] & ~analysis.possibleMaskPerCell[i];
        for (const d of maskToDigits(impossible)) {
          elims.push({ cell, digit: d });
        }
      }

      if (elims.length > 0) {
        const comboPreview = analysis.validCombos
          .slice(0, 4)
          .map((c) => `{${c.join(',')}}`)
          .join(', ');
        return {
          technique: 'Killer Cage Combinations',
          category: 'variant',
          tier: 'medium',
          score: 34,
          placements: [],
          eliminations: elims,
          focusCells: analysis.emptyCells,
          secondaryCells: cage.cells.filter((c) => state.values[c] > 0),
          hints: {
            level1: `Check the valid digit combinations for the **${cage.sum}-cage** at ${rcName(cage.cells[0])}.`,
            level2: `**Killer Combinations** in the ${cage.sum}-cage (${analysis.emptyCells.length} empty cells, remaining sum ${analysis.remainingSum}): only ${comboPreview}${analysis.validCombos.length > 4 ? '…' : ''} work.`,
            level3: `Given current candidates, the remaining ${analysis.emptyCells.length} cells of the ${cage.sum}-cage (sum ${analysis.remainingSum}) can only form ${comboPreview}${analysis.validCombos.length > 4 ? ` (+${analysis.validCombos.length - 4} more)` : ''}, eliminating ${elims.length} candidate${elims.length > 1 ? 's' : ''}.`,
          },
        };
      }

      // Locked digit required in every valid combination of the cage -> eliminate from common peers!
      if (analysis.requiredMask !== 0) {
        for (const d of maskToDigits(analysis.requiredMask)) {
          const bit = digitBit(d);
          const holders = analysis.emptyCells.filter((c) => (state.cands[c] & bit) !== 0);
          if (holders.length === 0) continue;
          const sharedPeers = commonPeers(holders, ctx.peerLookup);
          const lockedElims: SolverElimination[] = [];
          for (const p of sharedPeers) {
            if (state.values[p] === 0 && (state.cands[p] & bit)) {
              lockedElims.push({ cell: p, digit: d });
            }
          }
          if (lockedElims.length > 0) {
            return {
              technique: 'Killer Locked Digit',
              category: 'variant',
              tier: 'medium',
              score: 46,
              placements: [],
              eliminations: lockedElims,
              focusCells: holders,
              secondaryCells: lockedElims.map((e) => e.cell),
              hints: {
                level1: `Look at the **${cage.sum}-cage** at ${rcName(cage.cells[0])} — one digit MUST appear in every valid combination!`,
                level2: `**Killer Locked Digit ${d}**: every valid sum for the ${cage.sum}-cage requires **${d}**, locking it into ${formatCells(holders)}.`,
                level3: `Since **${d}** must appear in one of ${formatCells(holders)} inside the ${cage.sum}-cage, it can be eliminated from all common peers: ${formatCells(lockedElims.map((e) => e.cell))}.`,
              },
            };
          }
        }
      }
    }
  }

  return null;
}

// ============================================================================
// PHASE 2: LOCKED CANDIDATES (Pointing Pair/Triple & Box-Line Claiming)
// ============================================================================

function findLockedCandidates(state: SolverState, ctx: SolverContext): SolverStep | null {
  // Type 1: Pointing (Box -> Row/Col/Diag)
  const boxes = ctx.houses.filter((h) => h.kind === 'box');
  const lines = ctx.houses.filter((h) => h.kind !== 'box');

  for (const box of boxes) {
    for (let d = 1; d <= 9; d++) {
      const bit = digitBit(d);
      const cells = box.cells.filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
      if (cells.length < 2 || cells.length > 3) continue;

      for (const line of lines) {
        if (!cells.every((c) => line.cells.includes(c))) continue;
        const elims: SolverElimination[] = [];
        for (const c of line.cells) {
          if (!cells.includes(c) && state.values[c] === 0 && (state.cands[c] & bit)) {
            elims.push({ cell: c, digit: d });
          }
        }
        if (elims.length > 0) {
          const kindName = cells.length === 2 ? 'Pointing Pair' : 'Pointing Triple';
          return {
            technique: kindName,
            category: 'basic',
            tier: 'easy',
            score: 26,
            placements: [],
            eliminations: elims,
            focusCells: cells,
            secondaryCells: elims.map((e) => e.cell),
            hints: {
              level1: `Look at your Snyder marks for **${d}** in ${box.label} — they line up!`,
              level2: `**${kindName}** on **${d}** in ${box.label} pointing along ${line.label}.`,
              level3: `In ${box.label}, digit **${d}** is confined to ${formatCells(cells)}, which all lie in ${line.label}. Thus **${d}** can be eliminated from the rest of ${line.label} (${formatCells(elims.map((e) => e.cell))}).`,
            },
          };
        }
      }
    }
  }

  // Type 2: Box-Line Reduction / Claiming (Row/Col/Diag -> Box)
  for (const line of lines) {
    for (let d = 1; d <= 9; d++) {
      const bit = digitBit(d);
      const cells = line.cells.filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
      if (cells.length < 2 || cells.length > 3) continue;

      const b0 = boxOf(cells[0]);
      if (!cells.every((c) => boxOf(c) === b0)) continue;
      const box = boxes[b0];
      const elims: SolverElimination[] = [];
      for (const c of box.cells) {
        if (!cells.includes(c) && state.values[c] === 0 && (state.cands[c] & bit)) {
          elims.push({ cell: c, digit: d });
        }
      }
      if (elims.length > 0) {
        return {
          technique: 'Box-Line Reduction',
          category: 'basic',
          tier: 'easy',
          score: 30,
          placements: [],
          eliminations: elims,
          focusCells: cells,
          secondaryCells: elims.map((e) => e.cell),
          hints: {
            level1: `Check where digit **${d}** can go in ${line.label}.`,
            level2: `**Box-Line Reduction (Claiming)** on **${d}**: ${line.label} locks ${d} inside ${box.label}.`,
            level3: `In ${line.label}, every candidate for **${d}** sits inside ${box.label} (${formatCells(cells)}). Therefore ${d} must occupy one of those cells and can be removed from the rest of ${box.label} (${formatCells(elims.map((e) => e.cell))}).`,
          },
        };
      }
    }
  }

  // Also: Variant peer locked candidates (e.g., Anti-Knight / Anti-King!)
  // If all candidates for digit d in a house share an outside peer (e.g. knight peer of both!), eliminate d from that peer!
  if (ctx.variant === 'anti-knight' || ctx.variant === 'anti-king') {
    for (const h of ctx.houses) {
      for (let d = 1; d <= 9; d++) {
        const bit = digitBit(d);
        const cells = h.cells.filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
        if (cells.length < 2 || cells.length > 3) continue;
        const shared = commonPeers(cells, ctx.peerLookup);
        const elims: SolverElimination[] = [];
        for (const p of shared) {
          if (state.values[p] === 0 && (state.cands[p] & bit)) {
            elims.push({ cell: p, digit: d });
          }
        }
        if (elims.length > 0) {
          const vLabel = ctx.variant === 'anti-knight' ? 'Anti-Knight' : 'Anti-King';
          return {
            technique: `${vLabel} Locked Candidates`,
            category: 'variant',
            tier: 'medium',
            score: 40,
            placements: [],
            eliminations: elims,
            focusCells: cells,
            secondaryCells: elims.map((e) => e.cell),
            hints: {
              level1: `Look at where **${d}** can go in ${h.label}, then check which outside cells see ALL of them via ${vLabel}!`,
              level2: `**${vLabel} Locked Candidates** on **${d}** in ${h.label} (${formatCells(cells)}).`,
              level3: `Digit **${d}** must go in one of ${formatCells(cells)} in ${h.label}. Because ${formatCells(elims.map((e) => e.cell))} see all of those cells under ${vLabel} rules, **${d}** is eliminated there.`,
            },
          };
        }
      }
    }
  }

  return null;
}

// ============================================================================
// PHASE 3: SUBSETS (Naked & Hidden Pairs, Triples, Quads)
// ============================================================================

function combinations<T>(arr: T[], k: number): T[][] {
  const res: T[][] = [];
  const cur: T[] = [];
  function go(start: number) {
    if (cur.length === k) {
      res.push([...cur]);
      return;
    }
    for (let i = start; i <= arr.length - (k - cur.length); i++) {
      cur.push(arr[i]);
      go(i + 1);
      cur.pop();
    }
  }
  go(0);
  return res;
}

function findNakedSubset(
  state: SolverState,
  ctx: SolverContext,
  size: 2 | 3 | 4
): SolverStep | null {
  const names = { 2: 'Naked Pair', 3: 'Naked Triple', 4: 'Naked Quad' } as const;
  const scores = { 2: 42, 3: 56, 4: 72 } as const;
  const tiers: Record<2 | 3 | 4, DifficultyTier> = { 2: 'medium', 3: 'medium', 4: 'hard' };

  for (const h of ctx.houses) {
    const eligible = h.cells.filter((c) => {
      if (state.values[c] !== 0) return false;
      const pc = popcount(state.cands[c]);
      return pc >= 2 && pc <= size;
    });
    if (eligible.length < size) continue;

    for (const group of combinations(eligible, size)) {
      let union = 0;
      for (const c of group) union |= state.cands[c];
      if (popcount(union) !== size) continue;

      const elims: SolverElimination[] = [];
      for (const c of h.cells) {
        if (group.includes(c) || state.values[c] !== 0) continue;
        const overlap = state.cands[c] & union;
        if (overlap) {
          for (const d of maskToDigits(overlap)) {
            elims.push({ cell: c, digit: d });
          }
        }
      }
      if (elims.length > 0) {
        const digits = maskToDigits(union);
        return {
          technique: names[size],
          category: 'subset',
          tier: tiers[size],
          score: scores[size],
          placements: [],
          eliminations: elims,
          focusCells: group,
          secondaryCells: [...new Set(elims.map((e) => e.cell))],
          hints: {
            level1: `Look closely at the candidates inside ${h.label} — ${size} cells share a closed set of digits.`,
            level2: `**${names[size]}** of {${formatDigits(digits)}} in ${h.label} at ${formatCells(group)}.`,
            level3: `The ${size} cells ${formatCells(group)} in ${h.label} can only contain {${formatDigits(digits)}}. Those digits are locked there and can be eliminated from all other cells in ${h.label}.`,
          },
        };
      }
    }
  }
  return null;
}

function findHiddenSubset(
  state: SolverState,
  ctx: SolverContext,
  size: 2 | 3 | 4
): SolverStep | null {
  const names = { 2: 'Hidden Pair', 3: 'Hidden Triple', 4: 'Hidden Quad' } as const;
  const scores = { 2: 48, 3: 64, 4: 76 } as const;
  const tiers: Record<2 | 3 | 4, DifficultyTier> = { 2: 'medium', 3: 'medium', 4: 'hard' };

  for (const h of ctx.houses) {
    const digitCells: { digit: number; cells: number[] }[] = [];
    for (let d = 1; d <= 9; d++) {
      const bit = digitBit(d);
      const cells = h.cells.filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
      if (cells.length >= 2 && cells.length <= size) {
        digitCells.push({ digit: d, cells });
      }
    }
    if (digitCells.length < size) continue;

    for (const group of combinations(digitCells, size)) {
      const cellSet = new Set<number>();
      let digitMask = 0;
      for (const item of group) {
        digitMask |= digitBit(item.digit);
        for (const c of item.cells) cellSet.add(c);
      }
      if (cellSet.size !== size) continue;

      const cells = [...cellSet];
      const elims: SolverElimination[] = [];
      for (const c of cells) {
        const extra = state.cands[c] & ~digitMask;
        if (extra) {
          for (const d of maskToDigits(extra)) {
            elims.push({ cell: c, digit: d });
          }
        }
      }
      if (elims.length > 0) {
        const digits = group.map((g) => g.digit);
        return {
          technique: names[size],
          category: 'subset',
          tier: tiers[size],
          score: scores[size],
          placements: [],
          eliminations: elims,
          focusCells: cells,
          hints: {
            level1: `Look at where digits {${formatDigits(digits)}} can go in ${h.label}.`,
            level2: `**${names[size]}** of {${formatDigits(digits)}} in ${h.label} at ${formatCells(cells)}.`,
            level3: `In ${h.label}, digits {${formatDigits(digits)}} can only appear in ${formatCells(cells)}. Therefore every other candidate in those ${size} cells can be removed.`,
          },
        };
      }
    }
  }
  return null;
}

// ============================================================================
// PHASE 4: BASIC FISH (X-Wing, Swordfish, Jellyfish) + FINNED FISH
// ============================================================================

function findBasicFish(
  state: SolverState,
  size: 2 | 3 | 4
): SolverStep | null {
  const names = { 2: 'X-Wing', 3: 'Swordfish', 4: 'Jellyfish' } as const;
  const scores = { 2: 80, 3: 112, 4: 175 } as const;
  const tiers: Record<2 | 3 | 4, DifficultyTier> = { 2: 'hard', 3: 'expert', 4: 'crazy' };

  for (let d = 1; d <= 9; d++) {
    const bit = digitBit(d);

    for (const orientation of ['row', 'col'] as const) {
      const baseLines: { idx: number; covers: number[]; cells: number[] }[] = [];
      for (let i = 0; i < 9; i++) {
        const lineCells = orientation === 'row' ? ROWS[i] : COLS[i];
        const cells = lineCells.filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
        if (cells.length >= 2 && cells.length <= size) {
          const covers = cells.map((c) => (orientation === 'row' ? colOf(c) : rowOf(c)));
          baseLines.push({ idx: i, covers, cells });
        }
      }
      if (baseLines.length < size) continue;

      for (const group of combinations(baseLines, size)) {
        const coverSet = new Set<number>();
        for (const bl of group) bl.covers.forEach((cv) => coverSet.add(cv));
        if (coverSet.size !== size) continue;

        const baseIdxSet = new Set(group.map((g) => g.idx));
        const focusCells = group.flatMap((g) => g.cells);
        const elims: SolverElimination[] = [];

        for (const cv of coverSet) {
          const coverCells = orientation === 'row' ? COLS[cv] : ROWS[cv];
          for (const c of coverCells) {
            const baseOfC = orientation === 'row' ? rowOf(c) : colOf(c);
            if (!baseIdxSet.has(baseOfC) && state.values[c] === 0 && (state.cands[c] & bit)) {
              elims.push({ cell: c, digit: d });
            }
          }
        }

        if (elims.length > 0) {
          const baseName = orientation === 'row' ? 'Rows' : 'Columns';
          const coverName = orientation === 'row' ? 'Columns' : 'Rows';
          const baseNums = group.map((g) => g.idx + 1).join(', ');
          const coverNums = [...coverSet].sort((a, b) => a - b).map((x) => x + 1).join(', ');
          return {
            technique: names[size],
            category: 'fish',
            tier: tiers[size],
            score: scores[size],
            placements: [],
            eliminations: elims,
            focusCells,
            secondaryCells: elims.map((e) => e.cell),
            hints: {
              level1: `Highlight all **${d}**s across the grid — look for a fish pattern in ${baseName} ${baseNums}.`,
              level2: `**${names[size]}** on **${d}** in ${baseName} ${baseNums} aligned to ${coverName} ${coverNums}.`,
              level3: `In ${baseName} ${baseNums}, digit **${d}** can only sit in ${coverName} ${coverNums}. Because ${size} ${baseName.toLowerCase()} must place ${size} copies of ${d} across those ${size} ${coverName.toLowerCase()}, **${d}** is eliminated from all other cells in ${coverName} ${coverNums} (${formatCells(elims.map((e) => e.cell))}).`,
            },
          };
        }
      }
    }
  }
  return null;
}

function findFinnedFish(state: SolverState, size: 2 | 3): SolverStep | null {
  const baseName = size === 2 ? 'Finned X-Wing' : 'Finned Swordfish';
  const score = size === 2 ? 165 : 185;

  for (let d = 1; d <= 9; d++) {
    const bit = digitBit(d);
    for (const orientation of ['row', 'col'] as const) {
      const lines: { idx: number; covers: number[]; cells: number[] }[] = [];
      for (let i = 0; i < 9; i++) {
        const lineCells = orientation === 'row' ? ROWS[i] : COLS[i];
        const cells = lineCells.filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
        if (cells.length >= 2 && cells.length <= size + 2) {
          lines.push({
            idx: i,
            covers: cells.map((c) => (orientation === 'row' ? colOf(c) : rowOf(c))),
            cells,
          });
        }
      }
      if (lines.length < size) continue;

      for (const group of combinations(lines, size)) {
        // Exactly one line can be the finned line; others must have covers within a union of size `size`
        for (let finPos = 0; finPos < size; finPos++) {
          const cleanLines = group.filter((_, idx) => idx !== finPos);
          const finLine = group[finPos];

          const coverSet = new Set<number>();
          for (const cl of cleanLines) cl.covers.forEach((cv) => coverSet.add(cv));
          if (coverSet.size > size) continue;

          // If coverSet has < size, try picking the missing cover from finLine (handles Sashimi!)
          const finLineCovers = finLine.covers;
          const candidateCoverSets: Set<number>[] = [];
          if (coverSet.size === size) {
            candidateCoverSets.push(coverSet);
          } else if (coverSet.size === size - 1) {
            for (const cv of finLineCovers) {
              if (!coverSet.has(cv)) {
                candidateCoverSets.push(new Set([...coverSet, cv]));
              }
            }
          }

          for (const cSet of candidateCoverSets) {
            const fins = finLine.cells.filter((c) => {
              const cv = orientation === 'row' ? colOf(c) : rowOf(c);
              return !cSet.has(cv);
            });
            if (fins.length < 1 || fins.length > 2) continue;
            const finBox = boxOf(fins[0]);
            if (!fins.every((f) => boxOf(f) === finBox)) continue;

            const baseIdxSet = new Set(group.map((g) => g.idx));
            const elims: SolverElimination[] = [];
            for (const c of BOXES[finBox]) {
              const cv = orientation === 'row' ? colOf(c) : rowOf(c);
              const bv = orientation === 'row' ? rowOf(c) : colOf(c);
              if (
                cSet.has(cv) &&
                !baseIdxSet.has(bv) &&
                state.values[c] === 0 &&
                (state.cands[c] & bit)
              ) {
                elims.push({ cell: c, digit: d });
              }
            }
            if (elims.length > 0) {
              const bodyCells = group.flatMap((g) => g.cells).filter((c) => !fins.includes(c));
              return {
                technique: baseName,
                category: 'fish',
                tier: 'crazy',
                score,
                placements: [],
                eliminations: elims,
                focusCells: bodyCells,
                secondaryCells: fins,
                hints: {
                  level1: `Look for an almost-complete fish on **${d}** with a fin inside Box ${finBox + 1}.`,
                  level2: `**${baseName}** on **${d}**: body at ${formatCells(bodyCells)} with fin${fins.length > 1 ? 's' : ''} at ${formatCells(fins)}.`,
                  level3: `Either the fin (${formatCells(fins)}) holds **${d}**, or the fish body (${formatCells(bodyCells)}) forms a clean ${size === 2 ? 'X-Wing' : 'Swordfish'}. In both cases, **${d}** is eliminated from ${formatCells(elims.map((e) => e.cell))} inside Box ${finBox + 1}.`,
                },
              };
            }
          }
        }
      }
    }
  }
  return null;
}

// ============================================================================
// PHASE 4B: SKYSCRAPER, 2-STRING KITE, EMPTY RECTANGLE
// ============================================================================

function findSkyscraper(state: SolverState, ctx: SolverContext): SolverStep | null {
  for (let d = 1; d <= 9; d++) {
    const bit = digitBit(d);
    for (const orientation of ['row', 'col'] as const) {
      const pairs: { lineIdx: number; c1: number; c2: number; pos1: number; pos2: number }[] = [];
      for (let i = 0; i < 9; i++) {
        const lineCells = orientation === 'row' ? ROWS[i] : COLS[i];
        const cells = lineCells.filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
        if (cells.length === 2) {
          pairs.push({
            lineIdx: i,
            c1: cells[0],
            c2: cells[1],
            pos1: orientation === 'row' ? colOf(cells[0]) : rowOf(cells[0]),
            pos2: orientation === 'row' ? colOf(cells[1]) : rowOf(cells[1]),
          });
        }
      }

      for (let i = 0; i < pairs.length; i++) {
        for (let j = i + 1; j < pairs.length; j++) {
          const a = pairs[i];
          const b = pairs[j];
          // Must share exactly one aligned base position and differ on the roof position
          const configs: [number, number, number, number][] = [];
          if (a.pos1 === b.pos1 && a.pos2 !== b.pos2) configs.push([a.c1, a.c2, b.c1, b.c2]);
          if (a.pos1 === b.pos2 && a.pos2 !== b.pos1) configs.push([a.c1, a.c2, b.c2, b.c1]);
          if (a.pos2 === b.pos1 && a.pos1 !== b.pos2) configs.push([a.c2, a.c1, b.c1, b.c2]);
          if (a.pos2 === b.pos2 && a.pos1 !== b.pos1) configs.push([a.c2, a.c1, b.c2, b.c1]);

          for (const [baseA, roofA, baseB, roofB] of configs) {
            const shared = commonPeers([roofA, roofB], ctx.peerLookup);
            const elims: SolverElimination[] = [];
            for (const p of shared) {
              if (state.values[p] === 0 && (state.cands[p] & bit)) {
                elims.push({ cell: p, digit: d });
              }
            }
            if (elims.length > 0) {
              const lineWord = orientation === 'row' ? 'Rows' : 'Columns';
              return {
                technique: 'Skyscraper',
                category: 'fish',
                tier: 'hard',
                score: 86,
                placements: [],
                eliminations: elims,
                focusCells: [roofA, roofB],
                secondaryCells: [baseA, baseB],
                links: [
                  { fromCell: roofA, fromDigit: d, toCell: baseA, toDigit: d, type: 'strong' },
                  { fromCell: baseA, fromDigit: d, toCell: baseB, toDigit: d, type: 'weak' },
                  { fromCell: baseB, fromDigit: d, toCell: roofB, toDigit: d, type: 'strong' },
                ],
                hints: {
                  level1: `Highlight **${d}**s in ${lineWord} ${a.lineIdx + 1} and ${b.lineIdx + 1} — two conjugate pairs share a base!`,
                  level2: `**Skyscraper** on **${d}**: strong links in ${lineWord} ${a.lineIdx + 1} and ${b.lineIdx + 1} with roofs at ${rcName(roofA)} and ${rcName(roofB)}.`,
                  level3: `Because base cells ${rcName(baseA)} and ${rcName(baseB)} see each other, at least one of the roofs **${rcName(roofA)}** or **${rcName(roofB)}** must be **${d}**. Thus ${d} is eliminated from their common peers: ${formatCells(elims.map((e) => e.cell))}.`,
                },
              };
            }
          }
        }
      }
    }
  }
  return null;
}

function findTwoStringKite(state: SolverState, ctx: SolverContext): SolverStep | null {
  for (let d = 1; d <= 9; d++) {
    const bit = digitBit(d);
    const rowPairs: [number, number][] = [];
    const colPairs: [number, number][] = [];

    for (let i = 0; i < 9; i++) {
      const rc = ROWS[i].filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
      if (rc.length === 2) rowPairs.push([rc[0], rc[1]]);
      const cc = COLS[i].filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
      if (cc.length === 2) colPairs.push([cc[0], cc[1]]);
    }

    for (const [r1, r2] of rowPairs) {
      for (const [c1, c2] of colPairs) {
        const combos: [number, number, number, number][] = [
          [r1, r2, c1, c2],
          [r1, r2, c2, c1],
          [r2, r1, c1, c2],
          [r2, r1, c2, c1],
        ];
        for (const [endR, inR, inC, endC] of combos) {
          if (inR === inC || endR === endC || inR === endC || inC === endR) continue;
          if (boxOf(inR) !== boxOf(inC)) continue;
          if (boxOf(endR) === boxOf(inR) || boxOf(endC) === boxOf(inC)) continue;

          const shared = commonPeers([endR, endC], ctx.peerLookup);
          const elims: SolverElimination[] = [];
          for (const p of shared) {
            if (state.values[p] === 0 && (state.cands[p] & bit)) {
              elims.push({ cell: p, digit: d });
            }
          }
          if (elims.length > 0) {
            return {
              technique: '2-String Kite',
              category: 'fish',
              tier: 'hard',
              score: 90,
              placements: [],
              eliminations: elims,
              focusCells: [endR, endC],
              secondaryCells: [inR, inC],
              links: [
                { fromCell: endR, fromDigit: d, toCell: inR, toDigit: d, type: 'strong' },
                { fromCell: inR, fromDigit: d, toCell: inC, toDigit: d, type: 'weak' },
                { fromCell: inC, fromDigit: d, toCell: endC, toDigit: d, type: 'strong' },
              ],
              hints: {
                level1: `Look at digit **${d}** in Box ${boxOf(inR) + 1} — a row string and a column string meet inside it!`,
                level2: `**2-String Kite** on **${d}**: Row ${rowOf(endR) + 1} (${rcName(endR)}–${rcName(inR)}) linked via Box ${boxOf(inR) + 1} to Column ${colOf(endC) + 1} (${rcName(inC)}–${rcName(endC)}).`,
                level3: `Since ${rcName(inR)} and ${rcName(inC)} share Box ${boxOf(inR) + 1}, they can’t both be **${d}**. Thus at least one kite tail (**${rcName(endR)}** or **${rcName(endC)}**) must be **${d}**, eliminating ${d} from ${formatCells(elims.map((e) => e.cell))}.`,
              },
            };
          }
        }
      }
    }
  }
  return null;
}

function findEmptyRectangle(state: SolverState, ctx: SolverContext): SolverStep | null {
  for (let d = 1; d <= 9; d++) {
    const bit = digitBit(d);

    for (let b = 0; b < 9; b++) {
      const bCells = BOXES[b].filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
      if (bCells.length < 2) continue;

      const br = ((b / 3) | 0) * 3;
      const bc = (b % 3) * 3;

      for (let erRow = br; erRow < br + 3; erRow++) {
        for (let erCol = bc; erCol < bc + 3; erCol++) {
          // Every candidate in box b must lie in erRow OR erCol
          if (!bCells.every((c) => rowOf(c) === erRow || colOf(c) === erCol)) continue;
          // Must have at least one cell outside intersection on erRow and one on erCol
          const hasRowOnly = bCells.some((c) => rowOf(c) === erRow && colOf(c) !== erCol);
          const hasColOnly = bCells.some((c) => colOf(c) === erCol && rowOf(c) !== erRow);
          if (!hasRowOnly || !hasColOnly) continue;

          // Look for a conjugate pair in a column (outside box b) with one end in erRow
          for (let c = 0; c < 9; c++) {
            if (((c / 3) | 0) === b % 3) continue;
            const colCands = COLS[c].filter((x) => state.values[x] === 0 && (state.cands[x] & bit));
            if (colCands.length !== 2) continue;
            const [p1, p2] = colCands;
            let inLine = -1;
            let otherEnd = -1;
            if (rowOf(p1) === erRow) {
              inLine = p1;
              otherEnd = p2;
            } else if (rowOf(p2) === erRow) {
              inLine = p2;
              otherEnd = p1;
            } else continue;

            const target = rowOf(otherEnd) * 9 + erCol;
            if (
              target !== otherEnd &&
              boxOf(target) !== b &&
              state.values[target] === 0 &&
              (state.cands[target] & bit) &&
              sees(target, otherEnd, ctx.peerLookup)
            ) {
              return {
                technique: 'Empty Rectangle',
                category: 'fish',
                tier: 'hard',
                score: 96,
                placements: [],
                eliminations: [{ cell: target, digit: d }],
                focusCells: [inLine, otherEnd],
                secondaryCells: bCells,
                links: [
                  { fromCell: otherEnd, fromDigit: d, toCell: inLine, toDigit: d, type: 'strong' },
                ],
                hints: {
                  level1: `Notice how digit **${d}** forms an L-shape inside Box ${b + 1} — pair it with a conjugate column!`,
                  level2: `**Empty Rectangle** on **${d}** in Box ${b + 1} (Row ${erRow + 1} / Col ${erCol + 1}) paired with Column ${c + 1} (${rcName(inLine)}–${rcName(otherEnd)}).`,
                  level3: `If **${rcName(otherEnd)}** is not ${d}, then **${rcName(inLine)}** is ${d}, clearing Row ${erRow + 1} in Box ${b + 1} and forcing ${d} into Column ${erCol + 1} of Box ${b + 1}. Either way, **${rcName(target)}** sees a ${d}, eliminating **${d}** from ${rcName(target)}.`,
                },
              };
            }
          }

          // Symmetric: conjugate pair in a row (outside box b) with one end in erCol
          for (let r = 0; r < 9; r++) {
            if (((r / 3) | 0) === ((b / 3) | 0)) continue;
            const rowCands = ROWS[r].filter((x) => state.values[x] === 0 && (state.cands[x] & bit));
            if (rowCands.length !== 2) continue;
            const [p1, p2] = rowCands;
            let inLine = -1;
            let otherEnd = -1;
            if (colOf(p1) === erCol) {
              inLine = p1;
              otherEnd = p2;
            } else if (colOf(p2) === erCol) {
              inLine = p2;
              otherEnd = p1;
            } else continue;

            const target = erRow * 9 + colOf(otherEnd);
            if (
              target !== otherEnd &&
              boxOf(target) !== b &&
              state.values[target] === 0 &&
              (state.cands[target] & bit) &&
              sees(target, otherEnd, ctx.peerLookup)
            ) {
              return {
                technique: 'Empty Rectangle',
                category: 'fish',
                tier: 'hard',
                score: 96,
                placements: [],
                eliminations: [{ cell: target, digit: d }],
                focusCells: [inLine, otherEnd],
                secondaryCells: bCells,
                links: [
                  { fromCell: otherEnd, fromDigit: d, toCell: inLine, toDigit: d, type: 'strong' },
                ],
                hints: {
                  level1: `Notice how digit **${d}** forms an L-shape inside Box ${b + 1} — pair it with a conjugate row!`,
                  level2: `**Empty Rectangle** on **${d}** in Box ${b + 1} (Row ${erRow + 1} / Col ${erCol + 1}) paired with Row ${r + 1} (${rcName(inLine)}–${rcName(otherEnd)}).`,
                  level3: `If **${rcName(otherEnd)}** is not ${d}, then **${rcName(inLine)}** is ${d}, clearing Column ${erCol + 1} in Box ${b + 1} and forcing ${d} into Row ${erRow + 1} of Box ${b + 1}. Either way, **${rcName(target)}** cannot be **${d}**.`,
                },
              };
            }
          }
        }
      }
    }
  }
  return null;
}

// ============================================================================
// PHASE 5: WINGS, UNIQUENESS & REMOTE PAIRS (Expert)
// ============================================================================

function findXYWing(state: SolverState, ctx: SolverContext): SolverStep | null {
  const bivalues: number[] = [];
  for (let i = 0; i < 81; i++) {
    if (state.values[i] === 0 && popcount(state.cands[i]) === 2) bivalues.push(i);
  }

  for (const pivot of bivalues) {
    const [a, b] = maskToDigits(state.cands[pivot]);
    const peerBivals = bivalues.filter((c) => sees(pivot, c, ctx.peerLookup));

    for (let i = 0; i < peerBivals.length; i++) {
      const p1 = peerBivals[i];
      const m1 = state.cands[p1];
      if ((m1 & digitBit(a)) === 0 || (m1 & digitBit(b)) !== 0) continue;
      const z = firstDigit(m1 & ~digitBit(a));

      for (let j = 0; j < peerBivals.length; j++) {
        if (i === j) continue;
        const p2 = peerBivals[j];
        const m2 = state.cands[p2];
        if (m2 !== (digitBit(b) | digitBit(z))) continue;

        const zBit = digitBit(z);
        const shared = commonPeers([p1, p2], ctx.peerLookup);
        const elims: SolverElimination[] = [];
        for (const t of shared) {
          if (t !== pivot && state.values[t] === 0 && (state.cands[t] & zBit)) {
            elims.push({ cell: t, digit: z });
          }
        }
        if (elims.length > 0) {
          return {
            technique: 'XY-Wing',
            category: 'wing',
            tier: 'expert',
            score: 118,
            placements: [],
            eliminations: elims,
            focusCells: [pivot],
            secondaryCells: [p1, p2],
            links: [
              { fromCell: pivot, fromDigit: a, toCell: p1, toDigit: a, type: 'weak' },
              { fromCell: pivot, fromDigit: b, toCell: p2, toDigit: b, type: 'weak' },
            ],
            hints: {
              level1: `Look at bivalue cell **${rcName(pivot)}** (${a}/${b}) — it sees two other bivalue cells that form a bent triple!`,
              level2: `**XY-Wing (Y-Wing)** with pivot **${rcName(pivot)}** (${a}/${b}) and pincers **${rcName(p1)}** (${a}/${z}) & **${rcName(p2)}** (${b}/${z}).`,
              level3: `If ${rcName(pivot)} is ${a}, then ${rcName(p1)} is **${z}**. If ${rcName(pivot)} is ${b}, then ${rcName(p2)} is **${z}**. Either way, every cell seeing both pincers cannot be **${z}**: eliminate ${z} from ${formatCells(elims.map((e) => e.cell))}.`,
            },
          };
        }
      }
    }
  }
  return null;
}

function findXYZWing(state: SolverState, ctx: SolverContext): SolverStep | null {
  const trivalues: number[] = [];
  const bivalues: number[] = [];
  for (let i = 0; i < 81; i++) {
    if (state.values[i] !== 0) continue;
    const pc = popcount(state.cands[i]);
    if (pc === 3) trivalues.push(i);
    else if (pc === 2) bivalues.push(i);
  }

  for (const pivot of trivalues) {
    const pMask = state.cands[pivot];
    const peerBivals = bivalues.filter(
      (c) => sees(pivot, c, ctx.peerLookup) && (state.cands[c] & ~pMask) === 0
    );
    if (peerBivals.length < 2) continue;

    for (let i = 0; i < peerBivals.length; i++) {
      for (let j = i + 1; j < peerBivals.length; j++) {
        const p1 = peerBivals[i];
        const p2 = peerBivals[j];
        if (state.cands[p1] === state.cands[p2]) continue;
        const zMask = state.cands[p1] & state.cands[p2];
        if (popcount(zMask) !== 1) continue;
        const z = firstDigit(zMask);

        const shared = commonPeers([pivot, p1, p2], ctx.peerLookup);
        const elims: SolverElimination[] = [];
        for (const t of shared) {
          if (state.values[t] === 0 && (state.cands[t] & zMask)) {
            elims.push({ cell: t, digit: z });
          }
        }
        if (elims.length > 0) {
          const pd = maskToDigits(pMask);
          return {
            technique: 'XYZ-Wing',
            category: 'wing',
            tier: 'expert',
            score: 126,
            placements: [],
            eliminations: elims,
            focusCells: [pivot],
            secondaryCells: [p1, p2],
            links: [
              { fromCell: pivot, fromDigit: z, toCell: p1, toDigit: z, type: 'weak' },
              { fromCell: pivot, fromDigit: z, toCell: p2, toDigit: z, type: 'weak' },
            ],
            hints: {
              level1: `Look at trivalue cell **${rcName(pivot)}** (${formatDigits(pd)}) and its two bivalue peers!`,
              level2: `**XYZ-Wing** with pivot **${rcName(pivot)}** (${formatDigits(pd)}) and pincers **${rcName(p1)}** & **${rcName(p2)}**, all sharing **${z}**.`,
              level3: `Whichever of {${formatDigits(pd)}} goes in ${rcName(pivot)}, at least one of ${rcName(pivot)}, ${rcName(p1)}, or ${rcName(p2)} must be **${z}**. Eliminate **${z}** from cells seeing all three: ${formatCells(elims.map((e) => e.cell))}.`,
            },
          };
        }
      }
    }
  }
  return null;
}

function findWWing(state: SolverState, ctx: SolverContext): SolverStep | null {
  const bivalues: number[] = [];
  for (let i = 0; i < 81; i++) {
    if (state.values[i] === 0 && popcount(state.cands[i]) === 2) bivalues.push(i);
  }

  for (let i = 0; i < bivalues.length; i++) {
    for (let j = i + 1; j < bivalues.length; j++) {
      const c1 = bivalues[i];
      const c2 = bivalues[j];
      if (state.cands[c1] !== state.cands[c2]) continue;
      if (sees(c1, c2, ctx.peerLookup)) continue;

      const [a, b] = maskToDigits(state.cands[c1]);
      for (const [linkDigit, elimDigit] of [
        [a, b],
        [b, a],
      ]) {
        const linkBit = digitBit(linkDigit);
        const elimBit = digitBit(elimDigit);

        // Find a strong link (conjugate pair) on linkDigit in any house whose two ends see c1 and c2 respectively
        for (const h of ctx.houses) {
          const holders = h.cells.filter((x) => state.values[x] === 0 && (state.cands[x] & linkBit));
          if (holders.length !== 2) continue;
          const [h1, h2] = holders;
          if (h1 === c1 || h1 === c2 || h2 === c1 || h2 === c2) continue;

          const aligned =
            (sees(c1, h1, ctx.peerLookup) && sees(c2, h2, ctx.peerLookup)) ||
            (sees(c1, h2, ctx.peerLookup) && sees(c2, h1, ctx.peerLookup));
          if (!aligned) continue;

          const shared = commonPeers([c1, c2], ctx.peerLookup);
          const elims: SolverElimination[] = [];
          for (const t of shared) {
            if (state.values[t] === 0 && (state.cands[t] & elimBit)) {
              elims.push({ cell: t, digit: elimDigit });
            }
          }
          if (elims.length > 0) {
            const firstH = sees(c1, h1, ctx.peerLookup) ? h1 : h2;
            const secondH = firstH === h1 ? h2 : h1;
            return {
              technique: 'W-Wing',
              category: 'wing',
              tier: 'expert',
              score: 130,
              placements: [],
              eliminations: elims,
              focusCells: [c1, c2],
              secondaryCells: [firstH, secondH],
              links: [
                { fromCell: c1, fromDigit: linkDigit, toCell: firstH, toDigit: linkDigit, type: 'weak' },
                { fromCell: firstH, fromDigit: linkDigit, toCell: secondH, toDigit: linkDigit, type: 'strong' },
                { fromCell: secondH, fromDigit: linkDigit, toCell: c2, toDigit: linkDigit, type: 'weak' },
              ],
              hints: {
                level1: `Spot two identical **${a}/${b}** bivalue cells (${rcName(c1)} and ${rcName(c2)}) linked by a strong link on **${linkDigit}**!`,
                level2: `**W-Wing** on **${a}/${b}** at ${rcName(c1)} & ${rcName(c2)}, connected through strong link on **${linkDigit}** in ${h.label} (${rcName(firstH)}–${rcName(secondH)}).`,
                level3: `Both ${rcName(c1)} and ${rcName(c2)} cannot be **${linkDigit}** simultaneously, or ${h.label} would lose every candidate for ${linkDigit}. So at least one must be **${elimDigit}**, eliminating ${elimDigit} from ${formatCells(elims.map((e) => e.cell))}.`,
              },
            };
          }
        }
      }
    }
  }
  return null;
}

function findUniqueRectangle(state: SolverState, ctx: SolverContext): SolverStep | null {
  // Uniqueness assumptions strictly apply to Classic 9x9
  if (ctx.variant !== 'classic') return null;

  for (let r1 = 0; r1 < 9; r1++) {
    for (let r2 = r1 + 1; r2 < 9; r2++) {
      for (let c1 = 0; c1 < 9; c1++) {
        for (let c2 = c1 + 1; c2 < 9; c2++) {
          const cells = [r1 * 9 + c1, r1 * 9 + c2, r2 * 9 + c1, r2 * 9 + c2];
          if (cells.some((c) => state.values[c] !== 0)) continue;
          const boxes = new Set(cells.map(boxOf));
          if (boxes.size !== 2) continue;

          // Find a bivalue cell among the 4 corners
          const bivals = cells.filter((c) => popcount(state.cands[c]) === 2);
          if (bivals.length < 2) continue;

          const pairMask = state.cands[bivals[0]];
          if (!cells.every((c) => (state.cands[c] & pairMask) === pairMask)) continue;

          const exactFloor = cells.filter((c) => state.cands[c] === pairMask);
          const roof = cells.filter((c) => state.cands[c] !== pairMask);
          const [a, b] = maskToDigits(pairMask);

          // Type 1: 3 floor cells, 1 roof cell
          if (exactFloor.length === 3 && roof.length === 1) {
            const target = roof[0];
            return {
              technique: 'Unique Rectangle (Type 1)',
              category: 'uniqueness',
              tier: 'expert',
              score: 136,
              placements: [],
              eliminations: [
                { cell: target, digit: a },
                { cell: target, digit: b },
              ],
              focusCells: [target],
              secondaryCells: exactFloor,
              hints: {
                level1: `Watch out for a **deadly rectangle** on {${a}/${b}} in Rows ${r1 + 1}/${r2 + 1}, Columns ${c1 + 1}/${c2 + 1}!`,
                level2: `**Unique Rectangle Type 1** on {${a}/${b}}: ${formatCells(exactFloor)} are pure ${a}/${b}, so **${rcName(target)}** must break the deadly pattern.`,
                level3: `If **${rcName(target)}** were ${a} or ${b}, the four cells ${formatCells(cells)} would form an interchangeable deadly pattern giving two solutions. Thus **${a}** and **${b}** are eliminated from ${rcName(target)}.`,
              },
            };
          }

          // Type 2: 2 floor cells, 2 roof cells with the SAME single extra candidate X
          if (exactFloor.length === 2 && roof.length === 2) {
            const extra1 = state.cands[roof[0]] & ~pairMask;
            const extra2 = state.cands[roof[1]] & ~pairMask;
            if (extra1 === extra2 && popcount(extra1) === 1) {
              const x = firstDigit(extra1);
              const shared = commonPeers(roof, ctx.peerLookup);
              const elims: SolverElimination[] = [];
              for (const t of shared) {
                if (state.values[t] === 0 && (state.cands[t] & extra1)) {
                  elims.push({ cell: t, digit: x });
                }
              }
              if (elims.length > 0) {
                return {
                  technique: 'Unique Rectangle (Type 2)',
                  category: 'uniqueness',
                  tier: 'expert',
                  score: 140,
                  placements: [],
                  eliminations: elims,
                  focusCells: roof,
                  secondaryCells: exactFloor,
                  hints: {
                    level1: `Look for a Unique Rectangle on {${a}/${b}} in Rows ${r1 + 1}/${r2 + 1} with an extra **${x}** on its two roof cells.`,
                    level2: `**Unique Rectangle Type 2** on {${a}/${b}}: at least one of ${formatCells(roof)} must be **${x}**.`,
                    level3: `To avoid the deadly {${a}/${b}} rectangle across ${formatCells(cells)}, at least one of ${formatCells(roof)} must take the extra digit **${x}**, eliminating ${x} from their common peers: ${formatCells(elims.map((e) => e.cell))}.`,
                  },
                };
              }
            }
          }
        }
      }
    }
  }
  return null;
}

function findBUGPlusOne(state: SolverState, ctx: SolverContext): SolverStep | null {
  if (ctx.variant !== 'classic') return null;

  let triCell = -1;
  let unsolvedCount = 0;
  for (let i = 0; i < 81; i++) {
    if (state.values[i] !== 0) continue;
    unsolvedCount++;
    const pc = popcount(state.cands[i]);
    if (pc === 2) continue;
    if (pc === 3 && triCell === -1) {
      triCell = i;
    } else {
      return null;
    }
  }
  if (triCell === -1 || unsolvedCount < 5) return null;

  const r = rowOf(triCell);
  const c = colOf(triCell);
  const b = boxOf(triCell);
  for (const d of maskToDigits(state.cands[triCell])) {
    const bit = digitBit(d);
    const rCnt = ROWS[r].filter((x) => state.values[x] === 0 && (state.cands[x] & bit)).length;
    const cCnt = COLS[c].filter((x) => state.values[x] === 0 && (state.cands[x] & bit)).length;
    const bCnt = BOXES[b].filter((x) => state.values[x] === 0 && (state.cands[x] & bit)).length;
    if (rCnt === 3 && cCnt === 3 && bCnt === 3) {
      return {
        technique: 'BUG+1',
        category: 'uniqueness',
        tier: 'expert',
        score: 142,
        placements: [{ cell: triCell, digit: d }],
        eliminations: [],
        focusCells: [triCell],
        hints: {
          level1: `Notice how EVERY unsolved cell except one has exactly 2 candidates!`,
          level2: `**BUG+1 (Bivalue Universal Grave + 1)** at **${rcName(triCell)}**!`,
          level3: `Every other unsolved cell is bivalue. To prevent a deadly Bivalue Universal Grave (multiple solutions), **${rcName(triCell)}** must be the digit appearing 3 times in its row, column, and box: **${d}**.`,
        },
      };
    }
  }
  return null;
}

function findRemotePairs(state: SolverState, ctx: SolverContext): SolverStep | null {
  const byMask = new Map<number, number[]>();
  for (let i = 0; i < 81; i++) {
    if (state.values[i] === 0 && popcount(state.cands[i]) === 2) {
      const m = state.cands[i];
      const arr = byMask.get(m) ?? [];
      arr.push(i);
      byMask.set(m, arr);
    }
  }

  for (const [mask, cells] of byMask) {
    if (cells.length < 4) continue;
    const [a, b] = maskToDigits(mask);

    for (const start of cells) {
      // BFS storing parity and parent to reconstruct shortest even-length path (>= 4 nodes, odd edge count >= 3)
      const parity = new Map<number, number>([[start, 0]]);
      const parent = new Map<number, number>();
      const queue: number[] = [start];

      while (queue.length > 0) {
        const u = queue.shift()!;
        const pu = parity.get(u)!;
        for (const v of cells) {
          if (!parity.has(v) && sees(u, v, ctx.peerLookup)) {
            parity.set(v, 1 - pu);
            parent.set(v, u);
            queue.push(v);

            // Odd parity relative to start (and not direct peer, i.e., chain length >= 4)
            if (1 - pu === 1 && !sees(start, v, ctx.peerLookup)) {
              const shared = commonPeers([start, v], ctx.peerLookup);
              const elims: SolverElimination[] = [];
              for (const t of shared) {
                if (state.values[t] === 0) {
                  if (state.cands[t] & digitBit(a)) elims.push({ cell: t, digit: a });
                  if (state.cands[t] & digitBit(b)) elims.push({ cell: t, digit: b });
                }
              }
              if (elims.length > 0) {
                const chain: number[] = [];
                let cur: number | undefined = v;
                while (cur !== undefined) {
                  chain.push(cur);
                  cur = parent.get(cur);
                }
                chain.reverse();
                const links: SolverLink[] = [];
                for (let k = 0; k < chain.length - 1; k++) {
                  links.push({
                    fromCell: chain[k],
                    fromDigit: a,
                    toCell: chain[k + 1],
                    toDigit: b,
                    type: 'strong',
                  });
                }
                return {
                  technique: 'Remote Pairs',
                  category: 'wing',
                  tier: 'expert',
                  score: 146,
                  placements: [],
                  eliminations: elims,
                  focusCells: [start, v],
                  secondaryCells: chain.slice(1, -1),
                  colorGroups: {
                    a: chain.filter((_, idx) => idx % 2 === 0),
                    b: chain.filter((_, idx) => idx % 2 === 1),
                  },
                  links,
                  hints: {
                    level1: `Follow a chain of identical **${a}/${b}** bivalue cells starting at ${rcName(start)}!`,
                    level2: `**Remote Pairs** on {${a}/${b}}: ${chain.map(rcName).join(' → ')}.`,
                    level3: `Along the ${chain.length}-cell chain ${chain.map(rcName).join(' – ')}, endpoints **${rcName(start)}** and **${rcName(v)}** always hold opposite values of {${a}, ${b}}. Therefore any cell seeing both cannot contain ${a} or ${b}.`,
                  },
                };
              }
            }
          }
        }
      }
    }
  }
  return null;
}

// ============================================================================
// PHASE 6: CRAZY ADVANCED (Simple Coloring, XY-Chain, AIC, ALS-XZ, Forcing)
// ============================================================================

function findSimpleColoring(state: SolverState, ctx: SolverContext): SolverStep | null {
  for (let d = 1; d <= 9; d++) {
    const bit = digitBit(d);
    // Build adjacency list of strong links (conjugate pairs in houses)
    const adj = new Map<number, Set<number>>();
    for (const h of ctx.houses) {
      const holders = h.cells.filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
      if (holders.length === 2) {
        const [u, v] = holders;
        if (!adj.has(u)) adj.set(u, new Set());
        if (!adj.has(v)) adj.set(v, new Set());
        adj.get(u)!.add(v);
        adj.get(v)!.add(u);
      }
    }

    const visited = new Set<number>();
    for (const start of adj.keys()) {
      if (visited.has(start)) continue;
      const color = new Map<number, 0 | 1>([[start, 0]]);
      const comp: number[] = [start];
      const edges: [number, number][] = [];
      const queue: number[] = [start];
      visited.add(start);

      while (queue.length > 0) {
        const u = queue.shift()!;
        const cu = color.get(u)!;
        for (const v of adj.get(u) ?? []) {
          if (!visited.has(v)) {
            visited.add(v);
            color.set(v, (1 - cu) as 0 | 1);
            comp.push(v);
            edges.push([u, v]);
            queue.push(v);
          }
        }
      }

      if (comp.length < 4) continue;
      const groupA = comp.filter((c) => color.get(c) === 0);
      const groupB = comp.filter((c) => color.get(c) === 1);
      const links: SolverLink[] = edges.map(([u, v]) => ({
        fromCell: u,
        fromDigit: d,
        toCell: v,
        toDigit: d,
        type: 'strong',
      }));

      // Rule 2: Color Wrap (two cells of the SAME color see each other => that entire color is FALSE!)
      for (const [badGroup, goodGroup, badName] of [
        [groupA, groupB, 'Color A'],
        [groupB, groupA, 'Color B'],
      ] as const) {
        let clash: [number, number] | null = null;
        for (let i = 0; i < badGroup.length && !clash; i++) {
          for (let j = i + 1; j < badGroup.length; j++) {
            if (sees(badGroup[i], badGroup[j], ctx.peerLookup)) {
              clash = [badGroup[i], badGroup[j]];
              break;
            }
          }
        }
        if (clash) {
          return {
            technique: 'Simple Coloring (Wrap)',
            category: 'chain',
            tier: 'crazy',
            score: 190,
            placements: [],
            eliminations: badGroup.map((c) => ({ cell: c, digit: d })),
            focusCells: clash,
            secondaryCells: goodGroup,
            colorGroups: { a: groupA, b: groupB, digit: d },
            links,
            hints: {
              level1: `Try 2-coloring the conjugate pairs of digit **${d}** starting near ${rcName(start)}!`,
              level2: `**Simple Coloring (Color Wrap)** on **${d}**: ${badName} clashes between ${rcName(clash[0])} and ${rcName(clash[1])}.`,
              level3: `Coloring the strong-link chain of **${d}** places both ${rcName(clash[0])} and ${rcName(clash[1])} in ${badName}, yet they see each other! Thus ${badName} must be false, eliminating **${d}** from ${formatCells(badGroup)}.`,
            },
          };
        }
      }

      // Rule 4: Color Trap (uncolored cell sees BOTH a Color A cell and a Color B cell)
      const trapElims: SolverElimination[] = [];
      for (let i = 0; i < 81; i++) {
        if (state.values[i] !== 0 || !(state.cands[i] & bit) || color.has(i)) continue;
        const seesA = groupA.some((a) => sees(i, a, ctx.peerLookup));
        const seesB = groupB.some((b) => sees(i, b, ctx.peerLookup));
        if (seesA && seesB) {
          trapElims.push({ cell: i, digit: d });
        }
      }
      if (trapElims.length > 0) {
        return {
          technique: 'Simple Coloring (Trap)',
          category: 'chain',
          tier: 'crazy',
          score: 192,
          placements: [],
          eliminations: trapElims,
          focusCells: trapElims.map((e) => e.cell),
          colorGroups: { a: groupA, b: groupB, digit: d },
          links,
          hints: {
            level1: `Color the conjugate pairs of **${d}** around ${rcName(start)} with two alternating colors.`,
            level2: `**Simple Coloring (Color Trap)** on **${d}**: ${formatCells(trapElims.map((e) => e.cell))} see both colors.`,
            level3: `One of the two colors in the **${d}** conjugate network must be true. Since ${formatCells(trapElims.map((e) => e.cell))} see at least one cell of EACH color, **${d}** is eliminated there.`,
          },
        };
      }
    }
  }
  return null;
}

function findXYChain(state: SolverState, ctx: SolverContext): SolverStep | null {
  const bivalues: number[] = [];
  for (let i = 0; i < 81; i++) {
    if (state.values[i] === 0 && popcount(state.cands[i]) === 2) bivalues.push(i);
  }
  if (bivalues.length < 4) return null;

  const MAX_LEN = 8;

  for (const startCell of bivalues) {
    const startDigits = maskToDigits(state.cands[startCell]);
    for (const targetDigit of startDigits) {
      const startLinkDigit = startDigits[0] === targetDigit ? startDigits[1] : startDigits[0];

      // Iterative DFS with path tracking
      interface Frame {
        cell: number;
        outDigit: number;
        path: { cell: number; inDigit: number; outDigit: number }[];
      }

      const stack: Frame[] = [
        {
          cell: startCell,
          outDigit: startLinkDigit,
          path: [{ cell: startCell, inDigit: targetDigit, outDigit: startLinkDigit }],
        },
      ];

      let explored = 0;
      while (stack.length > 0 && explored < 600) {
        explored++;
        const { cell, outDigit, path } = stack.pop()!;
        const len = path.length;

        for (const next of bivalues) {
          if (!sees(cell, next, ctx.peerLookup)) continue;
          if (path.some((p) => p.cell === next)) continue;
          if (!(state.cands[next] & digitBit(outDigit))) continue;

          const nextOther = firstDigit(state.cands[next] & ~digitBit(outDigit));
          const nextPath = [...path, { cell: next, inDigit: outDigit, outDigit: nextOther }];

          // If nextOther === targetDigit and chain length >= 4, check eliminations!
          if (nextOther === targetDigit && nextPath.length >= 4) {
            const shared = commonPeers([startCell, next], ctx.peerLookup);
            const tBit = digitBit(targetDigit);
            const elims: SolverElimination[] = [];
            for (const t of shared) {
              if (state.values[t] === 0 && (state.cands[t] & tBit)) {
                elims.push({ cell: t, digit: targetDigit });
              }
            }
            if (elims.length > 0) {
              const links: SolverLink[] = [];
              for (let k = 0; k < nextPath.length - 1; k++) {
                links.push({
                  fromCell: nextPath[k].cell,
                  fromDigit: nextPath[k].outDigit,
                  toCell: nextPath[k + 1].cell,
                  toDigit: nextPath[k + 1].inDigit,
                  type: 'weak',
                });
              }
              const chainStr = nextPath
                .map((p) => `${rcName(p.cell)}(${p.inDigit}/${p.outDigit})`)
                .join(' → ');
              return {
                technique: 'XY-Chain',
                category: 'chain',
                tier: 'crazy',
                score: 205,
                placements: [],
                eliminations: elims,
                focusCells: [startCell, next],
                secondaryCells: nextPath.slice(1, -1).map((p) => p.cell),
                links,
                hints: {
                  level1: `Trace a chain of bivalue cells starting at **${rcName(startCell)}** with candidate **${targetDigit}**!`,
                  level2: `**XY-Chain** of length ${nextPath.length} eliminating **${targetDigit}** via endpoints ${rcName(startCell)} and ${rcName(next)}.`,
                  level3: `Follow the bivalue chain: ${chainStr}. If ${rcName(startCell)} is not **${targetDigit}**, the chain forces ${rcName(next)} to be **${targetDigit}**. Either way, **${targetDigit}** is eliminated from ${formatCells(elims.map((e) => e.cell))}.`,
                },
              };
            }
          }

          if (len + 1 < MAX_LEN) {
            stack.push({ cell: next, outDigit: nextOther, path: nextPath });
          }
        }
      }
    }
  }
  return null;
}

function findAIC(state: SolverState, ctx: SolverContext): SolverStep | null {
  // Node ID = cell * 9 + (digit - 1), total 729 possible candidate nodes
  const strongAdj: number[][] = Array.from({ length: 729 }, () => []);
  const weakAdj: number[][] = Array.from({ length: 729 }, () => []);

  const activeNodes: number[] = [];
  for (let c = 0; c < 81; c++) {
    if (state.values[c] !== 0) continue;
    const digits = maskToDigits(state.cands[c]);
    for (const d of digits) activeNodes.push(c * 9 + (d - 1));
    // Strong link inside bivalue cell
    if (digits.length === 2) {
      const n1 = c * 9 + (digits[0] - 1);
      const n2 = c * 9 + (digits[1] - 1);
      strongAdj[n1].push(n2);
      strongAdj[n2].push(n1);
    }
    // Weak links between different digits in the same cell
    for (let i = 0; i < digits.length; i++) {
      for (let j = i + 1; j < digits.length; j++) {
        const n1 = c * 9 + (digits[i] - 1);
        const n2 = c * 9 + (digits[j] - 1);
        weakAdj[n1].push(n2);
        weakAdj[n2].push(n1);
      }
    }
  }

  // House strong links (conjugate pairs)
  const strongSeen = new Set<number>();
  for (const h of ctx.houses) {
    for (let d = 1; d <= 9; d++) {
      const bit = digitBit(d);
      const holders = h.cells.filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
      if (holders.length === 2) {
        const n1 = holders[0] * 9 + (d - 1);
        const n2 = holders[1] * 9 + (d - 1);
        const key = Math.min(n1, n2) * 1000 + Math.max(n1, n2);
        if (!strongSeen.has(key)) {
          strongSeen.add(key);
          strongAdj[n1].push(n2);
          strongAdj[n2].push(n1);
        }
      }
    }
  }

  // Peer weak links (same digit in peer cells)
  for (let c = 0; c < 81; c++) {
    if (state.values[c] !== 0) continue;
    for (const d of maskToDigits(state.cands[c])) {
      const n1 = c * 9 + (d - 1);
      const bit = digitBit(d);
      for (const p of ctx.peers[c]) {
        if (state.values[p] === 0 && (state.cands[p] & bit)) {
          weakAdj[n1].push(p * 9 + (d - 1));
        }
      }
    }
  }

  const nodeCell = (n: number) => (n / 9) | 0;
  const nodeDigit = (n: number) => (n % 9) + 1;

  // BFS from each node that has at least one strong link, alternating strong -> weak -> strong
  // Limit depth to 7 edges (4 strong links, 3 weak links) so it's blazingly fast & human-readable!
  const MAX_EDGES = 7;

  for (const start of activeNodes) {
    if (strongAdj[start].length === 0) continue;

    interface StepNode {
      node: number;
      nextIsStrong: boolean;
      path: number[];
    }

    const visitedStrong = new Set<number>([start]);
    const visitedWeak = new Set<number>();
    const queue: StepNode[] = [{ node: start, nextIsStrong: true, path: [start] }];
    let expanded = 0;

    while (queue.length > 0 && expanded < 350) {
      expanded++;
      const cur = queue.shift()!;
      const depth = cur.path.length - 1;

      if (cur.nextIsStrong) {
        for (const nxt of strongAdj[cur.node]) {
          if (cur.path.includes(nxt)) continue;
          const nextPath = [...cur.path, nxt];

          // Ended on a STRONG link! Check if start & nxt eliminate something (depth >= 3 edges, i.e., >= 4 nodes)
          if (nextPath.length >= 4) {
            const cStart = nodeCell(start);
            const dStart = nodeDigit(start);
            const cEnd = nodeCell(nxt);
            const dEnd = nodeDigit(nxt);

            // Type 1: Same digit at both ends -> eliminate dStart from common peers of cStart & cEnd
            if (dStart === dEnd && cStart !== cEnd) {
              const bit = digitBit(dStart);
              const shared = commonPeers([cStart, cEnd], ctx.peerLookup);
              const elims: SolverElimination[] = [];
              for (const t of shared) {
                if (state.values[t] === 0 && (state.cands[t] & bit)) {
                  elims.push({ cell: t, digit: dStart });
                }
              }
              if (elims.length > 0) {
                return buildAICStep(nextPath, elims, dStart, nodeCell, nodeDigit);
              }
            }

            // Type 2: Different digits at ends, where cStart sees cEnd -> eliminate dEnd from cStart AND dStart from cEnd!
            if (dStart !== dEnd && sees(cStart, cEnd, ctx.peerLookup)) {
              const elims: SolverElimination[] = [];
              if (state.cands[cStart] & digitBit(dEnd)) elims.push({ cell: cStart, digit: dEnd });
              if (state.cands[cEnd] & digitBit(dStart)) elims.push({ cell: cEnd, digit: dStart });
              if (elims.length > 0) {
                return buildAICStep(nextPath, elims, dStart, nodeCell, nodeDigit);
              }
            }
          }

          if (depth + 1 < MAX_EDGES && !visitedWeak.has(nxt)) {
            visitedWeak.add(nxt);
            queue.push({ node: nxt, nextIsStrong: false, path: nextPath });
          }
        }
      } else {
        for (const nxt of weakAdj[cur.node]) {
          if (cur.path.includes(nxt)) continue;
          if (depth + 1 < MAX_EDGES && !visitedStrong.has(nxt)) {
            visitedStrong.add(nxt);
            queue.push({ node: nxt, nextIsStrong: true, path: [...cur.path, nxt] });
          }
        }
      }
    }
  }

  return null;
}

function buildAICStep(
  path: number[],
  elims: SolverElimination[],
  leadDigit: number,
  nodeCell: (n: number) => number,
  nodeDigit: (n: number) => number
): SolverStep {
  const links: SolverLink[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    links.push({
      fromCell: nodeCell(path[i]),
      fromDigit: nodeDigit(path[i]),
      toCell: nodeCell(path[i + 1]),
      toDigit: nodeDigit(path[i + 1]),
      type: i % 2 === 0 ? 'strong' : 'weak',
    });
  }

  const startCell = nodeCell(path[0]);
  const startDigit = nodeDigit(path[0]);
  const endCell = nodeCell(path[path.length - 1]);
  const endDigit = nodeDigit(path[path.length - 1]);
  const allSingleDigit = path.every((n) => nodeDigit(n) === leadDigit);
  const name = allSingleDigit ? 'X-Cycle (AIC)' : 'Alternating Inference Chain';

  const notation = path
    .map((n, idx) => {
      const label = `${rcName(nodeCell(n))}(${nodeDigit(n)})`;
      if (idx === path.length - 1) return label;
      return `${label} ${idx % 2 === 0 ? '══' : '──'} `;
    })
    .join('');

  return {
    technique: name,
    category: 'chain',
    tier: 'crazy',
    score: allSingleDigit ? 210 : 220,
    placements: [],
    eliminations: elims,
    focusCells: [startCell, endCell],
    secondaryCells: [...new Set(path.slice(1, -1).map(nodeCell))],
    links,
    hints: {
      level1: `Look for an alternating strong/weak link chain starting at **${rcName(startCell)}(${startDigit})**.`,
      level2: `**${name}** linking **${rcName(startCell)}(${startDigit})** to **${rcName(endCell)}(${endDigit})**.`,
      level3: `Chain: ${notation}. At least one endpoint must be true (if ${rcName(startCell)} ≠ ${startDigit}, the alternating links force ${rcName(endCell)} = ${endDigit}), eliminating ${elims.map((e) => `${e.digit} from ${rcName(e.cell)}`).join(', ')}.`,
    },
  };
}

function findALSXZ(state: SolverState, ctx: SolverContext): SolverStep | null {
  interface ALS {
    house: House;
    cells: number[];
    candMask: number;
  }

  const alsList: ALS[] = [];
  const seenKey = new Set<string>();

  for (const h of ctx.houses) {
    const empty = h.cells.filter((c) => state.values[c] === 0 && popcount(state.cands[c]) >= 2);
    for (const size of [1, 2, 3]) {
      if (empty.length < size) continue;
      for (const group of combinations(empty, size)) {
        let mask = 0;
        for (const c of group) mask |= state.cands[c];
        if (popcount(mask) !== size + 1) continue;
        const key = [...group].sort((a, b) => a - b).join(',');
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        alsList.push({ house: h, cells: group, candMask: mask });
      }
    }
  }

  // Cap search for speed on sparse boards
  const capped = alsList.slice(0, 140);

  for (let i = 0; i < capped.length; i++) {
    for (let j = i + 1; j < capped.length; j++) {
      const A = capped[i];
      const B = capped[j];
      // Must be disjoint
      if (A.cells.some((c) => B.cells.includes(c))) continue;
      const common = A.candMask & B.candMask;
      if (popcount(common) < 2) continue;

      const commonDigits = maskToDigits(common);
      // Find a Restricted Common Candidate X: every X in A sees every X in B
      const rccs: number[] = [];
      for (const x of commonDigits) {
        const bit = digitBit(x);
        const aX = A.cells.filter((c) => (state.cands[c] & bit) !== 0);
        const bX = B.cells.filter((c) => (state.cands[c] & bit) !== 0);
        let allSee = true;
        for (const ca of aX) {
          for (const cb of bX) {
            if (!sees(ca, cb, ctx.peerLookup)) {
              allSee = false;
              break;
            }
          }
          if (!allSee) break;
        }
        if (allSee) rccs.push(x);
      }
      if (rccs.length === 0) continue;

      for (const x of rccs) {
        for (const z of commonDigits) {
          if (z === x) continue;
          const zBit = digitBit(z);
          const aZ = A.cells.filter((c) => (state.cands[c] & zBit) !== 0);
          const bZ = B.cells.filter((c) => (state.cands[c] & zBit) !== 0);
          const allZ = [...aZ, ...bZ];
          const shared = commonPeers(allZ, ctx.peerLookup);
          const elims: SolverElimination[] = [];
          for (const t of shared) {
            if (
              !A.cells.includes(t) &&
              !B.cells.includes(t) &&
              state.values[t] === 0 &&
              (state.cands[t] & zBit)
            ) {
              elims.push({ cell: t, digit: z });
            }
          }
          if (elims.length > 0) {
            return {
              technique: 'ALS-XZ',
              category: 'chain',
              tier: 'crazy',
              score: 235,
              placements: [],
              eliminations: elims,
              focusCells: A.cells,
              secondaryCells: B.cells,
              colorGroups: { a: A.cells, b: B.cells },
              hints: {
                level1: `Look for two Almost Locked Sets (N cells with N+1 digits) sharing restricted digit **${x}** and common digit **${z}**.`,
                level2: `**ALS-XZ**: Set A (${formatCells(A.cells)}) and Set B (${formatCells(B.cells)}) linked via restricted common **${x}** eliminate **${z}**.`,
                level3: `Because every **${x}** in ALS A (${formatCells(A.cells)}) sees every **${x}** in ALS B (${formatCells(B.cells)}), at least one ALS cannot contain ${x} and becomes a Locked Set containing **${z}**. Thus **${z}** is eliminated from ${formatCells(elims.map((e) => e.cell))}.`,
              },
            };
          }
        }
      }
    }
  }
  return null;
}

/**
 * Lightweight logical propagation (singles only) used by Logical Forcing Chains
 * so even 17-clue / AI Escargot puzzles get an understandable proof!
 */
function propagateSingles(
  base: SolverState,
  ctx: SolverContext,
  assumeCell: number,
  assumeDigit: number
): { contradiction: boolean; values: number[]; cands: number[]; conflictCell?: number } {
  const values = [...base.values];
  const cands = [...base.cands];

  values[assumeCell] = assumeDigit;
  cands[assumeCell] = 0;
  const bit = digitBit(assumeDigit);
  for (const p of ctx.peers[assumeCell]) {
    cands[p] &= ~bit;
  }

  let changed = true;
  let guard = 0;
  while (changed && guard < 120) {
    changed = false;
    guard++;

    // Contradiction & Naked Singles
    for (let i = 0; i < 81; i++) {
      if (values[i] !== 0) continue;
      const m = cands[i];
      if (m === 0) return { contradiction: true, values, cands, conflictCell: i };
      if (popcount(m) === 1) {
        const d = firstDigit(m);
        values[i] = d;
        cands[i] = 0;
        const db = digitBit(d);
        for (const p of ctx.peers[i]) cands[p] &= ~db;
        changed = true;
      }
    }

    if (changed) continue;

    // Hidden Singles
    for (const h of ctx.houses) {
      for (let d = 1; d <= 9; d++) {
        const db = digitBit(d);
        let pos = -1;
        let cnt = 0;
        let placed = false;
        for (const c of h.cells) {
          if (values[c] === d) {
            placed = true;
            break;
          }
          if (values[c] === 0 && (cands[c] & db)) {
            pos = c;
            cnt++;
            if (cnt > 1) break;
          }
        }
        if (placed) continue;
        if (cnt === 0) return { contradiction: true, values, cands, conflictCell: h.cells[0] };
        if (cnt === 1) {
          values[pos] = d;
          cands[pos] = 0;
          for (const p of ctx.peers[pos]) cands[p] &= ~db;
          changed = true;
        }
      }
    }
  }

  return { contradiction: false, values, cands };
}

function findForcingChain(state: SolverState, ctx: SolverContext): SolverStep | null {
  // Prioritize bivalue cells first (cleanest CTC bifurcation!)
  const candidates: number[] = [];
  for (let i = 0; i < 81; i++) {
    if (state.values[i] === 0 && popcount(state.cands[i]) === 2) candidates.push(i);
  }
  for (let i = 0; i < 81; i++) {
    if (state.values[i] === 0 && popcount(state.cands[i]) === 3) candidates.push(i);
  }
  if (candidates.length === 0) {
    for (let i = 0; i < 81; i++) {
      if (state.values[i] === 0 && popcount(state.cands[i]) > 3) candidates.push(i);
    }
  }

  for (const cell of candidates) {
    const digits = maskToDigits(state.cands[cell]);
    const results = digits.map((d) => ({
      digit: d,
      res: propagateSingles(state, ctx, cell, d),
    }));

    // 1. Contradiction Forcing Chain (Nishio)
    const bad = results.find((r) => r.res.contradiction);
    if (bad) {
      const conf = bad.res.conflictCell;
      return {
        technique: 'Contradiction Forcing Chain',
        category: 'forcing',
        tier: 'crazy',
        score: 255,
        placements: [],
        eliminations: [{ cell, digit: bad.digit }],
        focusCells: [cell],
        secondaryCells: conf !== undefined ? [conf] : [],
        hints: {
          level1: `Test a bifurcation at **${rcName(cell)}** — one of its candidates rapidly collapses into a contradiction!`,
          level2: `**Contradiction Forcing Chain** from **${rcName(cell)} = ${bad.digit}**.`,
          level3: `Assuming **${rcName(cell)} = ${bad.digit}** and following forced singles leads directly to an impossible state${conf !== undefined ? ` around ${rcName(conf)}` : ''}. Therefore **${bad.digit}** can be eliminated from ${rcName(cell)}.`,
        },
      };
    }

    // 2. Cell Forcing Chain (all branches force the same placement or elimination)
    for (let target = 0; target < 81; target++) {
      if (target === cell || state.values[target] !== 0) continue;
      const firstVal = results[0].res.values[target];
      if (firstVal > 0 && results.every((r) => r.res.values[target] === firstVal)) {
        return {
          technique: 'Cell Forcing Chain',
          category: 'forcing',
          tier: 'crazy',
          score: 260,
          placements: [{ cell: target, digit: firstVal }],
          eliminations: [],
          focusCells: [cell, target],
          links: [
            { fromCell: cell, fromDigit: digits[0], toCell: target, toDigit: firstVal, type: 'strong' },
          ],
          hints: {
            level1: `Try tracing both options in **${rcName(cell)}** (${formatDigits(digits)}) — they agree on a forced digit!`,
            level2: `**Cell Forcing Chain** from **${rcName(cell)}** (${formatDigits(digits)}) forces **${rcName(target)} = ${firstVal}**.`,
            level3: `Whether **${rcName(cell)}** is ${digits.join(' or ')}, following singles inevitably places **${firstVal}** in **${rcName(target)}**.`,
          },
        };
      }
    }

    // Common elimination across all branches
    for (let target = 0; target < 81; target++) {
      if (target === cell || state.values[target] !== 0) continue;
      let commonElim = state.cands[target];
      for (const r of results) {
        const alive = r.res.values[target] > 0 ? digitBit(r.res.values[target]) : r.res.cands[target];
        commonElim &= ~alive;
      }
      if (commonElim !== 0) {
        const elims = maskToDigits(commonElim).map((d) => ({ cell: target, digit: d }));
        return {
          technique: 'Cell Forcing Chain',
          category: 'forcing',
          tier: 'crazy',
          score: 260,
          placements: [],
          eliminations: elims,
          focusCells: [cell, target],
          hints: {
            level1: `Trace every option of **${rcName(cell)}** (${formatDigits(digits)}) — they all rule out a candidate in **${rcName(target)}**.`,
            level2: `**Cell Forcing Chain** from **${rcName(cell)}** eliminates ${elims.map((e) => e.digit).join('/')} from **${rcName(target)}**.`,
            level3: `Every choice in ${rcName(cell)} (${formatDigits(digits)}) removes **${elims.map((e) => e.digit).join(', ')}** from **${rcName(target)}** via forced singles.`,
          },
        };
      }
    }
  }

  // 3. Unit / House Forcing Chains (if digit d has 2-3 spots in a house, test all spots!)
  for (const h of ctx.houses) {
    for (let d = 1; d <= 9; d++) {
      const bit = digitBit(d);
      const holders = h.cells.filter((c) => state.values[c] === 0 && (state.cands[c] & bit));
      if (holders.length < 2 || holders.length > 3) continue;

      const results = holders.map((c) => ({
        cell: c,
        res: propagateSingles(state, ctx, c, d),
      }));

      const bad = results.find((r) => r.res.contradiction);
      if (bad) {
        return {
          technique: 'Unit Forcing Chain',
          category: 'forcing',
          tier: 'crazy',
          score: 265,
          placements: [],
          eliminations: [{ cell: bad.cell, digit: d }],
          focusCells: [bad.cell],
          secondaryCells: holders.filter((c) => c !== bad.cell),
          hints: {
            level1: `Check the spots for **${d}** in ${h.label} — one of them forces a contradiction!`,
            level2: `**Unit Forcing Chain** in ${h.label}: assuming **${rcName(bad.cell)} = ${d}** collapses.`,
            level3: `Testing each placement of **${d}** in ${h.label} (${formatCells(holders)}) shows that **${rcName(bad.cell)} = ${d}** triggers an immediate contradiction via singles, eliminating ${d} from ${rcName(bad.cell)}.`,
          },
        };
      }

      for (let target = 0; target < 81; target++) {
        if (state.values[target] !== 0) continue;
        const firstVal = results[0].res.values[target];
        if (firstVal > 0 && results.every((r) => r.res.values[target] === firstVal)) {
          return {
            technique: 'Unit Forcing Chain',
            category: 'forcing',
            tier: 'crazy',
            score: 265,
            placements: [{ cell: target, digit: firstVal }],
            eliminations: [],
            focusCells: [...holders, target],
            hints: {
              level1: `Test where **${d}** can go in ${h.label} — every branch forces the same digit!`,
              level2: `**Unit Forcing Chain** on **${d}** in ${h.label} forces **${rcName(target)} = ${firstVal}**.`,
              level3: `Whether **${d}** sits in ${holders.map(rcName).join(' or ')} inside ${h.label}, following forced singles always places **${firstVal}** in **${rcName(target)}**.`,
            },
          };
        }
      }
    }
  }

  // 4. Nested Dynamic Forcing Chain (Depth-2 Bifurcation on bivalue cells for AI Escargot / extreme grids)
  const bivals = candidates.slice(0, 18);
  for (const cell of bivals) {
    const digits = maskToDigits(state.cands[cell]);
    for (const d of digits) {
      const branch = propagateSingles(state, ctx, cell, d);
      if (branch.contradiction) continue;
      // Find a bivalue cell inside this branch where BOTH sub-options contradict!
      for (let sub = 0; sub < 81; sub++) {
        if (branch.values[sub] !== 0 || popcount(branch.cands[sub]) !== 2) continue;
        const subDigits = maskToDigits(branch.cands[sub]);
        const subState: SolverState = { values: branch.values, cands: branch.cands };
        const r1 = propagateSingles(subState, ctx, sub, subDigits[0]);
        if (!r1.contradiction) continue;
        const r2 = propagateSingles(subState, ctx, sub, subDigits[1]);
        if (r2.contradiction) {
          return {
            technique: 'Dynamic Forcing Chain',
            category: 'forcing',
            tier: 'crazy',
            score: 280,
            placements: [],
            eliminations: [{ cell, digit: d }],
            focusCells: [cell],
            secondaryCells: [sub],
            links: [
              { fromCell: cell, fromDigit: d, toCell: sub, toDigit: subDigits[0], type: 'weak' },
            ],
            hints: {
              level1: `This is a truly diabolical position — drop a Checkpoint and test **${rcName(cell)} = ${d}**!`,
              level2: `**Dynamic Forcing Chain**: assuming **${rcName(cell)} = ${d}** traps **${rcName(sub)}** (${subDigits[0]}/${subDigits[1]}).`,
              level3: `Assuming **${rcName(cell)} = ${d}** reduces the board until **${rcName(sub)}** must be ${subDigits[0]} or ${subDigits[1]} — yet BOTH options lead to a contradiction! Therefore **${rcName(cell)} ≠ ${d}**.`,
            },
          };
        }
      }
    }
  }

  return null;
}

// ============================================================================
// MASTER PIPELINE: FIND NEXT HUMAN STEP & FULL SOLVE
// ============================================================================

export function findNextStep(
  state: SolverState,
  ctx: SolverContext,
  options: { allowForcing?: boolean } = {}
): SolverStep | null {
  const { allowForcing = true } = options;

  return (
    findFullHouse(state, ctx) ??
    findNakedSingle(state, ctx) ??
    findHiddenSingle(state, ctx) ??
    findVariantDeduction(state, ctx) ??
    findLockedCandidates(state, ctx) ??
    findNakedSubset(state, ctx, 2) ??
    findHiddenSubset(state, ctx, 2) ??
    findNakedSubset(state, ctx, 3) ??
    findHiddenSubset(state, ctx, 3) ??
    findNakedSubset(state, ctx, 4) ??
    findHiddenSubset(state, ctx, 4) ??
    findBasicFish(state, 2) ??
    findSkyscraper(state, ctx) ??
    findTwoStringKite(state, ctx) ??
    findEmptyRectangle(state, ctx) ??
    findBasicFish(state, 3) ??
    findXYWing(state, ctx) ??
    findXYZWing(state, ctx) ??
    findWWing(state, ctx) ??
    findUniqueRectangle(state, ctx) ??
    findBUGPlusOne(state, ctx) ??
    findRemotePairs(state, ctx) ??
    findFinnedFish(state, 2) ??
    findBasicFish(state, 4) ??
    findFinnedFish(state, 3) ??
    findSimpleColoring(state, ctx) ??
    findXYChain(state, ctx) ??
    findAIC(state, ctx) ??
    findALSXZ(state, ctx) ??
    (allowForcing ? findForcingChain(state, ctx) : null)
  );
}

export function solveHuman(
  givens: number[],
  variant: VariantType,
  constraints: VariantConstraints = {},
  options: { maxSteps?: number; allowForcing?: boolean } = {}
): HumanSolveResult {
  const { maxSteps = 450, allowForcing = true } = options;
  const ctx = createSolverContext(variant, constraints);
  const state = createSolverState(givens, ctx);
  const steps: SolverStep[] = [];
  const techniques: Record<string, number> = {};
  let maxScore = 10;
  let totalScore = 0;

  while (!isSolved(state) && steps.length < maxSteps) {
    if (hasContradiction(state, ctx) !== null) break;
    const step = findNextStep(state, ctx, { allowForcing });
    if (!step) break;
    steps.push(step);
    applyStep(state, step, ctx);
    techniques[step.technique] = (techniques[step.technique] ?? 0) + 1;
    if (step.score > maxScore) maxScore = step.score;
    totalScore += step.score;
  }

  const solved = isSolved(state);
  const rating: PuzzleRating = {
    maxTier: solved ? scoreToTier(maxScore) : 'crazy',
    maxScore: solved ? maxScore : Math.max(maxScore, 260),
    totalScore,
    stepCount: steps.length,
    techniques,
  };

  return {
    solved,
    steps,
    rating,
    finalValues: state.values,
    finalCands: state.cands,
  };
}

/**
 * Computes the next human hint from a player's current board, respecting
 * any previously applied logical eliminations.
 */
export function getCoachHint(
  puzzle: PuzzleDefinition,
  currentValues: number[],
  eliminatedMasks: number[]
):
  | { kind: 'solved' }
  | { kind: 'conflict'; cell: number; message: string }
  | { kind: 'step'; step: SolverStep }
  | { kind: 'none'; message: string } {
  const ctx = createSolverContext(puzzle.variant, puzzle.constraints);
  const state = createSolverState(currentValues, ctx, eliminatedMasks);

  if (isSolved(state)) return { kind: 'solved' };

  const conflict = hasContradiction(state, ctx);
  if (conflict !== null) {
    return {
      kind: 'conflict',
      cell: conflict,
      message: `There’s a contradiction around ${rcName(conflict)} — double-check your recent entries or revert to a checkpoint.`,
    };
  }

  const step = findNextStep(state, ctx, { allowForcing: true });
  if (step) {
    return { kind: 'step', step };
  }

  // If logical eliminations got out of sync or deep bifurcation needed, retry fresh without extra eliminations
  const freshState = createSolverState(currentValues, ctx);
  const freshStep = findNextStep(freshState, ctx, { allowForcing: true });
  if (freshStep) return { kind: 'step', step: freshStep };

  return {
    kind: 'none',
    message: 'This extreme state requires multi-level bifurcation — try placing a Checkpoint and testing a bivalue cell!',
  };
}

export function compareTier(a: DifficultyTier, b: DifficultyTier): number {
  return tierRank(a) - tierRank(b);
}
