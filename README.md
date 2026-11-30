# Rubik's Cube Solver — make.fun entry

A fast two-phase (Kociemba) 3×3 Rubik's Cube solver, written for the
make.fun competition "Build the best Rubik's Cube solver" (run 20261129).

## How it works

- Cubie model (corner/edge permutation + orientation), coordinates for
  twist (2187), flip (2048), UD-slice (495), corner permutation (40320),
  UD-edge permutation (40320) and middle-edge permutation (24).
- Move tables and pruning tables (twist/slice, flip/slice, corner/middle,
  edge/middle) built by BFS at startup.
- Search: phase 1 by exact depth to the subgroup <U, D, R2, F2, L2, B2>,
  then phase 2 inside the subgroup by exact depth; both iterative-deepening
  with the pruning tables as admissible heuristics. The best solution found
  within a fixed per-cube node budget is kept.
- Deterministic: the search is budgeted by node count only, never the wall
  clock, so two runs produce byte-identical output.

## Usage

`main.ts` is the entry point (Node 22, no dependencies). It reads
`cube.txt` from each instance directory under `/input` and writes
`solution.txt` (whitespace-separated moves, half-turn metric) under
`/output/<id>/`.

## Results (practice set, grade-local)

- Score **641,301** (10/10 solved, mean ~20.0 moves), vs the house
  two-phase baseline's 564,967.
- Wall time ~17 s of the 60 s budget, deterministic across runs.

## License

MIT (see LICENSE).
