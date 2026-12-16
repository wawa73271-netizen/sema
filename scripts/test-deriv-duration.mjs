import assert from "node:assert/strict";
import { isContractDurationExplicitlyUnsupported, parseAvailableDigitContracts, supportsContractDuration } from "../lib/deriv-trading.ts";

const metadataMissing = parseAvailableDigitContracts({
  contracts_for: { available: [
    { contract_type: "DIGITEVEN" },
    { contract_type: "DIGITODD" },
  ] },
});
assert.equal(metadataMissing.evenDurationRange, null);
assert.equal(metadataMissing.oddDurationRange, null);
assert.equal(supportsContractDuration(metadataMissing, "DIGITEVEN", 1), true);
assert.equal(supportsContractDuration(metadataMissing, "DIGITODD", 1), true);
assert.equal(isContractDurationExplicitlyUnsupported(metadataMissing, "DIGITEVEN", 1), false);

const knownRange = parseAvailableDigitContracts({
  contracts_for: { available: [
    { contract_type: "DIGITEVEN", min_contract_duration: "2t", max_contract_duration: "10t" },
    { contract_type: "DIGITODD", min_contract_duration: "1t", max_contract_duration: "10t" },
  ] },
});
assert.equal(isContractDurationExplicitlyUnsupported(knownRange, "DIGITEVEN", 1), true);
assert.equal(isContractDurationExplicitlyUnsupported(knownRange, "DIGITEVEN", 2), false);
assert.equal(isContractDurationExplicitlyUnsupported(knownRange, "DIGITODD", 1), false);

const missingSide = parseAvailableDigitContracts({ contracts_for: { available: [
  { contract_type: "DIGITEVEN" },
] } });
assert.equal(isContractDurationExplicitlyUnsupported(missingSide, "DIGITODD", 1), true);

console.log("Deriv duration availability tests passed.");
