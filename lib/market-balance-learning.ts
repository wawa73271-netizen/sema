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
