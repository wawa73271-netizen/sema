import type { TickPoint } from "@/lib/deriv";

export type StrategyMarketAssessment = {
  score: number;
  eligible: boolean;
  entryPatterns: number;
  shortEntryPatterns: number;
  momentum50: "EVEN" | "ODD" | "NEUTRAL";
  momentum10: "EVEN" | "ODD" | "NEUTRAL";
};

/** Strategy-only assessment retained for the Every Tick run allowance; never used by the general market scanner. */
export function assessEvenOddStrategyMarket(ticks: TickPoint[]): StrategyMarketAssessment {
  const sample = ticks.slice(-1000);
  const recent50 = sample.slice(-50);
  const recent10 = sample.slice(-10);
  const momentum = (items: TickPoint[]): "EVEN" | "ODD" | "NEUTRAL" => {
    if (items.length < 10) return "NEUTRAL";
    const half = Math.floor(items.length / 2);
    const rate = (part: TickPoint[]) => part.filter((tick) => tick.digit % 2 === 0).length / part.length;
    const delta = rate(items.slice(half)) - rate(items.slice(0, half));
    return delta >= 0.08 ? "EVEN" : delta <= -0.08 ? "ODD" : "NEUTRAL";
  };
  const countPatterns = (items: TickPoint[]) => {
    let count = 0;
    for (let index = 3; index < items.length; index += 1) {
      const parity = items[index].digit % 2;
      let run = 0;
      for (let cursor = index - 1; cursor >= 0 && items[cursor].digit % 2 !== parity; cursor -= 1) run += 1;
      if (run === 3 || run === 4) count += 1;
    }
    return count;
  };
  const momentum50 = momentum(recent50);
  const momentum10 = momentum(recent10);
  const entryPatterns = countPatterns(sample);
  const shortEntryPatterns = countPatterns(recent50);
  const parityBalance = (items: TickPoint[]) => {
    if (!items.length) return 0;
    const evenShare = items.filter((tick) => tick.digit % 2 === 0).length / items.length;
    return Math.max(0, 1 - Math.abs(evenShare - 0.5) / 0.5);
  };
  const balanceScore = recent10.length >= 10 && recent50.length >= 50
    ? parityBalance(recent10) * 0.4 + parityBalance(recent50) * 0.6
    : recent10.length >= 10 ? parityBalance(recent10)
    : recent50.length >= 50 ? parityBalance(recent50) : 0;
  const ready = sample.length >= 1000;
  const momentumAgreement = momentum50 !== "NEUTRAL" && momentum50 === momentum10 ? 1
    : momentum50 === "NEUTRAL" || momentum10 === "NEUTRAL" ? 0.5 : 0;
  const patternScore = Math.min(1, shortEntryPatterns / 3);
  const score = ready ? Math.round((balanceScore * 30 + momentumAgreement * 30 + patternScore * 40) * 10) / 10 : 0;
  return { score, eligible: ready && entryPatterns > 0, entryPatterns, shortEntryPatterns, momentum50, momentum10 };
}
