import assert from "node:assert/strict";
import { applyRecoverySettlement, createRecoveryLedger, recoveryLossLimit } from "../lib/recovery-strategy.ts";

assert.equal(recoveryLossLimit(10, 10), 1);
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
console.log("Recovery strategy tests passed.");
