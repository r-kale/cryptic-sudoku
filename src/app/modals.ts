import { parsePuzzleString, SHOWCASE_PRESETS } from '../engine/presets';
import { TECHNIQUE_GUIDE } from '../engine/techniques';
import {
  DIFFICULTY_META,
  VARIANT_META,
} from '../engine/types';
import type {
  DifficultyTier,
  PuzzleDefinition,
  VariantType,
} from '../engine/types';
import { getLogicRank } from './scoring';
import type { PuzzleScoreState } from './scoring';
import { bufferKey, formatTime } from './state';
import type {
  AppSettings,
  AppStats,
  Checkpoint,
  ErrorCheckMode,
  ThemeMode,
} from './state';

export type ModalKind =
  | null
  | 'categories'
  | 'solver'
  | 'checkpoints'
  | 'guide'
  | 'settings'
  | 'rules'
  | 'victory';

export interface ModalContext {
  modal: ModalKind;
  puzzle: PuzzleDefinition;
  settings: AppSettings;
  stats: AppStats;
  score: PuzzleScoreState;
  checkpoints: Checkpoint[];
  elapsedSec: number;
  buffer: Record<string, PuzzleDefinition[]>;
  pickerVariant: VariantType;
  pickerDifficulty: DifficultyTier;
  guideQuery: string;
  guideTier: DifficultyTier | 'all';
  customGrid: number[];
  customSelected: number;
  customText: string;
  customVariant: 'classic' | 'anti-knight' | 'anti-king' | 'diagonal';
  customError: string;
  customBusy: boolean;
  appVersion: string;
}

export interface ModalCallbacks {
  close: () => void;
  selectPickerVariant: (v: VariantType) => void;
  selectPickerDifficulty: (d: DifficultyTier) => void;
  startNewPuzzle: (v: VariantType, d: DifficultyTier) => void;
  restartCurrentPuzzle: () => void;
  solveCurrentStepByStep: () => void;
  updateCustomText: (txt: string) => void;
  selectCustomCell: (idx: number) => void;
  setCustomDigit: (d: number) => void;
  clearCustomGrid: () => void;
  setCustomVariant: (v: 'classic' | 'anti-knight' | 'anti-king' | 'diagonal') => void;
  loadShowcasePreset: (puzzle81: string, title: string, mode: 'play' | 'solve') => void;
  submitCustomPuzzle: (mode: 'play' | 'solve') => void;
  saveCheckpoint: () => void;
  restoreCheckpoint: (id: string) => void;
  deleteCheckpoint: (id: string) => void;
  autoFillCandidates: () => void;
  checkMyMarks: () => void;
  clearAllMarks: () => void;
  updateGuideQuery: (q: string) => void;
  updateGuideTier: (t: DifficultyTier | 'all') => void;
  setTheme: (t: ThemeMode) => void;
  setErrorCheckMode: (m: ErrorCheckMode) => void;
  toggleSetting: (
    key:
      | 'autoCleanMarks'
      | 'preventWrongDigit'
      | 'highlightSameDigit'
      | 'showRemainingCounts'
      | 'digitFirstMode'
  ) => void;
  copyShareLink: () => void;
  copyPuzzle81: () => void;
  forceAppUpdate: () => void;
}

const ALL_VARIANTS: VariantType[] = [
  'classic',
  'anti-knight',
  'anti-king',
  'diagonal',
  'killer',
  'thermo',
  'kropki',
  'whispers',
];

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMarkdownLite(str: string): string {
  return escapeHtml(str).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

export function renderModal(
  host: HTMLElement,
  ctx: ModalContext,
  cb: ModalCallbacks
): void {
  if (!ctx.modal) {
    host.innerHTML = '';
    return;
  }

  let title = '';
  let bodyHtml = '';

  if (ctx.modal === 'categories') {
    title = 'Choose Puzzle Category';
    const vMeta = VARIANT_META[ctx.pickerVariant];
    const dMeta = DIFFICULTY_META[ctx.pickerDifficulty];

    bodyHtml = `
      <div>
        <div class="section-label">Sudoku Category (8 Modes)</div>
        <div class="variant-grid">
          ${ALL_VARIANTS.map((v) => {
            const m = VARIANT_META[v];
            const sel = v === ctx.pickerVariant ? ' selected' : '';
            return `
              <button class="variant-card${sel}" data-pick-variant="${v}" id="pick-variant-${v}">
                <span class="variant-card-title">${escapeHtml(m.name)}</span>
                <span class="variant-card-sub">${escapeHtml(m.tagline)}</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div>
        <div class="section-label">Difficulty Tier</div>
        <div class="tier-row">
          ${vMeta.difficulties
            .map((d) => {
              const dm = DIFFICULTY_META[d];
              const sel = d === ctx.pickerDifficulty ? ' selected' : '';
              const ready = (ctx.buffer[bufferKey(ctx.pickerVariant, d)]?.length ?? 0) > 0;
              return `
                <button class="tier-pill-btn${sel}" data-pick-diff="${d}" id="pick-diff-${d}">
                  ${ready ? '<span class="ready-dot" title="Instant ready"></span>' : ''}
                  ${escapeHtml(dm.label)}
                </button>
              `;
            })
            .join('')}
        </div>
        <div class="rule-box" style="margin-top:8px;">
          <strong>${escapeHtml(dMeta.label)}:</strong> ${escapeHtml(dMeta.description)}
          <ul>
            ${vMeta.rules.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
          </ul>
        </div>
      </div>

      <button class="primary-cta" id="btn-launch-puzzle">
        Generate Infinite ${escapeHtml(vMeta.shortName)} (${escapeHtml(dMeta.shortLabel)})
      </button>
      <button class="secondary-cta" id="btn-restart-current">
        Restart Current Puzzle from Scratch
      </button>
    `;
  } else if (ctx.modal === 'rules') {
    const vMeta = VARIANT_META[ctx.puzzle.variant];
    const dMeta = DIFFICULTY_META[ctx.puzzle.difficulty];
    const techs = ctx.puzzle.rating
      ? Object.entries(ctx.puzzle.rating.techniques)
          .filter(([k]) => k !== 'Full House' && k !== 'Naked Single' && k !== 'Hidden Single')
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
      : [];

    title = `${vMeta.name} — Rules & Info`;
    bodyHtml = `
      <div class="rule-box">
        <strong>${escapeHtml(vMeta.name)} · ${escapeHtml(dMeta.label)}</strong>
        <ul>
          ${vMeta.rules.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
        </ul>
      </div>
      ${
        ctx.puzzle.rating
          ? `
      <div>
        <div class="section-label">Human-Logic Profile</div>
        <div class="rule-box">
          <div>Estimated Logic Steps: <strong>${ctx.puzzle.rating.stepCount}</strong> · Peak Score: <strong>${ctx.puzzle.rating.maxScore}</strong></div>
          ${
            techs.length > 0
              ? `<div style="margin-top:6px;">Key Techniques: <strong>${techs.map(([k]) => escapeHtml(k)).join(', ')}</strong></div>`
              : `<div style="margin-top:6px;">Pure Singles flow — ideal for Snyder warmup!</div>`
          }
        </div>
      </div>`
          : ''
      }
      <div style="display:flex; gap:8px;">
        <button class="secondary-cta" id="btn-copy-share">Copy Share Link</button>
        ${
          ctx.puzzle.variant === 'classic'
            ? `<button class="secondary-cta" id="btn-copy-81">Copy 81-Char String</button>`
            : ''
        }
      </div>
      <button class="primary-cta" id="btn-solve-current">
        Watch Step-by-Step CTC Human Solver
      </button>
    `;
  } else if (ctx.modal === 'solver') {
    title = 'Custom Puzzle & CTC Human Solver';
    bodyHtml = `
      <button class="primary-cta" id="btn-solve-active-board">
        Step-Solve Current Active Puzzle
      </button>

      <div>
        <div class="section-label">Famous Logic Showcases (Instant Step-by-Step)</div>
        <div class="preset-list">
          ${SHOWCASE_PRESETS.map(
            (p) => `
            <div class="list-card">
              <div class="list-card-info">
                <span class="list-card-title">${escapeHtml(p.title)} <span class="tier-chip" data-tier="${p.tier.toLowerCase() === 'crazy' ? 'crazy' : 'normal'}">${escapeHtml(p.tier)}</span></span>
                <span class="list-card-sub">${escapeHtml(p.subtitle)}</span>
              </div>
              <div style="display:flex; gap:5px; flex-shrink:0;">
                <button class="mini-btn" data-preset-play="${p.id}">Play</button>
                <button class="mini-btn primary" data-preset-solve="${p.id}">Solve</button>
              </div>
            </div>
          `
          ).join('')}
        </div>
      </div>

      <div>
        <div class="section-label">Enter or Paste Any 9×9 Puzzle</div>
        <div class="tier-row" style="margin-bottom:8px;">
          ${(['classic', 'anti-knight', 'anti-king', 'diagonal'] as const)
            .map(
              (v) => `
              <button class="tier-pill-btn${ctx.customVariant === v ? ' selected' : ''}" data-custom-var="${v}">
                ${escapeHtml(VARIANT_META[v].shortName)}
              </button>
            `
            )
            .join('')}
        </div>
        <textarea
          class="puzzle-textarea"
          id="custom-puzzle-input"
          placeholder="Paste 81 digits (use 0 or . for blanks) or tap cells below..."
        >${escapeHtml(ctx.customText)}</textarea>
        ${
          ctx.customError
            ? `<div style="color:var(--conflict-ink); font-size:12px; margin-top:4px; font-weight:600;">${escapeHtml(ctx.customError)}</div>`
            : ''
        }

        <div style="margin-top:10px;">
          <div class="mini-editor-grid" id="mini-editor-grid">
            ${ctx.customGrid
              .map((v, i) => {
                const r = (i / 9) | 0;
                const c = i % 9;
                const sel = i === ctx.customSelected ? ' selected' : '';
                return `<button class="mini-cell${sel}" data-row="${r}" data-col="${c}" data-mini-cell="${i}">${v > 0 ? v : ''}</button>`;
              })
              .join('')}
          </div>
          <div class="keypad" style="margin-top:8px; grid-template-columns: repeat(10, 1fr);">
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 0]
              .map(
                (d) =>
                  `<button class="mini-btn" style="height:34px; justify-content:center; padding:0;" data-mini-digit="${d}">${d === 0 ? '×' : d}</button>`
              )
              .join('')}
          </div>
        </div>

        <div style="display:flex; gap:8px; margin-top:10px;">
          <button class="secondary-cta" id="btn-custom-clear" style="flex:0 0 82px;">Clear</button>
          <button class="secondary-cta" id="btn-custom-play" ${ctx.customBusy ? 'disabled' : ''}>Play It</button>
          <button class="primary-cta" id="btn-custom-solve" ${ctx.customBusy ? 'disabled' : ''}>${ctx.customBusy ? 'Solving…' : 'Step-Solve'}</button>
        </div>
      </div>
    `;
  } else if (ctx.modal === 'checkpoints') {
    title = 'Checkpoints & Pencil Tools';
    bodyHtml = `
      <div>
        <div class="section-label">Quick Pencil Mark Helpers</div>
        <button class="secondary-cta" id="btn-check-marks" style="margin-bottom:8px;">
          Check My Marks (No Spoilers · Free)
        </button>
        <div style="display:flex; gap:8px;">
          <button class="secondary-cta" id="btn-autofill-cands">Auto-Fill Center Candidates</button>
          <button class="secondary-cta" id="btn-clear-marks">Clear All Marks</button>
        </div>
      </div>

      <div>
        <div class="section-label">Bifurcation Checkpoints (${ctx.checkpoints.length}/6)</div>
        <p style="margin:0 0 8px; font-size:12.5px; color:var(--ink-secondary); line-height:1.4;">
          Save your exact board, Snyder corner marks, center marks, and cell colors before testing a coloring chain or bifurcation.
        </p>
        <button class="primary-cta" id="btn-save-checkpoint" ${ctx.checkpoints.length >= 6 ? 'disabled' : ''}>
          Save New Checkpoint
        </button>
      </div>

      <div class="checkpoint-list">
        ${
          ctx.checkpoints.length === 0
            ? `<div class="rule-box" style="text-align:center;">No checkpoints saved for this puzzle yet.</div>`
            : ctx.checkpoints
                .map(
                  (cp) => `
              <div class="list-card">
                <div class="list-card-info">
                  <span class="list-card-title">${escapeHtml(cp.name)}</span>
                  <span class="list-card-sub">${cp.filledCount}/81 filled · ${new Date(cp.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <div style="display:flex; gap:5px;">
                  <button class="mini-btn primary" data-cp-restore="${cp.id}">Restore</button>
                  <button class="mini-btn" data-cp-delete="${cp.id}">Delete</button>
                </div>
              </div>
            `
                )
                .join('')
        }
      </div>
    `;
  } else if (ctx.modal === 'guide') {
    title = 'CTC Technique Field Guide';
    const q = ctx.guideQuery.trim().toLowerCase();
    const filtered = TECHNIQUE_GUIDE.filter((entry) => {
      if (ctx.guideTier !== 'all' && entry.tier !== ctx.guideTier) return false;
      if (!q) return true;
      return (
        entry.name.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.ctcTip.toLowerCase().includes(q)
      );
    });

    bodyHtml = `
      <input
        type="search"
        class="search-input"
        id="guide-search-input"
        placeholder="Search X-Wing, Skyscraper, Rule of 45, AIC..."
        value="${escapeHtml(ctx.guideQuery)}"
      />
      <div class="tier-row">
        ${(['all', 'beginner', 'easy', 'medium', 'hard', 'expert', 'crazy'] as const)
          .map(
            (t) => `
            <button class="tier-pill-btn${ctx.guideTier === t ? ' selected' : ''}" data-guide-tier="${t}" style="padding:5px 9px; font-size:11.5px;">
              ${t === 'all' ? 'All' : escapeHtml(DIFFICULTY_META[t].shortLabel)}
            </button>
          `
          )
          .join('')}
      </div>
      <div class="guide-list">
        ${
          filtered.length === 0
            ? `<div class="rule-box">No techniques match “${escapeHtml(ctx.guideQuery)}”.</div>`
            : filtered
                .map(
                  (t) => `
              <div class="guide-card">
                <div class="guide-card-head">
                  <strong style="font-size:14px;">${escapeHtml(t.name)}</strong>
                  <span class="tier-chip" data-tier="${t.tier}">${escapeHtml(DIFFICULTY_META[t.tier].shortLabel)}</span>
                </div>
                <div style="font-size:12.5px; color:var(--ink-secondary); line-height:1.4;">${escapeHtml(t.summary)}</div>
                <div class="guide-tip"><strong>CTC Tip:</strong> ${escapeHtml(t.ctcTip)}</div>
                <div style="font-size:11.5px; color:var(--ink-muted);"><em>Example:</em> ${escapeHtml(t.example)}</div>
              </div>
            `
                )
                .join('')
        }
      </div>
    `;
  } else if (ctx.modal === 'settings') {
    title = 'Settings, Stats & Mobile Shortcut';
    const curKey = bufferKey(ctx.puzzle.variant, ctx.puzzle.difficulty);
    const curStat = ctx.stats.byKey[curKey];
    const avgSec =
      curStat && curStat.solved > 0 ? Math.round(curStat.totalSec / curStat.solved) : null;
    const rank = getLogicRank(ctx.stats.careerPoints);

    bodyHtml = `
      <div>
        <div class="section-label">Career Rank & Solving Stats</div>
        <div class="rank-banner" style="margin-bottom:8px;">
          <div>
            <div style="font-size:10.5px; text-transform:uppercase; letter-spacing:0.05em; color:var(--accent); font-weight:700;">Logic Rank</div>
            <div class="rank-title">${escapeHtml(rank.title)}</div>
          </div>
          <div style="text-align:right;">
            <div style="font-family:'JetBrains Mono',monospace; font-size:16px; font-weight:700;">${ctx.stats.careerPoints.toLocaleString()} pts</div>
            <div style="font-size:11px; color:var(--ink-secondary);">${
              rank.nextTitle && rank.nextMinPoints != null
                ? `${(rank.nextMinPoints - ctx.stats.careerPoints).toLocaleString()} to ${escapeHtml(rank.nextTitle)}`
                : 'Top Rank Achieved!'
            }</div>
          </div>
        </div>
        <div class="stats-grid">
          <div class="stat-box">
            <div class="stat-val">${ctx.stats.totalSolved}</div>
            <div class="stat-lbl">Solved</div>
          </div>
          <div class="stat-box">
            <div class="stat-val">${avgSec != null ? formatTime(avgSec) : '—'}</div>
            <div class="stat-lbl">Avg Time</div>
          </div>
          <div class="stat-box">
            <div class="stat-val">${ctx.stats.highScore > 0 ? ctx.stats.highScore.toLocaleString() : '—'}</div>
            <div class="stat-lbl">High Score</div>
          </div>
        </div>
      </div>

      <div>
        <div class="section-label">Appearance & Assisting Rules</div>
        <div class="setting-row">
          <div>
            <div class="setting-title">Paper & Ink Theme</div>
            <div class="setting-desc">Optimized for long mobile sessions</div>
          </div>
          <div class="segmented">
            ${(['paper', 'sepia', 'dark'] as ThemeMode[])
              .map(
                (t) =>
                  `<button class="seg-btn${ctx.settings.theme === t ? ' active' : ''}" data-set-theme="${t}">${t === 'paper' ? 'Paper' : t === 'sepia' ? 'Sepia' : 'Dark'}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Prevent Wrong Digits</div>
            <div class="setting-desc">Block incorrect entries immediately & apply a point penalty</div>
          </div>
          <button class="toggle-switch${ctx.settings.preventWrongDigit ? ' on' : ''}" data-toggle-setting="preventWrongDigit" id="toggle-prevent-wrong" aria-label="Toggle prevent wrong digits"></button>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Error Checking</div>
            <div class="setting-desc">Conflicts (CTC purist), Solution, or Off</div>
          </div>
          <div class="segmented">
            ${(['conflicts', 'solution', 'off'] as ErrorCheckMode[])
              .map(
                (m) =>
                  `<button class="seg-btn${ctx.settings.errorCheckMode === m ? ' active' : ''}" data-set-err="${m}">${m === 'conflicts' ? 'Rules' : m === 'solution' ? 'Exact' : 'Off'}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Auto-Clean Pencil Marks</div>
            <div class="setting-desc">Clear peer corner & center marks when placing a digit</div>
          </div>
          <button class="toggle-switch${ctx.settings.autoCleanMarks ? ' on' : ''}" data-toggle-setting="autoCleanMarks" aria-label="Toggle auto-clean marks"></button>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Highlight Matching Digits</div>
            <div class="setting-desc">Shade peers of every placed instance of a selected digit</div>
          </div>
          <button class="toggle-switch${ctx.settings.highlightSameDigit ? ' on' : ''}" data-toggle-setting="highlightSameDigit" aria-label="Toggle highlight matching digits"></button>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Digit-First Input Mode</div>
            <div class="setting-desc">Tap a digit on the keypad first, then tap cells to fill/mark</div>
          </div>
          <button class="toggle-switch${ctx.settings.digitFirstMode ? ' on' : ''}" data-toggle-setting="digitFirstMode" aria-label="Toggle digit-first mode"></button>
        </div>

        <div class="setting-row">
          <div>
            <div class="setting-title">Remaining Digit Counts</div>
            <div class="setting-desc">Show how many of each digit remain on the keypad</div>
          </div>
          <button class="toggle-switch${ctx.settings.showRemainingCounts ? ' on' : ''}" data-toggle-setting="showRemainingCounts" aria-label="Toggle remaining digit counts"></button>
        </div>
      </div>

      <div>
        <div class="section-label">Install as Mobile Shortcut (Offline PWA)</div>
        <div class="rule-box">
          <strong>iPhone / iPad (Safari):</strong> Tap <strong>Share</strong> → <strong>Add to Home Screen</strong>.<br/>
          <strong>Android (Chrome):</strong> Tap <strong>⋮ Menu</strong> → <strong>Add to Home screen / Install App</strong>.<br/>
          Once added, CrypticGrid launches full-screen and generates infinite puzzles completely offline!
        </div>
        <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-top:10px;">
          <span style="font-size:12px; color:var(--ink-muted); font-family:'JetBrains Mono',monospace;">Build ${escapeHtml(ctx.appVersion)}</span>
          <button class="mini-btn" id="btn-force-update" style="height:32px; padding:0 12px;">Refresh / Update App</button>
        </div>
      </div>
    `;
  } else if (ctx.modal === 'victory') {
    const vMeta = VARIANT_META[ctx.puzzle.variant];
    const dMeta = DIFFICULTY_META[ctx.puzzle.difficulty];
    const rank = getLogicRank(ctx.stats.careerPoints);
    const breakdown = ctx.score.finalBreakdown ?? [];
    title = 'Puzzle Solved!';
    bodyHtml = `
      <div class="victory-banner">
        <h2 class="victory-title">Splendid Logic!</h2>
        <p style="margin:0; font-size:13.5px; color:var(--ink-secondary);">
          Completed <strong>${escapeHtml(vMeta.name)}</strong> (${escapeHtml(dMeta.label)}) in <strong>${formatTime(ctx.elapsedSec)}</strong>.
        </p>
      </div>
      <div class="scorecard-list">
        ${breakdown
          .map(
            (item) => `
          <div class="scorecard-row">
            <div>
              <strong>${escapeHtml(item.label)}</strong>
              <div class="scorecard-row-detail">${escapeHtml(item.detail)}</div>
            </div>
            <span class="scorecard-pts">+${item.points.toLocaleString()}</span>
          </div>
        `
          )
          .join('')}
        <div class="scorecard-total">
          <span>Final Puzzle Score</span>
          <span style="font-family:'JetBrains Mono',monospace; color:var(--accent);">${ctx.score.points.toLocaleString()} pts</span>
        </div>
      </div>
      <div class="rank-banner">
        <div>
          <div style="font-size:10.5px; text-transform:uppercase; letter-spacing:0.05em; color:var(--accent); font-weight:700;">Career Rank</div>
          <div class="rank-title">${escapeHtml(rank.title)}</div>
        </div>
        <div style="text-align:right; font-family:'JetBrains Mono',monospace; font-weight:700;">
          ${ctx.stats.careerPoints.toLocaleString()} pts
        </div>
      </div>
      <div class="stats-grid">
        <div class="stat-box">
          <div class="stat-val">${formatTime(ctx.elapsedSec)}</div>
          <div class="stat-lbl">Time</div>
        </div>
        <div class="stat-box">
          <div class="stat-val">${ctx.score.mistakes}</div>
          <div class="stat-lbl">Mistakes</div>
        </div>
        <div class="stat-box">
          <div class="stat-val">${ctx.stats.streak}</div>
          <div class="stat-lbl">Streak</div>
        </div>
      </div>
      <button class="primary-cta" id="btn-victory-next">
        Next Infinite ${escapeHtml(vMeta.shortName)} (${escapeHtml(dMeta.shortLabel)})
      </button>
      <button class="secondary-cta" id="btn-victory-categories">
        Switch Category / Difficulty
      </button>
    `;
  }

  host.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-header">
          <h2 class="modal-title">${escapeHtml(title)}</h2>
          <button class="icon-btn" id="btn-modal-close" aria-label="Close modal">
            <svg viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
      </div>
    </div>
  `;

  // Wire events cleanly
  host.querySelector('#btn-modal-close')?.addEventListener('click', cb.close);
  host.querySelector('#modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) cb.close();
  });

  if (ctx.modal === 'categories') {
    host.querySelectorAll<HTMLElement>('[data-pick-variant]').forEach((btn) => {
      btn.addEventListener('click', () =>
        cb.selectPickerVariant(btn.dataset.pickVariant as VariantType)
      );
    });
    host.querySelectorAll<HTMLElement>('[data-pick-diff]').forEach((btn) => {
      btn.addEventListener('click', () =>
        cb.selectPickerDifficulty(btn.dataset.pickDiff as DifficultyTier)
      );
    });
    host.querySelector('#btn-launch-puzzle')?.addEventListener('click', () =>
      cb.startNewPuzzle(ctx.pickerVariant, ctx.pickerDifficulty)
    );
    host.querySelector('#btn-restart-current')?.addEventListener('click', cb.restartCurrentPuzzle);
  } else if (ctx.modal === 'rules') {
    host.querySelector('#btn-copy-share')?.addEventListener('click', cb.copyShareLink);
    host.querySelector('#btn-copy-81')?.addEventListener('click', cb.copyPuzzle81);
    host.querySelector('#btn-solve-current')?.addEventListener('click', cb.solveCurrentStepByStep);
  } else if (ctx.modal === 'solver') {
    host.querySelector('#btn-solve-active-board')?.addEventListener('click', cb.solveCurrentStepByStep);
    host.querySelectorAll<HTMLElement>('[data-preset-play]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = SHOWCASE_PRESETS.find((x) => x.id === btn.dataset.presetPlay);
        if (p) cb.loadShowcasePreset(p.puzzle81, p.title, 'play');
      });
    });
    host.querySelectorAll<HTMLElement>('[data-preset-solve]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = SHOWCASE_PRESETS.find((x) => x.id === btn.dataset.presetSolve);
        if (p) cb.loadShowcasePreset(p.puzzle81, p.title, 'solve');
      });
    });
    host.querySelectorAll<HTMLElement>('[data-custom-var]').forEach((btn) => {
      btn.addEventListener('click', () =>
        cb.setCustomVariant(
          btn.dataset.customVar as 'classic' | 'anti-knight' | 'anti-king' | 'diagonal'
        )
      );
    });
    const ta = host.querySelector<HTMLTextAreaElement>('#custom-puzzle-input');
    ta?.addEventListener('input', () => cb.updateCustomText(ta.value));
    host.querySelectorAll<HTMLElement>('[data-mini-cell]').forEach((btn) => {
      btn.addEventListener('click', () =>
        cb.selectCustomCell(Number(btn.dataset.miniCell))
      );
    });
    host.querySelectorAll<HTMLElement>('[data-mini-digit]').forEach((btn) => {
      btn.addEventListener('click', () =>
        cb.setCustomDigit(Number(btn.dataset.miniDigit))
      );
    });
    host.querySelector('#btn-custom-clear')?.addEventListener('click', cb.clearCustomGrid);
    host.querySelector('#btn-custom-play')?.addEventListener('click', () =>
      cb.submitCustomPuzzle('play')
    );
    host.querySelector('#btn-custom-solve')?.addEventListener('click', () =>
      cb.submitCustomPuzzle('solve')
    );
  } else if (ctx.modal === 'checkpoints') {
    host.querySelector('#btn-check-marks')?.addEventListener('click', cb.checkMyMarks);
    host.querySelector('#btn-autofill-cands')?.addEventListener('click', cb.autoFillCandidates);
    host.querySelector('#btn-clear-marks')?.addEventListener('click', cb.clearAllMarks);
    host.querySelector('#btn-save-checkpoint')?.addEventListener('click', cb.saveCheckpoint);
    host.querySelectorAll<HTMLElement>('[data-cp-restore]').forEach((btn) => {
      btn.addEventListener('click', () => cb.restoreCheckpoint(btn.dataset.cpRestore!));
    });
    host.querySelectorAll<HTMLElement>('[data-cp-delete]').forEach((btn) => {
      btn.addEventListener('click', () => cb.deleteCheckpoint(btn.dataset.cpDelete!));
    });
  } else if (ctx.modal === 'guide') {
    const inp = host.querySelector<HTMLInputElement>('#guide-search-input');
    inp?.addEventListener('input', () => cb.updateGuideQuery(inp.value));
    // Keep search cursor at end when re-rendered
    if (inp && ctx.guideQuery) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
    host.querySelectorAll<HTMLElement>('[data-guide-tier]').forEach((btn) => {
      btn.addEventListener('click', () =>
        cb.updateGuideTier(btn.dataset.guideTier as DifficultyTier | 'all')
      );
    });
  } else if (ctx.modal === 'settings') {
    host.querySelectorAll<HTMLElement>('[data-set-theme]').forEach((btn) => {
      btn.addEventListener('click', () => cb.setTheme(btn.dataset.setTheme as ThemeMode));
    });
    host.querySelectorAll<HTMLElement>('[data-set-err]').forEach((btn) => {
      btn.addEventListener('click', () =>
        cb.setErrorCheckMode(btn.dataset.setErr as ErrorCheckMode)
      );
    });
    host.querySelectorAll<HTMLElement>('[data-toggle-setting]').forEach((btn) => {
      btn.addEventListener('click', () =>
        cb.toggleSetting(
          btn.dataset.toggleSetting as
            | 'autoCleanMarks'
            | 'preventWrongDigit'
            | 'highlightSameDigit'
            | 'showRemainingCounts'
            | 'digitFirstMode'
        )
      );
    });
    host.querySelector('#btn-force-update')?.addEventListener('click', cb.forceAppUpdate);
  } else if (ctx.modal === 'victory') {
    host.querySelector('#btn-victory-next')?.addEventListener('click', () =>
      cb.startNewPuzzle(ctx.puzzle.variant, ctx.puzzle.difficulty)
    );
    host.querySelector('#btn-victory-categories')?.addEventListener('click', () =>
      cb.selectPickerVariant(ctx.puzzle.variant)
    );
  }
}

export { parsePuzzleString };
