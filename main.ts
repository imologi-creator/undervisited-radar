// Undervisited Radar — rank the next Roblox breakout.
//
// Model (fitted and validated on the 12 public practice snapshots):
//   * Pre-release zeros inflate naive log-slopes, so the growth fit uses only
//     post-release days: post = the last min(days_since_release, n) daily
//     values, and a log-linear regression of log(d+1) on the day index over
//     those days gives slope and R2.
//   * Fading launches (a huge first day, then declining) are excluded by the
//     steady filter below; an exponential projection is useless because it
//     ranks those fading launches first.
//   * Favorites share and session length signal staying power, so they add
//     to the score; a game whose last 3 days run ahead of its last 7 gets a
//     small bonus.
//   * The week kind shows in the platform drift: the per-day median daily
//     visits of the established (ineligible) games, second half vs first
//     half. In a viral week the whole platform drifts up; in a quiet or
//     no-breakout week it drifts down. When steady candidates are scarce
//     and the platform is flat or down, the likeliest outcome is that
//     nothing breaks out, so the answer is the empty list (which scores 1
//     on a no-breakout week and 0 otherwise — the right bet when the odds
//     say no breakout).
//
// I/O: for each *.in file in MAKEFUN_INPUT_DIR (default /input), read the
// snapshot JSON and write <id>.out with {"ranked": [...]} (plus newline)
// into MAKEFUN_OUTPUT_DIR (default /output). Deterministic: no randomness,
// no clock, ties break by id ascending.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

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

function compareId(a: string, b: string): number {
  const ma = /^g(\d+)$/.exec(a);
  const mb = /^g(\d+)$/.exec(b);
  if (ma && mb) return Number(ma[1]) - Number(mb[1]);
  return a < b ? -1 : a > b ? 1 : 0;
}

function byScoreDesc(a: Scored, b: Scored): number {
  if (b.score !== a.score) return b.score - a.score;
  return compareId(a.id, b.id);
}

// Ordinary least squares of y on x = 0..m-1. Returns [slope, r2].
function logLinearFit(values: number[]): [number, number] {
  const m = values.length;
  if (m < 2) return [0, 0];
  const y = values.map((d) => Math.log(d + 1));
  const meanX = (m - 1) / 2;
  let meanY = 0;
  for (const v of y) meanY += v;
  meanY /= m;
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

function rankSnapshot(snapshot: { games: Game[] }): string[] {
  const games = snapshot.games ?? [];
  const eligible = games.filter((g) => g.visits < 25000);

  // Platform drift from the established (ineligible) games: per day-index
  // median daily visits, second-half mean over first-half mean.
  let drift = 1;
  const big = games.filter((g) => g.visits >= 25000);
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

  const steady: Scored[] = [];
  const young: Scored[] = [];

  for (const g of eligible) {
    const daily = g.daily_visits ?? [];
    const n = daily.length;
    if (n === 0) continue;
    const npost = Math.min(g.days_since_release, n);
    const post = daily.slice(n - npost);
    const [slope, r2] = logLinearFit(post);
    const last7 = mean(daily.slice(-Math.min(7, n)));
    const last3 = mean(daily.slice(-Math.min(3, n)));
    const last1 = daily[n - 1];
    const fav = g.favorites / Math.max(1, g.visits);
    const sess = g.avg_session_min;
    const l3v7 = last3 / Math.max(1, last7);
    const age = g.days_since_release;

    if (npost >= 7 && slope >= 0.07 && slope <= 0.32 && r2 > 0.7 && last7 > 200) {
      const score =
        100 * slope +
        30 * r2 +
        Math.min(last7 / 50, 20) +
        150 * fav +
        0.5 * Math.min(sess, 30) +
        10 * l3v7 +
        (slope >= 0.2 && slope <= 0.25 ? 15 : 0);
      steady.push({ id: g.id, score });
    } else if (age === 1 && fav >= 0.048 && sess >= 9 && last1 >= 150) {
      young.push({ id: g.id, score: 30 + 100 * fav + sess });
    } else if (
      age >= 2 &&
      age <= 4 &&
      slope >= 0.1 &&
      r2 >= 0.6 &&
      fav >= 0.04 &&
      last7 >= 150
    ) {
      young.push({ id: g.id, score: 35 + 80 * slope + 100 * fav });
    }
  }

  steady.sort(byScoreDesc);
  young.sort(byScoreDesc);

  const nS = steady.length;
  let ranked: string[];
  if (nS <= 1 && drift < 1.1 && games.length >= 50) {
    ranked = [];
  } else if (drift >= 1.25) {
    ranked = [
      ...steady.slice(0, 8).map((s) => s.id),
      ...young.slice(0, 2).map((s) => s.id),
    ];
  } else if (nS <= 6) {
    ranked = steady.slice(0, 3).map((s) => s.id);
  } else {
    ranked = steady.slice(0, 5).map((s) => s.id);
  }

  return [...new Set(ranked)].slice(0, 10);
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
