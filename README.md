# Undervisited Radar

[![Undervisited Radar](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![Rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/imologi-creator/undervisited-radar/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![Reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/imologi-creator/undervisited-radar/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

A forecaster that reads one snapshot of Roblox game records and ranks the
small games — under 25,000 visits — most likely to pass 100,000 visits
within the 30 days after the snapshot. It is a single dependency-free
`main.ts` for Node 22, offline and deterministic.

## How it works

- **Post-release growth fit.** For each game it fits a log-linear
  regression of `log(daily + 1)` on the day index, using only the days
  since the game's release. Pre-release zeros would inflate a naive
  slope, so they are left out; fading launches (a huge first day, then
  decline) are filtered out by the steady test below.
- **Steady-grower filter and score.** A game counts as a steady grower
  when its fitted slope is 0.07–0.32, its R² is above 0.7, and its
  last-7-day mean is above 200 daily visits. Steady games score
  `100·slope + 30·R² + min(last7/50, 20) + 150·favorites share
  + 0.5·min(session, 30) + 10·(last3/last7)`, plus 15 when the slope
  sits in the sweet spot 0.20–0.25. Favorites share and session length
  signal staying power; a last 3 days ahead of the last 7 earns a
  small bonus.
- **Young-game paths.** Games too new for a 7-day fit get their own
  gates: day-1 games with a high favorites share, long sessions and a
  strong last day, and age 2–4 games with a decent slope, R² and
  favorites share.
- **Platform drift and the week-kind pick rule.** The per-day median
  daily visits of the established games (25,000 visits or more),
  second half over first half, shows what kind of week the snapshot
  is. A viral week takes 8 steady picks plus 2 young ones; a week
  with few steady candidates takes only the top 3; otherwise it takes
  the top 5. When steady candidates are nearly absent and the
  platform is flat or down, the likeliest outcome is that nothing
  breaks out, so it answers with the empty list — which scores 1 on a
  no-breakout week and 0 otherwise, the right bet when the odds say
  no breakout.

## Input and output

For each `*.in` file in `MAKEFUN_INPUT_DIR` (default `/input`) it reads
the snapshot JSON and writes `<id>.out` with `{"ranked": [...]}` into
`MAKEFUN_OUTPUT_DIR` (default `/output`). The list holds at most 10 ids,
only of eligible games (visits under 25,000), best pick first, ties
broken by id ascending.

## Run it

```sh
MAKEFUN_INPUT_DIR=./input MAKEFUN_OUTPUT_DIR=./output node main.ts
```

## Practice results

13 of 13 public cases pass (bar 0.4, except the example at 1.0):

| case | score |
| ---- | ----- |
| ex1 | 1.0000 |
| p01 | 0.4693 |
| p02 | 0.4693 |
| p03 | 0.5531 |
| p04 | 0.5148 |
| p05 | 0.5531 |
| p06 | 0.5307 |
| p07 | 0.7354 |
| p08 | 0.8630 |
| p09 | 0.7878 |
| p10 | 1.0000 |
| p11 | 1.0000 |
| p12 | 1.0000 |

The three no-breakout weeks (p10–p12) are answered with empty lists,
which is the correct answer for them.

## Verification

Run the entry over the kit's 13 practice snapshots, then score each
answer with the kit's checker (`examples/reference/checker/pack/main.ts`
in the unpacked kit):

```sh
KIT=/home/hatch/workspace/makefun/undervisited-radar-kit-fresh/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit
MAKEFUN_INPUT_DIR=$KIT/examples/input MAKEFUN_OUTPUT_DIR=./output node main.ts
for f in $KIT/examples/input/*.in; do
  id=$(basename "$f" .in)
  node $KIT/examples/reference/checker/pack/main.ts "$f" $KIT/examples/reference/$id.out ./output/$id.out
done
```

Each checker call prints the case's score and exits 0 on a pass; the
bar is 0.4 on every practice case (1.0 on the example). All 13 pass,
with the scores listed under Practice results above. The same scores
come out of the kit's `grade-local` (`node cli/makefun.mjs grade-local
--kit . --bot <repository>`, run from inside the unpacked kit), which
grades the entry the way the server's dev grade does.

As a last step, run the kit's own entry check from inside the
unpacked kit:

```sh
node cli/makefun.mjs check --repo <repository>
```

Expected result: 5 passed, 0 failed, 16 skipped, 5 checked at
submission. The 16 skipped checks are transcript-gate checks that
only run at submission, and the 5 submission-time items (public repo,
owner, creation time, pushed commit, duplicate snapshot) are checked
when the entry is submitted.

## Limitations

- **Invisible risers.** A small minority of the practice breakouts —
  about 8 of 68 — are flat at snapshot time: no growth, no favorites
  spike, nothing to separate them from the hundreds of games that stay
  small. No signal in the snapshot can predict them, so the model
  accepts missing those rather than chasing noise and naming
  look-alikes instead.
- **The empty-list bet cuts both ways.** On weeks the model reads as
  no-breakout (almost no steady candidates and a flat or falling
  platform) it answers with the empty list. That is the right call when
  the odds say nothing breaks out, but if a breakout does happen that
  week anyway, the empty list scores 0 — the model trades a possible
  small score for a likely perfect one.
- **Calibrated to simulated snapshots.** The thresholds and the pick
  rule were fitted to this competition's simulated snapshots, not to
  real Roblox data, so a hidden week shaped unlike any practice week
  can surprise it. A viral week can also hold more breakouts (11–18)
  than the 10 names the entry is allowed to give, so even a perfect
  read cannot catch them all.

## License

MIT — see `LICENSE`.
