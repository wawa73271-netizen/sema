export type RiseFallDirection = "RISE" | "FALL";
export type RiseFallContractType = "PUT" | "CALL";

export function derivContractForDirection(direction: RiseFallDirection): RiseFallContractType {
  return direction === "RISE" ? "PUT" : "CALL";
}

export function directionForDerivContract(contract: RiseFallContractType): RiseFallDirection {
  return contract === "PUT" ? "RISE" : "FALL";
}

export type RiseFallProposalInput = {
  amount: number;
  currency: string;
  underlyingSymbol: string;
  duration: number;
};

export function buildRiseFallProposal(input: RiseFallProposalInput, direction: RiseFallDirection) {
  if (!Number.isFinite(input.amount) || input.amount < 0.35) {
    throw new Error("Stake must be at least 0.35 in the Deriv account currency.");
  }
  if (!/^[A-Za-z0-9]{2,20}$/.test(input.currency)) throw new Error("A valid Deriv account currency is required.");
  if (!/^[A-Za-z0-9_]{2,30}$/.test(input.underlyingSymbol)) throw new Error("A valid underlying symbol is required.");
  if (![1, 5, 10].includes(input.duration)) throw new Error("Rise/Fall duration must be 1, 5, or 10 ticks.");
  return {
    proposal: 1 as const,
    amount: input.amount,
    basis: "stake" as const,
    contract_type: derivContractForDirection(direction),
    currency: input.currency,
    duration: input.duration,
    duration_unit: "t" as const,
    underlying_symbol: input.underlyingSymbol,
  };
}

type DurationRange = { min: number; max: number };
export type AvailableRiseFallContracts = {
  rise: boolean;
  fall: boolean;
  riseDurationRange: DurationRange | null;
  fallDurationRange: DurationRange | null;
};

function parseTickDuration(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\\d+(?:\\.\\d+)?)\\s*t$/i);
  return match ? Number(match[1]) : null;
}

function readRange(contract: Record<string, unknown>): DurationRange | null {
  const min = parseTickDuration(contract.min_contract_duration);
  const max = parseTickDuration(contract.max_contract_duration);
  return min !== null && max !== null ? { min, max } : null;
}

export function parseAvailableRiseFallContracts(payload: unknown): AvailableRiseFallContracts {
  const root = payload as { contracts_for?: { available?: unknown }; data?: { contracts_for?: { available?: unknown } } };
  const available = Array.isArray(root?.contracts_for?.available) ? root.contracts_for.available
    : Array.isArray(root?.data?.contracts_for?.available) ? root.data.contracts_for.available : [];
  const contracts = available.filter((item): item is Record<string, unknown> => !!item && typeof item === "object");
  const rise = contracts.find((item) => item.contract_type === "PUT");
  const fall = contracts.find((item) => item.contract_type === "CALL");
  return {
    rise: Boolean(rise),
    fall: Boolean(fall),
    riseDurationRange: rise ? readRange(rise) : null,
    fallDurationRange: fall ? readRange(fall) : null,
  };
}

export function supportsRiseFallDuration(
  contracts: AvailableRiseFallContracts,
  direction: RiseFallDirection,
  duration: number,
): boolean {
  const range = direction === "RISE" ? contracts.riseDurationRange : contracts.fallDurationRange;
  return Boolean(range && Number.isSafeInteger(duration) && duration >= range.min && duration <= range.max);
}

export function buildRiseFallBuy(proposalId: string, maximumPrice: number) {
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(proposalId)) throw new Error("The proposal ID is missing or invalid.");
  if (!Number.isFinite(maximumPrice) || maximumPrice <= 0) throw new Error("The proposal maximum price must be greater than zero.");
  return { buy: proposalId, price: maximumPrice };
}

export function isRiseFallContractSettled(contract: Record<string, unknown>): boolean {
  return contract.is_sold === true || contract.is_expired === true ||
    contract.status === "won" || contract.status === "lost" ||
    contract.status === "sold" || contract.status === "expired";
}

export function riseFallResult(contract: Record<string, unknown>): "won" | "lost" | "sold" | "expired" {
  if (contract.status === "won" || Number(contract.is_won) === 1) return "won";
  if (contract.status === "lost" || Number(contract.is_lost) === 1) return "lost";
  if (contract.status === "sold" || contract.is_sold === true) return "sold";
  return "expired";
}
