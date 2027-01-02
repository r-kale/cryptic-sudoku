import {
  buildPeerSets,
  colOf,
  maskToDigits,
  rowOf,
} from '../engine/geometry';
import type {
  KillerCage,
  PuzzleDefinition,
  SolverStep,
} from '../engine/types';
import type { AppSettings, BoardSnapshot } from './state';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Corner mark grid slots in CTC / SudokuPad placement order
const CORNER_SLOTS = [
  'pos-tl',
  'pos-tr',
  'pos-bl',
  'pos-br',
  'pos-tc',
  'pos-bc',
  'pos-ml',
  'pos-mr',
  'pos-mc',
];

export interface BoardRenderParams {
  puzzle: PuzzleDefinition;
  board: BoardSnapshot;
  selected: Set<number>;
  lastSelected: number;
  activeDigit: number;
  settings: AppSettings;
  hintStep: SolverStep | null;
  hintLevel: 1 | 2 | 3;
  conflictOverrideCell?: number;
  rejectedCell?: number;
  markWarningCells?: Set<number>;
  solverOverlay?: {
    values: number[];
    cands: number[];
    step: SolverStep | null;
  };
}

/**
 * Generates CSS background for 1..4 simultaneous CTC cell highlight colors.
 */
function buildMultiColorBg(colorIds: number[]): string {
  if (colorIds.length === 0) return 'none';
  const vars = colorIds.map((id) => `var(--c${id})`);
  if (vars.length === 1) return vars[0];
  if (vars.length === 2) {
    return `linear-gradient(135deg, ${vars[0]} 0% 50%, ${vars[1]} 50% 100%)`;
  }
  const n = vars.length;
  const stops = vars.map((v, i) => {
    const start = (i * 360) / n;
    const end = ((i + 1) * 360) / n;
    return `${v} ${start}deg ${end}deg`;
  });
  return `conic-gradient(from -45deg, ${stops.join(', ')})`;
}

/**
 * Computes conflicts for every cell according to errorCheckMode ('conflicts' | 'solution' | 'off').
 */
export function computeErrorCells(
  puzzle: PuzzleDefinition,
  values: number[],
  mode: AppSettings['errorCheckMode']
): Set<number> {
  const errors = new Set<number>();
  if (mode === 'off') return errors;

  if (mode === 'solution' && puzzle.solution.length === 81) {
    for (let i = 0; i < 81; i++) {
      if (values[i] > 0 && puzzle.givens[i] === 0 && values[i] !== puzzle.solution[i]) {
        errors.add(i);
      }
    }
    return errors;
  }

  // Conflicts-only mode (strict CTC style: only flags rule violations!)
  const { peers } = buildPeerSets(puzzle.variant, puzzle.constraints);
  for (let i = 0; i < 81; i++) {
    const v = values[i];
    if (v === 0) continue;
    for (const p of peers[i]) {
      if (values[p] === v) {
        errors.add(i);
        errors.add(p);
      }
    }
  }

  // Variant rule conflict checks
  if (puzzle.constraints.thermos) {
    for (const line of puzzle.constraints.thermos) {
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i];
        const b = line[i + 1];
        if (values[a] > 0 && values[b] > 0 && !(values[a] < values[b])) {
          errors.add(a);
          errors.add(b);
        }
      }
    }
  }

  if (puzzle.constraints.whispers) {
    for (const line of puzzle.constraints.whispers) {
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i];
        const b = line[i + 1];
        if (values[a] > 0 && values[b] > 0 && Math.abs(values[a] - values[b]) < 5) {
          errors.add(a);
          errors.add(b);
        }
      }
    }
  }

  if (puzzle.constraints.kropki) {
    for (const dot of puzzle.constraints.kropki) {
      const va = values[dot.a];
      const vb = values[dot.b];
      if (va > 0 && vb > 0) {
        const ok =
          dot.kind === 'white'
            ? Math.abs(va - vb) === 1
            : va === 2 * vb || vb === 2 * va;
        if (!ok) {
          errors.add(dot.a);
          errors.add(dot.b);
        }
      }
    }
  }

  if (puzzle.constraints.cages) {
    for (const cage of puzzle.constraints.cages) {
      let sum = 0;
      let filled = 0;
      for (const c of cage.cells) {
        if (values[c] > 0) {
          sum += values[c];
          filled++;
        }
      }
      if (sum > cage.sum || (filled === cage.cells.length && sum !== cage.sum)) {
        for (const c of cage.cells) if (values[c] > 0) errors.add(c);
      }
    }
  }

  return errors;
}

/**
 * Renders the crisp SVG constraint layer underneath digits (900x900 viewBox -> 100 units per cell).
 */
export function renderConstraintsSVG(svg: SVGSVGElement, puzzle: PuzzleDefinition): void {
  svg.innerHTML = '';
  svg.setAttribute('viewBox', '0 0 900 900');

  const cellCenter = (idx: number) => ({
    x: colOf(idx) * 100 + 50,
    y: rowOf(idx) * 100 + 50,
  });

  // 1. Diagonal Bands
  if (puzzle.variant === 'diagonal') {
    const g = document.createElementNS(SVG_NS, 'g');
    for (let i = 0; i < 9; i++) {
      for (const [r, c] of [
        [i, i],
        [i, 8 - i],
      ]) {
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', String(c * 100));
        rect.setAttribute('y', String(r * 100));
        rect.setAttribute('width', '100');
        rect.setAttribute('height', '100');
        rect.setAttribute('fill', 'var(--diag-tint)');
        g.appendChild(rect);
      }
    }
    const l1 = document.createElementNS(SVG_NS, 'line');
    l1.setAttribute('x1', '0');
    l1.setAttribute('y1', '0');
    l1.setAttribute('x2', '900');
    l1.setAttribute('y2', '900');
    l1.setAttribute('stroke', 'var(--accent)');
    l1.setAttribute('stroke-opacity', '0.22');
    l1.setAttribute('stroke-width', '2.5');
    l1.setAttribute('stroke-dasharray', '8 8');
    g.appendChild(l1);

    const l2 = document.createElementNS(SVG_NS, 'line');
    l2.setAttribute('x1', '900');
    l2.setAttribute('y1', '0');
    l2.setAttribute('x2', '0');
    l2.setAttribute('y2', '900');
    l2.setAttribute('stroke', 'var(--accent)');
    l2.setAttribute('stroke-opacity', '0.22');
    l2.setAttribute('stroke-width', '2.5');
    l2.setAttribute('stroke-dasharray', '8 8');
    g.appendChild(l2);
    svg.appendChild(g);
  }

  // 2. Thermometers (Bulb + Smooth Rounded Path)
  if (puzzle.constraints.thermos) {
    const g = document.createElementNS(SVG_NS, 'g');
    for (const line of puzzle.constraints.thermos) {
      if (line.length === 0) continue;
      const bulb = cellCenter(line[0]);
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', String(bulb.x));
      circle.setAttribute('cy', String(bulb.y));
      circle.setAttribute('r', '34');
      circle.setAttribute('fill', 'var(--thermo-fill)');
      g.appendChild(circle);

      if (line.length >= 2) {
        const pts = line.map((c) => {
          const p = cellCenter(c);
          return `${p.x},${p.y}`;
        });
        const poly = document.createElementNS(SVG_NS, 'polyline');
        poly.setAttribute('points', pts.join(' '));
        poly.setAttribute('fill', 'none');
        poly.setAttribute('stroke', 'var(--thermo-fill)');
        poly.setAttribute('stroke-width', '24');
        poly.setAttribute('stroke-linecap', 'round');
        poly.setAttribute('stroke-linejoin', 'round');
        g.appendChild(poly);
      }
    }
    svg.appendChild(g);
  }

  // 3. German Whispers (Vibrant Forest-Green Smooth Lines)
  if (puzzle.constraints.whispers) {
    const g = document.createElementNS(SVG_NS, 'g');
    for (const line of puzzle.constraints.whispers) {
      if (line.length < 2) continue;
      const pts = line.map((c) => {
        const p = cellCenter(c);
        return `${p.x},${p.y}`;
      });
      const poly = document.createElementNS(SVG_NS, 'polyline');
      poly.setAttribute('points', pts.join(' '));
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', 'var(--whisper-stroke)');
      poly.setAttribute('stroke-opacity', '0.68');
      poly.setAttribute('stroke-width', '12');
      poly.setAttribute('stroke-linecap', 'round');
      poly.setAttribute('stroke-linejoin', 'round');
      g.appendChild(poly);
    }
    svg.appendChild(g);
  }

  // 4. Killer Cages (Clean Inset Dashed Perimeter + Top-Left Sum Label)
  if (puzzle.constraints.cages) {
    const g = document.createElementNS(SVG_NS, 'g');
    for (const cage of puzzle.constraints.cages) {
      drawKillerCage(g, cage);
    }
    svg.appendChild(g);
  }

  // 5. Kropki Dots (White Consecutive & Black 1:2 Ratio Dots on Shared Borders)
  if (puzzle.constraints.kropki) {
    const g = document.createElementNS(SVG_NS, 'g');
    for (const dot of puzzle.constraints.kropki) {
      const pa = cellCenter(dot.a);
      const pb = cellCenter(dot.b);
      const cx = (pa.x + pb.x) / 2;
      const cy = (pa.y + pb.y) / 2;

      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', String(cx));
      circle.setAttribute('cy', String(cy));
      circle.setAttribute('r', '12.5');
      if (dot.kind === 'white') {
        circle.setAttribute('fill', 'var(--bg-surface)');
        circle.setAttribute('stroke', 'var(--ink-given)');
        circle.setAttribute('stroke-width', '3.2');
      } else {
        circle.setAttribute('fill', 'var(--ink-given)');
        circle.setAttribute('stroke', 'var(--bg-surface)');
        circle.setAttribute('stroke-width', '2');
      }
      g.appendChild(circle);
    }
    svg.appendChild(g);
  }
}

function drawKillerCage(g: SVGGElement, cage: KillerCage): void {
  const inset = 7;
  const cellSet = new Set(cage.cells);
  const pathParts: string[] = [];

  for (const idx of cage.cells) {
    const r = rowOf(idx);
    const c = colOf(idx);
    const x0 = c * 100;
    const y0 = r * 100;
    const hasTop = r > 0 && cellSet.has((r - 1) * 9 + c);
    const hasBot = r < 8 && cellSet.has((r + 1) * 9 + c);
    const hasLeft = c > 0 && cellSet.has(r * 9 + (c - 1));
    const hasRight = c < 8 && cellSet.has(r * 9 + (c + 1));

    const l = hasLeft ? x0 : x0 + inset;
    const ri = hasRight ? x0 + 100 : x0 + 100 - inset;
    const t = hasTop ? y0 : y0 + inset;
    const b = hasBot ? y0 + 100 : y0 + 100 - inset;

    if (!hasTop) pathParts.push(`M${l},${t} L${ri},${t}`);
    if (!hasBot) pathParts.push(`M${l},${b} L${ri},${b}`);
    if (!hasLeft) pathParts.push(`M${l},${t} L${l},${b}`);
    if (!hasRight) pathParts.push(`M${ri},${t} L${ri},${b}`);
  }

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', pathParts.join(' '));
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'var(--killer-stroke)');
  path.setAttribute('stroke-width', '2.1');
  path.setAttribute('stroke-dasharray', '6 4');
  path.setAttribute('stroke-linecap', 'round');
  g.appendChild(path);

  // Sum label placed cleanly in top-left-most cell of the cage
  const anchor = Math.min(...cage.cells);
  const ax = colOf(anchor) * 100 + 10;
  const ay = rowOf(anchor) * 100 + 22;

  // Tiny background halo so sum stays razor-crisp over dashed border
  const bg = document.createElementNS(SVG_NS, 'rect');
  const labelStr = String(cage.sum);
  bg.setAttribute('x', String(ax - 3));
  bg.setAttribute('y', String(ay - 15));
  bg.setAttribute('width', String(labelStr.length * 11 + 6));
  bg.setAttribute('height', '18');
  bg.setAttribute('rx', '3');
  bg.setAttribute('fill', 'var(--bg-surface)');
  bg.setAttribute('fill-opacity', '0.88');
  g.appendChild(bg);

  const text = document.createElementNS(SVG_NS, 'text');
  text.setAttribute('x', String(ax));
  text.setAttribute('y', String(ay));
  text.setAttribute('font-size', '18');
  text.setAttribute('font-weight', '700');
  text.setAttribute('font-family', 'JetBrains Mono, monospace');
  text.setAttribute('fill', 'var(--ink-primary)');
  text.textContent = labelStr;
  g.appendChild(text);
}

/**
 * Renders SVG visual chain links (Strong solid / Weak dashed curves with arrowheads)
 * on top of the grid during Hint Level 2/3 or Solver Playback Mode!
 */
export function renderHintsSVG(
  svg: SVGSVGElement,
  step: SolverStep | null,
  showDetails: boolean
): void {
  svg.innerHTML = '';
  svg.setAttribute('viewBox', '0 0 900 900');
  if (!step || !showDetails || !step.links || step.links.length === 0) return;

  const defs = document.createElementNS(SVG_NS, 'defs');
  for (const [id, color] of [
    ['arrow-strong', 'var(--hint-strong-link)'],
    ['arrow-weak', 'var(--hint-weak-link)'],
  ]) {
    const marker = document.createElementNS(SVG_NS, 'marker');
    marker.setAttribute('id', id);
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', '7');
    marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '6');
    marker.setAttribute('markerHeight', '6');
    marker.setAttribute('orient', 'auto-start-reverse');
    const tri = document.createElementNS(SVG_NS, 'path');
    tri.setAttribute('d', 'M 0 1.5 L 8 5 L 0 8.5 z');
    tri.setAttribute('fill', color);
    marker.appendChild(tri);
    defs.appendChild(marker);
  }
  svg.appendChild(defs);

  const center = (idx: number) => ({
    x: colOf(idx) * 100 + 50,
    y: rowOf(idx) * 100 + 50,
  });

  for (const link of step.links) {
    if (link.fromCell === link.toCell) continue;
    const p1 = center(link.fromCell);
    const p2 = center(link.toCell);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy) || 1;
    // Slight perpendicular curve so overlapping links remain readable
    const bend = Math.min(26, dist * 0.12);
    const mx = (p1.x + p2.x) / 2 - (dy / dist) * bend;
    const my = (p1.y + p2.y) / 2 + (dx / dist) * bend;

    // Shorten endpoints slightly so arrowheads sit cleanly inside cells
    const pad = 22;
    const sx = p1.x + (dx / dist) * pad;
    const sy = p1.y + (dy / dist) * pad;
    const ex = p2.x - (dx / dist) * pad;
    const ey = p2.y - (dy / dist) * pad;

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', `M ${sx} ${sy} Q ${mx} ${my} ${ex} ${ey}`);
    path.setAttribute('fill', 'none');
    path.setAttribute(
      'stroke',
      link.type === 'strong' ? 'var(--hint-strong-link)' : 'var(--hint-weak-link)'
    );
    path.setAttribute('stroke-width', link.type === 'strong' ? '4.5' : '3.5');
    if (link.type === 'weak') {
      path.setAttribute('stroke-dasharray', '9 6');
    }
    path.setAttribute('stroke-opacity', '0.85');
    path.setAttribute(
      'marker-end',
      link.type === 'strong' ? 'url(#arrow-strong)' : 'url(#arrow-weak)'
    );
    svg.appendChild(path);
  }
}

/**
 * Updates all 81 DOM cells in place (super fast, zero flicker on mobile drag-select!).
 */
export function updateGridCells(
  cellEls: HTMLElement[],
  params: BoardRenderParams
): void {
  const {
    puzzle,
    board,
    selected,
    lastSelected,
    activeDigit,
    settings,
    hintStep,
    hintLevel,
    conflictOverrideCell,
    rejectedCell,
    markWarningCells,
    solverOverlay,
  } = params;

  const isPlayback = Boolean(solverOverlay);
  const displayValues = solverOverlay ? solverOverlay.values : board.values;
  const errors = isPlayback
    ? new Set<number>()
    : computeErrorCells(puzzle, displayValues, settings.errorCheckMode);
  if (conflictOverrideCell !== undefined) errors.add(conflictOverrideCell);

  // Determine highlighted digit (either activeDigit, or digit inside the sole selected cell)
  let highlightDigit = 0;
  if (settings.highlightSameDigit && !isPlayback) {
    if (activeDigit > 0) {
      highlightDigit = activeDigit;
    } else if (selected.size === 1 && lastSelected >= 0 && displayValues[lastSelected] > 0) {
      highlightDigit = displayValues[lastSelected];
    }
  }

  // Determine shaded peer cells:
  // - When a filled digit is selected/active, shade rows, cols, boxes & variant peers of EVERY filled instance of that digit!
  // - When an empty cell is selected, shade its own row, col, box & variant peers.
  const peerSet = new Set<number>();
  if (!isPlayback) {
    const { peers } = buildPeerSets(puzzle.variant, puzzle.constraints);
    if (highlightDigit > 0) {
      for (let i = 0; i < 81; i++) {
        if (displayValues[i] === highlightDigit) {
          for (const p of peers[i]) peerSet.add(p);
        }
      }
    } else if (selected.size === 1 && lastSelected >= 0) {
      for (const p of peers[lastSelected]) peerSet.add(p);
    }
  }

  // Active step overlays (for Solve Bulb Level >= 2 or Solver Playback)
  const activeStep = isPlayback ? solverOverlay!.step : hintLevel >= 2 ? hintStep : null;
  const showElims = isPlayback || (hintStep !== null && hintLevel >= 3);
  const focusSet = new Set<number>(activeStep?.focusCells ?? []);
  const secondarySet = new Set<number>(activeStep?.secondaryCells ?? []);
  const colorASet = new Set<number>(activeStep?.colorGroups?.a ?? []);
  const colorBSet = new Set<number>(activeStep?.colorGroups?.b ?? []);

  // Build map of candidate eliminations per cell for red strikethrough preview
  const elimMap = new Map<number, Set<number>>();
  if (showElims && activeStep) {
    for (const e of activeStep.eliminations) {
      const s = elimMap.get(e.cell) ?? new Set<number>();
      s.add(e.digit);
      elimMap.set(e.cell, s);
    }
  }

  const hlBit = highlightDigit > 0 ? 1 << (highlightDigit - 1) : 0;

  for (let i = 0; i < 81; i++) {
    const el = cellEls[i];
    const val = displayValues[i];
    const isGiven = puzzle.givens[i] > 0;
    const isSel = !isPlayback && selected.has(i);
    const isPeer = peerSet.has(i);
    const isSame = highlightDigit > 0 && val === highlightDigit;
    const isOccupiedBlocked = !isPlayback && highlightDigit > 0 && val > 0 && !isSame;
    const isMarkMatch =
      !isPlayback &&
      hlBit !== 0 &&
      val === 0 &&
      !isPeer &&
      ((board.corners[i] | board.centers[i]) & hlBit) !== 0;
    const isConflict = errors.has(i);
    const isRejected = !isPlayback && rejectedCell === i;
    const isMarkWarning = !isPlayback && Boolean(markWarningCells?.has(i));

    el.className = 'cell';
    if (isGiven) el.classList.add('is-given');
    else if (val > 0) el.classList.add('is-user');
    if (isPeer || isOccupiedBlocked) el.classList.add('is-peer');
    if (isSame) el.classList.add('is-same-digit');
    else if (isMarkMatch) el.classList.add('is-mark-match');
    if (colorASet.has(i)) el.classList.add('is-hint-color-a');
    else if (colorBSet.has(i)) el.classList.add('is-hint-color-b');
    else if (focusSet.has(i)) el.classList.add('is-hint-focus');
    else if (secondarySet.has(i)) el.classList.add('is-hint-secondary');
    if (isMarkWarning) el.classList.add('is-mark-warning');
    if (isSel) el.classList.add('is-selected');
    if (isConflict) el.classList.add('is-conflict');
    if (isRejected) el.classList.add('is-rejected');

    // Update multi-color background layer
    const colorLayer = el.children[0] as HTMLElement;
    colorLayer.style.background = isPlayback ? 'none' : buildMultiColorBg(board.colors[i]);

    // Update content container (index 2: after colorLayer and stateLayer)
    const contentHost = el.children[2] as HTMLElement;

    if (val > 0) {
      contentHost.className = 'cell-value';
      contentHost.textContent = String(val);
    } else if (isPlayback && solverOverlay) {
      // Solver playback renders live logical candidates in center with eliminated digits struck through
      const digits = maskToDigits(solverOverlay.cands[i]);
      const elimSet = elimMap.get(i);
      contentHost.className = digits.length >= 6 ? 'center-marks dense' : 'center-marks';
      contentHost.innerHTML = digits
        .map((d) => {
          const cls = elimSet?.has(d) ? 'mark-elim' : '';
          return `<span class="${cls}">${d}</span>`;
        })
        .join('');
    } else {
      // Normal play mode: Dual CTC Pencil Marks (Snyder Corners + Center Candidates)
      const cornerDigits = maskToDigits(board.corners[i]);
      const centerDigits = maskToDigits(board.centers[i]);
      const elimSet = elimMap.get(i);

      // If Level 3 hint eliminates a digit not currently in user's center marks, still show it in red strike!
      const mergedCenter = [...centerDigits];
      if (elimSet) {
        for (const d of elimSet) {
          if (!mergedCenter.includes(d)) mergedCenter.push(d);
        }
        mergedCenter.sort((a, b) => a - b);
      }

      contentHost.className = 'cell-marks-wrap';
      let html = '';

      if (cornerDigits.length > 0) {
        html += `<div class="corner-marks">${cornerDigits
          .map((d, idx) => {
            const slot = CORNER_SLOTS[idx] ?? 'pos-mc';
            const cls = elimSet?.has(d)
              ? 'mark-elim'
              : highlightDigit === d
                ? 'mark-hl'
                : '';
            return `<span class="corner-mark ${slot} ${cls}">${d}</span>`;
          })
          .join('')}</div>`;
      }

      if (mergedCenter.length > 0) {
        const dense = mergedCenter.length >= 6 ? ' dense' : '';
        html += `<div class="center-marks${dense}">${mergedCenter
          .map((d) => {
            const cls = elimSet?.has(d)
              ? 'mark-elim'
              : highlightDigit === d
                ? 'mark-hl'
                : '';
            return `<span class="${cls}">${d}</span>`;
          })
          .join('')}</div>`;
      }

      contentHost.innerHTML = html;
    }
  }
}
