import assert from "node:assert/strict";
import { PerMarketEvenOddEngine } from "../lib/per-market-even-odd-engine.ts";

const makeTicks = (digit, count, start = 1) => Array.from({ length: count }, (_, index) => ({
  digit, quote: String(index + 1), epoch: start + index,
}));

const engine = new PerMarketEvenOddEngine();
const evenHistory = Array.from({ length: 1000 }, (_, index) => ({
  digit: [2, 4, 6, 8][index % 4], quote: String(index), epoch: index + 1,
}));
const oddHistory = Array.from({ length: 1000 }, (_, index) => ({
  digit: [1, 3, 5, 7][index % 4], quote: String(index), epoch: index + 1,
}));

const evenState = engine.update("R_100", evenHistory, 1000);
const oddState = engine.update("R__random", oddHistory, 1000);
assert.equal(evenState?.lockedSide, "EVEN", "the first market independently locks EVEN");
assert.equal(oddState?.lockedSide, "ODD", "the second market independently locks ODD");
assert.equal(evenState?.candidate, null);
assert.equal(oddState?.candidate, null);

// Three ODD ticks followed by the first EVEN tick must signal only on R_100.
const candidateTicks = [
  ...evenHistory,
  ...makeTicks(1, 3, 1001),
  { digit: 2, quote: "1004", epoch: 1004 },
];
const candidateState = engine.update("R_100", candidateTicks, 1004);
assert.equal(candidateState?.candidate?.symbol, "R_100");
assert.equal(candidateState?.candidate?.side, "DIGITEVEN");
assert.equal(candidateState?.candidate?.oppositeRunLength, 3);
assert.equal(engine.update("R_random", oddHistory, 1000)?.candidate, null,
  "a candidate and direction on one symbol must not leak into another symbol");

engine.reset("R_100");
assert.equal(engine.update("R_100", candidateTicks, 1004)?.lockedSide, null,
  "reset clears only the selected market's lock");
assert.equal(engine.update("R_random", oddHistory, 1000)?.lockedSide, "ODD",
  "resetting one symbol preserves every other market state");

console.log("Per-market Even/Odd engine tests passed.");
