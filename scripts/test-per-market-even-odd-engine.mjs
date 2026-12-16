import assert from "node:assert/strict";
import { PerMarketEvenOddEngine } from "../lib/per-market-even-odd-engine.ts";

const makeTicks = (digit, count, start = 1) => Array.from({ length: count }, (_, index) => ({
  digit, quote: String(index + 1), epoch: start + index,
}));

const engine = new PerMarketEvenOddEngine();
const evenHistory = [
  ...Array.from({ length: 900 }, (_, index) => ({
    digit: [2, 4, 6, 8][index % 4], quote: String(index), epoch: index + 1,
  })),
  ...Array.from({ length: 50 }, (_, index) => ({
    digit: index < 30 ? [2, 4, 6, 8][index % 4] : 1, quote: String(900 + index), epoch: 901 + index,
  })),
  ...Array.from({ length: 25 }, (_, index) => ({
    digit: index < 15 ? [2, 4, 6, 8][index % 4] : 1, quote: String(950 + index), epoch: 951 + index,
  })),
  ...Array.from({ length: 25 }, (_, index) => ({
    digit: index < 23 ? [2, 4, 6, 8][index % 4] : 1, quote: String(975 + index), epoch: 976 + index,
  })),
];
const oddHistory = evenHistory.map((tick, index) => ({
  ...tick, digit: tick.digit % 2 === 0 ? 1 : 2, epoch: index + 1,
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
assert.equal(engine.update("R_100", [], 1004), null,
  "reset clears only the selected market's lock and history");
assert.equal(engine.update("R_random", oddHistory, 1000)?.lockedSide, "ODD",
  "resetting one symbol preserves every other market state");

console.log("Per-market Even/Odd engine tests passed.");
