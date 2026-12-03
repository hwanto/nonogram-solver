# Nonogram Solver (Soft)

[![bounty](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://img.shields.io/badge/make.fun-rank-blue)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard)
[![reward](https://img.shields.io/badge/make.fun-reward-blue)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

An alternative nonogram solver for make.fun's "Build the best nonogram solver" bounty ($150 in USDC).

## Method

Replicated divide-and-concur with the Elser difference map. The grid is kept
in two copies (a row copy and a column copy). Each step projects the row copy
onto the row clues and the column copy onto the column clues (divide),
averages the two copies (concur), and moves the state by the difference map
(A = concur, B = divide, β = 1). The dynamics are chaotic on purpose: they
wander until the two copies agree, which is exactly a solved grid.

Random nonograms at ~50% density have many solutions, and this finds one
where exact search and local search stall. On the practice set it solves
puzzles the exact solver cannot (including the 60–70 ones).

## Usage

```sh
node /bot/main.ts
```

Reads `/input/<id>/puzzle.txt` for every instance id and writes
`/output/<id>/solution.txt`. Node 22, plain JavaScript, no dependencies,
no network, no wall-clock reads. The work is budgeted by counted
iterations with fixed seeds, so two runs write byte-identical output.

## License

MIT — see [LICENSE](LICENSE).
