// Two-phase 3x3x3 Rubik's Cube solver, written from scratch for
// rubiks-cube-solver-01 (make.fun). Kociemba's two-phase algorithm:
// phase 1 reaches the subgroup G1 (all corners/edges oriented, UD-slice
// edges in the slice) and phase 2 solves inside G1. Coordinates,
// move tables and pruning tables are built at startup by breadth-first
// search; the search itself is iterative-deepening DFS counted in nodes
// only, never the wall clock, so two runs write the same bytes.
//
// The cube conventions (facelet order, cubie numbering, the six face
// turns) are the competition's own spec: cube.txt is Kociemba's
// 54-letter facelet string, faces U, R, F, D, L, B.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVE_NAMES = ['U', "U2", "U'", 'R', "R2", "R'", 'F', "F2", "F'", 'D', "D2", "D'", 'L', "L2", "L'", 'B', "B2", "B'"];
// G1 moves (phase 2): U, U2, U', D, D2, D', R2, L2, F2, B2.
const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---- cubie model -------------------------------------------------------
// Corners URF=0, UFL=1, ULB=2, UBR=3, DFR=4, DLF=5, DBL=6, DRB=7.
// Edges UR=0, UF=1, UL=2, UB=3, DR=4, DF=5, DL=6, DB=7, FR=8, FL=9, BL=10, BR=11.
// A face turn is a permutation plus orientation deltas: the cubie now at
// slot `to` came from slot perm[to], its orientation shifted by delta[to].
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// ---- facelet layout (Kociemba) -----------------------------------------
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** Parse a 54-letter facelet string into cubie arrays, or null. */
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

/** The facelet string of a cubie cube (used only to verify parsing). */
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// ---- coordinates -------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}
/** Lehmer code of a permutation p[0..n-1] of 0..n-1. */
function permIndex(p, n) {
  return permIndexBuf(p, 0, n, 0);
}
/** Lehmer code reading from a buffer at an offset, values minus `sub`. */
function permIndexBuf(arr, off, n, sub) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    const vi = arr[off + i] - sub;
    for (let j = i + 1; j < n; j++) if (arr[off + j] - sub < vi) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function permFromIndex(idx, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const fac = FACT[n - 1 - i];
    const q = (idx / fac) | 0;
    idx -= q * fac;
    out[i] = avail[q];
    avail.splice(q, 1);
  }
  return out;
}
function twistIndex(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistToCo(t, co) {
  let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
}
function flipIndex(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
function flipToEo(v, eo) {
  let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = v % 2; s += eo[i]; v = (v / 2) | 0; }
  eo[11] = s % 2;
}
/** Rank of the 4 sorted slice-edge positions among 12 (combinatorial). */
function sliceIndex(pos) {
  return cnk(pos[0], 1) + cnk(pos[1], 2) + cnk(pos[2], 3) + cnk(pos[3], 4);
}
function slicePositions(idx) {
  const pos = [0, 0, 0, 0];
  let r = idx;
  for (let k = 4; k >= 1; k--) {
    let c = k - 1;
    while (cnk(c + 1, k) <= r) c++;
    pos[k - 1] = c;
    r -= cnk(c, k);
  }
  return pos;
}
const SOLVED_SLICE = sliceIndex([8, 9, 10, 11]); // 494

// ---- move tables (built once) ------------------------------------------
let twistMove, flipMove, sliceMove; // [coord][18] phase-1 moves
let cpMove2, epMove2, midMove2;     // [coord][10] G1 moves (phase 2)
let prunTS, prunFS, prunCP, prunEP; // pruning tables (Uint8Array)

function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18);
  flipMove = new Uint16Array(2048 * 18);
  sliceMove = new Uint16Array(495 * 18);
  cpMove2 = new Uint16Array(40320 * 10);
  epMove2 = new Uint16Array(40320 * 10);
  midMove2 = new Uint16Array(24 * 10);
  const co = new Array(8), eo = new Array(12), cp = new Array(8), ep = new Array(12);
  const nco = new Array(8), neo = new Array(12), ncp = new Array(8), nep = new Array(12);
  // Base (quarter-turn) transitions, then compose powers through the table.
  for (let face = 0; face < 6; face++) {
    const m0 = face * 3; // quarter turn
    for (let t = 0; t < 2187; t++) {
      twistToCo(t, co);
      for (let i = 0; i < 8; i++) nco[i] = (co[CP[face][i]] + CO[face][i]) % 3;
      twistMove[t * 18 + m0] = twistIndex(nco);
    }
    for (let v = 0; v < 2048; v++) {
      flipToEo(v, eo);
      for (let i = 0; i < 12; i++) neo[i] = (eo[EP[face][i]] + EO[face][i]) % 2;
      flipMove[v * 18 + m0] = flipIndex(neo);
    }
    for (let s = 0; s < 495; s++) {
      const pos = slicePositions(s);
      const inSlice = new Array(12).fill(false);
      for (const p of pos) inSlice[p] = true;
      const npos = [];
      for (let i = 0; i < 12; i++) if (inSlice[EP[face][i]]) npos.push(i);
      sliceMove[s * 18 + m0] = sliceIndex(npos);
    }
  }
  // Compose half and counter-quarter turns from the quarter-turn table.
  for (let face = 0; face < 6; face++) {
    const m0 = face * 3;
    for (let t = 0; t < 2187; t++) {
      const a = twistMove[t * 18 + m0];
      twistMove[t * 18 + m0 + 1] = twistMove[a * 18 + m0];
      twistMove[t * 18 + m0 + 2] = twistMove[twistMove[a * 18 + m0] * 18 + m0];
    }
    for (let v = 0; v < 2048; v++) {
      const a = flipMove[v * 18 + m0];
      flipMove[v * 18 + m0 + 1] = flipMove[a * 18 + m0];
      flipMove[v * 18 + m0 + 2] = flipMove[flipMove[a * 18 + m0] * 18 + m0];
    }
    for (let s = 0; s < 495; s++) {
      const a = sliceMove[s * 18 + m0];
      sliceMove[s * 18 + m0 + 1] = sliceMove[a * 18 + m0];
      sliceMove[s * 18 + m0 + 2] = sliceMove[sliceMove[a * 18 + m0] * 18 + m0];
    }
  }
  // Phase-2 move tables (G1 moves only; they preserve the U/D vs middle split).
  for (let gi = 0; gi < 10; gi++) {
    const m = G1_MOVES[gi];
    const face = (m / 3) | 0;
    const power = m % 3;
    for (let c = 0; c < 40320; c++) {
      permFromIndex(c, 8, cp);
      for (let k = 0; k <= power; k++) {
        for (let i = 0; i < 8; i++) ncp[i] = cp[CP[face][i]];
        for (let i = 0; i < 8; i++) cp[i] = ncp[i];
      }
      cpMove2[c * 10 + gi] = permIndex(cp, 8);
    }
    for (let c = 0; c < 40320; c++) {
      permFromIndex(c, 8, ep);
      for (let i = 8; i < 12; i++) ep[i] = i;
      for (let k = 0; k <= power; k++) {
        for (let i = 0; i < 12; i++) nep[i] = ep[EP[face][i]];
        for (let i = 0; i < 12; i++) ep[i] = nep[i];
      }
      epMove2[c * 10 + gi] = permIndex(ep, 8);
    }
    for (let c = 0; c < 24; c++) {
      const midIn = new Array(4);
      permFromIndex(c, 4, midIn);
      for (let i = 0; i < 8; i++) ep[i] = i;
      for (let i = 8; i < 12; i++) ep[i] = 8 + midIn[i - 8];
      for (let k = 0; k <= power; k++) {
        for (let i = 0; i < 12; i++) nep[i] = ep[EP[face][i]];
        for (let i = 0; i < 12; i++) ep[i] = nep[i];
      }
      const mid = [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8];
      midMove2[c * 10 + gi] = permIndex(mid, 4);
    }
  }
}

/** Breadth-first distances from the solved coordinate pair. */
function bfsPrune(n1, n2, moveTable1, moveTable2, nMoves, start1, start2) {
  const N = n1 * n2;
  const dist = new Uint8Array(N).fill(255);
  const queue = new Int32Array(N);
  let head = 0, tail = 0;
  const start = start1 * n2 + start2;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s];
    const a = (s / n2) | 0;
    const b = s % n2;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable1[a * nMoves + m] * n2 + moveTable2[b * nMoves + m];
      if (dist[ns] === 255) {
        dist[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return dist;
}

function buildPruningTables() {
  // Phase 1: (twist, slice) and (flip, slice), 18 moves.
  prunTS = bfsPrune(2187, 495, twistMove, sliceMove, 18, 0, SOLVED_SLICE);
  prunFS = bfsPrune(2048, 495, flipMove, sliceMove, 18, 0, SOLVED_SLICE);
  // Phase 2: (corner perm, mid) and (UD edge perm, mid), 10 G1 moves.
  prunCP = bfsPrune(40320, 24, cpMove2, midMove2, 10, 0, 0);
  prunEP = bfsPrune(40320, 24, epMove2, midMove2, 10, 0, 0);
}

function initTables() {
  buildMoveTables();
  buildPruningTables();
}


// ---- search ------------------------------------------------------------
// Kociemba's structure: phase 1 by exact depth d1, iterated from 0 upward;
// for each phase-1 solution (a G1 state at depth d1) phase 2 by exact depth
// d2, iterated from its lower bound upward while the total stays under the
// best length found. The search is counted in nodes only, never the wall
// clock, so two runs write the same bytes. The best solution found within
// the per-cube node budget is kept.
const MAXD = 26;
const tw = new Int16Array(MAXD);
const fl = new Int16Array(MAXD);
const sl = new Int16Array(MAXD);
const cpS = new Int8Array(MAXD * 8);
const epS = new Int8Array(MAXD * 12);
const seq = new Int8Array(MAXD);
// Phase-2 state per depth (coordinates only; G1 moves keep them closed).
const cp2 = new Int32Array(MAXD);
const ep2 = new Int32Array(MAXD);
const mid2 = new Int32Array(MAXD);

let spent = 0;
let nodeCap = 0;
let stopSearch = false;
let bestLen = 23;
let bestMoves = null;
let n1count = 0, n2count = 0, g1calls = 0;

// A move that stays inside G1 (U/D any turn, or a half turn of R/L/F/B).
const IN_MOVES2 = new Array(18);
for (let m = 0; m < 18; m++) {
  const face = (m / 3) | 0;
  IN_MOVES2[m] = (face === 0 || face === 3 || (m % 3) === 1);
}

const DEBUG = !!process.env.MAKEFUN_DEBUG;
function dbg(...a) { if (DEBUG) console.error(...a); }

function h1At(d) {
  const a = prunTS[tw[d] * 495 + sl[d]];
  const b = prunFS[fl[d] * 495 + sl[d]];
  return a > b ? a : b;
}
function h2At(cpI, epI, midI) {
  const a = prunCP[cpI * 24 + midI];
  const b = prunEP[epI * 24 + midI];
  return a > b ? a : b;
}

// Scratch for applying one move to the cubie arrays (no per-node allocation).
const _tc = new Int8Array(8), _te = new Int8Array(12);
const _nc = new Int8Array(8), _ne = new Int8Array(12);

function phase2(depth, togo, lastFace) {
  if (stopSearch) return false;
  if (++spent > nodeCap) { stopSearch = true; return false; }
  n2count++;
  const cpI = cp2[depth], epI = ep2[depth], midI = mid2[depth];
  const h = h2At(cpI, epI, midI);
  if (h > togo) return false;
  if (togo === 0) return h === 0;
  for (let gi = 0; gi < 10; gi++) {
    const m = G1_MOVES[gi];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (face === ((lastFace + 3) % 6) && face < lastFace) continue;
    cp2[depth + 1] = cpMove2[cpI * 10 + gi];
    ep2[depth + 1] = epMove2[epI * 10 + gi];
    mid2[depth + 1] = midMove2[midI * 10 + gi];
    seq[depth] = m;
    if (phase2(depth + 1, togo - 1, face)) return true;
    if (stopSearch) return false;
  }
  return false;
}

function startPhase2(d1) {
  g1calls++;
  const cp0 = d1 * 8, ep0 = d1 * 12;
  const cpI = permIndexBuf(cpS, cp0, 8, 0);
  const epI = permIndexBuf(epS, ep0, 8, 0);
  const midI = permIndexBuf(epS, ep0 + 8, 4, 8);
  const last = d1 === 0 ? -1 : (seq[d1 - 1] / 3) | 0;
  const d2min = h2At(cpI, epI, midI);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    cp2[d1] = cpI; ep2[d1] = epI; mid2[d1] = midI;
    if (phase2(d1, d2, last)) {
      bestLen = d1 + d2;
      bestMoves = Array.from(seq.subarray(0, bestLen));
      return;
    }
    if (stopSearch) return;
  }
}

function phase1(depth, togo, lastFace) {
  if (stopSearch) return;
  if (++spent > nodeCap) { stopSearch = true; return; }
  n1count++;
  const h = h1At(depth);
  if (h > togo) return;
  if (togo === 0) {
    if (h === 0 && (depth === 0 || !IN_MOVES2[seq[depth - 1]])) startPhase2(depth);
    return;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (face === ((lastFace + 3) % 6) && face < lastFace) continue;
    const nd = depth + 1;
    tw[nd] = twistMove[tw[depth] * 18 + m];
    fl[nd] = flipMove[fl[depth] * 18 + m];
    sl[nd] = sliceMove[sl[depth] * 18 + m];
    const cp0 = depth * 8, ncp0 = nd * 8;
    const ep0 = depth * 12, nep0 = nd * 12;
    const P = CP[face], Q = EP[face];
    for (let i = 0; i < 8; i++) _tc[i] = cpS[cp0 + i];
    for (let i = 0; i < 12; i++) _te[i] = epS[ep0 + i];
    for (let k = 0; k <= m % 3; k++) {
      for (let i = 0; i < 8; i++) _nc[i] = _tc[P[i]];
      for (let i = 0; i < 12; i++) _ne[i] = _te[Q[i]];
      for (let i = 0; i < 8; i++) _tc[i] = _nc[i];
      for (let i = 0; i < 12; i++) _te[i] = _ne[i];
    }
    for (let i = 0; i < 8; i++) cpS[ncp0 + i] = _tc[i];
    for (let i = 0; i < 12; i++) epS[nep0 + i] = _te[i];
    seq[depth] = m;
    phase1(nd, togo - 1, face);
    if (stopSearch) return;
  }
}

// Per-cube node budget (fixed count, never the clock).
const NODE_BUDGET = 6000000;
// Phase-1 depth cap: the distance to G1 is at most 12, and good solutions
// sit near it; deeper phase-1 trees burn the budget without shortening the total.
const D1_MAX = 14;

/** Solve one cube; returns an array of move numbers, or null. */
function solveCube(cube) {
  const cp0 = cube.cp, co = cube.co, ep0 = cube.ep, eo = cube.eo;
  let solved = true;
  for (let i = 0; i < 8; i++) if (cp0[i] !== i || co[i] !== 0) { solved = false; break; }
  if (solved) for (let i = 0; i < 12; i++) if (ep0[i] !== i || eo[i] !== 0) { solved = false; break; }
  if (solved) return [];
  tw[0] = twistIndex(co);
  fl[0] = flipIndex(eo);
  {
    const pos = [];
    for (let i = 0; i < 12; i++) if (ep0[i] >= 8) pos.push(i);
    sl[0] = sliceIndex(pos);
  }
  for (let i = 0; i < 8; i++) cpS[i] = cp0[i];
  for (let i = 0; i < 12; i++) epS[i] = ep0[i];
  bestLen = 23;
  bestMoves = null;
  spent = 0;
  stopSearch = false;
  nodeCap = NODE_BUDGET;
  n1count = 0; n2count = 0; g1calls = 0;
  for (let d1 = 0; d1 < bestLen && d1 <= D1_MAX && !stopSearch; d1++) {
    phase1(0, d1, -1);
  }
  dbg(`  best ${bestMoves === null ? 'NONE' : bestMoves.length + ' moves'} spent=${spent} (p1=${n1count} p2=${n2count} g1calls=${g1calls})`);
  return bestMoves;
}

// ---- driver ------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
dbg('tables built');
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  if (toFacelets(cube) !== facelets) throw new Error(`${id}: parse round-trip failed`);
  const moves = solveCube(cube);
  dbg(`${id}: ${moves === null ? 'NO SOLUTION' : moves.length + ' moves'}`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
