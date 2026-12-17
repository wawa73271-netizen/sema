export type Parity = "EVEN" | "ODD" | "NEUTRAL";

export type ParityEntrySignal = { side: "DIGITEVEN" | "DIGITODD"; oppositeRunLength: 3 | 4 };
export type DominanceEntryPlan = { side: "EVEN" | "ODD"; triggerRunLength: 3 | 4; strength: "very_strong" | "strong" | "moderate" };

/** Uses the 200-tick window as the anchor and grades 100/50-tick evidence.
 * Strong, consistent evidence uses 3 ticks; mixed evidence uses 4.
 * The approved 3/4-tick entry rule is never shortened. Only jointly opposing 100/50 balance
 * and momentum blocks the entry. Shorter windows never independently select
 * or reverse the session direction.
 */
export function classifyShortTermDominance(
  recent200: ParityWindowSummary,
  recent100: ParityWindowSummary,
  recent50: ParityWindowSummary,
  _recent30: ParityWindowSummary,
  _recent60: ParityWindowSummary,
  _nearBalanced = false,
  lockedSide: "EVEN" | "ODD" | null = null,
): DominanceEntryPlan | null {
  const windows = [recent200, recent100, recent50];
  const sizes = [200, 100, 50];
  if (windows.some((window, index) => window.sampleSize < sizes[index])) return null;

  // The session lock is authoritative after RUN; 200 ticks grades but cannot replace it.
  const side: "EVEN" | "ODD" | null = lockedSide ?? (
    recent200.evenCount > recent200.oddCount ? "EVEN" :
    recent200.oddCount > recent200.evenCount ? "ODD" : null
  );
  if (!side) return null;

  const lead = (window: ParityWindowSummary) =>
    side === "EVEN" ? window.evenPercent! - window.oddPercent! : window.oddPercent! - window.evenPercent!;
  const momentumSupports = (window: ParityWindowSummary) => window.momentum === side;
  const momentumOpposes = (window: ParityWindowSummary) =>
    window.momentum !== "NEUTRAL" && window.momentum !== side;
  const short = [recent100, recent50];
  const jointlyOpposing = short.every((window) => lead(window) < 0 && momentumOpposes(window));
  if (jointlyOpposing) return null;

  const bothStrong = short.every((window) => lead(window) >= 10 && momentumSupports(window));
  if (bothStrong) return { side, triggerRunLength: 3, strength: "very_strong" };

  const supporting = short.filter((window) => lead(window) > 0 && (momentumSupports(window) || window.momentum === "NEUTRAL")).length;
  if (supporting >= 1) return { side, triggerRunLength: 3, strength: "strong" };

  // Mixed/uncertain readings remain eligible, but require the longer pattern.
  return { side, triggerRunLength: 4, strength: "moderate" };
}

/** Accepts exactly 3 or 4 opposite-parity ticks; two and five or more are rejected. */
export function detectExactParityEntry(
  ticks: ReadonlyArray<{ digit: number }>,
  dominancePlan: DominanceEntryPlan | null,
): ParityEntrySignal | null {
  if (ticks.length < 3 || !dominancePlan) return null;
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
  if (oppositeRunLength < 3 || oppositeRunLength < dominancePlan.triggerRunLength || oppositeRunLength > 4) return null;
  const entrySide = currentParity === 0 ? "EVEN" : "ODD";
  if (dominancePlan.side !== entrySide) return null;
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

export function classifyOppositeStreak(consecutiveOppositeDigits: number): OppositeStreakState {
  if (!Number.isSafeInteger(consecutiveOppositeDigits) || consecutiveOppositeDigits < 0) {
    throw new Error("Opposite streak length must be a non-negative integer.");
  }
  if (consecutiveOppositeDigits >= 7) return "shift";
  if (consecutiveOppositeDigits >= 4) return "warning";
  return "normal";
}

export function confirmsExtremeImbalance(input: {
  oppositeRunLength: number;
  oldSide: "EVEN" | "ODD";
  momentum200: Parity;
  momentum100: Parity;
  momentum50: Parity;
  parityTrend: "DIGITEVEN" | "DIGITODD" | "NEUTRAL";
}): boolean {
  if (!Number.isSafeInteger(input.oppositeRunLength) || input.oppositeRunLength < 7) return false;
  const oppositeSide = input.oldSide === "EVEN" ? "ODD" : "EVEN";
  const momentumVotes = [input.momentum200, input.momentum100, input.momentum50]
    .filter((momentum) => momentum === oppositeSide).length;
  const trendMatches = input.parityTrend === (oppositeSide === "EVEN" ? "DIGITEVEN" : "DIGITODD");
  return momentumVotes >= 2 && input.momentum50 === oppositeSide && trendMatches;
}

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

export function calculateExpectedValue(stake: number, totalPayout: number, winProbability: number): ExpectedValue {
  if (!Number.isFinite(stake) || stake <= 0) throw new Error("Stake must be positive.");
  if (!Number.isFinite(totalPayout) || totalPayout <= 0) throw new Error("Total payout must be positive.");
  if (!Number.isFinite(winProbability) || winProbability < 0 || winProbability > 1) throw new Error("Win probability must be between 0 and 1.");
  return { expectedProfit: winProbability * totalPayout - stake, breakEvenWinProbability: stake / totalPayout };
}

export type HistoricalOutcome = { profit: number; won: boolean; buyPrice?: number | null; payout?: number | null };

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


export type SlidingWindowSize = 1000 | 200 | 100 | 50 | 20 | 10 | 5;
export type SlidingWindowHistorySnapshot = { sequence: number; percentages: Partial<Record<SlidingWindowSize, number>> };
export type SlidingWindowMetric = {
  size: SlidingWindowSize;
  sampleSize: number;
  evenPercent: number | null;
  oddPercent: number | null;
  gainingSide: "EVEN" | "ODD" | "NEUTRAL";
  percentageChangePoints: number | null;
  persistent: boolean;
  longestEvenRun: number;
  longestOddRun: number;
  averageRunLength: number | null;
  alternationRate: number | null;
  runs2: number;
  runs3: number;
  runs4: number;
  runs5Plus: number;
};
export type SlidingWindowIntelligence = {
  windows: SlidingWindowMetric[];
  phase: "DOMINANCE" | "BALANCED" | "TRANSITION" | "REVERSAL" | "COLLECTING";
  broadSide: "EVEN" | "ODD" | "NEUTRAL";
  momentumSide: "EVEN" | "ODD" | "NEUTRAL";
  longTermTrendSide: "EVEN" | "ODD" | "NEUTRAL";
  longTermTrendChangePoints: number | null;
  trendAlignment: "ALIGNED" | "CONTRARY" | "UNCONFIRMED";
  noiseWarning: boolean;
  snapshot: SlidingWindowHistorySnapshot;
};

/** Analyse all rolling windows. Short windows describe timing only; they never
 * independently establish or reverse the 1,000-tick session direction.
 * History contains prior per-tick snapshots, not independent observations.
 */
export function analyzeSlidingWindowIntelligence(
  ticks: ReadonlyArray<{ digit: number }>,
  history: ReadonlyArray<SlidingWindowHistorySnapshot> = [],
  sequence = ticks.length,
): SlidingWindowIntelligence {
  const sizes: SlidingWindowSize[] = [1000, 200, 100, 50, 20, 10, 5];
  const validTicks = ticks.filter((tick) => Number.isInteger(tick.digit) && tick.digit >= 0 && tick.digit <= 9);
  const snapshot: SlidingWindowHistorySnapshot = { sequence, percentages: {} };
  const windows = sizes.map((size): SlidingWindowMetric => {
    const sample = validTicks.slice(-size);
    const sampleSize = sample.length;
    const evenCount = sample.filter((tick) => tick.digit % 2 === 0).length;
    const evenPercent = sampleSize ? evenCount / sampleSize * 100 : null;
    const oddPercent = evenPercent === null ? null : 100 - evenPercent;
    if (evenPercent !== null) snapshot.percentages[size] = evenPercent;

    const prior = history.slice(-5).map((item) => item.percentages[size]).filter((value): value is number => typeof value === "number");
    const percentageChangePoints = evenPercent !== null && prior.length >= 5 ? evenPercent - prior[0] : null;
    const deltas = history.slice(-3).map((item, index, items) => {
      const previous = index > 0 ? items[index - 1].percentages[size] : history[history.length - 4]?.percentages[size];
      const current = item.percentages[size];
      return typeof previous === "number" && typeof current === "number" ? current - previous : null;
    }).filter((value): value is number => value !== null);
    // A 1,000-tick rolling percentage can move by only 0.1pp per tick;
    // use scale-aware thresholds so a genuine persistent drift is measurable.
    const threshold = size === 1000 ? 0.02 : size === 200 ? 0.05 : size === 100 ? 0.1 : size === 50 ? 0.2 : size === 20 ? 5 : size === 10 ? 10 : 20;
    const directionOf = (delta: number | null) => delta === null || Math.abs(delta) < threshold ? "NEUTRAL" : delta > 0 ? "EVEN" : "ODD";
    const recentDirections = deltas.map(directionOf).filter((value) => value !== "NEUTRAL");
    const currentDirection = directionOf(percentageChangePoints);
    const persistent = currentDirection !== "NEUTRAL" &&
      recentDirections.filter((value) => value === currentDirection).length >= 2;
    const gainingSide = persistent ? currentDirection : "NEUTRAL";

    let transitions = 0;
    let previousParity: number | null = null;
    const runLengths: number[] = [];
    let runLength = 0;
    for (const tick of sample) {
      const parity = tick.digit % 2;
      if (previousParity !== null && parity !== previousParity) {
        transitions += 1;
        runLengths.push(runLength);
        runLength = 0;
      }
      runLength += 1;
      previousParity = parity;
    }
    if (runLength) runLengths.push(runLength);
    // Re-scan runs once to retain the maximum for both parities.
    let maxEven = 0, maxOdd = 0, activeParity: number | null = null, activeLength = 0;
    for (const tick of sample) {
      const parity = tick.digit % 2;
      if (parity === activeParity) activeLength += 1;
      else {
        if (activeParity === 0) maxEven = Math.max(maxEven, activeLength);
        if (activeParity === 1) maxOdd = Math.max(maxOdd, activeLength);
        activeParity = parity;
        activeLength = 1;
      }
    }
    if (activeParity === 0) maxEven = Math.max(maxEven, activeLength);
    if (activeParity === 1) maxOdd = Math.max(maxOdd, activeLength);
    const runCount = runLengths.length;
    return {
      size, sampleSize, evenPercent, oddPercent, gainingSide, percentageChangePoints, persistent,
      longestEvenRun: maxEven, longestOddRun: maxOdd,
      averageRunLength: runCount ? sampleSize / runCount : null,
      alternationRate: sampleSize > 1 ? transitions / (sampleSize - 1) : null,
      runs2: runLengths.filter((length) => length === 2).length,
      runs3: runLengths.filter((length) => length === 3).length,
      runs4: runLengths.filter((length) => length === 4).length,
      runs5Plus: runLengths.filter((length) => length >= 5).length,
    };
  });

  const bySize = (size: SlidingWindowSize) => windows.find((item) => item.size === size)!;
  const broad = [bySize(1000), bySize(200), bySize(100)].filter((item) => item.sampleSize === item.size);
  const sideVotes = broad.map((item) => item.evenPercent === null || Math.abs(item.evenPercent - 50) < 1
    ? "NEUTRAL" : item.evenPercent > 50 ? "EVEN" : "ODD");
  const evenVotes = sideVotes.filter((side) => side === "EVEN").length;
  const oddVotes = sideVotes.filter((side) => side === "ODD").length;
  const broadSide = evenVotes >= 2 ? "EVEN" : oddVotes >= 2 ? "ODD" : "NEUTRAL";
  // Give the persistent 1,000-tick trend greater weight than the 50/20
  // timing windows. It contributes to momentum assessment but cannot, by
  // itself, overturn the broad percentage distribution.
  const longTerm = bySize(1000);
  const longTermTrendSide = longTerm.persistent ? longTerm.gainingSide : "NEUTRAL";
  const momentumWindows = [bySize(50), bySize(20)].filter((item) => item.persistent);
  const momentumEven = momentumWindows.filter((item) => item.gainingSide === "EVEN").length + (longTermTrendSide === "EVEN" ? 2 : 0);
  const momentumOdd = momentumWindows.filter((item) => item.gainingSide === "ODD").length + (longTermTrendSide === "ODD" ? 2 : 0);
  const momentumSide = momentumEven > momentumOdd ? "EVEN" : momentumOdd > momentumEven ? "ODD" : "NEUTRAL";
  const ready = broad.length === 3;
  const trendAlignment = broadSide === "NEUTRAL" || longTermTrendSide === "NEUTRAL"
    ? "UNCONFIRMED"
    : broadSide === longTermTrendSide ? "ALIGNED" : "CONTRARY";
  const shortOpposes = broadSide !== "NEUTRAL" && momentumSide !== "NEUTRAL" && momentumSide !== broadSide;
  const reversal = ready && shortOpposes && [bySize(200), bySize(100)].every((item) => item.persistent && item.gainingSide === momentumSide);
  const transition = ready && (shortOpposes || trendAlignment === "CONTRARY");
  const balanced = ready && [bySize(1000), bySize(200)].every((item) => item.evenPercent !== null && Math.abs(item.evenPercent - 50) <= 3);
  const phase = !ready ? "COLLECTING" : reversal ? "REVERSAL" : transition ? "TRANSITION" : balanced ? "BALANCED" : "DOMINANCE";
  const microDisagrees = [bySize(10), bySize(5)].some((item) =>
    item.sampleSize === item.size && item.evenPercent !== null && broadSide !== "NEUTRAL" &&
    (item.evenPercent > 50 ? "EVEN" : item.evenPercent < 50 ? "ODD" : "NEUTRAL") !== broadSide);
  return {
    windows, phase, broadSide, momentumSide, longTermTrendSide,
    longTermTrendChangePoints: longTerm.percentageChangePoints,
    trendAlignment, noiseWarning: microDisagrees, snapshot,
  };
}

/** Experimental two-opposite-tick candidate. This is telemetry/backtest-only:
 * callers must not route it to the live buy path until validated separately.
 */
export function detectBalancedTwoTickCandidate(
  ticks: ReadonlyArray<{ digit: number }>,
  lockedSide: "EVEN" | "ODD" | null,
  intelligence: SlidingWindowIntelligence,
): boolean {
  if (!lockedSide || intelligence.phase !== "BALANCED" || intelligence.broadSide !== lockedSide) return false;
  const recent50 = intelligence.windows.find((item) => item.size === 50);
  const recent20 = intelligence.windows.find((item) => item.size === 20);
  if (!recent50 || !recent20 || recent50.sampleSize < 50 || recent20.sampleSize < 20) return false;
  if (recent50.gainingSide !== lockedSide || recent20.gainingSide !== lockedSide) return false;
  const latest = ticks.slice(-3);
  if (latest.length !== 3) return false;
  const parity = (digit: number) => digit % 2 === 0 ? "EVEN" : "ODD";
  const opposite = lockedSide === "EVEN" ? "ODD" : "EVEN";
  return parity(latest[0].digit) === opposite && parity(latest[1].digit) === opposite && parity(latest[2].digit) === lockedSide;
}


/** Initial direction gate: retain the established digit-frequency/strong-digit
 * selection, but require the full broad windows to agree and reject a
 * persistent 1,000-tick trend that is moving against the proposed side.
 */
export function isSlidingWindowDirectionEligible(
  intelligence: SlidingWindowIntelligence | null,
  proposedSide: "EVEN" | "ODD",
): boolean {
  if (!intelligence || intelligence.phase === "COLLECTING" || intelligence.phase === "REVERSAL") return false;
  const broad = [1000, 200, 100] as const;
  if (broad.some((size) => {
    const metric = intelligence.windows.find((item) => item.size === size);
    return !metric || metric.sampleSize !== size || metric.evenPercent === null;
  })) return false;
  const long = intelligence.windows.find((item) => item.size === 1000)!;
  const longSide = long.evenPercent! > 50 ? "EVEN" : long.evenPercent! < 50 ? "ODD" : "NEUTRAL";
  if (longSide !== proposedSide || intelligence.broadSide !== proposedSide) return false;
  if (intelligence.trendAlignment === "CONTRARY") return false;
  return true;
}

/** A 7+ run is necessary but not sufficient. Require broad 200/100 and
 * 50-tick persistent momentum to oppose the old side, plus a persistent
 * 1,000-tick trend against it. Micro-windows never authorize a reversal.
 */
export function isSlidingWindowReversalConfirmed(
  intelligence: SlidingWindowIntelligence | null,
  oldSide: "EVEN" | "ODD",
): boolean {
  if (!intelligence || intelligence.phase !== "REVERSAL") return false;
  const opposite = oldSide === "EVEN" ? "ODD" : "EVEN";
  if (intelligence.broadSide !== oldSide || intelligence.momentumSide !== opposite ||
      intelligence.longTermTrendSide !== opposite || intelligence.trendAlignment !== "CONTRARY") return false;
  return ([200, 100, 50] as const).every((size) => {
    const metric = intelligence.windows.find((item) => item.size === size);
    return !!metric && metric.sampleSize === size && metric.persistent && metric.gainingSide === opposite;
  });
}

/** Resume after a 7+ warning only when broad evidence has stopped opposing
 * the lock and at least two longer-scale indicators support recovery. The
 * 1,000/200/100 windows carry the decision; 50/20 are not mandatory gates.
 */
export function isSlidingWindowRecoveryConfirmed(
  intelligence: SlidingWindowIntelligence | null,
  oldSide: "EVEN" | "ODD",
): boolean {
  if (!intelligence) return false;
  const opposite = oldSide === "EVEN" ? "ODD" : "EVEN";
  if (intelligence.broadSide === opposite || intelligence.momentumSide === opposite ||
      intelligence.longTermTrendSide === opposite) return false;
  const long = intelligence.windows.find((item) => item.size === 1000);
  const medium = [200, 100].map((size) => intelligence.windows.find((item) => item.size === size));
  if (!long || long.sampleSize !== 1000 || medium.some((item) => !item || item.sampleSize !== item.size)) return false;
  if (medium.some((item) => item!.persistent && item!.gainingSide === opposite)) return false;
  const support = [
    intelligence.broadSide, intelligence.momentumSide, intelligence.longTermTrendSide,
    ...medium.map((item) => item!.persistent ? item!.gainingSide : "NEUTRAL"),
  ].filter((side) => side === oldSide).length;
  return support >= 2;
}
