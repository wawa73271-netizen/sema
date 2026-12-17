export type BalancedRiskInput = {
  stake: number;
  baseStake: number;
  balance: number | null;
  openExposure: number;
  pendingExposure: number;
  sessionProfit: number;
  stopLoss: number | null;
  targetProfit: number | null;
  consecutiveLosses: number;
  maxConsecutiveLosses: number;
};

export type RiskDecision = { allowed: true; projectedExposure: number } | { allowed: false; reason: string };

/**
 * Balanced session guard. This is a capital-protection gate, not a signal
 * predictor. It reserves funds for all unsettled/pending purchases and keeps
 * the next stake at or below 2x the configured base stake.
 */
export function evaluateBalancedTradeRisk(input: BalancedRiskInput): RiskDecision {
  const finitePositive = (value: number) => Number.isFinite(value) && value > 0;
  if (!finitePositive(input.stake) || !finitePositive(input.baseStake)) {
    return { allowed: false, reason: "Stake and base stake must be positive." };
  }
  if (input.stake > input.baseStake * 2 + 1e-9) {
    return { allowed: false, reason: "Balanced risk limit: next stake cannot exceed 2x the configured base stake." };
  }
  if (input.balance === null || !Number.isFinite(input.balance) || input.balance < 0) {
    return { allowed: false, reason: "Live account balance is unavailable." };
  }
  if (![input.openExposure, input.pendingExposure, input.sessionProfit].every(Number.isFinite) ||
      input.openExposure < 0 || input.pendingExposure < 0) {
    return { allowed: false, reason: "Exposure or session P/L is invalid." };
  }
  if (!Number.isSafeInteger(input.consecutiveLosses) || input.consecutiveLosses < 0 ||
      !Number.isSafeInteger(input.maxConsecutiveLosses) || input.maxConsecutiveLosses < 1) {
    return { allowed: false, reason: "Consecutive-loss configuration is invalid." };
  }
  if (input.consecutiveLosses >= input.maxConsecutiveLosses) {
    return { allowed: false, reason: "Consecutive-loss limit reached." };
  }
  if (input.targetProfit !== null && (!finitePositive(input.targetProfit) || input.sessionProfit >= input.targetProfit)) {
    return { allowed: false, reason: "Session profit target reached or invalid." };
  }
  if (input.stopLoss !== null && (!finitePositive(input.stopLoss) || input.sessionProfit <= -input.stopLoss)) {
    return { allowed: false, reason: "Session stop-loss limit reached or invalid." };
  }

  const projectedExposure = input.openExposure + input.pendingExposure + input.stake;
  if (projectedExposure > input.balance + 1e-9) {
    return { allowed: false, reason: "The next stake plus unsettled and pending exposure exceeds the live balance." };
  }
  // Worst-case reserve: every currently open/pending contract and the proposed
  // contract loses. Do not permit new exposure that can breach the configured
  // session stop-loss in one settlement wave.
  if (input.stopLoss !== null) {
    const remainingLossBudget = input.stopLoss + input.sessionProfit;
    if (remainingLossBudget <= 0 || projectedExposure > remainingLossBudget + 1e-9) {
      return { allowed: false, reason: "The proposed exposure could exceed the remaining session stop-loss budget." };
    }
  }
  return { allowed: true, projectedExposure };
}
