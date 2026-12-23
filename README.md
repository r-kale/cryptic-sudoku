# CrypticGrid — Cracking the Cryptic Style Infinite Sudoku

A mobile-first, offline-capable Progressive Web App (PWA) built for **GitHub Pages** and mobile Home Screen shortcuts.

**Live App:** https://r-kale.github.io/cryptic-sudoku/

## Highlights
- **8 Sudoku Categories, Infinite Procedural Puzzles (Offline):**
  - **Classic 9×9** across 6 human-graded difficulty tiers (*Beginner → Easy → Medium → Hard → Expert → Crazy Advanced*)
  - **Anti-Knight**, **Anti-King**, **Diagonal (X)**, **Killer Sudoku** (with interactive CTC Cage Combinations bar), **Thermo Sudoku**, **Kropki Dots**, and **German Whispers**
  - Background **Web Worker** pre-buffers upcoming puzzles in local storage so starting a new grid feels instant.
- **Cracking the Cryptic / SudokuPad Input & Themes:**
  - Dual pencil marks (**Snyder corner** + **center candidates**), **9-color cell tinting** (up to 4 simultaneous split colors per cell), **touch drag multi-select**, multi-select lock, digit-first toggle, undo/redo, and up to 6 **bifurcation checkpoints** per puzzle.
  - Three Paper & Ink themes: **Paper Light**, **Warm Sepia**, and **Obsidian Dark**.
- **Human-Logic Solver & 3-Stage CTC Hint Coach:**
  - 30+ real human techniques: Full House, Naked/Hidden Singles, Pointing & Box-Line Reduction, Pairs/Triples/Quads, X-Wing, Skyscraper, 2-String Kite, Empty Rectangle, Swordfish, XY-Wing, XYZ-Wing, W-Wing, Unique Rectangles, BUG+1, Remote Pairs, Finned Fish, Jellyfish, Simple Coloring, XY-Chains, Alternating Inference Chains (AIC), ALS-XZ, and Logical Forcing Chains — plus dedicated deductions for Killer (Rule of 45 Innies/Outies & Cage Combinations), Thermo, Kropki, and German Whispers.
  - **3-stage progressive hints** (*Gentle Nudge → Technique & Highlighted Cells + SVG Chain Links → Full Deduction & Apply Step*) + built-in **Technique Field Guide**.
  - **Custom Puzzle & Step-by-Step Solver Playback**: enter/paste any 81-char puzzle or load curated showcases to step through the entire human deduction chain.

## Add as Mobile Shortcut
- **iOS Safari:** Open the live URL → tap **Share** → **Add to Home Screen**.
- **Android Chrome:** Open the live URL → tap **⋮ Menu** → **Add to Home screen / Install App**.

## Local Development
```bash
npm install
npm run dev
npx vitest run
npm run build
```
