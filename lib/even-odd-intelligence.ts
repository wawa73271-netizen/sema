export type Parity = "EVEN" | "ODD" | "NEUTRAL";

export type ParityEntrySignal = { side: "DIGITEVEN" | "DIGITODD"; oppositeRunLength: 2 | 3 | 4 };
export type DominanceEntryPlan = { side: "EVEN" | "ODD"; triggerRunLength: 2 | 3 | 4; strength: "very_strong" | "strong" | "moderate" };

/** Selects an entry threshold from short rolling windows; percentages alone never establish dominance. */
export function classifyShortTermDominance(
  recent5: ParityWindowSummary,
  recent10: ParityWindowSummary,
  recent20: ParityWindowSummary,
): DominanceEntryPlan | null {
  if (recent5.sampleSize < 5 || recent10.sampleSize < 10 || recent20.sampleSize < 20) return null;
  const side: "EVEN" | "ODD" | null = recent5.evenCount > recent5.oddCount ? "EVEN" : recent5.oddCount > recent5.evenCount ? "ODD" : null;
  if (!side) return null;
  const lead10 = side === "EVEN" ? recent10.evenPercent! > recent10.oddPercent! : recent10.oddPercent! > recent10.evenPercent!;
  const lead20 = side === "EVEN" ? recent20.evenPercent! > recent20.oddPercent! : recent20.oddPercent! > recent20.evenPercent!;
  const momentum10 = recent10.momentum === side;
  const momentum20 = recent20.momentum === side;
  if (recent5.sampleSize === 5 && Math.max(recent5.evenCount, recent5.oddCount) === 5 && lead10 && lead20 && momentum10 && momentum20) {
    return { side, triggerRunLength: 2, strength: "very_strong" };
  }
  if (Math.max(recent5.evenCount, recent5.oddCount) === 4 && (lead10 || lead20) && (momentum10 || momentum20)) {
    return { side, triggerRunLength: 3, strength: "strong" };
  }
  if (Math.max(recent5.evenCount, recent5.oddCount) === 3 && lead10 && lead20 && (momentum10 || momentum20)) {
    return { side, triggerRunLength: 4, strength: "moderate" };
  }
  return null;
}

/** The standard trigger is 3 or 4 opposite bits; 2 is allowed only when dominance gates agree. Five or more rejects. */
export function detectExactParityEntry(
  ticks: ReadonlyArray<{ digit: number }>,
  dominancePlan: DominanceEntryPlan | null,
): ParityEntrySignal | null {
  if (ticks.length < 3) return null;
  const currentDigit = ticks[ticks.length - 1]?.digit;
  if (!Number.isInteger(currentDigit) || currentDigit < 0 || currentDigit > 9) return null;
  const currentParity = currentDigit % 2;
  const oppositeParity = 1 - currentParity;
  let oppositeRunLength = 0;
  for (let index = ticks.length - 2; index >= 0; index -= 1) {
    const digit = ticks[index]?.digit;
    if (!Number.isInteger(digit) || digit < 0 || digit > 9 || digit % 2 !== oppositeParity) break;
    oppositeRunLength += 1;
  }
  const entrySide = currentParity === 0 ? "EVEN" : "ODD";
  if (!dominancePlan || dominancePlan.side !== entrySide || oppositeRunLength !== dominancePlan.triggerRunLength) return null;
  return { side: currentParity === 0 ? "DIGITEVEN" : "DIGITODD", oppositeRunLength: oppositeRunLength as 2 | 3 | 4 };
}

export type ParityWindowSummary = {
  sampleSize: number;
  evenCount: number;
  oddCount: number;
  evenPercent: number | null;
  oddPercent: number | null;
  evenMomentumPoints: number | null;
  momentum: Parity;
};

export type ParityTrend = "DIGITEVEN" | "DIGITODD" | "NEUTRAL";
export type OppositeStreakState = "normal" | "warning" | "shift";

/** Shared thresholds for the active-side reversal guard. */
export function classifyOppositeStreak(consecutiveOppositeDigits: number): OppositeStreakState {
  if (!Number.isSafeInteger(consecutiveOppositeDigits) || consecutiveOppositeDigits < 0) {
    throw new Error("Opposite streak length must be a non-negative integer.");
  }
  if (consecutiveOppositeDigits >= 7) return "shift";
  if (consecutiveOppositeDigits >= 4) return "warning";
  return "normal";
}

/** Enable the optional 2-digit entry only when every agreed dominance gate agrees. */
export function detectDominanceEntrySide(
  recent10: ParityWindowSummary,
  recent50: ParityWindowSummary,
  parityTrend: ParityTrend,
): "EVEN" | "ODD" | null {
  const momentum = recent10.momentum;
  if ((momentum !== "EVEN" && momentum !== "ODD") || recent50.momentum !== momentum) return null;
  const expectedTrend = momentum === "EVEN" ? "DIGITEVEN" : "DIGITODD";
  if (parityTrend !== expectedTrend) return null;
  if (recent50.evenPercent === null || recent50.oddPercent === null) return null;
  const percentageLead = momentum === "EVEN"
    ? recent50.evenPercent > recent50.oddPercent
    : recent50.oddPercent > recent50.evenPercent;
  return percentageLead ? momentum : null;
}

/** Momentum is descriptive for normal entries; only the optional 2-bit entry uses the dominance gate. */
export function summarizeParityWindow(
  ticks: ReadonlyArray<{ digit: number }>,
  windowSize: number,
): ParityWindowSummary {
  if (!Number.isSafeInteger(windowSize) || windowSize < 2) throw new Error("Window size must be an integer of at least 2 ticks.");
  const sample = ticks.slice(-windowSize).filter((tick) => Number.isInteger(tick.digit) && tick.digit >= 0 && tick.digit <= 9);
  if (!sample.length) return { sampleSize: 0, evenCount: 0, oddCount: 0, evenPercent: null, oddPercent: null, evenMomentumPoints: null, momentum: "NEUTRAL" };
  const evenCount = sample.filter((tick) => tick.digit % 2 === 0).length;
  const oddCount = sample.length - evenCount;
  const midpoint = Math.floor(sample.length / 2);
  const first = sample.slice(0, midpoint);
  const second = sample.slice(midpoint);
  const evenRate = (items: ReadonlyArray<{ digit: number }>) => items.length ? items.filter((tick) => tick.digit % 2 === 0).length / items.length * 100 : 0;
  const delta = first.length && second.length ? evenRate(second) - evenRate(first) : null;
  return { sampleSize: sample.length, evenCount, oddCount, evenPercent: evenCount / sample.length * 100, oddPercent: oddCount / sample.length * 100,
    evenMomentumPoints: delta, momentum: delta === null || Math.abs(delta) < 0.000001 ? "NEUTRAL" : delta > 0 ? "EVEN" : "ODD" };
}

export type ExpectedValue = { expectedProfit: number; breakEvenWinProbability: number };

/** totalPayout is the full return on a win, including returned stake. */
export function calculateExpectedValue(stake: number, totalPayout: number, winProbability: number): ExpectedValue {
  if (!Number.isFinite(stake) || stake <= 0) throw new Error("Stake must be positive.");
  if (!Number.isFinite(totalPayout) || totalPayout <= 0) throw new Error("Total payout must be positive.");
  if (!Number.isFinite(winProbability) || winProbability < 0 || winProbability > 1) throw new Error("Win probability must be between 0 and 1.");
  return { expectedProfit: winProbability * totalPayout - stake, breakEvenWinProbability: stake / totalPayout };
}

export type HistoricalOutcome = { profit: number; won: boolean; buyPrice?: number | null; payout?: number | null };

/** Outcomes must be supplied oldest-first so drawdown and losing streak are chronological. */
export function summarizeHistoricalPerformance(outcomes: ReadonlyArray<HistoricalOutcome>) {
  const wins = outcomes.filter((item) => item.won);
  const losses = outcomes.filter((item) => !item.won);
  const grossProfit = wins.reduce((sum, item) => sum + Math.max(0, item.profit), 0);
  const grossLoss = losses.reduce((sum, item) => sum + Math.abs(Math.min(0, item.profit)), 0);
  const totalProfit = outcomes.reduce((sum, item) => sum + item.profit, 0);
  let equity = 0, peak = 0, maxDrawdown = 0, losingStreak = 0, maxLosingStreak = 0;
  for (const item of outcomes) {
    equity += item.profit;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
    losingStreak = item.won ? 0 : losingStreak + 1;
    maxLosingStreak = Math.max(maxLosingStreak, losingStreak);
  }
  const breakEvenValues = outcomes.flatMap((item) => {
    const cost = Number(item.buyPrice);
    const payout = Number(item.payout);
    return Number.isFinite(cost) && cost > 0 && Number.isFinite(payout) && payout > 0 ? [cost / payout] : [];
  });
  const breakEvenWinRate = breakEvenValues.length ? breakEvenValues.reduce((sum, value) => sum + value, 0) / breakEvenValues.length : null;
  const winRate = outcomes.length ? wins.length / outcomes.length : null;
  return {
    sampleSize: outcomes.length, wins: wins.length, losses: losses.length, winRate, netProfit: totalProfit,
    grossProfit, grossLoss, profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Number.POSITIVE_INFINITY : null,
    averageProfit: outcomes.length ? totalProfit / outcomes.length : null, breakEvenWinRate,
    winRateEdge: winRate !== null && breakEvenWinRate !== null ? winRate - breakEvenWinRate : null,
    maxDrawdown, maxLosingStreak,
  };
}
