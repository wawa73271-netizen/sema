import assert from "node:assert/strict";
import { calculateExpectedValue, classifyOppositeStreak, confirmsExtremeImbalance, classifyShortTermDominance, detectExactParityEntry, summarizeHistoricalPerformance, summarizeParityWindow } from "../lib/even-odd-intelligence.ts";

const digits = (values) => values.map((digit) => ({ digit }));
const plan = (side, triggerRunLength, strength) => ({ side, triggerRunLength, strength });
assert.deepEqual(detectExactParityEntry(digits([1, 3, 5, 2]), plan("EVEN", 3, "strong")), { side: "DIGITEVEN", oppositeRunLength: 3 });
assert.deepEqual(detectExactParityEntry(digits([0, 2, 4, 6, 9]), plan("ODD", 4, "moderate")), { side: "DIGITODD", oppositeRunLength: 4 });
assert.equal(detectExactParityEntry(digits([1, 3, 2]), plan("EVEN", 3, "strong")), null);
assert.deepEqual(detectExactParityEntry(digits([1, 3, 2]), plan("EVEN", 2, "very_strong")), { side: "DIGITEVEN", oppositeRunLength: 2 });
assert.equal(detectExactParityEntry(digits([1, 3, 2]), plan("ODD", 2, "very_strong")), null);
assert.equal(detectExactParityEntry(digits([1, 3, 5, 7, 9, 2]), plan("EVEN", 2, "very_strong")), null);
assert.deepEqual(detectExactParityEntry(digits([1, 3, 5, 2]), plan("EVEN", 4, "moderate")), { side: "DIGITEVEN", oppositeRunLength: 3 }, "three opposite ticks remain valid when four is the cautious threshold");
assert.deepEqual(detectExactParityEntry(digits([1, 3, 5, 7, 2]), plan("EVEN", 3, "strong")), { side: "DIGITEVEN", oppositeRunLength: 4 }, "four opposite ticks remain valid when three is the normal threshold");

const window = (even, odd, momentum) => ({ sampleSize: even + odd, evenCount: even, oddCount: odd, evenPercent: even / (even + odd) * 100, oddPercent: odd / (even + odd) * 100, evenMomentumPoints: null, momentum });
assert.deepEqual(classifyShortTermDominance(window(200, 0, "EVEN"), window(70, 30, "EVEN"), window(35, 15, "EVEN"), window(21, 9, "EVEN"), window(42, 18, "EVEN")), { side: "EVEN", triggerRunLength: 2, strength: "very_strong" });
assert.deepEqual(classifyShortTermDominance(window(200, 0, "EVEN"), window(70, 30, "EVEN"), window(35, 15, "EVEN"), window(21, 9, "EVEN"), window(42, 18, "EVEN"), true), { side: "EVEN", triggerRunLength: 3, strength: "strong" }, "balanced markets must not use 2-tick entry");
assert.deepEqual(classifyShortTermDominance(window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "EVEN"), window(18, 12, "EVEN"), window(36, 24, "EVEN")), { side: "EVEN", triggerRunLength: 3, strength: "strong" });
assert.deepEqual(classifyShortTermDominance(window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "NEUTRAL"), window(15, 15, "NEUTRAL"), window(36, 24, "EVEN")), { side: "EVEN", triggerRunLength: 4, strength: "moderate" });
assert.equal(classifyShortTermDominance(window(120, 80, "EVEN"), window(40, 60, "ODD"), window(20, 30, "ODD"), window(12, 18, "ODD"), window(24, 36, "ODD")), null);
assert.deepEqual(classifyShortTermDominance(window(80, 120, "ODD"), window(50, 50, "NEUTRAL"), window(25, 25, "NEUTRAL"), window(15, 15, "NEUTRAL"), window(30, 30, "NEUTRAL")), { side: "ODD", triggerRunLength: 4, strength: "moderate" }, "neutral short windows must not suppress a valid 4-tick setup");



// Entry authorization uses 200/100/50 only; 30/60 and micro-windows do not gate it.
assert.equal(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(40, 60, "ODD"), window(20, 30, "ODD"),
  window(18, 12, "EVEN"), window(24, 36, "ODD"),
), null);
assert.deepEqual(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "EVEN"),
  window(18, 12, "ODD"), window(30, 30, "NEUTRAL"),
), { side: "EVEN", triggerRunLength: 3, strength: "strong" }, "30/60 timing windows must not veto aligned 200/100/50 dominance");
assert.deepEqual(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "NEUTRAL"),
  window(18, 12, "ODD"), window(30, 30, "NEUTRAL"),
), { side: "EVEN", triggerRunLength: 4, strength: "moderate" }, "neutral 50-tick momentum uses cautious 4-tick trigger");
assert.deepEqual(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(40, 60, "ODD"), window(30, 20, "EVEN"),
  window(18, 12, "EVEN"), window(30, 30, "EVEN"),
), { side: "EVEN", triggerRunLength: 4, strength: "moderate" }, "one conflicting window must use the cautious trigger, not veto entry");
assert.equal(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(40, 60, "ODD"), window(20, 30, "ODD"),
  window(18, 12, "ODD"), window(24, 36, "ODD"),
), null, "both short windows jointly opposing balance and momentum still block entry");

assert.deepEqual([0, 3, 4, 6, 7, 12].map(classifyOppositeStreak), ["normal", "normal", "warning", "warning", "warning", "warning"]);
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
