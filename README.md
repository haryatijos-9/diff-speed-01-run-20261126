# Diff Blitz

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/haryatijos-9/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/haryatijos-9/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: `solve.js` answers exactly as
makefun-diff does on every case — the same lines, the same Myers edit
script (common prefix, then common suffix, then the greedy search that
keeps, on each diagonal, the path furthest into the old text and breaks
ties toward the deletion), and the same hunks with 3 lines of context —
but in about half the CPU time.

How it gets faster:

- every distinct line is interned once to a small integer, so the search
  compares ints instead of strings;
- the search keeps its diagonals in one flat `Int32Array` trace (diagonal
  `k` of depth `d` lives at `d*d + k + d`), with no per-step allocation
  at all;
- the script is rebuilt by walking that trace backwards instead of
  carrying a linked list of path components through the search.

`main.ts` is the harness driver: it reads every case from
`/input/cases.json`, answers each one alone with `run` from `solve.js`,
and writes `/output/answers.json`.

## Entry

- Competition: [diff-speed-01-run-20261126](https://make.fun/bounty/diff-speed-01-run-20261126)
- `solve.js` — dependency-free ES module, `run(input)` returns
  makefun-diff's patch of `{ old, new }` as one string
- `main.ts` — the program the harness runs (`node /bot/main.ts`)
