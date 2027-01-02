import './styles.css';
import { solveFast } from './engine/backtrack';
import { getPureCoachAdvice } from './engine/coachGuide';
import { generatePuzzle } from './engine/generator';
import {
  analyzeKillerCage,
  buildPeerSets,
  digitBit,
  rcName,
} from './engine/geometry';
import {
  createSolverContext,
  createSolverState,
  getCoachHint,
  solveHuman,
} from './engine/humanSolver';
import {
  parsePuzzleString,
  serializePuzzleString,
} from './engine/presets';
import {
  DIFFICULTY_META,
  VARIANT_META,
} from './engine/types';
import type {
  DifficultyTier,
  PuzzleDefinition,
  VariantType,
} from './engine/types';
import {
  renderConstraintsSVG,
  renderHintsSVG,
  updateGridCells,
} from './app/boardView';
import { renderMarkdownLite, renderModal } from './app/modals';
import type { ModalKind } from './app/modals';
import {
  createInitialScoreState,
  finalizeCompletionScore,
  getParTimeSeconds,
  getStreakMultiplier,
  scoreCorrectPlacement,
  scoreHintPenalty,
  scoreMistakePenalty,
} from './app/scoring';
import type { PuzzleScoreState, ScoreEvent } from './app/scoring';
import {
  bufferKey,
  buildSolverPlayback,
  checkMarksSanity,
  cloneSnapshot,
  convertCornerMarksToCenter,
  createEmptySnapshot,
  formatTime,
  loadPuzzleBuffer,
  loadSession,
  loadSettings,
  loadStats,
  PuzzleWorkerClient,
  savePuzzleBuffer,
  saveSession,
  saveSettings,
  saveStats,
} from './app/state';
import type {
  AppSettings,
  AppStats,
  BoardSnapshot,
  Checkpoint,
  InputMode,
  MarksSanityReport,
  SolverPlaybackState,
  ThemeMode,
  UnifiedHelperState,
} from './app/state';

const APP_VERSION = 'v9';

const THEME_META_COLOR: Record<ThemeMode, string> = {
  paper: '#f5f2e9',
  sepia: '#ebe2ce',
  dark: '#121417',
};

const COLOR_LABELS = ['Gray', 'Rose', 'Apricot', 'Butter', 'Sage', 'Aqua', 'Sky', 'Lilac', 'Pink'];

class CrypticGridApp {
  private root: HTMLElement;
  private worker = new PuzzleWorkerClient();

  private settings: AppSettings = loadSettings();
  private stats: AppStats = loadStats();
  private buffer: Record<string, PuzzleDefinition[]> = loadPuzzleBuffer();
  private warmingKeys = new Set<string>();

  private puzzle!: PuzzleDefinition;
  private board!: BoardSnapshot;
  private score: PuzzleScoreState = createInitialScoreState();
  private undoStack: BoardSnapshot[] = [];
  private redoStack: BoardSnapshot[] = [];
  private checkpoints: Checkpoint[] = [];
  private crossedCombos: Record<string, boolean> = {};

  private selected = new Set<number>([40]);
  private lastSelected = 40;
  private mode: InputMode = 'normal';
  private lastMarkMode: 'corner' | 'center' = 'corner';
  private autoSwitchedFromDigit = false;
  private multiLock = false;
  private activeDigit = 0;
  private scanDigit = 0;

  private elapsedSec = 0;
  private paused = false;
  private completed = false;
  private loadingPuzzle = false;
  private loadingLabel = '';

  // Single unified progressive helper: Free Coaching (Stages 1–2) -> Push to Spotlight / Solution (Stages 3–4)
  private helper: UnifiedHelperState = {
    active: false,
    stage: 1,
    maxPaidStage: 0,
    advice: null,
    step: null,
  };
  private markCheckReport: MarksSanityReport | null = null;

  private lastScoreEvent: ScoreEvent | null = null;
  private scoreEventTimer: number | null = null;
  private rejectedCell: number | undefined = undefined;
  private rejectedTimer: number | null = null;

  private playback: SolverPlaybackState | null = null;
  private playbackTimer: number | null = null;

  private modal: ModalKind = null;
  private pickerVariant: VariantType = 'classic';
  private pickerDifficulty: DifficultyTier = 'medium';
  private guideQuery = '';
  private guideTier: DifficultyTier | 'all' = 'all';
  private customGrid = new Array<number>(81).fill(0);
  private customSelected = 0;
  private customText = '';
  private customVariant: 'classic' | 'anti-knight' | 'anti-king' | 'diagonal' = 'classic';
  private customError = '';
  private customBusy = false;

  // Drag multi-select pointer tracking
  private isDragging = false;
  private lastTapCell = -1;
  private lastTapTime = 0;

  // Cached DOM references
  private cellEls: HTMLElement[] = [];
  private svgConstraints!: SVGSVGElement;
  private svgHints!: SVGSVGElement;
  private boardShell!: HTMLElement;
  private scoreHudEl!: HTMLElement;
  private pauseVeil!: HTMLElement;
  private loadingVeil!: HTMLElement;
  private loadingTextEl!: HTMLElement;
  private timerEl!: HTMLElement;
  private brandTitleEl!: HTMLElement;
  private tierChipEl!: HTMLElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private hintBtn!: HTMLButtonElement;
  private contextHost!: HTMLElement;
  private controlsHost!: HTMLElement;
  private modalHost!: HTMLElement;
  private toastEl!: HTMLElement;
  private toastTimer: number | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.applyTheme(this.settings.theme);
    this.buildShell();
    this.initPuzzle();
    this.bindGlobalEvents();
    this.startClock();
    this.registerServiceWorker();
  }

  private registerServiceWorker(): void {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        window.location.reload();
      });

      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          reg.update().catch(() => undefined);
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              reg.update().catch(() => undefined);
            }
          });
        })
        .catch(() => undefined);
    }
  }

  private applyTheme(theme: ThemeMode): void {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('#theme-color-meta');
    if (meta) meta.setAttribute('content', THEME_META_COLOR[theme]);
  }

  private buildShell(): void {
    this.root.innerHTML = `
      <header class="topbar">
        <div class="topbar-left">
          <button class="brand-pill" id="btn-open-categories" aria-label="Choose category and difficulty">
            <span class="brand-title" id="brand-title">Classic</span>
            <span class="tier-chip" id="tier-chip">Medium</span>
          </button>
          <button class="icon-btn" id="btn-open-rules" aria-label="Puzzle rules and info" title="Rules & Info">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 10v6M12 7h.01"/></svg>
          </button>
        </div>
        <div class="topbar-right">
          <button class="timer-btn" id="btn-timer" aria-label="Pause or resume timer">00:00</button>
          <button class="icon-btn" id="btn-undo" aria-label="Undo" title="Undo">
            <svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>
          </button>
          <button class="icon-btn" id="btn-redo" aria-label="Redo" title="Redo">
            <svg viewBox="0 0 24 24"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg>
          </button>
          <button class="icon-btn" id="btn-coach-hint" aria-label="CTC Coach & Hint" title="Coach & Hint (Starts spoiler-free)">
            <svg viewBox="0 0 24 24"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2h6c0-.8.4-1.5 1-2A7 7 0 0 0 12 2z"/></svg>
          </button>
          <button class="icon-btn" id="btn-open-settings" aria-label="Settings and stats" title="Settings & Stats">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>
        </div>
      </header>

      <h1 class="sr-only">CrypticGrid — Cracking the Cryptic Style Infinite Sudoku</h1>

      <main class="workspace">
        <section class="board-column">
          <div class="score-hud" id="score-hud" aria-live="polite"></div>
          <div class="board-shell" id="board-shell">
            <svg class="svg-constraints" id="svg-constraints" aria-hidden="true"></svg>
            <div class="grid-cells" id="grid-cells" role="grid" aria-label="9 by 9 Sudoku board"></div>
            <svg class="svg-hints" id="svg-hints" aria-hidden="true"></svg>
            <div class="board-pause-veil" id="pause-veil" style="display:none;">
              <strong style="font-family:Newsreader,serif; font-size:22px;">Paused</strong>
              <button class="mini-btn primary" id="btn-resume-veil" style="height:34px; padding:0 16px;">Resume Solving</button>
            </div>
            <div class="board-loading-veil" id="loading-veil" style="display:none;">
              <div class="spinner"></div>
              <div id="loading-text" style="font-size:13px; font-weight:600; color:var(--ink-primary);">Crafting puzzle…</div>
            </div>
          </div>
        </section>

        <section class="controls-column">
          <div id="context-host"></div>
          <div id="controls-host"></div>
        </section>
      </main>

      <div id="modal-host"></div>
      <div class="toast" id="toast" style="display:none;"></div>
    `;

    this.boardShell = this.root.querySelector('#board-shell')!;
    this.scoreHudEl = this.root.querySelector('#score-hud')!;
    this.svgConstraints = this.root.querySelector('#svg-constraints')!;
    this.svgHints = this.root.querySelector('#svg-hints')!;
    this.pauseVeil = this.root.querySelector('#pause-veil')!;
    this.loadingVeil = this.root.querySelector('#loading-veil')!;
    this.loadingTextEl = this.root.querySelector('#loading-text')!;
    this.timerEl = this.root.querySelector('#btn-timer')!;
    this.brandTitleEl = this.root.querySelector('#brand-title')!;
    this.tierChipEl = this.root.querySelector('#tier-chip')!;
    this.undoBtn = this.root.querySelector('#btn-undo')!;
    this.redoBtn = this.root.querySelector('#btn-redo')!;
    this.hintBtn = this.root.querySelector('#btn-coach-hint')!;
    this.contextHost = this.root.querySelector('#context-host')!;
    this.controlsHost = this.root.querySelector('#controls-host')!;
    this.modalHost = this.root.querySelector('#modal-host')!;
    this.toastEl = this.root.querySelector('#toast')!;

    // Build 81 reusable grid cells once
    const gridEl = this.root.querySelector('#grid-cells')!;
    this.cellEls = [];
    for (let i = 0; i < 81; i++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.index = String(i);
      cell.dataset.row = String((i / 9) | 0);
      cell.dataset.col = String(i % 9);
      cell.setAttribute('role', 'gridcell');

      const colorLayer = document.createElement('div');
      colorLayer.className = 'cell-color-layer';
      const stateLayer = document.createElement('div');
      stateLayer.className = 'cell-state-layer';
      const content = document.createElement('div');

      cell.append(colorLayer, stateLayer, content);
      gridEl.appendChild(cell);
      this.cellEls.push(cell);
    }

    // Wire topbar buttons
    this.root.querySelector('#btn-open-categories')!.addEventListener('click', () => {
      this.pickerVariant = this.puzzle.variant;
      this.pickerDifficulty = this.puzzle.difficulty;
      this.openModal('categories');
    });
    this.root.querySelector('#btn-open-rules')!.addEventListener('click', () => {
      this.openModal('rules');
    });
    this.timerEl.addEventListener('click', () => this.togglePause());
    this.root.querySelector('#btn-resume-veil')!.addEventListener('click', () => this.togglePause());
    this.undoBtn.addEventListener('click', () => this.undo());
    this.redoBtn.addEventListener('click', () => this.redo());
    this.hintBtn.addEventListener('click', () => this.toggleUnifiedHelper());
    this.root.querySelector('#btn-open-settings')!.addEventListener('click', () => {
      this.openModal('settings');
    });

    // Wire smooth touch-native drag multi-select on the 9x9 grid
    gridEl.addEventListener('pointerdown', (e) => this.onGridPointerDown(e as PointerEvent));
    gridEl.addEventListener('pointermove', (e) => this.onGridPointerMove(e as PointerEvent));
    window.addEventListener('pointerup', () => {
      this.isDragging = false;
    });
  }

  private initPuzzle(): void {
    const params = new URLSearchParams(window.location.search);
    const sharedSeed = params.get('seed');
    if (sharedSeed) {
      const [v, d, s] = sharedSeed.split(':');
      if (v in VARIANT_META && d in DIFFICULTY_META && s) {
        const seedNum = parseInt(s, 36);
        if (!Number.isNaN(seedNum)) {
          const p = generatePuzzle(v as VariantType, d as DifficultyTier, seedNum);
          this.loadPuzzle(p);
          this.warmNearbyBuffers(p.variant, p.difficulty);
          return;
        }
      }
    }
    const sharedP = params.get('p');
    if (sharedP) {
      const givens = parsePuzzleString(sharedP);
      if (givens) {
        const fast = solveFast(givens, 'classic', {}, 2, 150000);
        if (fast.count >= 1) {
          const human = solveHuman(givens, 'classic', {}, { allowForcing: true });
          this.loadPuzzle({
            id: `shared-${Date.now()}`,
            seed: 0,
            variant: 'classic',
            difficulty: human.rating.maxTier,
            givens,
            solution: fast.solutions[0],
            constraints: {},
            rating: human.rating,
            isCustom: true,
          });
          return;
        }
      }
    }

    const saved = loadSession();
    if (saved) {
      this.puzzle = saved.puzzle;
      this.board = saved.board;
      this.score = saved.score ?? createInitialScoreState();
      this.checkpoints = saved.checkpoints ?? [];
      this.elapsedSec = saved.elapsedSec ?? 0;
      this.completed = saved.completed ?? false;
      this.crossedCombos = saved.crossedCombos ?? {};
      renderConstraintsSVG(this.svgConstraints, this.puzzle);
      this.renderAll();
      this.warmNearbyBuffers(this.puzzle.variant, this.puzzle.difficulty);
      return;
    }

    const first = generatePuzzle('classic', 'medium');
    this.loadPuzzle(first);
    this.warmNearbyBuffers('classic', 'medium');
  }

  private loadPuzzle(puzzle: PuzzleDefinition): void {
    if (this.playbackTimer !== null) {
      window.clearInterval(this.playbackTimer);
      this.playbackTimer = null;
    }
    this.playback = null;
    this.puzzle = puzzle;
    this.board = createEmptySnapshot(puzzle.givens);
    this.score = createInitialScoreState();
    this.lastScoreEvent = null;
    this.rejectedCell = undefined;
    this.undoStack = [];
    this.redoStack = [];
    this.checkpoints = [];
    this.crossedCombos = {};
    this.elapsedSec = 0;
    this.paused = false;
    this.completed = false;
    this.resetHelper();
    this.activeDigit = 0;
    this.scanDigit = 0;
    this.multiLock = false;
    this.autoSwitchedFromDigit = false;
    this.selected = new Set([puzzle.givens.findIndex((v) => v === 0) ?? 40]);
    if (this.selected.has(-1)) this.selected = new Set([40]);
    this.lastSelected = [...this.selected][0];

    renderConstraintsSVG(this.svgConstraints, this.puzzle);
    this.persist();
    this.renderAll();
  }

  private async requestNewPuzzle(variant: VariantType, difficulty: DifficultyTier): Promise<void> {
    this.modal = null;
    this.renderModalNow();

    const key = bufferKey(variant, difficulty);
    const queued = this.buffer[key];
    if (queued && queued.length > 0) {
      const next = queued.shift()!;
      savePuzzleBuffer(this.buffer);
      this.loadPuzzle(next);
      this.showToast(`New ${VARIANT_META[variant].shortName} (${DIFFICULTY_META[difficulty].shortLabel}) ready!`);
      this.warmBuffer(variant, difficulty);
      return;
    }

    this.loadingPuzzle = true;
    this.loadingLabel = `Crafting ${VARIANT_META[variant].name} (${DIFFICULTY_META[difficulty].label})…`;
    this.renderLoadingVeil();

    try {
      const puzzle = await this.worker.generate(variant, difficulty);
      this.loadingPuzzle = false;
      this.renderLoadingVeil();
      this.loadPuzzle(puzzle);
      this.showToast(`Fresh ${VARIANT_META[variant].shortName} puzzle crafted!`);
      this.warmNearbyBuffers(variant, difficulty);
    } catch {
      const puzzle = generatePuzzle(variant, difficulty);
      this.loadingPuzzle = false;
      this.renderLoadingVeil();
      this.loadPuzzle(puzzle);
    }
  }

  private warmNearbyBuffers(variant: VariantType, difficulty: DifficultyTier): void {
    this.warmBuffer(variant, difficulty);
    if (variant !== 'classic' || difficulty !== 'crazy') {
      setTimeout(() => this.warmBuffer('classic', 'crazy'), 1200);
    }
    if (variant !== 'killer') {
      setTimeout(() => this.warmBuffer('killer', 'medium'), 2600);
    }
  }

  private warmBuffer(variant: VariantType, difficulty: DifficultyTier): void {
    const key = bufferKey(variant, difficulty);
    const current = this.buffer[key] ?? [];
    if (current.length >= 2 || this.warmingKeys.has(key)) return;
    this.warmingKeys.add(key);

    this.worker
      .generate(variant, difficulty)
      .then((puzzle) => {
        const list = this.buffer[key] ?? [];
        list.push(puzzle);
        this.buffer[key] = list.slice(0, 2);
        savePuzzleBuffer(this.buffer);
      })
      .catch(() => undefined)
      .finally(() => {
        this.warmingKeys.delete(key);
      });
  }

  // ==========================================================================
  // POINTER & KEYBOARD INPUT (TOUCH MULTI-SELECT + CTC SHORTCUTS)
  // ==========================================================================

  private cellFromPoint(x: number, y: number): number {
    const rect = this.boardShell.getBoundingClientRect();
    const rx = (x - rect.left) / rect.width;
    const ry = (y - rect.top) / rect.height;
    if (rx < 0 || rx >= 1 || ry < 0 || ry >= 1) return -1;
    const col = Math.floor(rx * 9);
    const row = Math.floor(ry * 9);
    return row * 9 + col;
  }

  private onGridPointerDown(e: PointerEvent): void {
    if (this.paused || this.loadingPuzzle || this.playback?.active) return;
    const idx = this.cellFromPoint(e.clientX, e.clientY);
    if (idx < 0) return;

    e.preventDefault();

    if (this.settings.digitFirstMode && this.activeDigit > 0 && !this.multiLock && !e.shiftKey) {
      this.selected = new Set([idx]);
      this.lastSelected = idx;
      this.applyDigitInput(this.activeDigit);
      return;
    }

    const now = performance.now();
    const isDoubleTap = idx === this.lastTapCell && now - this.lastTapTime < 340;
    this.lastTapCell = idx;
    this.lastTapTime = now;

    if (isDoubleTap && this.board.values[idx] > 0) {
      const d = this.board.values[idx];
      this.activeDigit = this.activeDigit === d ? 0 : d;
      this.selected = new Set([idx]);
      this.lastSelected = idx;
      this.renderBoardAndControls();
      return;
    }

    this.isDragging = true;
    const additive = this.multiLock || e.shiftKey || e.metaKey || e.ctrlKey;
    const cellVal = this.board.values[idx];

    if (additive) {
      if (cellVal > 0 && this.mode !== 'color') {
        // Tapping a filled digit while multi-selecting pins/switches the grey-out scan digit
        const nextScan = this.scanDigit === cellVal ? 0 : cellVal;
        this.scanDigit = nextScan;
        this.selected.clear();
        this.isDragging = false;
        this.renderBoardAndControls();
        return;
      }
      if (cellVal > 0 && this.mode === 'color') {
        this.scanDigit = cellVal;
      }
      if (this.selected.has(idx) && (this.selected.size > 1 || this.scanDigit > 0)) {
        this.selected.delete(idx);
      } else {
        this.selected.add(idx);
      }
    } else {
      this.scanDigit = 0;
      this.selected = new Set([idx]);
      if (!this.settings.digitFirstMode) this.activeDigit = 0;
      if (this.autoSwitchedFromDigit && !this.multiLock) {
        this.mode = 'normal';
        this.autoSwitchedFromDigit = false;
      }
    }
    this.lastSelected = idx;
    this.renderBoardAndControls();
  }

  private onGridPointerMove(e: PointerEvent): void {
    if (!this.isDragging || this.paused || this.playback?.active) return;
    const idx = this.cellFromPoint(e.clientX, e.clientY);
    if (idx < 0 || this.selected.has(idx)) return;
    if (this.multiLock && this.scanDigit > 0 && this.mode !== 'color' && this.board.values[idx] > 0) {
      return;
    }
    this.selected.add(idx);
    this.lastSelected = idx;
    // Dragging across 2+ empty cells in Digit mode automatically switches to your last-used pencil mode!
    if (this.mode === 'normal') {
      let emptySelected = 0;
      for (const c of this.selected) {
        if (this.board.values[c] === 0) emptySelected++;
      }
      if (emptySelected >= 2) {
        this.mode = this.lastMarkMode;
        this.autoSwitchedFromDigit = true;
      }
    }
    this.renderBoardAndControls();
  }

  private bindGlobalEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (this.modal) {
        if (e.key === 'Escape') this.closeModal();
        return;
      }
      if (this.paused || this.loadingPuzzle) return;

      if (this.playback?.active) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          this.stepPlayback(1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          this.stepPlayback(-1);
        } else if (e.key === 'Escape') {
          this.stopPlayback();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        this.redo();
        return;
      }

      if (e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        const d = parseInt(e.key, 10);
        if (this.mode === 'color') this.applyColorInput(d);
        else this.applyDigitInput(d);
        return;
      }

      if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
        e.preventDefault();
        this.eraseSelected();
        return;
      }

      const lower = e.key.toLowerCase();
      if (lower === 'z') this.setMode('normal');
      else if (lower === 'x') this.setMode('corner');
      else if (lower === 'c') this.setMode('center');
      else if (lower === 'v') this.setMode('color');
      else if (lower === 'g' || lower === 'h') this.toggleUnifiedHelper();
      else if (lower === 'm') this.convertSelectedCorners('merge');
      else if (e.key === ' ') {
        e.preventDefault();
        const order: InputMode[] = ['normal', 'corner', 'center', 'color'];
        this.setMode(order[(order.indexOf(this.mode) + 1) % order.length]);
      } else if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        let r = (this.lastSelected / 9) | 0;
        let c = this.lastSelected % 9;
        if (e.key === 'ArrowUp') r = (r + 8) % 9;
        if (e.key === 'ArrowDown') r = (r + 1) % 9;
        if (e.key === 'ArrowLeft') c = (c + 8) % 9;
        if (e.key === 'ArrowRight') c = (c + 1) % 9;
        const nxt = r * 9 + c;
        if (!e.shiftKey && !this.multiLock) this.selected = new Set([nxt]);
        else this.selected.add(nxt);
        this.lastSelected = nxt;
        this.renderBoardAndControls();
      }
    });
  }

  // ==========================================================================
  // BOARD EDITING, WRONG-DIGIT GUARD & LIVE SCORING
  // ==========================================================================

  private pushUndo(): void {
    this.undoStack.push(cloneSnapshot(this.board));
    if (this.undoStack.length > 150) this.undoStack.shift();
    this.redoStack = [];
  }

  private setMode(m: InputMode): void {
    this.mode = m;
    if (m === 'corner' || m === 'center') {
      this.lastMarkMode = m;
    }
    // Manual mode change clears auto-switch restore unless still in Multi-select switching between corner/center
    if (!this.multiLock || m === 'normal' || m === 'color') {
      this.autoSwitchedFromDigit = false;
    }
    this.boardShell.dataset.inputMode = this.mode;
    this.renderControls();
  }

  private flashScoreEvent(ev: ScoreEvent): void {
    this.lastScoreEvent = ev;
    if (this.scoreEventTimer !== null) window.clearTimeout(this.scoreEventTimer);
    this.scoreEventTimer = window.setTimeout(() => {
      this.lastScoreEvent = null;
      this.renderScoreHud();
    }, 2400);
  }

  private triggerRejectedCell(cell: number): void {
    this.rejectedCell = cell;
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(35);
      } catch {
        // ignore unsupported vibration
      }
    }
    if (this.rejectedTimer !== null) window.clearTimeout(this.rejectedTimer);
    this.rejectedTimer = window.setTimeout(() => {
      this.rejectedCell = undefined;
      this.renderBoardAndControls();
    }, 420);
  }

  private applyDigitInput(d: number, modeOverride?: InputMode): void {
    if (this.selected.size === 0 || this.playback?.active) return;

    const editable = [...this.selected].filter((i) => this.puzzle.givens[i] === 0);
    if (editable.length === 0) return;

    this.markCheckReport = null;
    const bit = digitBit(d);
    let effectiveMode: InputMode = modeOverride ?? this.mode;

    // Zero-penalty safety guard: pressing a number with 2+ empty cells selected in Digit mode
    // automatically switches to Corner/Center marks instead of triggering an accidental mistake penalty!
    if (effectiveMode === 'normal') {
      const editableEmpty = editable.filter((i) => this.board.values[i] === 0);
      if (editableEmpty.length >= 2) {
        if (!modeOverride) {
          this.mode = this.lastMarkMode;
          this.autoSwitchedFromDigit = true;
          this.boardShell.dataset.inputMode = this.mode;
        }
        effectiveMode = this.lastMarkMode;
        this.showToast(
          `Switched to ${effectiveMode === 'corner' ? 'Corner' : 'Center'} marks (${editableEmpty.length} cells)`
        );
      }
    }

    if (effectiveMode === 'normal') {
      const hasSolution = this.puzzle.solution.length === 81;

      // Wrong-digit prevention guard!
      if (this.settings.preventWrongDigit && hasSolution) {
        const wrongTarget = editable.find(
          (i) =>
            !(this.board.values[i] === d && editable.length === 1) &&
            d !== this.puzzle.solution[i]
        );
        if (wrongTarget !== undefined) {
          this.triggerRejectedCell(wrongTarget);
          const ev = scoreMistakePenalty(this.score, this.puzzle);
          this.flashScoreEvent(ev);
          this.persist();
          this.renderAll();
          return;
        }
      }

      this.pushUndo();
      let changed = false;
      const { peers } = buildPeerSets(this.puzzle.variant, this.puzzle.constraints);

      for (const i of editable) {
        const nextVal = this.board.values[i] === d && editable.length === 1 ? 0 : d;
        if (this.board.values[i] !== nextVal) {
          this.board.values[i] = nextVal;
          this.board.eliminatedMasks[i] = 0;
          changed = true;
          if (nextVal > 0 && this.settings.autoCleanMarks) {
            for (const p of peers[i]) {
              this.board.corners[p] &= ~bit;
              this.board.centers[p] &= ~bit;
            }
          }
          if (nextVal > 0 && hasSolution) {
            if (nextVal === this.puzzle.solution[i]) {
              const ev = scoreCorrectPlacement(
                this.score,
                this.puzzle,
                this.board.values,
                i,
                nextVal
              );
              if (ev) this.flashScoreEvent(ev);
            } else {
              const ev = scoreMistakePenalty(this.score, this.puzzle);
              this.flashScoreEvent(ev);
            }
          }
        }
      }

      if (!changed) {
        this.undoStack.pop();
        return;
      }

      // Dismiss active helper card after placing a digit
      if (this.helper.active) {
        this.resetHelper();
      }

      this.checkCompletion();
      this.persist();
      this.renderAll();
      return;
    }

    // Pencil marks (Corner or Center)
    this.pushUndo();
    let changed = false;
    if (effectiveMode === 'corner') {
      const targets = editable.filter((i) => this.board.values[i] === 0);
      if (targets.length > 0) {
        const allHave = targets.every((i) => (this.board.corners[i] & bit) !== 0);
        for (const i of targets) {
          if (allHave) this.board.corners[i] &= ~bit;
          else this.board.corners[i] |= bit;
          changed = true;
        }
      }
    } else if (effectiveMode === 'center') {
      const targets = editable.filter((i) => this.board.values[i] === 0);
      if (targets.length > 0) {
        const allHave = targets.every((i) => (this.board.centers[i] & bit) !== 0);
        for (const i of targets) {
          if (allHave) this.board.centers[i] &= ~bit;
          else this.board.centers[i] |= bit;
          changed = true;
        }
      }
    }

    if (!changed) {
      this.undoStack.pop();
      return;
    }

    this.score.usedMarks = true;
    this.persist();
    this.renderAll();
  }

  private applyColorInput(colorId: number): void {
    if (this.selected.size === 0 || this.playback?.active) return;
    this.pushUndo();
    const cells = [...this.selected];

    if (colorId === 0) {
      for (const i of cells) this.board.colors[i] = [];
    } else {
      this.score.usedMarks = true;
      const allHave = cells.every((i) => this.board.colors[i].includes(colorId));
      for (const i of cells) {
        if (allHave) {
          this.board.colors[i] = this.board.colors[i].filter((c) => c !== colorId);
        } else if (!this.board.colors[i].includes(colorId)) {
          this.board.colors[i] = [...this.board.colors[i].slice(-3), colorId];
        }
      }
    }

    this.persist();
    this.renderAll();
  }

  private eraseSelected(): void {
    if (this.selected.size === 0 || this.playback?.active) return;
    this.pushUndo();
    let changed = false;

    for (const i of this.selected) {
      if (this.mode === 'color') {
        if (this.board.colors[i].length > 0) {
          this.board.colors[i] = [];
          changed = true;
        }
        continue;
      }
      if (this.puzzle.givens[i] === 0 && this.board.values[i] > 0) {
        this.board.values[i] = 0;
        changed = true;
      } else if (this.board.corners[i] !== 0 || this.board.centers[i] !== 0) {
        this.board.corners[i] = 0;
        this.board.centers[i] = 0;
        changed = true;
      } else if (this.board.colors[i].length > 0) {
        this.board.colors[i] = [];
        changed = true;
      }
    }

    if (!changed) {
      this.undoStack.pop();
      return;
    }

    this.persist();
    this.renderAll();
  }

  private undo(): void {
    if (this.undoStack.length === 0 || this.playback?.active) return;
    this.redoStack.push(cloneSnapshot(this.board));
    this.board = this.undoStack.pop()!;
    this.resetHelper();
    this.persist();
    this.renderAll();
  }

  private redo(): void {
    if (this.redoStack.length === 0 || this.playback?.active) return;
    this.undoStack.push(cloneSnapshot(this.board));
    this.board = this.redoStack.pop()!;
    this.resetHelper();
    this.persist();
    this.renderAll();
  }

  private checkCompletion(): void {
    if (this.completed) return;
    for (let i = 0; i < 81; i++) {
      if (this.board.values[i] === 0) return;
      if (this.puzzle.solution.length === 81 && this.board.values[i] !== this.puzzle.solution[i]) {
        return;
      }
    }

    this.completed = true;
    const key = bufferKey(this.puzzle.variant, this.puzzle.difficulty);
    const cur = this.stats.byKey[key] ?? {
      solved: 0,
      bestSec: null,
      totalSec: 0,
      bestScore: 0,
    };
    const prevAvgSec = cur.solved > 0 ? cur.totalSec / cur.solved : null;
    const prevBestSec = cur.bestSec;

    finalizeCompletionScore(
      this.score,
      this.puzzle,
      this.elapsedSec,
      prevAvgSec,
      prevBestSec
    );

    this.stats.totalSolved += 1;
    this.stats.streak += 1;
    this.stats.careerPoints += this.score.points;
    if (this.score.points > this.stats.highScore) {
      this.stats.highScore = this.score.points;
    }

    cur.solved += 1;
    cur.totalSec += this.elapsedSec;
    if (cur.bestSec === null || this.elapsedSec < cur.bestSec) {
      cur.bestSec = this.elapsedSec;
    }
    if (this.score.points > cur.bestScore) {
      cur.bestScore = this.score.points;
    }
    this.stats.byKey[key] = cur;
    saveStats(this.stats);
    this.persist();
    this.openModal('victory');
  }

  // ==========================================================================
  // UNIFIED PROGRESSIVE HELPER (FREE COACH -> PUSH TO SPOTLIGHT / SOLUTION)
  // ==========================================================================

  private resetHelper(): void {
    this.helper = {
      active: false,
      stage: 1,
      maxPaidStage: 0,
      advice: null,
      step: null,
    };
    this.markCheckReport = null;
  }

  private toggleUnifiedHelper(): void {
    if (this.playback?.active || this.paused) return;

    // Tapping the topbar button while already open simply closes the card (no accidental paid escalation!)
    if (this.helper.active) {
      this.resetHelper();
      this.renderAll();
      return;
    }

    // Check for any wrong entry (e.g. if Prevent Wrong Digits is turned off) before coaching
    if (this.puzzle.solution.length === 81) {
      for (let i = 0; i < 81; i++) {
        if (
          this.puzzle.givens[i] === 0 &&
          this.board.values[i] > 0 &&
          this.board.values[i] !== this.puzzle.solution[i]
        ) {
          this.helper = {
            active: true,
            stage: 1,
            maxPaidStage: 0,
            advice: null,
            step: null,
            conflictCell: i,
            message: `Hold on — your entry **${this.board.values[i]}** at **r${((i / 9) | 0) + 1}c${(i % 9) + 1}** conflicts with the puzzle’s unique solution! Fix it or revert to a Checkpoint before continuing.`,
          };
          this.renderAll();
          return;
        }
      }
    }

    const res = getCoachHint(this.puzzle, this.board.values, this.board.eliminatedMasks);
    if (res.kind === 'solved') {
      this.showToast('Board is already solved!');
      return;
    }
    if (res.kind === 'conflict') {
      this.helper = {
        active: true,
        stage: 1,
        maxPaidStage: 0,
        advice: null,
        step: null,
        conflictCell: res.cell,
        message: res.message,
      };
      this.renderAll();
      return;
    }

    const advice = getPureCoachAdvice(
      this.puzzle,
      this.board.values,
      this.board.corners,
      this.board.centers,
      this.board.colors,
      this.board.eliminatedMasks
    );

    if (advice.kind === 'advice') {
      this.score.coachUsed += 1;
    }

    this.helper = {
      active: true,
      stage: 1,
      maxPaidStage: 0,
      advice,
      step: res.kind === 'step' ? res.step : null,
    };
    this.persist();
    this.renderAll();
  }

  private setHelperStage(target: 1 | 2 | 3 | 4): void {
    if (!this.helper.active) return;

    // Charge transparently ONLY the first time the player pushes into Stage 3 (−35) or Stage 4 (−75)
    if (target === 3 && this.helper.maxPaidStage < 3) {
      this.helper.maxPaidStage = 3;
      const ev = scoreHintPenalty(this.score, 2);
      this.flashScoreEvent(ev);
    } else if (target === 4 && this.helper.maxPaidStage < 4) {
      this.helper.maxPaidStage = 4;
      const ev = scoreHintPenalty(this.score, 3);
      this.flashScoreEvent(ev);
    }

    this.helper.stage = target;
    this.persist();
    this.renderAll();
  }

  private applyHelperStep(): void {
    const step = this.helper.step;
    if (!step) return;

    this.pushUndo();
    const { peers } = buildPeerSets(this.puzzle.variant, this.puzzle.constraints);

    for (const p of step.placements) {
      this.board.values[p.cell] = p.digit;
      this.board.corners[p.cell] = 0;
      this.board.centers[p.cell] = 0;
      this.board.eliminatedMasks[p.cell] = 0;
      // Do not award player points for solver-applied placements!
      if (!this.score.scoredCells.includes(p.cell)) {
        this.score.scoredCells.push(p.cell);
      }
      const bit = digitBit(p.digit);
      for (const peer of peers[p.cell]) {
        this.board.corners[peer] &= ~bit;
        this.board.centers[peer] &= ~bit;
      }
    }

    for (const e of step.eliminations) {
      const bit = digitBit(e.digit);
      this.board.eliminatedMasks[e.cell] |= bit;
      this.board.corners[e.cell] &= ~bit;
      this.board.centers[e.cell] &= ~bit;
    }

    this.resetHelper();
    this.checkCompletion();
    this.persist();
    this.renderAll();
    this.showToast(`Applied ${step.technique}`);
  }

  // ==========================================================================
  // STEP-BY-STEP CTC SOLVER PLAYBACK MODE
  // ==========================================================================

  private startPlaybackForPuzzle(puzzle: PuzzleDefinition, human: ReturnType<typeof solveHuman>): void {
    this.loadPuzzle(puzzle);
    this.playback = buildSolverPlayback(puzzle.givens, puzzle.variant, puzzle.constraints, human);
    this.modal = null;
    this.renderModalNow();
    this.renderAll();
    this.showToast(`Human Solver ready: ${human.steps.length} logical steps`);
  }

  private stepPlayback(delta: number): void {
    if (!this.playback) return;
    const maxIdx = this.playback.steps.length;
    const nextIdx = Math.max(0, Math.min(maxIdx, this.playback.index + delta));
    this.playback.index = nextIdx;
    this.playback.previewStepIndex =
      nextIdx < this.playback.steps.length ? nextIdx : this.playback.steps.length - 1;
    this.renderAll();
  }

  private toggleAutoPlay(): void {
    if (!this.playback) return;
    this.playback.playing = !this.playback.playing;
    if (this.playbackTimer !== null) {
      window.clearInterval(this.playbackTimer);
      this.playbackTimer = null;
    }
    if (this.playback.playing) {
      this.playbackTimer = window.setInterval(() => {
        if (!this.playback || !this.playback.playing) return;
        if (this.playback.index >= this.playback.steps.length) {
          this.playback.playing = false;
          if (this.playbackTimer !== null) {
            window.clearInterval(this.playbackTimer);
            this.playbackTimer = null;
          }
          this.renderAll();
          return;
        }
        this.stepPlayback(1);
      }, 1100);
    }
    this.renderAll();
  }

  private stopPlayback(): void {
    if (this.playbackTimer !== null) {
      window.clearInterval(this.playbackTimer);
      this.playbackTimer = null;
    }
    this.playback = null;
    this.renderAll();
  }

  // ==========================================================================
  // RENDERING
  // ==========================================================================

  private renderAll(): void {
    const vMeta = VARIANT_META[this.puzzle.variant];
    const dMeta = DIFFICULTY_META[this.puzzle.difficulty];
    this.brandTitleEl.textContent = this.puzzle.title ?? vMeta.shortName;
    this.tierChipEl.textContent = dMeta.shortLabel;
    this.tierChipEl.dataset.tier = this.puzzle.difficulty;
    this.timerEl.textContent = this.paused ? 'PAUSED' : formatTime(this.elapsedSec);
    this.undoBtn.disabled = this.undoStack.length === 0 || Boolean(this.playback?.active);
    this.redoBtn.disabled = this.redoStack.length === 0 || Boolean(this.playback?.active);
    this.hintBtn.classList.toggle('coach-active', this.helper.active && this.helper.stage <= 2);
    this.hintBtn.classList.toggle('accent-active', this.helper.active && this.helper.stage >= 3);

    this.boardShell.classList.toggle('paused', this.paused);
    this.pauseVeil.style.display = this.paused ? 'flex' : 'none';
    this.renderScoreHud();
    this.renderLoadingVeil();
    this.renderBoardAndControls();
  }

  private renderScoreHud(): void {
    if (this.playback?.active) {
      this.scoreHudEl.style.display = 'none';
      return;
    }
    this.scoreHudEl.style.display = 'flex';
    const streakMult = getStreakMultiplier(this.score.streak);
    const key = bufferKey(this.puzzle.variant, this.puzzle.difficulty);
    const stat = this.stats.byKey[key];
    const targetLabel =
      stat && stat.solved > 0
        ? `Avg ${formatTime(Math.round(stat.totalSec / stat.solved))}`
        : `Par ${formatTime(getParTimeSeconds(this.puzzle.variant, this.puzzle.difficulty))}`;

    this.scoreHudEl.innerHTML = `
      <div class="score-hud-left">
        <span class="score-pts" id="hud-score">${this.score.points.toLocaleString()} pts</span>
        ${streakMult > 1 ? `<span class="flow-pill">Flow ×${streakMult}</span>` : ''}
        ${
          this.lastScoreEvent
            ? `<span class="score-delta-pop ${this.lastScoreEvent.kind}" id="hud-score-pop">${this.lastScoreEvent.label}</span>`
            : ''
        }
      </div>
      <div class="score-hud-right">
        <span class="mistake-pill${this.score.mistakes > 0 ? ' has-errors' : ''}" id="hud-mistakes">${this.score.mistakes} err</span>
        <span class="par-pill">${targetLabel}</span>
      </div>
    `;
  }

  private renderLoadingVeil(): void {
    this.loadingVeil.style.display = this.loadingPuzzle ? 'flex' : 'none';
    this.loadingTextEl.textContent = this.loadingLabel;
  }

  private renderBoardAndControls(): void {
    const playback = this.playback;
    const solverOverlay =
      playback && playback.active
        ? {
            values: playback.snapshots[playback.index].values,
            cands: playback.snapshots[playback.index].cands,
            step:
              playback.index < playback.steps.length
                ? playback.steps[playback.index]
                : null,
          }
        : undefined;

    const effectiveDigit = this.activeDigit > 0 ? this.activeDigit : this.scanDigit;
    const showSolverOverlay = this.helper.active && this.helper.stage >= 3;
    const mappedHintLevel: 1 | 2 | 3 =
      this.helper.stage === 4 ? 3 : this.helper.stage === 3 ? 2 : 1;

    const markWarningCells = this.markCheckReport
      ? new Set<number>([
          ...this.markCheckReport.missingCenterCells,
          ...this.markCheckReport.staleMarkCells,
        ])
      : undefined;

    updateGridCells(this.cellEls, {
      puzzle: this.puzzle,
      board: this.board,
      selected: this.selected,
      lastSelected: this.lastSelected,
      activeDigit: effectiveDigit,
      settings: this.settings,
      hintStep: showSolverOverlay ? this.helper.step : null,
      hintLevel: mappedHintLevel,
      conflictOverrideCell: this.helper.active ? this.helper.conflictCell : undefined,
      rejectedCell: this.rejectedCell,
      markWarningCells,
      solverOverlay,
    });

    if (solverOverlay) {
      renderHintsSVG(this.svgHints, solverOverlay.step, true);
    } else {
      renderHintsSVG(
        this.svgHints,
        showSolverOverlay ? this.helper.step : null,
        showSolverOverlay
      );
    }

    this.renderContextSlot();
    this.renderControls();
  }

  private renderContextSlot(): void {
    // 1. Solver Playback Transport & Explanation Card
    if (this.playback?.active) {
      const pb = this.playback;
      const step = pb.index < pb.steps.length ? pb.steps[pb.index] : null;
      const pct = pb.steps.length > 0 ? Math.round((pb.index / pb.steps.length) * 100) : 100;

      this.contextHost.innerHTML = `
        <div class="solver-bar">
          <div class="solver-bar-top">
            <div>
              <strong>CTC Human Solver</strong> · Step ${pb.index}/${pb.steps.length}
            </div>
            <div class="solver-controls">
              <button class="mini-btn" id="pb-start" ${pb.index === 0 ? 'disabled' : ''}>⏮</button>
              <button class="mini-btn" id="pb-prev" ${pb.index === 0 ? 'disabled' : ''}>◀</button>
              <button class="mini-btn primary" id="pb-next" ${pb.index >= pb.steps.length ? 'disabled' : ''}>Next ▶</button>
              <button class="mini-btn" id="pb-auto">${pb.playing ? 'Pause' : 'Auto'}</button>
              <button class="mini-btn" id="pb-exit">Exit</button>
            </div>
          </div>
          <div class="solver-progress-track">
            <div class="solver-progress-fill" style="width:${pct}%"></div>
          </div>
          ${
            step
              ? `
            <div style="font-size:12.5px; line-height:1.4;">
              <span class="coach-tag">Next Deduction:</span>
              <button class="coach-tech-btn" id="pb-open-guide">${step.technique}</button>
              <span class="tier-chip" data-tier="${step.tier}" style="margin-left:4px;">${DIFFICULTY_META[step.tier].shortLabel}</span>
              <div style="margin-top:4px; color:var(--ink-secondary);">${renderMarkdownLite(step.hints.level3)}</div>
            </div>
          `
              : `<div style="font-size:12.5px; color:var(--ink-primary); font-weight:600;">Solved completely via pure human logic!</div>`
          }
        </div>
      `;

      this.contextHost.querySelector('#pb-start')?.addEventListener('click', () => {
        pb.index = 0;
        this.renderAll();
      });
      this.contextHost.querySelector('#pb-prev')?.addEventListener('click', () =>
        this.stepPlayback(-1)
      );
      this.contextHost.querySelector('#pb-next')?.addEventListener('click', () =>
        this.stepPlayback(1)
      );
      this.contextHost.querySelector('#pb-auto')?.addEventListener('click', () =>
        this.toggleAutoPlay()
      );
      this.contextHost.querySelector('#pb-exit')?.addEventListener('click', () =>
        this.stopPlayback()
      );
      this.contextHost.querySelector('#pb-open-guide')?.addEventListener('click', () => {
        if (step) {
          this.guideQuery = step.technique;
          this.guideTier = 'all';
          this.openModal('guide');
        }
      });
      return;
    }

    // 2. Unified Progressive Helper Card:
    //    Stage 1 (Direction · Free) -> Stage 2 (Technique Explanation · Free + push to Spotlight)
    //    -> Stage 3 (Cell Spotlight · −35 + push to Solution) -> Stage 4 (Full Solution · −75 + Apply Step)
    if (this.helper.active) {
      // Conflict / error notice
      if (this.helper.message) {
        this.contextHost.innerHTML = `
          <div class="coach-card" id="unified-helper-card">
            <div class="coach-header">
              <span class="coach-tag">Coach Notice</span>
              <button class="mini-btn" id="helper-dismiss">Dismiss</button>
            </div>
            <div class="coach-body">${renderMarkdownLite(this.helper.message)}</div>
          </div>
        `;
        this.contextHost.querySelector('#helper-dismiss')?.addEventListener('click', () => {
          this.resetHelper();
          this.renderAll();
        });
        return;
      }

      const stage = this.helper.stage;
      const adv = this.helper.advice;
      const step = this.helper.step;

      if (stage <= 2 && adv) {
        const isExplanation = stage === 2;
        const canPushToCells = Boolean(step);
        const spotCostLabel = this.helper.maxPaidStage >= 3 ? 'Spotlight Cells' : 'Spotlight Cells (−35)';

        this.contextHost.innerHTML = `
          <div class="coach-card pure-coach" id="unified-helper-card">
            <div class="coach-header">
              <div class="coach-badge-row">
                <span class="coach-tag">${isExplanation ? 'Hint · Explanation (Free)' : 'Hint · Direction (Free)'}</span>
                <span class="tier-chip" style="background:rgba(15,118,110,0.14); color:var(--hint-strong-link);">${adv.broadHintLabel}</span>
              </div>
              <button class="mini-btn" id="helper-dismiss">Close</button>
            </div>
            <div class="coach-body">${renderMarkdownLite(isExplanation ? adv.strategy : adv.direction)}</div>
            ${
              !isExplanation
                ? `<div class="coach-habit-note">${renderMarkdownLite(adv.markingTip)}</div>`
                : ''
            }
            <div class="coach-actions">
              ${
                !isExplanation && adv.kind === 'advice'
                  ? `<button class="mini-btn primary" id="helper-to-stage2" style="background:var(--hint-strong-link);">Explain Technique (Free)</button>`
                  : ''
              }
              ${
                isExplanation
                  ? `<button class="mini-btn" id="helper-to-stage1">← Hint</button>`
                  : ''
              }
              ${
                isExplanation && adv.techniqueName
                  ? `<button class="mini-btn" id="helper-open-guide">Field Guide</button>`
                  : ''
              }
              ${
                isExplanation && canPushToCells
                  ? `<button class="mini-btn primary" id="helper-to-stage3">${spotCostLabel}</button>`
                  : ''
              }
            </div>
          </div>
        `;

        this.contextHost.querySelector('#helper-dismiss')?.addEventListener('click', () => {
          this.resetHelper();
          this.renderAll();
        });
        this.contextHost.querySelector('#helper-to-stage2')?.addEventListener('click', () =>
          this.setHelperStage(2)
        );
        this.contextHost.querySelector('#helper-to-stage1')?.addEventListener('click', () =>
          this.setHelperStage(1)
        );
        this.contextHost.querySelector('#helper-to-stage3')?.addEventListener('click', () =>
          this.setHelperStage(3)
        );
        this.contextHost.querySelector('#helper-open-guide')?.addEventListener('click', () => {
          this.guideQuery = adv.techniqueName ?? '';
          this.guideTier = 'all';
          this.openModal('guide');
        });
        return;
      }

      if (step) {
        const isSolution = stage === 4;
        const text = isSolution ? step.hints.level3 : step.hints.level2;
        const stageLabel = isSolution ? 'Solution · Ready to Apply' : 'Hint · Cell Spotlight';
        const solCostLabel =
          this.helper.maxPaidStage >= 4 ? 'Show Solution' : 'Convert to Solution (−75)';

        this.contextHost.innerHTML = `
          <div class="coach-card" id="unified-helper-card">
            <div class="coach-header">
              <div class="coach-badge-row">
                <span class="coach-tag">${stageLabel}</span>
                <button class="coach-tech-btn" id="helper-open-guide">${step.technique}</button>
              </div>
              <button class="mini-btn" id="helper-dismiss">Close</button>
            </div>
            <div class="coach-body">${renderMarkdownLite(text)}</div>
            <div class="coach-actions">
              ${
                !isSolution
                  ? `<button class="mini-btn" id="helper-to-stage2">← Back</button>
                     <button class="mini-btn primary" id="helper-to-stage4">${solCostLabel}</button>`
                  : `<button class="mini-btn primary" id="helper-apply-btn">Apply Step</button>`
              }
              <button class="mini-btn" id="helper-guide-btn">Learn Technique</button>
            </div>
          </div>
        `;

        this.contextHost.querySelector('#helper-dismiss')?.addEventListener('click', () => {
          this.resetHelper();
          this.renderAll();
        });
        this.contextHost.querySelector('#helper-to-stage2')?.addEventListener('click', () =>
          this.setHelperStage(2)
        );
        this.contextHost.querySelector('#helper-to-stage4')?.addEventListener('click', () =>
          this.setHelperStage(4)
        );
        this.contextHost.querySelector('#helper-apply-btn')?.addEventListener('click', () =>
          this.applyHelperStep()
        );
        const openDoc = () => {
          this.guideQuery = step.technique;
          this.guideTier = 'all';
          this.openModal('guide');
        };
        this.contextHost.querySelector('#helper-open-guide')?.addEventListener('click', openDoc);
        this.contextHost.querySelector('#helper-guide-btn')?.addEventListener('click', openDoc);
        return;
      }
    }

    // 3. Spoiler-Free "Check My Marks" Sanity Report Card
    if (
      this.markCheckReport &&
      (this.markCheckReport.missingCenterCells.length > 0 ||
        this.markCheckReport.staleMarkCells.length > 0)
    ) {
      const rep = this.markCheckReport;
      const parts: string[] = [];
      if (rep.missingCenterCells.length > 0) {
        const list = rep.missingCenterCells.slice(0, 5).map(rcName).join(', ');
        const extra = rep.missingCenterCells.length > 5 ? ` (+${rep.missingCenterCells.length - 5} more)` : '';
        parts.push(
          `**${rep.missingCenterCells.length} cell${rep.missingCenterCells.length > 1 ? 's' : ''}** (${list}${extra}) have Center marks missing their true candidate.`
        );
      }
      if (rep.staleMarkCells.length > 0) {
        parts.push(
          `**${rep.staleMarkCells.length} cell${rep.staleMarkCells.length > 1 ? 's' : ''}** contain stale pencil marks already placed in a peer.`
        );
      }

      this.contextHost.innerHTML = `
        <div class="coach-card" id="mark-check-card" style="border-left-color:#d97706;">
          <div class="coach-header">
            <span class="coach-tag" style="color:#b45309;">Marks Check · No Spoilers</span>
            <button class="mini-btn" id="mark-check-dismiss">Close</button>
          </div>
          <div class="coach-body">${renderMarkdownLite(parts.join(' '))}</div>
          ${
            rep.staleMarkCells.length > 0
              ? `<div class="coach-actions">
                   <button class="mini-btn primary" id="btn-clean-stale-marks">Clean Stale Marks</button>
                 </div>`
              : ''
          }
        </div>
      `;

      this.contextHost.querySelector('#mark-check-dismiss')?.addEventListener('click', () => {
        this.markCheckReport = null;
        this.renderBoardAndControls();
      });
      this.contextHost.querySelector('#btn-clean-stale-marks')?.addEventListener('click', () =>
        this.cleanStaleMarks()
      );
      return;
    }

    // 4. Killer Cage Combinations Helper Strip + Contextual Corner -> Center Pill
    let htmlParts: string[] = [];
    let hasKillerCombos = false;

    if (this.puzzle.variant === 'killer' && this.puzzle.constraints.cages && this.lastSelected >= 0) {
      const cageIdx = this.puzzle.constraints.cages.findIndex((cg) =>
        cg.cells.includes(this.lastSelected)
      );
      if (cageIdx >= 0) {
        const cage = this.puzzle.constraints.cages[cageIdx];
        const ctx = createSolverContext(this.puzzle.variant, this.puzzle.constraints);
        const st = createSolverState(this.board.values, ctx);
        const analysis = analyzeKillerCage(cage, st.values, st.cands);

        if (analysis.emptyCells.length > 0) {
          hasKillerCombos = true;
          const combosHtml =
            analysis.validCombos.length === 0
              ? `<span style="color:var(--conflict-ink); font-weight:600;">No valid sum combinations!</span>`
              : analysis.validCombos
                  .slice(0, 14)
                  .map((combo) => {
                    const key = `${cageIdx}:${combo.join('')}`;
                    const crossed = this.crossedCombos[key] ? ' crossed' : '';
                    return `<button class="killer-combo-chip${crossed}" data-combo-key="${key}">${combo.join('+')}</button>`;
                  })
                  .join('');

          htmlParts.push(`
            <div class="killer-bar">
              <span class="killer-bar-label">Cage ${cage.sum} (${analysis.remainingSum} in ${analysis.emptyCells.length}):</span>
              ${combosHtml}
            </div>
          `);
        }
      }
    }

    // 5. Contextual 1-Tap Corner -> Center Pill (shows only when selected empty cells have corner marks)
    const cornerTargets = [...this.selected].filter(
      (i) => this.board.values[i] === 0 && this.board.corners[i] !== 0
    );
    if (cornerTargets.length > 0) {
      const hasExistingCenters = cornerTargets.some((i) => this.board.centers[i] !== 0);
      const countLabel =
        cornerTargets.length === 1 ? '1 cell' : `${cornerTargets.length} cells`;
      htmlParts.push(`
        <div class="marks-convert-bar" id="marks-convert-bar">
          <span><strong>Corner marks</strong> (${countLabel})</span>
          <div class="marks-convert-actions">
            <button class="mini-btn primary" id="btn-corner-to-center-merge">${hasExistingCenters ? 'Merge → Center' : 'Corner → Center'}</button>
            ${
              hasExistingCenters
                ? `<button class="mini-btn" id="btn-corner-to-center-replace">Replace</button>`
                : ''
            }
          </div>
        </div>
      `);
    }

    this.contextHost.innerHTML = htmlParts.join('');

    if (hasKillerCombos) {
      this.contextHost.querySelectorAll<HTMLElement>('[data-combo-key]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.comboKey!;
          this.crossedCombos[k] = !this.crossedCombos[k];
          this.persist();
          this.renderContextSlot();
        });
      });
    }

    if (cornerTargets.length > 0) {
      this.contextHost
        .querySelector('#btn-corner-to-center-merge')
        ?.addEventListener('click', () => this.convertSelectedCorners('merge'));
      this.contextHost
        .querySelector('#btn-corner-to-center-replace')
        ?.addEventListener('click', () => this.convertSelectedCorners('replace'));
    }
  }

  private convertSelectedCorners(mode: 'merge' | 'replace'): void {
    if (this.selected.size === 0 || this.playback?.active) return;
    const hasTargets = [...this.selected].some(
      (i) => this.board.values[i] === 0 && this.board.corners[i] !== 0
    );
    if (!hasTargets) return;

    this.pushUndo();
    const count = convertCornerMarksToCenter(this.board, this.selected, mode);
    if (count === 0) {
      this.undoStack.pop();
      return;
    }

    this.score.usedMarks = true;
    this.persist();
    this.renderAll();
    const verb = mode === 'replace' ? 'Replaced center with corners' : 'Moved corners → center';
    this.showToast(`${verb} (${count} cell${count > 1 ? 's' : ''})`);
  }

  private renderControls(): void {
    if (this.playback?.active) {
      this.controlsHost.innerHTML = '';
      return;
    }

    const placedCounts = new Array<number>(10).fill(0);
    for (let i = 0; i < 81; i++) {
      const v = this.board.values[i];
      if (v >= 1 && v <= 9) placedCounts[v]++;
    }

    const modeBar = `
      <div class="mode-bar">
        <button class="mode-btn${this.mode === 'normal' ? ' active' : ''}" data-mode="normal" id="mode-normal">Digit</button>
        <button class="mode-btn${this.mode === 'corner' ? ' active' : ''}" data-mode="corner" id="mode-corner">Corner</button>
        <button class="mode-btn${this.mode === 'center' ? ' active' : ''}" data-mode="center" id="mode-center">Center</button>
        <button class="mode-btn${this.mode === 'color' ? ' active' : ''}" data-mode="color" id="mode-color">Color</button>
        <button class="mode-btn compact-tool${this.multiLock ? ' tool-on' : ''}" id="btn-multi-lock" title="Multi-select lock" aria-label="Toggle multi-select">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 17.5h7M17.5 14v7"/></svg>
        </button>
        <button class="mode-btn compact-tool" id="btn-erase" title="Erase selected" aria-label="Erase">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"/><line x1="18" y1="9" x2="12" y2="15"/><line x1="12" y1="9" x2="18" y2="15"/></svg>
        </button>
      </div>
    `;

    this.boardShell.dataset.inputMode = this.mode;

    const padHtml =
      this.mode === 'color'
        ? `
          <div class="color-pad">
            ${COLOR_LABELS.map(
              (lbl, idx) =>
                `<button class="color-swatch-btn" style="background:var(--c${idx + 1});" data-color-id="${idx + 1}" id="swatch-${idx + 1}">${lbl}</button>`
            ).join('')}
            <button class="color-swatch-btn clear-swatch" data-color-id="0" id="swatch-clear">Clear</button>
          </div>
        `
        : `
          <div class="keypad mode-${this.mode}">
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9]
              .map((d) => {
                const rem = Math.max(0, 9 - placedCounts[d]);
                const isDone = rem === 0 && this.mode === 'normal';
                const isActive = (this.activeDigit > 0 ? this.activeDigit : this.scanDigit) === d;
                return `
                  <button class="key-btn${isDone ? ' digit-done' : ''}${isActive ? ' digit-active' : ''}" data-digit="${d}" id="key-${d}">
                    <span class="key-num">${d}</span>
                    ${this.settings.showRemainingCounts ? `<span class="key-rem">${rem}</span>` : ''}
                  </button>
                `;
              })
              .join('')}
          </div>
        `;

    const utilRow = `
      <div class="utility-row">
        <button class="util-btn" id="util-new">Categories</button>
        <button class="util-btn" id="util-solver">CTC Solver</button>
        <button class="util-btn" id="util-checkpoints">Marks & Saves</button>
        <button class="util-btn" id="util-guide">Field Guide</button>
      </div>
    `;

    this.controlsHost.innerHTML = modeBar + padHtml + utilRow;

    this.controlsHost.querySelectorAll<HTMLElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => this.setMode(btn.dataset.mode as InputMode));
    });
    this.controlsHost.querySelector('#btn-multi-lock')?.addEventListener('click', () => {
      const turningOn = !this.multiLock;
      this.multiLock = turningOn;
      if (turningOn) {
        if (this.mode === 'normal') {
          this.mode = this.lastMarkMode;
          this.autoSwitchedFromDigit = true;
        }
        const curDigit =
          this.activeDigit > 0
            ? this.activeDigit
            : this.lastSelected >= 0
              ? this.board.values[this.lastSelected]
              : 0;
        if (curDigit > 0) {
          this.scanDigit = curDigit;
          // Clear the filled reference cell from selection in Digit/Corner/Center mode so empty cells can be cleanly multi-selected
          if (
            this.mode !== 'color' &&
            this.selected.size === 1 &&
            this.lastSelected >= 0 &&
            this.board.values[this.lastSelected] === curDigit
          ) {
            this.selected.clear();
          }
        }
      } else {
        this.scanDigit = 0;
        if (this.autoSwitchedFromDigit) {
          this.mode = 'normal';
          this.autoSwitchedFromDigit = false;
        }
      }
      this.renderBoardAndControls();
    });
    this.controlsHost.querySelector('#btn-erase')?.addEventListener('click', () =>
      this.eraseSelected()
    );

    if (this.mode === 'color') {
      this.controlsHost.querySelectorAll<HTMLElement>('[data-color-id]').forEach((btn) => {
        btn.addEventListener('click', () =>
          this.applyColorInput(Number(btn.dataset.colorId))
        );
      });
    } else {
      this.controlsHost.querySelectorAll<HTMLElement>('[data-digit]').forEach((btn) => {
        const d = Number(btn.dataset.digit);
        let lpTimer: number | null = null;
        let longPressed = false;
        let pointerActive = false;

        const clearLp = () => {
          if (lpTimer !== null) {
            window.clearTimeout(lpTimer);
            lpTimer = null;
          }
        };

        btn.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 && e.pointerType === 'mouse') return;
          pointerActive = true;
          longPressed = false;
          clearLp();
          lpTimer = window.setTimeout(() => {
            if (!pointerActive) return;
            longPressed = true;
            btn.classList.add('long-press-pop');
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
              try {
                navigator.vibrate(18);
              } catch {
                // ignore
              }
            }
            const emptyTargets = [...this.selected].filter(
              (i) => this.puzzle.givens[i] === 0 && this.board.values[i] === 0
            );
            if (emptyTargets.length === 0) {
              // No empty cells selected -> pin/toggle full-digit scan & pencil-mark spotlight
              this.scanDigit = this.scanDigit === d ? 0 : d;
              this.renderBoardAndControls();
              this.showToast(
                this.scanDigit ? `Scanning digit ${d}` : 'Digit scan cleared'
              );
            } else if (
              (this.mode === 'corner' || this.mode === 'center') &&
              emptyTargets.length === 1
            ) {
              // Long-press in Corner/Center mode -> quick-place Big Digit without leaving pencil mode!
              this.applyDigitInput(d, 'normal');
            } else if (this.mode === 'normal') {
              // Long-press in Digit mode -> quick-toggle Snyder Corner mark without leaving Digit mode!
              this.applyDigitInput(d, 'corner');
            } else {
              // Multi-selected empty cells in Corner/Center -> toggle scanDigit cleanly
              this.scanDigit = this.scanDigit === d ? 0 : d;
              this.renderBoardAndControls();
            }
          }, 380);
        });

        btn.addEventListener('pointerup', () => {
          clearLp();
          if (!pointerActive) return;
          pointerActive = false;
          if (longPressed) return;

          if (this.settings.digitFirstMode) {
            this.activeDigit = this.activeDigit === d ? 0 : d;
            this.renderBoardAndControls();
            return;
          }

          const editable = [...this.selected].filter((i) => this.puzzle.givens[i] === 0);
          const hasEditableForMode =
            this.mode === 'normal'
              ? editable.length > 0
              : editable.some((i) => this.board.values[i] === 0);

          if (!hasEditableForMode) {
            // No editable cell selected -> tap keypad digit directly to scan & spotlight all placed + marked instances!
            this.scanDigit = this.scanDigit === d ? 0 : d;
            this.renderBoardAndControls();
            return;
          }

          this.applyDigitInput(d);
        });

        btn.addEventListener('pointerleave', () => {
          pointerActive = false;
          clearLp();
        });
        btn.addEventListener('pointercancel', () => {
          pointerActive = false;
          clearLp();
        });
        // Prevent mobile browser context menu on long-press
        btn.addEventListener('contextmenu', (e) => e.preventDefault());
      });
    }

    this.controlsHost.querySelector('#util-new')?.addEventListener('click', () => {
      this.pickerVariant = this.puzzle.variant;
      this.pickerDifficulty = this.puzzle.difficulty;
      this.openModal('categories');
    });
    this.controlsHost.querySelector('#util-solver')?.addEventListener('click', () => {
      this.customError = '';
      this.openModal('solver');
    });
    this.controlsHost.querySelector('#util-checkpoints')?.addEventListener('click', () => {
      this.openModal('checkpoints');
    });
    this.controlsHost.querySelector('#util-guide')?.addEventListener('click', () => {
      this.guideQuery = '';
      this.guideTier = 'all';
      this.openModal('guide');
    });
  }

  // ==========================================================================
  // MODAL ORCHESTRATION
  // ==========================================================================

  private openModal(kind: ModalKind): void {
    this.modal = kind;
    this.renderModalNow();
  }

  private closeModal(): void {
    this.modal = null;
    this.renderModalNow();
  }

  private renderModalNow(): void {
    renderModal(
      this.modalHost,
      {
        modal: this.modal,
        puzzle: this.puzzle,
        settings: this.settings,
        stats: this.stats,
        score: this.score,
        checkpoints: this.checkpoints,
        elapsedSec: this.elapsedSec,
        buffer: this.buffer,
        pickerVariant: this.pickerVariant,
        pickerDifficulty: this.pickerDifficulty,
        guideQuery: this.guideQuery,
        guideTier: this.guideTier,
        customGrid: this.customGrid,
        customSelected: this.customSelected,
        customText: this.customText,
        customVariant: this.customVariant,
        customError: this.customError,
        customBusy: this.customBusy,
        appVersion: APP_VERSION,
      },
      {
        close: () => this.closeModal(),
        selectPickerVariant: (v) => {
          this.pickerVariant = v;
          const allowed = VARIANT_META[v].difficulties;
          if (!allowed.includes(this.pickerDifficulty)) {
            this.pickerDifficulty = allowed.includes('medium') ? 'medium' : allowed[0];
          }
          if (this.modal === 'victory') this.modal = 'categories';
          this.renderModalNow();
        },
        selectPickerDifficulty: (d) => {
          this.pickerDifficulty = d;
          this.renderModalNow();
        },
        startNewPuzzle: (v, d) => {
          void this.requestNewPuzzle(v, d);
        },
        restartCurrentPuzzle: () => {
          this.closeModal();
          this.loadPuzzle(this.puzzle);
          this.showToast('Puzzle reset to start');
        },
        solveCurrentStepByStep: () => {
          const human = solveHuman(this.puzzle.givens, this.puzzle.variant, this.puzzle.constraints, {
            allowForcing: true,
          });
          this.startPlaybackForPuzzle(this.puzzle, human);
        },
        updateCustomText: (txt) => {
          this.customText = txt;
          this.customError = '';
          const parsed = parsePuzzleString(txt);
          if (parsed) {
            this.customGrid = parsed;
            this.renderModalNow();
          }
        },
        selectCustomCell: (idx) => {
          this.customSelected = idx;
          this.renderModalNow();
        },
        setCustomDigit: (d) => {
          this.customGrid[this.customSelected] = d;
          this.customText = serializePuzzleString(this.customGrid);
          this.customSelected = (this.customSelected + 1) % 81;
          this.customError = '';
          this.renderModalNow();
        },
        clearCustomGrid: () => {
          this.customGrid = new Array<number>(81).fill(0);
          this.customText = '';
          this.customError = '';
          this.renderModalNow();
        },
        setCustomVariant: (v) => {
          this.customVariant = v;
          this.customError = '';
          this.renderModalNow();
        },
        loadShowcasePreset: (puzzle81, title, mode) => {
          const givens = parsePuzzleString(puzzle81)!;
          const fast = solveFast(givens, 'classic', {}, 2, 200000);
          const human = solveHuman(givens, 'classic', {}, { allowForcing: true });
          const p: PuzzleDefinition = {
            id: `preset-${Date.now()}`,
            seed: 0,
            variant: 'classic',
            difficulty: human.rating.maxTier,
            givens,
            solution: fast.solutions[0] ?? human.finalValues,
            constraints: {},
            rating: human.rating,
            title,
            isCustom: true,
          };
          if (mode === 'play') {
            this.closeModal();
            this.loadPuzzle(p);
            this.showToast(`Loaded “${title}”`);
          } else {
            this.startPlaybackForPuzzle(p, human);
          }
        },
        submitCustomPuzzle: async (mode) => {
          const parsed = parsePuzzleString(this.customText) ?? this.customGrid;
          const clues = parsed.filter((v) => v > 0).length;
          if (clues < 12) {
            this.customError = 'Please enter at least 12 given digits (or paste an 81-character puzzle string).';
            this.renderModalNow();
            return;
          }
          this.customBusy = true;
          this.customError = '';
          this.renderModalNow();

          try {
            const res = await this.worker.solveCustom(parsed, this.customVariant, {});
            this.customBusy = false;
            if (res.solutionCount === 0 || !res.solution || !res.human) {
              this.customError = 'This puzzle has no valid solution under the selected rules.';
              this.renderModalNow();
              return;
            }
            const p: PuzzleDefinition = {
              id: `custom-${Date.now()}`,
              seed: 0,
              variant: this.customVariant,
              difficulty: res.human.rating.maxTier,
              givens: [...parsed],
              solution: res.solution,
              constraints: {},
              rating: res.human.rating,
              title: `Custom ${VARIANT_META[this.customVariant].shortName}`,
              isCustom: true,
            };
            if (res.solutionCount > 1) {
              this.showToast('Note: puzzle has multiple solutions — showing first valid solve');
            }
            if (mode === 'play') {
              this.closeModal();
              this.loadPuzzle(p);
            } else {
              this.startPlaybackForPuzzle(p, res.human);
            }
          } catch {
            this.customBusy = false;
            this.customError = 'Could not analyze puzzle — double-check your entries.';
            this.renderModalNow();
          }
        },
        saveCheckpoint: () => {
          if (this.checkpoints.length >= 6) return;
          const filled = this.board.values.filter((v) => v > 0).length;
          this.checkpoints.unshift({
            id: `cp-${Date.now()}`,
            name: `Checkpoint #${this.checkpoints.length + 1}`,
            createdAt: Date.now(),
            filledCount: filled,
            snapshot: cloneSnapshot(this.board),
          });
          this.persist();
          this.renderModalNow();
          this.showToast('Checkpoint saved');
        },
        restoreCheckpoint: (id) => {
          const cp = this.checkpoints.find((c) => c.id === id);
          if (!cp) return;
          this.pushUndo();
          this.board = cloneSnapshot(cp.snapshot);
          this.resetHelper();
          this.closeModal();
          this.persist();
          this.renderAll();
          this.showToast(`Restored ${cp.name}`);
        },
        deleteCheckpoint: (id) => {
          this.checkpoints = this.checkpoints.filter((c) => c.id !== id);
          this.persist();
          this.renderModalNow();
        },
        checkMyMarks: () => {
          const { peers } = buildPeerSets(this.puzzle.variant, this.puzzle.constraints);
          const rep = checkMarksSanity(
            this.puzzle.givens,
            this.puzzle.solution,
            this.board,
            peers
          );
          this.closeModal();
          if (rep.missingCenterCells.length === 0 && rep.staleMarkCells.length === 0) {
            this.markCheckReport = null;
            this.renderBoardAndControls();
            this.showToast(
              rep.totalCenterMarked > 0
                ? 'All center & corner marks look valid!'
                : 'No issues found — your marks are clean!'
            );
            return;
          }
          this.resetHelper();
          this.markCheckReport = rep;
          this.renderBoardAndControls();
        },
        autoFillCandidates: () => {
          this.pushUndo();
          const ctx = createSolverContext(this.puzzle.variant, this.puzzle.constraints);
          const st = createSolverState(this.board.values, ctx, this.board.eliminatedMasks);
          for (let i = 0; i < 81; i++) {
            if (this.board.values[i] === 0) {
              this.board.centers[i] = st.cands[i];
            }
          }
          this.score.usedMarks = true;
          this.closeModal();
          this.persist();
          this.renderAll();
          this.showToast('Filled legal center candidates');
        },
        clearAllMarks: () => {
          this.pushUndo();
          this.board.corners = new Array<number>(81).fill(0);
          this.board.centers = new Array<number>(81).fill(0);
          this.board.colors = Array.from({ length: 81 }, () => []);
          this.closeModal();
          this.persist();
          this.renderAll();
          this.showToast('Cleared all pencil marks & colors');
        },
        updateGuideQuery: (q) => {
          this.guideQuery = q;
          this.renderModalNow();
        },
        updateGuideTier: (t) => {
          this.guideTier = t;
          this.renderModalNow();
        },
        setTheme: (t) => {
          this.settings.theme = t;
          saveSettings(this.settings);
          this.applyTheme(t);
          this.renderModalNow();
        },
        setErrorCheckMode: (m) => {
          this.settings.errorCheckMode = m;
          saveSettings(this.settings);
          this.renderBoardAndControls();
          this.renderModalNow();
        },
        toggleSetting: (key) => {
          this.settings[key] = !this.settings[key];
          if (key === 'digitFirstMode' && !this.settings.digitFirstMode) {
            this.activeDigit = 0;
          }
          saveSettings(this.settings);
          this.renderBoardAndControls();
          this.renderModalNow();
        },
        copyShareLink: () => {
          const url = new URL(window.location.href);
          url.search = '';
          if (this.puzzle.isCustom && this.puzzle.variant === 'classic') {
            url.searchParams.set('p', serializePuzzleString(this.puzzle.givens));
          } else {
            url.searchParams.set(
              'seed',
              `${this.puzzle.variant}:${this.puzzle.difficulty}:${(this.puzzle.seed >>> 0).toString(36)}`
            );
          }
          navigator.clipboard?.writeText(url.toString()).then(
            () => this.showToast('Puzzle link copied!'),
            () => this.showToast('Share URL ready in address bar')
          );
        },
        copyPuzzle81: () => {
          const str = serializePuzzleString(this.puzzle.givens);
          navigator.clipboard?.writeText(str).then(
            () => this.showToast('81-char puzzle string copied!'),
            () => this.showToast(str)
          );
        },
        forceAppUpdate: async () => {
          this.persist();
          this.showToast('Checking for latest version…');
          try {
            if ('caches' in window) {
              const keys = await caches.keys();
              await Promise.all(keys.map((k) => caches.delete(k)));
            }
            if ('serviceWorker' in navigator) {
              const regs = await navigator.serviceWorker.getRegistrations();
              await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
            }
          } catch {
            // ignore
          }
          window.location.reload();
        },
      }
    );
  }

  private cleanStaleMarks(): void {
    const { peers } = buildPeerSets(this.puzzle.variant, this.puzzle.constraints);
    this.pushUndo();
    let cleaned = 0;
    for (let i = 0; i < 81; i++) {
      if (this.board.values[i] !== 0) continue;
      let peerMask = 0;
      for (const p of peers[i]) {
        const pv = this.board.values[p];
        if (pv > 0) peerMask |= 1 << (pv - 1);
      }
      if ((this.board.corners[i] & peerMask) !== 0 || (this.board.centers[i] & peerMask) !== 0) {
        this.board.corners[i] &= ~peerMask;
        this.board.centers[i] &= ~peerMask;
        cleaned++;
      }
    }
    if (cleaned === 0) {
      this.undoStack.pop();
      return;
    }
    // Re-evaluate report after cleaning stale marks
    const rep = checkMarksSanity(this.puzzle.givens, this.puzzle.solution, this.board, peers);
    this.markCheckReport = rep.missingCenterCells.length > 0 ? rep : null;
    this.persist();
    this.renderAll();
    this.showToast(`Cleaned stale marks in ${cleaned} cell${cleaned > 1 ? 's' : ''}`);
  }

  private togglePause(): void {
    if (this.completed || this.playback?.active) return;
    this.paused = !this.paused;
    this.renderAll();
  }

  private startClock(): void {
    window.setInterval(() => {
      if (!this.paused && !this.completed && !this.loadingPuzzle && !this.playback?.active && !this.modal) {
        this.elapsedSec++;
        this.timerEl.textContent = formatTime(this.elapsedSec);
        if (this.elapsedSec % 10 === 0) this.persist();
      }
    }, 1000);
  }

  private persist(): void {
    saveSession({
      puzzle: this.puzzle,
      board: this.board,
      checkpoints: this.checkpoints,
      elapsedSec: this.elapsedSec,
      completed: this.completed,
      crossedCombos: this.crossedCombos,
      score: this.score,
    });
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.style.display = 'block';
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.style.display = 'none';
    }, 2400);
  }
}

const appRoot = document.querySelector<HTMLElement>('#app');
if (appRoot) {
  new CrypticGridApp(appRoot);
}
