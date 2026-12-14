import assert from "node:assert/strict";
import { applyRecoverySettlement, canPlaceRecoveryExposure, createRecoveryLedger, recoveryLossLimit } from "../lib/recovery-strategy.ts";

assert.equal(recoveryLossLimit(10, 10), 1);
const sampleDebt = { ...createRecoveryLedger(0.05), outstandingLoss: 0.35, referenceBalance: 10, lossLimitAmount: 1, status: "pending" };
assert.equal(canPlaceRecoveryExposure(sampleDebt, 0.35, 10, 10), true);
assert.equal(canPlaceRecoveryExposure({ ...sampleDebt, outstandingLoss: 0.70 }, 0.35, 10, 10), false);
assert.equal(canPlaceRecoveryExposure(sampleDebt, 0.70, 10, 10), false);
let ledger = createRecoveryLedger(0.05);
let result = applyRecoverySettlement(ledger, -0.35, 10, 10);
ledger = result.ledger;
assert.equal(ledger.outstandingLoss, 0.35);
assert.equal(ledger.status, "pending");
result = applyRecoverySettlement(ledger, 0.315, 10, 10);
ledger = result.ledger;
assert.equal(ledger.outstandingLoss, 0.035);
assert.equal(ledger.status, "pending");
result = applyRecoverySettlement(ledger, 0.10, 10, 10);
assert.equal(result.recovered, true);
assert.equal(result.ledger.status, "clear");
assert.equal(result.ledger.outstandingLoss, 0);

ledger = createRecoveryLedger(0.05);
result = applyRecoverySettlement(ledger, -1, 10, 10);
assert.equal(result.safetyLimitReached, true);
assert.equal(result.ledger.status, "paused");
const settledOpenContract = applyRecoverySettlement(result.ledger, 0.60, 10, 10);
assert.equal(settledOpenContract.safetyLimitReached, false);
assert.equal(settledOpenContract.ledger.status, "pending");
assert.equal(settledOpenContract.ledger.outstandingLoss, 0.40);

ledger = createRecoveryLedger(0);
result = applyRecoverySettlement(ledger, -0.35, 10, 10);
result = applyRecoverySettlement(result.ledger, 0.35, 10, 10);
assert.equal(result.recovered, true, "zero target completes when the loss alone is recovered");
console.log("Recovery strategy tests passed.");
