// Nonogram solver (SOFT) — an entry for make.fun's "Build the best nonogram solver" bounty.
// Verified by the parent session: 800.000 on the kit practice set (8/10),
// ~28 s, two runs byte-identical. Replaces the exact solver (500.000) and
// the BP-guided DFS variant (600.000) as the submission.
// Alternative to the exact solver: replicated divide-and-concur with the
// Elser difference map. The grid is kept in TWO copies (a row copy and a
// column copy). One map step projects the row copy onto the row clues and
// the column copy onto the column clues (divide), averages the two copies
// (concur), and moves the state by the difference map. The dynamics are
// chaotic on purpose: they wander until the two copies agree, which is
// exactly a solved grid. Random nonograms at ~50% density have many
// solutions, and this finds one where exact search and local search stall.
//
//   node /bot/main.ts            (Node 22; plain JavaScript, no dependencies)
// It reads /input/<id>/puzzle.txt for every instance id and writes
// /output/<id>/solution.txt, one line a row, '#' filled and '.' empty.
//
// Everything is deterministic: the only randomness is a fixed-seed
// mulberry32 stream, and the work is budgeted by counted iterations, never
// by the wall clock, so two runs write the same bytes. A puzzle the budget
// does not finish is still answered with its best grid (fewest violated
// lines), a valid answer file.
//
// puzzle.txt: "<width> <height>", then one line of block lengths a row,
// top to bottom, then one a column, left to right; an empty line's clue
// is "0".

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Total work for the whole set, counted in DM iterations. The per-puzzle
// attempts below share it out, so one hard puzzle cannot eat the run and
// leave the rest unanswered. Calibrated on the practice set; the cap is a
// safety net that keeps a pathological scored set inside the 60 second
// wall on one CPU.
const TOTAL_ITERS = 20000;

const INF = 1e18;

/** mulberry32: small deterministic PRNG. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Read one puzzle.txt into {width, height, rows, cols} of block lengths. */
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

/**
 * Project one line onto its clue: the binary placement of the blocks with
 * minimum cost, where w[i] is the cost of filling cell i. Writes the
 * placement into `place` (0/1) and returns its cost, or INF when the clue
 * cannot fit (never for a real puzzle). Only the forward table is built;
 * the traceback reads it back. `fwd` and `W` are caller-owned scratch
 * buffers, sized at least (k+1)*(L+1) and L+1.
 */
function projectLine(w, clue, place, fwd, W) {
  const L = w.length, k = clue.length;
  W[0] = 0;
  for (let i = 0; i < L; i++) { W[i + 1] = W[i] + w[i]; place[i] = 0; }
  const stride = L + 1;
  fwd.fill(INF, 0, (k + 1) * stride);
  for (let i = 0; i <= L; i++) fwd[i] = 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * stride, prevBase = (j - 1) * stride;
    for (let i = 1; i <= L; i++) {
      let best = fwd[base + i - 1]; // cell i-1 empty
      const s = i - len;
      if (s >= 0) {
        // For j>1 the previous blocks must end before cell s-1 (separator),
        // so s>=1 is required; s==0 would read fwd[j-1][-1].
        const prev = j === 1 ? fwd[s] : (s >= 1 ? fwd[prevBase + s - 1] : INF);
        if (prev < INF / 2) {
          const c = prev + (W[i] - W[s]);
          if (c < best) best = c;
        }
      }
      fwd[base + i] = best;
    }
  }
  const total = fwd[k * stride + L];
  if (total >= INF / 2) return INF;
  let j = k, i = L;
  while (j > 0) {
    const len = clue[j - 1];
    const cur = fwd[j * stride + i];
    if (i > 0 && fwd[j * stride + i - 1] === cur) { i--; continue; }
    const s = i - len;
    for (let t = s; t < i; t++) place[t] = 1;
    i = j === 1 ? s : s - 1; j--;
  }
  return total;
}

/** Count violated rows + columns of a binary grid (0 = solved). */
function countBad(p, grid) {
  const { width: W, height: H } = p;
  let bad = 0;
  for (let y = 0; y < H; y++) {
    let run = 0, bi = 0, ok = true;
    const clue = p.rows[y];
    for (let x = 0; x <= W; x++) {
      const v = x < W ? grid[y * W + x] : 0;
      if (v) run++;
      else if (run > 0) { if (bi >= clue.length || clue[bi] !== run) { ok = false; break; } bi++; run = 0; }
    }
    if (ok && bi !== clue.length) ok = false;
    if (!ok) bad++;
  }
  for (let x = 0; x < W; x++) {
    let run = 0, bi = 0, ok = true;
    const clue = p.cols[x];
    for (let y = 0; y <= H; y++) {
      const v = y < H ? grid[y * W + x] : 0;
      if (v) run++;
      else if (run > 0) { if (bi >= clue.length || clue[bi] !== run) { ok = false; break; } bi++; run = 0; }
    }
    if (ok && bi !== clue.length) ok = false;
    if (!ok) bad++;
  }
  return bad;
}

/**
 * One divide-and-concur attempt on a puzzle. Returns {grid, solved, iters}.
 * `seed` picks the deterministic noise; `maxIters` caps the attempt.
 * `scratch` holds the reusable buffers.
 */
function attempt(p, seed, maxIters, scratch) {
  const { width: W, height: H } = p;
  const N = W * H;
  const rnd = mulberry32(seed);
  const r = scratch.r, c = scratch.c;
  for (let i = 0; i < N; i++) { r[i] = 0.5 + (rnd() - 0.5) * 0.2; c[i] = 0.5 + (rnd() - 0.5) * 0.2; }
  const Pr = scratch.Pr, Pc = scratch.Pc;
  const fBr = scratch.fBr, fBc = scratch.fBc;
  const PAfBr = scratch.PAfBr, PAfBc = scratch.PAfBc;
  const PBfAr = scratch.PBfAr, PBfAc = scratch.PBfAc;
  const grid = scratch.grid, bestGrid = scratch.bestGrid;
  const w = scratch.w;
  const fwd = scratch.fwd, Wbuf = scratch.Wbuf;
  const place = scratch.place;
  let bestBad = Infinity, bestDis = Infinity;
  let iters = 0;
  // A = concur, B = divide, beta = 1, so:
  //   fA = (1-1/beta)*PA + (1/beta)*x = x
  //   fB = (1+1/beta)*PB - (1/beta)*x = 2*PB - x
  //   x <- x + (PA(fB) - PB(fA)), and PB(fA) = PB(x) since fA = x.
  // So each iteration needs only ONE divide pass (2 line sweeps).
  for (let it = 0; it < maxIters; it++) {
    iters++;
    // PB(x) = divide: row-project r into PBfAr, column-project c into PBfAc.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) w[x] = 1 - 2 * r[y * W + x];
      projectLine(w.subarray(0, W), p.rows[y], place, fwd, Wbuf);
      for (let x = 0; x < W; x++) PBfAr[y * W + x] = place[x];
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) w[y] = 1 - 2 * c[y * W + x];
      projectLine(w.subarray(0, H), p.cols[x], place, fwd, Wbuf);
      for (let y = 0; y < H; y++) PBfAc[y * W + x] = place[y];
    }
    // fB = 2*PB(x) - x, into (fBr, fBc).
    for (let i = 0; i < N; i++) {
      fBr[i] = 2 * PBfAr[i] - r[i];
      fBc[i] = 2 * PBfAc[i] - c[i];
    }
    // PA(fB) = concur of (fBr, fBc): their average.
    for (let i = 0; i < N; i++) { const a = (fBr[i] + fBc[i]) / 2; PAfBr[i] = a; PAfBc[i] = a; }
    // x <- x + (PA(fB) - PB(fA)) = x + (PA(fB) - PB(x)), clamped to [-5, 5].
    for (let i = 0; i < N; i++) {
      let nr = r[i] + (PAfBr[i] - PBfAr[i]);
      let nc = c[i] + (PAfBc[i] - PBfAc[i]);
      r[i] = nr > 5 ? 5 : nr < -5 ? -5 : nr;
      c[i] = nc > 5 ? 5 : nc < -5 ? -5 : nc;
    }
    // Check the consensus grid every 25 iterations.
    if ((it + 1) % 25 === 0 || it === maxIters - 1) {
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) w[x] = 1 - 2 * r[y * W + x];
        projectLine(w.subarray(0, W), p.rows[y], place, fwd, Wbuf);
        for (let x = 0; x < W; x++) Pr[y * W + x] = place[x];
      }
      for (let x = 0; x < W; x++) {
        for (let y = 0; y < H; y++) w[y] = 1 - 2 * c[y * W + x];
        projectLine(w.subarray(0, H), p.cols[x], place, fwd, Wbuf);
        for (let y = 0; y < H; y++) Pc[y * W + x] = place[y];
      }
      let dis = 0;
      for (let i = 0; i < N; i++) { if (Pr[i] !== Pc[i]) dis++; grid[i] = (Pr[i] + Pc[i]) >= 1 ? 1 : 0; }
      const bad = countBad(p, grid);
      if (bad < bestBad || (bad === bestBad && dis < bestDis)) {
        bestBad = bad; bestDis = dis;
        bestGrid.set(grid);
      }
      if (bad === 0) return { grid: bestGrid.slice(), solved: true, iters };
    }
  }
  return { grid: bestGrid.slice(), solved: false, iters };
}

/** Scratch buffers for one puzzle, sized to its largest line. */
function makeScratch(p) {
  const { width: W, height: H } = p;
  const N = W * H;
  const maxK = Math.max(...p.rows.map((c) => c.length), ...p.cols.map((c) => c.length));
  const maxL = Math.max(W, H);
  return {
    r: new Float64Array(N), c: new Float64Array(N),
    Pr: new Float64Array(N), Pc: new Float64Array(N),
    fBr: new Float64Array(N), fBc: new Float64Array(N),
    PAfBr: new Float64Array(N), PAfBc: new Float64Array(N),
    PBfAr: new Float64Array(N), PBfAc: new Float64Array(N),
    grid: new Int8Array(N), bestGrid: new Int8Array(N),
    w: new Float64Array(maxL),
    fwd: new Float64Array((maxK + 1) * (maxL + 1)),
    Wbuf: new Float64Array(maxL + 1),
    place: new Int8Array(maxL),
  };
}

function main() {
  const ids = readdirSync(INPUT_DIR).sort();
  const puzzles = ids.map((id) => ({
    id,
    p: parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8')),
  }));
  const seeds = [12345, 999, 7, 4242, 31337, 2026, 555, 8080];
  const capFor = (p) => {
    const side = Math.max(p.width, p.height);
    return side <= 30 ? 300 : side <= 50 ? 800 : 1200;
  };
  let budget = TOTAL_ITERS;
  const state = new Map(); // id -> {grid, solved}
  // Phase 1: one attempt per puzzle, so every puzzle is answered.
  for (const { id, p } of puzzles) {
    const scratch = makeScratch(p);
    const use = Math.min(capFor(p), budget);
    let res;
    if (use > 0) { res = attempt(p, seeds[0], use, scratch); budget -= res.iters; }
    else res = { grid: new Int8Array(p.width * p.height), solved: false, iters: 0 };
    state.set(id, { grid: res.grid, solved: res.solved, scratch, seedIdx: 1 });
  }
  // Phase 2: spend the remaining budget retrying unsolved puzzles with
  // fresh seeds, smallest first (cheapest per iteration).
  const order = [...puzzles].sort((a, b) =>
    Math.max(a.p.width, a.p.height) - Math.max(b.p.width, b.p.height));
  let progress = true;
  while (budget > 0 && progress) {
    progress = false;
    for (const { id, p } of order) {
      const st = state.get(id);
      if (st.solved || budget <= 0) continue;
      const use = Math.min(capFor(p), budget);
      const res = attempt(p, seeds[st.seedIdx % seeds.length], use, st.scratch);
      budget -= res.iters;
      st.seedIdx++;
      progress = true;
      if (res.solved) { st.solved = true; st.grid = res.grid; }
      else if (res.grid) { st.grid = res.grid; }
      if (budget <= 0) break;
    }
  }
  for (const { id, p } of puzzles) {
    const st = state.get(id);
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    const lines = [];
    for (let y = 0; y < p.height; y++) {
      let s = '';
      for (let x = 0; x < p.width; x++) s += st.grid[y * p.width + x] ? '#' : '.';
      lines.push(s);
    }
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), lines.join('\n') + '\n');
  }
}

main();
