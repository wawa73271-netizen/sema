import assert from "node:assert/strict";
import { assessEvenOddStrategyMarket } from "../lib/even-odd-market-assessment.ts";

const alternating = Array.from({ length: 500 }, (_, index) => ({ digit: index % 2 }));
const noPattern = assessEvenOddStrategyMarket(alternating);
assert.equal(noPattern.eligible, false, "a full sample without 3/4 parity runs is not strategy eligible");
assert.equal(noPattern.entryPatterns, 0);

const patterned = Array.from({ length: 250 }, () => [1, 3, 5, 2]).flat().map((digit) => ({ digit }));
const ready = assessEvenOddStrategyMarket(patterned);
assert.equal(ready.eligible, true, "a full sample with valid historical 3-tick opposite runs is strategy eligible");
assert.ok(ready.entryPatterns > 0);
assert.ok(ready.shortEntryPatterns > 0);
assert.ok(["EVEN", "ODD", "NEUTRAL"].includes(ready.momentum50));
assert.ok(["EVEN", "ODD", "NEUTRAL"].includes(ready.momentum10));

console.log("Even/Odd market assessment tests passed.");
