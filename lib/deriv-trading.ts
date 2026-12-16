export type DigitContractType = "DIGITEVEN" | "DIGITODD";

export type ProposalInput = {
  amount: number;
  currency: string;
  contractType: DigitContractType;
  underlyingSymbol: string;
  duration: number;
};

export type ProposalRequest = {
  proposal: 1;
  amount: number;
  basis: "stake";
  contract_type: DigitContractType;
  currency: string;
  duration: number;
  duration_unit: "t";
  underlying_symbol: string;
};

export function buildDigitProposal(input: ProposalInput): ProposalRequest {
  if (!Number.isFinite(input.amount) || input.amount < 0.35) {
    throw new Error("Stake must be at least 0.35 in the Deriv account currency.");
  }
  if (!/^[A-Za-z0-9]{2,20}$/.test(input.currency)) {
    throw new Error("A valid Deriv account currency is required.");
  }
  if (!/^[A-Za-z0-9_]{2,30}$/.test(input.underlyingSymbol)) {
    throw new Error("A valid underlying symbol is required.");
  }
  if (input.contractType !== "DIGITEVEN" && input.contractType !== "DIGITODD") {
    throw new Error("Only Even and Odd digit contracts are supported.");
  }
  if (!Number.isSafeInteger(input.duration) || input.duration < 1 || input.duration > 100) {
    throw new Error("Duration must be between 1 and 100 ticks.");
  }

  return {
    proposal: 1,
    amount: input.amount,
    basis: "stake",
    contract_type: input.contractType,
    currency: input.currency,
    duration: input.duration,
    duration_unit: "t",
    underlying_symbol: input.underlyingSymbol,
  };
}

export type BuyRequest = {
  buy: string;
  price: number;
};

export function buildProposalBuy(proposalId: string, maximumPrice: number): BuyRequest {
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(proposalId)) {
    throw new Error("The proposal ID is missing or invalid.");
  }
  if (!Number.isFinite(maximumPrice) || maximumPrice <= 0) {
    throw new Error("The proposal maximum price must be greater than zero.");
  }
  return { buy: proposalId, price: maximumPrice };
}

export function buildOpenContractSubscription(contractId: number) {
  if (!Number.isSafeInteger(contractId) || contractId <= 0) {
    throw new Error("A valid Deriv contract ID is required.");
  }
  return { proposal_open_contract: 1 as const, contract_id: contractId, subscribe: 1 as const };
}

export type AvailableDigitContracts = {
  even: boolean;
  odd: boolean;
  evenOneTick: boolean | null;
  oddOneTick: boolean | null;
  evenDurationRange: { min: number; max: number } | null;
  oddDurationRange: { min: number; max: number } | null;
};

function durationInTicks(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*t$/i);
  return match ? Number(match[1]) : null;
}

function durationRange(contract: Record<string, unknown>): { min: number; max: number } | null {
  const min = durationInTicks(contract.min_contract_duration);
  const max = durationInTicks(contract.max_contract_duration);
  return min !== null && max !== null ? { min, max } : null;
}

export function parseAvailableDigitContracts(payload: unknown): AvailableDigitContracts {
  const root = payload as {
    contracts_for?: { available?: unknown };
    data?: { contracts_for?: { available?: unknown } };
  };
  const available = Array.isArray(root?.contracts_for?.available)
    ? root.contracts_for.available
    : Array.isArray(root?.data?.contracts_for?.available)
      ? root.data.contracts_for.available
      : [];

  const contracts = available.filter(
    (item): item is Record<string, unknown> => !!item && typeof item === "object",
  );
  const even = contracts.find((item) => item.contract_type === "DIGITEVEN");
  const odd = contracts.find((item) => item.contract_type === "DIGITODD");
  const evenDurationRange = even ? durationRange(even) : null;
  const oddDurationRange = odd ? durationRange(odd) : null;

  return {
    even: Boolean(even),
    odd: Boolean(odd),
    evenOneTick: even ? (evenDurationRange ? evenDurationRange.min <= 1 && evenDurationRange.max >= 1 : null) : false,
    oddOneTick: odd ? (oddDurationRange ? oddDurationRange.min <= 1 && oddDurationRange.max >= 1 : null) : false,
    evenDurationRange,
    oddDurationRange,
  };
}

export function supportsContractDuration(
  contracts: AvailableDigitContracts,
  contractType: DigitContractType,
  duration: number,
): boolean {
  const available = contractType === "DIGITEVEN" ? contracts.even : contracts.odd;
  const range = contractType === "DIGITEVEN" ? contracts.evenDurationRange : contracts.oddDurationRange;
  return available && Number.isSafeInteger(duration) && duration >= 1 && duration <= 100 &&
    (range === null || (duration >= range.min && duration <= range.max));
}

/** True only when Deriv supplied a range that explicitly excludes the requested duration. */
export function isContractDurationExplicitlyUnsupported(
  contracts: AvailableDigitContracts,
  contractType: DigitContractType,
  duration: number,
): boolean {
  const available = contractType === "DIGITEVEN" ? contracts.even : contracts.odd;
  const range = contractType === "DIGITEVEN" ? contracts.evenDurationRange : contracts.oddDurationRange;
  return !available || !Number.isSafeInteger(duration) || duration < 1 || duration > 100 ||
    (range !== null && (duration < range.min || duration > range.max));
}

export type BuyAttemptState = "idle" | "pending" | "confirmed" | "uncertain";

export class BuyAttemptGuard {
  private state: BuyAttemptState = "idle";

  get currentState(): BuyAttemptState {
    return this.state;
  }

  begin(): void {
    if (this.state === "pending" || this.state === "uncertain") {
      throw new Error("A previous buy is unresolved. Reconcile it before another purchase.");
    }
    this.state = "pending";
  }

  confirm(): void {
    if (this.state !== "pending") throw new Error("There is no pending buy to confirm.");
    this.state = "confirmed";
  }

  markUncertain(): void {
    if (this.state !== "pending") throw new Error("There is no pending buy to reconcile.");
    this.state = "uncertain";
  }

  resolveUncertain(foundContract: boolean): void {
    if (this.state !== "uncertain") throw new Error("There is no uncertain buy to resolve.");
    this.state = foundContract ? "confirmed" : "idle";
  }

  resetAfterSettlement(): void {
    if (this.state !== "confirmed") throw new Error("Only a confirmed contract can settle.");
    this.state = "idle";
  }
}
