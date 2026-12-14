import assert from "node:assert/strict";
import { calculateExpectedValue, classifyOppositeStreak, classifyShortTermDominance, detectExactParityEntry, summarizeHistoricalPerformance, summarizeParityWindow } from "../lib/even-odd-intelligence.ts";

const digits = (values) => values.map((digit) => ({ digit }));
const plan = (side, triggerRunLength, strength) => ({ side, triggerRunLength, strength });
assert.deepEqual(detectExactParityEntry(digits([1, 3, 5, 2]), plan("EVEN", 3, "strong")), { side: "DIGITEVEN", oppositeRunLength: 3 });
assert.deepEqual(detectExactParityEntry(digits([0, 2, 4, 6, 9]), plan("ODD", 4, "moderate")), { side: "DIGITODD", oppositeRunLength: 4 });
assert.equal(detectExactParityEntry(digits([1, 3, 2]), plan("EVEN", 3, "strong")), null);
assert.deepEqual(detectExactParityEntry(digits([1, 3, 2]), plan("EVEN", 2, "very_strong")), { side: "DIGITEVEN", oppositeRunLength: 2 });
assert.equal(detectExactParityEntry(digits([1, 3, 2]), plan("ODD", 2, "very_strong")), null);
assert.equal(detectExactParityEntry(digits([1, 3, 5, 7, 9, 2]), plan("EVEN", 2, "very_strong")), null);

const window = (even, odd, momentum) => ({ sampleSize: even + odd, evenCount: even, oddCount: odd, evenPercent: even / (even + odd) * 100, oddPercent: odd / (even + odd) * 100, evenMomentumPoints: null, momentum });
assert.deepEqual(classifyShortTermDominance(window(200, 0, "EVEN"), window(70, 30, "EVEN"), window(35, 15, "EVEN"), window(21, 9, "EVEN"), window(42, 18, "EVEN")), { side: "EVEN", triggerRunLength: 2, strength: "very_strong" });
assert.deepEqual(classifyShortTermDominance(window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "EVEN"), window(18, 12, "EVEN"), window(36, 24, "NEUTRAL")), { side: "EVEN", triggerRunLength: 3, strength: "strong" });
assert.deepEqual(classifyShortTermDominance(window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "NEUTRAL"), window(15, 15, "NEUTRAL"), window(36, 24, "EVEN")), { side: "EVEN", triggerRunLength: 4, strength: "moderate" });
assert.equal(classifyShortTermDominance(window(120, 80, "EVEN"), window(40, 60, "ODD"), window(20, 30, "ODD"), window(12, 18, "ODD"), window(24, 36, "ODD")), null);
assert.equal(classifyShortTermDominance(window(80, 120, "ODD"), window(50, 50, "NEUTRAL"), window(25, 25, "NEUTRAL"), window(15, 15, "NEUTRAL"), window(30, 30, "NEUTRAL")), null);



// The new classifier requires full 200/100/50 dominance samples and 30/50/60
// timing samples; a strong 30-tick burst cannot override longer-window conflict.
assert.equal(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(40, 60, "ODD"), window(20, 30, "ODD"),
  window(18, 12, "EVEN"), window(24, 36, "ODD"),
), null);
assert.equal(classifyShortTermDominance(
  window(120, 80, "EVEN"), window(60, 40, "EVEN"), window(30, 20, "EVEN"),
  window(18, 12, "EVEN"), window(29, 30, "NEUTRAL"),
), null, "incomplete timing windows must not authorize entry");

const dominanceWindow = (momentum, evenPercent, oddPercent) => ({
  sampleSize: 50, evenCount: 0, oddCount: 0, evenPercent, oddPercent,
  evenMomentumPoints: null, momentum,
});
assert.equal(detectDominanceEntrySide(dominanceWindow("EVEN", 60, 40), dominanceWindow("EVEN", 60, 40), "DIGITEVEN"), "EVEN");
assert.equal(detectDominanceEntrySide(dominanceWindow("ODD", 40, 60), dominanceWindow("ODD", 40, 60), "DIGITODD"), "ODD");
assert.equal(detectDominanceEntrySide(dominanceWindow("EVEN", 60, 40), dominanceWindow("ODD", 40, 60), "DIGITEVEN"), null);
assert.equal(detectDominanceEntrySide(dominanceWindow("EVEN", 60, 40), dominanceWindow("EVEN", 60, 40), "DIGITODD"), null);
assert.equal(detectDominanceEntrySide(dominanceWindow("EVEN", 50, 50), dominanceWindow("EVEN", 50, 50), "DIGITEVEN"), null);
assert.equal(detectDominanceEntrySide(dominanceWindow("EVEN", null, null), dominanceWindow("EVEN", null, null), "DIGITEVEN"), null);
assert.deepEqual([0, 3, 4, 6, 7, 12].map(classifyOppositeStreak), ["normal", "normal", "warning", "warning", "shift", "shift"]);
assert.throws(() => classifyOppositeStreak(-1));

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
