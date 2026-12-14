import assert from "node:assert/strict";
import { calculateExpectedValue, detectExactParityEntry, summarizeHistoricalPerformance, summarizeParityWindow } from "../lib/even-odd-intelligence.ts";

const digits = (values) => values.map((digit) => ({ digit }));
assert.deepEqual(detectExactParityEntry(digits([1, 3, 5, 2])), { side: "DIGITEVEN", oppositeRunLength: 3 });
assert.deepEqual(detectExactParityEntry(digits([0, 2, 4, 6, 9])), { side: "DIGITODD", oppositeRunLength: 4 });
assert.equal(detectExactParityEntry(digits([1, 3, 2])), null);
assert.deepEqual(detectExactParityEntry(digits([1, 3, 2]), "EVEN"), { side: "DIGITEVEN", oppositeRunLength: 2 });
assert.equal(detectExactParityEntry(digits([1, 3, 2]), "ODD"), null);
assert.deepEqual(detectExactParityEntry(digits([2, 4, 1]), "ODD"), { side: "DIGITODD", oppositeRunLength: 2 });
assert.equal(detectExactParityEntry(digits([1, 3, 5, 7, 9, 2])), null);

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
