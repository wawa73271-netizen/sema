import assert from "node:assert/strict";
import { analyzeSlidingWindowIntelligence, isSlidingWindowDirectionEligible, isSlidingWindowReversalConfirmed, isSlidingWindowRecoveryConfirmed, calculateExpectedValue, classifyOppositeStreak, confirmsExtremeImbalance, classifyShortTermDominance, detectBalancedTwoTickCandidate, detectExactParityEntry, summarizeHistoricalPerformance, summarizeParityWindow } from "../lib/even-odd-intelligence.ts";

const digits = (values) => values.map((digit) => ({ digit }));
const plan = (side, triggerRunLength, strength) => ({ side, triggerRunLength, strength });
assert.deepEqual(detectExactParityEntry(digits([1, 3, 5, 2]), plan("EVEN", 3, "strong")), { side: "DIGITEVEN", oppositeRunLength: 3 });
assert.deepEqual(detectExactParityEntry(digits([0, 2, 4, 6, 9]), plan("ODD", 4, "moderate")), { side: "DIGITODD", oppositeRunLength: 4 });
assert.equal(detectExactParityEntry(digits([1, 3, 2]), plan("EVEN", 3, "strong")), null);
assert.deepEqual(detectExactParityEntry(digits([1, 3, 2]), plan("EVEN", 2, "very_strong")), { side: "DIGITEVEN", oppositeRunLength: 2 }, "strong evidence allows a two-opposite-tick opportunity");
assert.equal(detectExactParityEntry(digits([1, 3, 5, 7, 9, 2]), plan("EVEN", 2, "very_strong")), null, "five opposite ticks are rejected even with a strong plan");
assert.equal(detectExactParityEntry(digits([1, 3, 5, 2]), plan("EVEN", 4, "moderate")), null, "mixed evidence requires four opposite ticks");
assert.deepEqual(detectExactParityEntry(digits([1, 3, 5, 7, 2]), plan("EVEN", 3, "strong")), { side: "DIGITEVEN", oppositeRunLength: 4 }, "four opposite ticks remain valid for a three-tick threshold");

const window = (even, odd, momentum) => ({ sampleSize: even + odd, evenCount: even, oddCount: odd, evenPercent: even / (even + odd) * 100, oddPercent: odd / (even + odd) * 100, evenMomentumPoints: null, momentum });
assert.deepEqual(classifyShortTermDominance(window(200, 0, "EVEN"), window(70, 30, "EVEN"), window(35, 15, "EVEN"), window(21, 9, "EVEN"), window(42, 18, "EVEN")), { side: "EVEN", triggerRunLength: 2, strength: "very_strong" }, "strong 100/50 support allows a 2-tick entry");
assert.deepEqual(classifyShortTermDominance(window(200, 0, "EVEN"), window(70, 30, "EVEN"), window(35, 15, "EVEN"), window(21, 9, "EVEN"), window(42, 18, "EVEN"), true), { side: "EVEN", triggerRunLength: 2, strength: "very_strong" }, "near-balance alone does not override strong supporting evidence");
assert.deepEqual(classifyShortTermDominance(window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "EVEN"), window(18, 12, "EVEN"), window(36, 24, "EVEN")), { side: "EVEN", triggerRunLength: 2, strength: "very_strong" });
assert.deepEqual(classifyShortTermDominance(window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "NEUTRAL"), window(15, 15, "NEUTRAL"), window(36, 24, "EVEN")), { side: "EVEN", triggerRunLength: 3, strength: "strong" });
assert.equal(classifyShortTermDominance(window(120, 80, "EVEN"), window(40, 60, "ODD"), window(20, 30, "ODD"), window(12, 18, "ODD"), window(24, 36, "ODD")), null);
assert.deepEqual(classifyShortTermDominance(window(80, 120, "ODD"), window(50, 50, "NEUTRAL"), window(25, 25, "NEUTRAL"), window(15, 15, "NEUTRAL"), window(30, 30, "NEUTRAL")), { side: "ODD", triggerRunLength: 4, strength: "moderate" }, "neutral short windows use the cautious 4-tick setup");



// Entry authorization uses 200/100/50 only; 30/60 and micro-windows do not gate it.
assert.equal(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(40, 60, "ODD"), window(20, 30, "ODD"),
  window(18, 12, "EVEN"), window(24, 36, "ODD"),
), null);
assert.deepEqual(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "EVEN"),
  window(18, 12, "ODD"), window(30, 30, "NEUTRAL"),
), { side: "EVEN", triggerRunLength: 2, strength: "very_strong" }, "30/60 timing windows must not veto aligned 200/100/50 dominance");
assert.deepEqual(classifyShortTermDominance(
  window(80, 120, "ODD"), window(60, 40, "EVEN"), window(30, 20, "EVEN"),
  window(18, 12, "ODD"), window(30, 30, "NEUTRAL"), false, "EVEN",
), { side: "EVEN", triggerRunLength: 2, strength: "very_strong" }, "locked side must remain authoritative when 200 ticks temporarily lean opposite");
assert.deepEqual(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "NEUTRAL"),
  window(18, 12, "ODD"), window(30, 30, "NEUTRAL"),
), { side: "EVEN", triggerRunLength: 3, strength: "strong" }, "one supportive window is enough for a 3-tick trigger");
assert.deepEqual(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(40, 60, "ODD"), window(30, 20, "EVEN"),
  window(18, 12, "EVEN"), window(30, 30, "EVEN"),
), { side: "EVEN", triggerRunLength: 3, strength: "strong" }, "one supportive window keeps a 3-tick opportunity available");
assert.equal(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(40, 60, "ODD"), window(20, 30, "ODD"),
  window(18, 12, "ODD"), window(24, 36, "ODD"),
), null, "both short windows jointly opposing balance and momentum still block entry");

assert.deepEqual([0, 3, 4, 6, 7, 12].map(classifyOppositeStreak), ["normal", "normal", "warning", "warning", "shift", "shift"]);
assert.throws(() => classifyOppositeStreak(-1));
assert.equal(confirmsExtremeImbalance({ oppositeRunLength: 7, oldSide: "ODD", momentum200: "EVEN", momentum100: "EVEN", momentum50: "EVEN", parityTrend: "DIGITEVEN" }), true);
assert.equal(confirmsExtremeImbalance({ oppositeRunLength: 7, oldSide: "ODD", momentum200: "ODD", momentum100: "EVEN", momentum50: "EVEN", parityTrend: "DIGITEVEN" }), true, "two aligned momentum windows including 50 ticks confirm despite one conflicting window");
assert.equal(confirmsExtremeImbalance({ oppositeRunLength: 6, oldSide: "ODD", momentum200: "EVEN", momentum100: "EVEN", momentum50: "EVEN", parityTrend: "DIGITEVEN" }), false, "a streak shorter than seven cannot shift direction");
assert.equal(confirmsExtremeImbalance({ oppositeRunLength: 7, oldSide: "ODD", momentum200: "EVEN", momentum100: "EVEN", momentum50: "EVEN", parityTrend: "NEUTRAL" }), false, "neutral parity trend cannot confirm a shift");

const ticks = Array.from({ length: 50 }, (_, index) => ({ digit: index < 25 ? 1 : 2 }));
const summary = summarizeParityWindow(ticks, 50);
assert.equal(summary.sampleSize, 50);
assert.equal(summary.evenPercent, 50);
assert.equal(summary.oddPercent, 50);
assert.equal(summary.momentum, "EVEN");
assert.equal(summarizeParityWindow([], 10).sampleSize, 0);

const ev = calculateExpectedValue(1, 1.9, 0.55);
assert.equal(Number(ev.expectedProfit.toFixed(4)), 0.045);
assert.equal(Number(ev.breakEvenWinProbability.toFixed(4)), 0.5263);
assert.throws(() => calculateExpectedValue(1, 1.9, 1.1));

const history = summarizeHistoricalPerformance([
  { profit: 0.9, won: true, buyPrice: 1, payout: 1.9 },
  { profit: -1, won: false, buyPrice: 1, payout: 1.9 },
  { profit: 0.9, won: true, buyPrice: 1, payout: 1.9 },
]);
assert.equal(history.sampleSize, 3);
assert.equal(history.wins, 2);
assert.equal(history.losses, 1);
assert.equal(Number(history.netProfit.toFixed(2)), 0.8);
assert.equal(Number(history.winRate?.toFixed(4)), 0.6667);
assert.equal(Number(history.averageProfit?.toFixed(4)), 0.2667);
assert.equal(Number(history.breakEvenWinRate?.toFixed(4)), 0.5263);
assert.equal(history.maxLosingStreak, 1);
assert.equal(Number(history.maxDrawdown.toFixed(2)), 1);
console.log("Even/Odd intelligence tests passed.");


// Sliding-window coverage: all seven windows are measured, including the
// 1,000-tick rolling reference, percentage movement, clustering and alternation.
const makeParity = (even, odd) => [
  ...Array.from({ length: even }, () => ({ digit: 2 })),
  ...Array.from({ length: odd }, () => ({ digit: 1 })),
];
const slidingTicks = [
  ...makeParity(410, 390),
  ...makeParity(58, 42),
  ...makeParity(22, 28),
  ...makeParity(22, 8),
  ...makeParity(0, 10),
  ...makeParity(3, 2),
  ...makeParity(5, 0),
];
const sliding = analyzeSlidingWindowIntelligence(slidingTicks);
assert.deepEqual(sliding.windows.map((item) => item.size), [1000, 200, 100, 50, 20, 10, 5]);
assert.equal(Number(sliding.windows.find((item) => item.size === 1000)?.evenPercent?.toFixed(1)), 52);
assert.equal(Number(sliding.windows.find((item) => item.size === 200)?.evenPercent?.toFixed(1)), 55);
assert.equal(Number(sliding.windows.find((item) => item.size === 100)?.evenPercent?.toFixed(1)), 52);
assert.equal(Number(sliding.windows.find((item) => item.size === 50)?.evenPercent?.toFixed(1)), 60);
assert.equal(Number(sliding.windows.find((item) => item.size === 20)?.evenPercent?.toFixed(1)), 40);
assert.equal(Number(sliding.windows.find((item) => item.size === 10)?.evenPercent?.toFixed(1)), 80);
assert.equal(Number(sliding.windows.find((item) => item.size === 5)?.evenPercent?.toFixed(1)), 100);
assert.equal(sliding.broadSide, "EVEN");
assert.equal(sliding.phase, "DOMINANCE");
assert.equal(sliding.snapshot.sequence, 1000);
assert.equal(sliding.windows.find((item) => item.size === 5)?.longestEvenRun, 5);
assert.equal(sliding.windows.find((item) => item.size === 5)?.longestOddRun, 0);

// The persistent 1,000-tick percentage trend contributes extra weight to
// market momentum and is compared with the broad percentage lead.
const risingLongHistory = Array.from({ length: 5 }, (_, index) => ({
  sequence: index + 1,
  percentages: { 1000: 49 + index * 0.5, 200: 52, 100: 52, 50: 50, 20: 50, 10: 50, 5: 50 },
}));
const risingLong = analyzeSlidingWindowIntelligence(slidingTicks, risingLongHistory, 1001);
assert.equal(risingLong.longTermTrendSide, "EVEN");
assert.equal(risingLong.trendAlignment, "ALIGNED");
assert.equal(risingLong.momentumSide, "EVEN");
const gradualLongHistory = Array.from({ length: 5 }, (_, index) => ({
  sequence: index + 1,
  percentages: { 1000: 51.5 + index * 0.1, 200: 52, 100: 52, 50: 50, 20: 50, 10: 50, 5: 50 },
}));
const gradualLong = analyzeSlidingWindowIntelligence(slidingTicks, gradualLongHistory, 1001);
assert.equal(gradualLong.longTermTrendSide, "EVEN", "small but persistent 0.1pp changes must be detected in the 1,000-tick window");

const fallingLongHistory = Array.from({ length: 5 }, (_, index) => ({
  sequence: index + 1,
  percentages: { 1000: 54 - index * 0.5, 200: 52, 100: 52, 50: 50, 20: 50, 10: 50, 5: 50 },
}));
const fallingLong = analyzeSlidingWindowIntelligence(slidingTicks, fallingLongHistory, 1001);
assert.equal(fallingLong.longTermTrendSide, "ODD");
assert.equal(fallingLong.trendAlignment, "CONTRARY");
assert.equal(fallingLong.phase, "TRANSITION", "a persistent long-window trend against the broad lead is labelled as transition");

// A single extreme micro-window does not establish persistent momentum.
const flatHistory = Array.from({ length: 5 }, (_, index) => ({
  sequence: index + 1,
  percentages: { 1000: 50, 200: 50, 100: 50, 50: 50, 20: 50, 10: 50, 5: 50 },
}));
const noisy = analyzeSlidingWindowIntelligence(slidingTicks, flatHistory, 1001);
assert.equal(noisy.windows.find((item) => item.size === 5)?.persistent, false);
assert.equal(noisy.windows.find((item) => item.size === 10)?.persistent, false);

// The two-tick pattern is only a candidate in balanced conditions and remains
// separate from detectExactParityEntry/live authorization.
const balancedTicks = Array.from({ length: 1000 }, (_, index) => ({ digit: index % 2 === 0 ? 2 : 1 }));
const balancedHistory = Array.from({ length: 5 }, (_, index) => ({
  sequence: index + 1,
  percentages: { 1000: 50, 200: 50, 100: 50, 50: 50, 20: 50, 10: 50, 5: 50 },
}));
const balancedIntelligence = analyzeSlidingWindowIntelligence(balancedTicks, balancedHistory, 1000);
assert.equal(detectBalancedTwoTickCandidate([...balancedTicks.slice(0, -3), { digit: 1 }, { digit: 3 }, { digit: 2 }], "EVEN", balancedIntelligence), false,
  "candidate requires persistent supporting momentum, which balanced snapshots do not provide");

 
// Live authorization tests: the sliding-window intelligence must affect the
// actual strategy decision, not remain display-only telemetry.
const mkMetric = (size, side, persistent = true, gainingSide = side) => ({
  size, sampleSize: size, evenPercent: side === "EVEN" ? 55 : 45,
  oddPercent: side === "EVEN" ? 45 : 55, gainingSide: persistent ? gainingSide : "NEUTRAL",
  percentageChangePoints: persistent ? (gainingSide === "EVEN" ? 1 : -1) : 0,
  persistent, longestEvenRun: 3, longestOddRun: 3, averageRunLength: 2,
  alternationRate: 0.5, runs2: 10, runs3: 2, runs4: 1, runs5Plus: 0,
});
const makeIntel = ({ broad = "EVEN", momentum = "EVEN", long = "EVEN", trend = "ALIGNED", phase = "DOMINANCE", persistent = true, mediumMomentum = broad } = {}) => ({
  windows: [1000,200,100,50,20,10,5].map(size => mkMetric(
    size,
    size === 1000 ? long : size === 50 || size === 20 ? momentum : broad,
    persistent,
    size === 200 || size === 100 ? mediumMomentum : (size === 1000 ? long : size === 50 || size === 20 ? momentum : broad),
  )),
  phase, broadSide: broad, momentumSide: momentum, longTermTrendSide: long,
  longTermTrendChangePoints: 1, trendAlignment: trend, noiseWarning: false,
  snapshot: { sequence: 1000, percentages: {} },
});
assert.equal(isSlidingWindowDirectionEligible(makeIntel(), "EVEN"), true);
assert.equal(isSlidingWindowDirectionEligible(makeIntel({ broad: "ODD", long: "ODD" }), "EVEN"), false);
assert.equal(isSlidingWindowDirectionEligible(makeIntel({ trend: "CONTRARY", long: "ODD" }), "EVEN"), false);
assert.equal(isSlidingWindowDirectionEligible(makeIntel({ phase: "TRANSITION" }), "EVEN"), true, "transition alone must not block a direction supported by the 1,000/200/100 windows");
const reversalIntel = makeIntel({ broad: "EVEN", momentum: "ODD", long: "ODD", trend: "CONTRARY", phase: "REVERSAL", mediumMomentum: "ODD" });
assert.equal(isSlidingWindowReversalConfirmed(reversalIntel, "EVEN"), true);
assert.equal(isSlidingWindowReversalConfirmed(reversalIntel, "ODD"), false);
assert.equal(isSlidingWindowRecoveryConfirmed(makeIntel(), "EVEN"), true);
assert.equal(isSlidingWindowRecoveryConfirmed(makeIntel({ broad: "ODD", momentum: "ODD", long: "ODD", trend: "ALIGNED" }), "EVEN"), false);
assert.equal(isSlidingWindowRecoveryConfirmed(makeIntel({ broad: "EVEN", momentum: "ODD", long: "EVEN" }), "EVEN"), false);
assert.equal(isSlidingWindowRecoveryConfirmed(makeIntel({ broad: "EVEN", momentum: "EVEN", long: "NEUTRAL", persistent: false }), "EVEN"), true, "recovery must not wait for every medium window persistent flag");
assert.equal(isSlidingWindowRecoveryConfirmed(makeIntel({ broad: "EVEN", momentum: "ODD", long: "EVEN", mediumMomentum: "ODD" }), "EVEN"), false, "persistent 200/100 opposition blocks recovery");
