import { DECAY, FACTOR } from "ts-fsrs";
import { getSettings } from "./settings";
import type { ReviewEntry } from "./storage";

// FSRS adjusted to this user. Its 19 parameters come from many people's reviews, and
// fitting them all to one person needs thousands. A single correction can be estimated
// from a few hundred: how much longer or shorter than FSRS thinks this user's memory
// lasts. Every wait is multiplied by it, so that lines come due when the chance of
// remembering them is really 90%.

export const MIN_REVIEWS = 100;
const LAST = 1000; // recent reviews tell more about today's memory
const [MIN_FACTOR, MAX_FACTOR] = [0.5, 2];
// How far from FSRS people usually are, as a deviation of the factor's logarithm. With
// few reviews it keeps the estimate close to 1, so that a bad day changes little.
const SPREAD = 0.3;

export interface WaitFit {
  used: number; // reviews that say something about this
  recalled: number; // share remembered, 0..1
  expected: number; // share FSRS expected
  factor: number; // 1 = as FSRS says
}

const recall = (days: number, stability: number) =>
  (1 + (FACTOR * days) / stability) ** DECAY;

export function fitWaits(log: ReviewEntry[]): WaitFit {
  const data = log
    .filter((e) => (e.days ?? 0) >= 1 && (e.stability ?? 0) > 0)
    .slice(-LAST)
    .map((e) => ({ ok: e.correct, days: e.days!, stability: e.stability! }));
  const used = data.length;
  const mean = (f: (e: (typeof data)[number]) => number) =>
    used ? data.reduce((sum, e) => sum + f(e), 0) / used : 0;
  const fit = {
    used,
    recalled: mean((e) => (e.ok ? 1 : 0)),
    expected: mean((e) => recall(e.days, e.stability)),
    factor: 1,
  };
  if (used < MIN_REVIEWS) return fit;

  // The most likely factor, tried in steps of 1%.
  let best = -Infinity;
  for (let x = Math.log(MIN_FACTOR); x <= Math.log(MAX_FACTOR) + 1e-9; x += 0.01) {
    const factor = Math.exp(x);
    let score = -(x ** 2) / (2 * SPREAD ** 2);
    for (const e of data) {
      const p = recall(e.days, e.stability * factor);
      score += Math.log(e.ok ? p : 1 - p);
    }
    if (score > best) {
      best = score;
      fit.factor = Math.min(MAX_FACTOR, factor);
    }
  }
  return fit;
}

let factor = 1;
// Called whenever the review log is read or grows.
export function learnFrom(log: ReviewEntry[]): void {
  factor = fitWaits(log).factor;
}

export const waitFactor = () => (getSettings().adaptWaits ? factor : 1);
