import assert from "node:assert/strict";
import { summarizeShortTermParity, recommendMarketRunAllowance, recommendMarketBuyCount, isNearBalancedParity, capBalancedMarketBuyCount } from "../lib/market-balance-learning.ts";

const ticks = (even, odd) => [
  ...Array.from({ length: even }, () => ({ digit: 2 })),
  ...Array.from({ length: odd }, () => ({ digit: 1 })),
];

const balanced = summarizeShortTermParity(ticks(5, 5), ticks(25, 25));
assert.equal(balanced.evenPercent, 50);
assert.equal(balanced.oddPercent, 50);
assert.equal(balanced.score, 1);

const threeAndThree = summarizeShortTermParity(ticks(3, 3), ticks(3, 3));
assert.equal(threeAndThree.evenCount, 3);
assert.equal(threeAndThree.oddCount, 3);
assert.equal(threeAndThree.score, 0); // Incomplete windows are not scored.

assert.equal(summarizeShortTermParity(ticks(8, 2), ticks(25, 25)).score, 0.76);
assert.ok(Math.abs(summarizeShortTermParity(ticks(5, 5), ticks(40, 10)).score - 0.64) < 1e-12);

const insufficient = summarizeShortTermParity(ticks(3, 2), ticks(3, 2));
assert.equal(insufficient.sampleSize, 5);
assert.equal(insufficient.score, 0);

assert.equal(recommendMarketRunAllowance(35, true), 1);
assert.equal(recommendMarketRunAllowance(45, true), 2);
assert.equal(recommendMarketRunAllowance(55, true), 3);
assert.equal(recommendMarketRunAllowance(62, true), 4);
assert.equal(recommendMarketRunAllowance(68, true), 5);
assert.equal(recommendMarketRunAllowance(72, true), 6);
assert.equal(recommendMarketRunAllowance(77, true), 7);
assert.equal(recommendMarketRunAllowance(82, true), 8);
assert.equal(recommendMarketRunAllowance(87, true), 9);
assert.equal(recommendMarketRunAllowance(95, true), 10);
assert.equal(recommendMarketRunAllowance(95, false), 1);
assert.equal(recommendMarketRunAllowance(Number.NaN, true), 1);

console.log("Short-term market balance and adaptive run allowance tests passed.");

assert.equal(recommendMarketBuyCount(95, true), 10);
assert.equal(recommendMarketBuyCount(85, true), 9);
assert.equal(recommendMarketBuyCount(55, true), 3);
assert.equal(recommendMarketBuyCount(35, true), 1);
assert.equal(recommendMarketBuyCount(95, true, true), 9);
assert.equal(recommendMarketBuyCount(55, true, true), 2);
assert.equal(recommendMarketBuyCount(35, true, true), 1);
assert.equal(recommendMarketBuyCount(95, false), 1);
assert.equal(recommendMarketBuyCount(Number.NaN, true), 1);
console.log("Adaptive next-run purchase count tests passed.");

assert.equal(isNearBalancedParity(1, true), true);
assert.equal(isNearBalancedParity(0.8, true), true);
assert.equal(isNearBalancedParity(0.79, true), false);
assert.equal(isNearBalancedParity(1, false), false, "a full 50-tick sample is required");
assert.equal(capBalancedMarketBuyCount(10, 1, true), 3);
assert.equal(capBalancedMarketBuyCount(3, 1, true), 3);
assert.equal(capBalancedMarketBuyCount(2, 1, true), 2, "balanced cap must not increase the adaptive recommendation");
assert.equal(capBalancedMarketBuyCount(8, 0.79, true), 8);
assert.equal(capBalancedMarketBuyCount(8, 1, false), 8);
