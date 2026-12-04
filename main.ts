// Undervisited Radar — rank the next Roblox breakout.
//
// Model: rank steady growers, not raw size.
//   * Pre-release days are zeros in daily_visits, so a naive log-slope over
//     all 14 days is inflated by the jump from 0 to the launch day. The fit
//     therefore uses only post-release days: the last
//     min(days_since_release, n) daily values.
//   * A steady grower rises smoothly: log-linear slope 0.07–0.32 with
//     R² > 0.7 and a last-7-day mean above 200 visits/day. Fading launches
//     (a big first day, then decline) fail the slope/R² gates; one-day
//     spikes fail R².
//   * Favorites share and session length signal staying power, so they add
//     to the score. A game whose last 3 days run ahead of its last 7 gets a
//     small momentum bonus. Slopes in the 0.20–0.25 band get an extra bonus:
//     fast enough to reach 100k in 30 days, not so fast it is usually a spike.
//
// I/O: for each *.in file in MAKEFUN_INPUT_DIR (default /input), read the
// snapshot JSON and write <id>.out with {"ranked": [...]} (plus newline)
// into MAKEFUN_OUTPUT_DIR (default /output). Deterministic: no randomness,
// no clock, ties break by id ascending (numeric part first).

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Model constants (tuned and validated on the 12 public practice
// snapshots; changing any of them changes the picks).
const ELIGIBLE_MAX_VISITS = 25000; // a game below this may break out
const LAST7_WINDOW = 7;
const LAST3_WINDOW = 3;
// Steady-grower gate.
const STEADY_MIN_DAYS = 7;
const STEADY_SLOPE_LO = 0.07;
const STEADY_SLOPE_HI = 0.32;
const STEADY_R2_MIN = 0.7;
const STEADY_LAST7_MIN = 200;
// Steady score weights.
const SCORE_SLOPE_W = 100;
const SCORE_R2_W = 30;
const SCORE_LAST7_DIV = 50;
const SCORE_LAST7_CAP = 20;
const SCORE_FAV_W = 150;
const SCORE_SESS_W = 0.5;
const SCORE_SESS_CAP = 30;
const SCORE_MOMENTUM_W = 10;
const SWEET_SLOPE_LO = 0.2;
const SWEET_SLOPE_HI = 0.25;
const SWEET_BONUS = 15;
// Young game, age 1: too little history for the steady fit.
const YOUNG1_FAV_MIN = 0.048;
const YOUNG1_SESS_MIN = 9;
const YOUNG1_LAST1_MIN = 150;
const YOUNG1_BASE = 30;
const YOUNG1_FAV_W = 100;
// Young game, age 2-4: a few days of steady growth with traction.
const YOUNG234_AGE_LO = 2;
const YOUNG234_AGE_HI = 4;
const YOUNG234_SLOPE_MIN = 0.1;
const YOUNG234_R2_MIN = 0.6;
const YOUNG234_FAV_MIN = 0.04;
const YOUNG234_LAST7_MIN = 150;
const YOUNG234_BASE = 35;
const YOUNG234_SLOPE_W = 80;
const YOUNG234_FAV_W = 100;
// Week-kind pick rule.
const EMPTY_DRIFT_MAX = 1.1;
const EMPTY_MIN_GAMES = 50;
const VIRAL_DRIFT_MIN = 1.25;
const VIRAL_STEADY = 8;
const VIRAL_YOUNG = 2;
const QUIET_STEADY_MAX = 6;
const QUIET_PICK = 3;
const NORMAL_PICK = 5;
const MAX_RANKED = 10;

interface Game {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
}

interface Scored {
  id: string;
  score: number;
}

// Compare ids: numeric part first (g2 < g10), then lexicographic.
function compareId(a: string, b: string): number {
  const da = /\d+/.exec(a);
  const db = /\d+/.exec(b);
  if (da && db) {
    const diff = Number(da[0]) - Number(db[0]);
    if (diff !== 0) return diff;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function byScoreDesc(a: Scored, b: Scored): number {
  if (b.score !== a.score) return b.score - a.score;
  return compareId(a.id, b.id);
}

function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Ordinary least squares of y = log(d + 1) on x = 0..m-1.
// Returns [slope, r2]. A flat series has r2 = 1 by convention.
function logLinearFit(values: number[]): [number, number] {
  const m = values.length;
  if (m < 2) return [0, 0];
  const y = values.map((d) => Math.log(d + 1));
  const meanX = (m - 1) / 2;
  const meanY = mean(y);
  let sxx = 0;
  let sxy = 0;
  let sst = 0;
  for (let i = 0; i < m; i++) {
    const dx = i - meanX;
    const dy = y[i] - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    sst += dy * dy;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  let ssr = 0;
  for (let i = 0; i < m; i++) {
    const pred = meanY + slope * (i - meanX);
    ssr += (y[i] - pred) * (y[i] - pred);
  }
  const r2 = sst === 0 ? 1 : 1 - ssr / sst;
  return [slope, r2];
}

function rankSnapshot(snapshot: { games: Game[] }): string[] {
  const games = snapshot.games ?? [];
  const eligible = games.filter((g) => g.visits < ELIGIBLE_MAX_VISITS);
  const steady: Scored[] = [];
  const young: Scored[] = [];

  for (const g of eligible) {
    const daily = g.daily_visits ?? [];
    const n = daily.length;
    if (n === 0) continue;
    const npost = Math.min(g.days_since_release, n);
    const post = daily.slice(n - npost);
    const [slope, r2] = logLinearFit(post);
    const last7 = mean(daily.slice(-Math.min(LAST7_WINDOW, n)));
    const last3 = mean(daily.slice(-Math.min(LAST3_WINDOW, n)));
    const fav = g.favorites / Math.max(1, g.visits);
    const sess = g.avg_session_min;
    const last1 = daily[n - 1];
    const age = g.days_since_release;

    if (
      npost >= STEADY_MIN_DAYS &&
      slope >= STEADY_SLOPE_LO &&
      slope <= STEADY_SLOPE_HI &&
      r2 > STEADY_R2_MIN &&
      last7 > STEADY_LAST7_MIN
    ) {
      const score =
        SCORE_SLOPE_W * slope +
        SCORE_R2_W * r2 +
        Math.min(last7 / SCORE_LAST7_DIV, SCORE_LAST7_CAP) +
        SCORE_FAV_W * fav +
        SCORE_SESS_W * Math.min(sess, SCORE_SESS_CAP) +
        SCORE_MOMENTUM_W * (last3 / Math.max(1, last7)) +
        (slope >= SWEET_SLOPE_LO && slope <= SWEET_SLOPE_HI ? SWEET_BONUS : 0);
      steady.push({ id: g.id, score });
    } else if (
      age === 1 &&
      fav >= YOUNG1_FAV_MIN &&
      sess >= YOUNG1_SESS_MIN &&
      last1 >= YOUNG1_LAST1_MIN
    ) {
      // Brand-new game with strong early love: too little history for the
      // steady fit, but high favorites share and a long first session.
      young.push({ id: g.id, score: YOUNG1_BASE + YOUNG1_FAV_W * fav + sess });
    } else if (
      age >= YOUNG234_AGE_LO &&
      age <= YOUNG234_AGE_HI &&
      slope >= YOUNG234_SLOPE_MIN &&
      r2 >= YOUNG234_R2_MIN &&
      fav >= YOUNG234_FAV_MIN &&
      last7 >= YOUNG234_LAST7_MIN
    ) {
      // A few days old, already growing steadily with real traction.
      young.push({
        id: g.id,
        score: YOUNG234_BASE + YOUNG234_SLOPE_W * slope + YOUNG234_FAV_W * fav,
      });
    }
  }

  steady.sort(byScoreDesc);
  young.sort(byScoreDesc);

  // Platform drift from the established (ineligible) games: per-day
  // median daily visits, second-half mean over first-half mean. A viral
  // week lifts the whole platform; a quiet or no-breakout week drifts
  // down. With no ineligible games, or a zero first half, drift is 1.
  let drift = 1;
  const big = games.filter((g) => g.visits >= ELIGIBLE_MAX_VISITS);
  if (big.length > 0) {
    const len = Math.max(...big.map((g) => g.daily_visits.length));
    if (len >= 2) {
      const series: number[] = [];
      for (let i = 0; i < len; i++) {
        const col: number[] = [];
        for (const g of big) {
          if (i < g.daily_visits.length) col.push(g.daily_visits[i]);
        }
        series.push(median(col));
      }
      const half = Math.floor(len / 2);
      const first = mean(series.slice(0, half));
      const second = mean(series.slice(half));
      if (first > 0) drift = second / first;
    }
  }

  // Week-kind pick rule: how many steady candidates there are, and where
  // the platform is drifting, decides how many to name — and whether to
  // name any at all.
  const nS = steady.length;
  let ranked: string[];
  if (nS <= 1 && drift < EMPTY_DRIFT_MAX && games.length >= EMPTY_MIN_GAMES) {
    // Almost no steady candidates and a flat or falling platform: the
    // likeliest outcome is no breakout, so answer the empty list.
    ranked = [];
  } else if (drift >= VIRAL_DRIFT_MIN) {
    ranked = [
      ...steady.slice(0, VIRAL_STEADY).map((s) => s.id),
      ...young.slice(0, VIRAL_YOUNG).map((s) => s.id),
    ];
  } else if (nS <= QUIET_STEADY_MAX) {
    ranked = steady.slice(0, QUIET_PICK).map((s) => s.id);
  } else {
    ranked = steady.slice(0, NORMAL_PICK).map((s) => s.id);
  }

  return [...new Set(ranked)].slice(0, MAX_RANKED);
}

function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const files = readdirSync(INPUT_DIR)
    .filter((f) => f.endsWith('.in'))
    .sort();
  for (const f of files) {
    const id = f.slice(0, -3);
    const snapshot = JSON.parse(readFileSync(join(INPUT_DIR, f), 'utf8'));
    const ranked = rankSnapshot(snapshot);
    writeFileSync(join(OUTPUT_DIR, `${id}.out`), JSON.stringify({ ranked }) + '\n', {
      mode: 0o644,
    });
  }
}

main();
