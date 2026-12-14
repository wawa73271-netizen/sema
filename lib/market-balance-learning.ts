import type { TickPoint } from "@/lib/deriv";

export type ShortTermParitySummary = {
  sampleSize: number; evenCount: number; oddCount: number;
  evenPercent: number | null; oddPercent: number | null; score: number;
};

function parityBalance(ticks: TickPoint[]): number {
  if (!ticks.length) return 0;
  const even = ticks.filter((tick) => tick.digit % 2 === 0).length;
  return Math.max(0, 1 - Math.abs(even / ticks.length - 0.5) / 0.5);
}

/** Scores the rolling 10/50-tick parity balance; the 50-tick window is weighted more heavily. */
export function summarizeShortTermParity(recent10: TickPoint[], recent50: TickPoint[]): ShortTermParitySummary {
  const window = recent10.length >= 10 ? recent10 : recent50;
  const evenCount = window.filter((tick) => tick.digit % 2 === 0).length;
  const oddCount = window.length - evenCount;
  const has10 = recent10.length >= 10;
  const has50 = recent50.length >= 50;
  const score = has10 && has50 ? parityBalance(recent10) * 0.4 + parityBalance(recent50) * 0.6
    : has10 ? parityBalance(recent10) : has50 ? parityBalance(recent50) : 0;
  return { sampleSize: window.length, evenCount, oddCount,
    evenPercent: window.length ? evenCount / window.length * 100 : null,
    oddPercent: window.length ? oddCount / window.length * 100 : null, score };
}

/**
 * Converts the scanner's observed short-term pattern score into a conservative
 * per-market run allowance. This is a pattern/readiness allowance, not a win
 * probability. The caller uses 3 as the fallback while scanner data is unavailable.
 */
export function recommendMarketRunAllowance(score: number, eligible: boolean): number {
  if (!eligible || !Number.isFinite(score)) return 1;
  if (score >= 90) return 10;
  if (score >= 85) return 9;
  if (score >= 80) return 8;
  if (score >= 75) return 7;
  if (score >= 70) return 6;
  if (score >= 65) return 5;
  if (score >= 60) return 4;
  if (score >= 50) return 3;
  if (score >= 40) return 2;
  return 1;
}


/** Selects 1-10 individual purchases for the next run, not a number of runs. */
export function recommendMarketBuyCount(score: number, eligible: boolean, previousRunHadLoss = false): number {
  if (!eligible || !Number.isFinite(score)) return 1;
  const raw = score >= 90 ? 10 : score >= 85 ? 9 : score >= 80 ? 8 : score >= 75 ? 7 : score >= 70 ? 6 : score >= 65 ? 5 : score >= 60 ? 4 : score >= 50 ? 3 : score >= 40 ? 2 : 1;
  return Math.max(1, Math.min(10, raw - (previousRunHadLoss ? 1 : 0)));
}


/** A market is considered near-balanced only after a complete 50-tick sample.
 * The weighted 10/50-tick parity-balance score must be at least 0.80. */
export function isNearBalancedParity(score: number, hasFull50TickWindow: boolean): boolean {
  return hasFull50TickWindow && Number.isFinite(score) && score >= 0.8;
}

/** Balanced markets may use at most three purchases in the next Every Tick run.
 * The adaptive recommendation can still reduce that number below three. */
export function capBalancedMarketBuyCount(
  recommendedCount: number,
  balanceScore: number,
  hasFull50TickWindow: boolean,
): number {
  const safeRecommendation = Number.isFinite(recommendedCount)
    ? Math.max(1, Math.min(10, Math.floor(recommendedCount)))
    : 1;
  return isNearBalancedParity(balanceScore, hasFull50TickWindow)
    ? Math.min(3, safeRecommendation)
    : safeRecommendation;
}
