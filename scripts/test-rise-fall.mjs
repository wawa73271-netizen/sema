import assert from "node:assert/strict";
import {
  buildRiseFallBuy,
  buildRiseFallProposal,
  findMatchingRiseFallBuy,
  hasRecentBuyAfterAttempt,
  derivContractForDirection,
  directionForDerivContract,
  isRiseFallContractSettled,
  parseAvailableRiseFallContracts,
  riseFallResult,
  supportsRiseFallDuration,
} from "../lib/rise-fall-trading.ts";
import { BuyAttemptGuard } from "../lib/deriv-trading.ts";

const common = { amount: 0.35, currency: "USD", underlyingSymbol: "1HZ100V", duration: 1 };
assert.equal(derivContractForDirection("RISE"), "PUT");
assert.equal(derivContractForDirection("FALL"), "CALL");
assert.equal(directionForDerivContract("PUT"), "RISE");
assert.equal(directionForDerivContract("CALL"), "FALL");
assert.equal(buildRiseFallProposal(common, "RISE").contract_type, "PUT");
assert.equal(buildRiseFallProposal(common, "FALL").contract_type, "CALL");
assert.throws(() => buildRiseFallProposal({ ...common, amount: 0.34 }, "RISE"), /at least 0.35/);
assert.throws(() => buildRiseFallProposal({ ...common, duration: 2 }, "RISE"), /1, 5, or 10/);
assert.throws(() => buildRiseFallProposal({ ...common, currency: "!" }, "FALL"), /currency/);
assert.throws(() => buildRiseFallProposal({ ...common, underlyingSymbol: "" }, "FALL"), /symbol/);

const available = parseAvailableRiseFallContracts({
  contracts_for: { available: [
    { contract_type: "PUT", min_contract_duration: "1t", max_contract_duration: "10t" },
    { contract_type: "CALL", min_contract_duration: "1t", max_contract_duration: "5t" },
  ] },
});
assert.equal(available.rise, true);
assert.equal(available.fall, true);
assert.equal(supportsRiseFallDuration(available, "RISE", 10), true);
assert.equal(supportsRiseFallDuration(available, "FALL", 10), false);
assert.equal(supportsRiseFallDuration(available, "FALL", 5), true);
assert.equal(buildRiseFallProposal({ ...common, duration: 5 }, "RISE").duration, 5);
assert.equal(buildRiseFallProposal({ ...common, duration: 10 }, "FALL").duration, 10);
const secondsOnly = parseAvailableRiseFallContracts({ contracts_for: { available: [
  { contract_type: "PUT", min_contract_duration: "15s", max_contract_duration: "1d" },
  { contract_type: "CALL", min_contract_duration: "15s", max_contract_duration: "1d" },
] } });
assert.equal(supportsRiseFallDuration(secondsOnly, "RISE", 1), false);
const statementRows = [
  { action_type: "buy", transaction_time: 2000, amount: -0.35, shortcode: "PUT", contract_id: 11, currency: "USD", app_id: 77 },
  { action_type: "buy", transaction_time: 2200, amount: -0.35, shortcode: "PUT", contract_id: 12, currency: "USD", app_id: 77 },
];
assert.equal(findMatchingRiseFallBuy(statementRows, { contractType: "PUT", stake: 0.35, sentAtEpoch: 2000, currency: "USD", appId: 77 })?.contract_id, 11);
assert.equal(findMatchingRiseFallBuy([...statementRows, { ...statementRows[0], contract_id: 13 }], { contractType: "PUT", stake: 0.35, sentAtEpoch: 2000, currency: "USD", appId: 77 }), null);
assert.equal(findMatchingRiseFallBuy(statementRows, { contractType: "CALL", stake: 0.35, sentAtEpoch: 2000, currency: "USD", appId: 77 }), null);
assert.equal(findMatchingRiseFallBuy(statementRows, { contractType: "PUT", stake: 0.35, sentAtEpoch: 1900, currency: "USD" }), null);
assert.equal(hasRecentBuyAfterAttempt(statementRows, 2000, 77), true);
assert.equal(hasRecentBuyAfterAttempt(statementRows, 2300, 77), false);
assert.throws(() => buildRiseFallBuy("bad", 0.35), /proposal ID/);
assert.throws(() => buildRiseFallBuy("proposal_123456", 0), /maximum price/);
assert.deepEqual(buildRiseFallBuy("proposal_123456", 0.35), { buy: "proposal_123456", price: 0.35 });
assert.equal(isRiseFallContractSettled({ status: "open" }), false);
assert.equal(isRiseFallContractSettled({ status: "won" }), true);
assert.equal(isRiseFallContractSettled({ is_expired: true }), true);
assert.equal(isRiseFallContractSettled({ is_sold: 1 }), true);
assert.equal(riseFallResult({ status: "won" }), "won");
assert.equal(riseFallResult({ status: "lost" }), "lost");
assert.equal(riseFallResult({ status: "sold" }), "sold");
assert.equal(riseFallResult({ status: "expired" }), "expired");

const guard = new BuyAttemptGuard();
guard.begin();
assert.equal(guard.currentState, "pending");
assert.throws(() => guard.begin(), /unresolved/);
guard.markUncertain();
assert.equal(guard.currentState, "uncertain");
assert.throws(() => guard.begin(), /unresolved/);
guard.resolveUncertain(false);
assert.equal(guard.currentState, "idle");
guard.begin();
guard.confirm();
assert.equal(guard.currentState, "confirmed");
guard.resetAfterSettlement();
assert.equal(guard.currentState, "idle");

process.stdout.write("Rise/Fall trading safety tests passed.\n");
