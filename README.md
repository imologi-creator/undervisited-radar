# Undervisited Radar — Rank the Next Roblox Breakout

Reads one snapshot of Roblox game records and writes a ranked list of at
most 10 eligible games (under 25,000 total visits) most likely to pass
100,000 visits within 30 days of the snapshot.

## Model

- **Post-release growth fit only.** A game's daily visits before its release
  are zeros, which inflate naive log-slopes. The fit uses only the
  post-release days: a log-linear regression of `log(daily + 1)` on the day
  index, giving a slope and R².
- **Steady growers.** A game is a candidate when it has at least 7
  post-release days, slope between 0.07 and 0.32, R² above 0.7, and a
  last-7-day mean above 200 visits/day. Its score rewards slope, fit
  quality, volume, favorites share, session length, and a last-3-days
  lead over the last 7 days. Fading launches (a huge first day, then
  decline) fail this filter, and an exponential projection is not used —
  it ranks those fading launches first.
- **Young launches.** Age-1 games with strong favorites and sessions, and
  age 2–4 games with a fast, clean early rise, get their own smaller
  candidate lists.
- **Week kind.** The platform drift — the per-day median daily visits of
  the established (25,000+ visits) games, second half vs first half —
  tells a viral week from a flat or quiet one. In a viral week the entry
  picks more games (top 8 steady + top 2 young); otherwise top 3 or top 5
  steady. When steady candidates are scarce and the platform is flat or
  down, the likeliest outcome is that nothing breaks out, so the entry
  answers with an empty list.

## Run locally

```sh
MAKEFUN_INPUT_DIR=./in MAKEFUN_OUTPUT_DIR=./out node main.ts
```

For each `*.in` file in the input directory it writes `<id>.out` with
`{"ranked": [...]}` into the output directory. Node 22+, no dependencies,
no network, deterministic.
