import assert from "node:assert/strict";
import { evaluateBalancedTradeRisk } from "../lib/balanced-risk.ts";

const base = {
  stake: 0.35, baseStake: 0.35, balance: 10,
  openExposure: 0, pendingExposure: 0, sessionProfit: 0,
  stopLoss: 2, targetProfit: 1, consecutiveLosses: 0,
  maxConsecutiveLosses: 2,
};
assert.deepEqual(evaluateBalancedTradeRisk(base), { allowed: true, projectedExposure: 0.35 });
assert.equal(evaluateBalancedTradeRisk({ ...base, stake: 0.71 }).allowed, false, "stake cap is 2x base");
assert.equal(evaluateBalancedTradeRisk({ ...base, balance: 0.3 }).allowed, false);
assert.equal(evaluateBalancedTradeRisk({ ...base, consecutiveLosses: 2 }).allowed, false);
assert.equal(evaluateBalancedTradeRisk({ ...base, sessionProfit: 1 }).allowed, false);
assert.equal(evaluateBalancedTradeRisk({ ...base, sessionProfit: -2 }).allowed, false);
assert.equal(evaluateBalancedTradeRisk({ ...base, openExposure: 1.8 }).allowed, false, "reserves unsettled exposure against stop loss");
assert.equal(evaluateBalancedTradeRisk({ ...base, openExposure: 9.5, pendingExposure: 0.2 }).allowed, false, "reserves open and pending exposure against balance");
assert.equal(evaluateBalancedTradeRisk({ ...base, stopLoss: null, openExposure: 9.5 }).allowed, true, "without a configured stop loss, balance remains the exposure limit");
console.log("Balanced risk tests passed.");
