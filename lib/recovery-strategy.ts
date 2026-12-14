export type RecoveryLedger = {
  outstandingLoss: number;
  recoveryProfit: number;
  recoveryTarget: number;
  referenceBalance: number | null;
  lossLimitAmount: number | null;
  status: "clear" | "pending" | "paused";
};

export type RecoverySettlementResult = {
  ledger: RecoveryLedger;
  recovered: boolean;
  safetyLimitReached: boolean;
};

const money = (value: number) => Math.round((value + Number.EPSILON) * 1e8) / 1e8;

export function createRecoveryLedger(recoveryTarget = 0.05): RecoveryLedger {
  return {
    outstandingLoss: 0,
    recoveryProfit: 0,
    recoveryTarget: Math.max(0, recoveryTarget),
    referenceBalance: null,
    lossLimitAmount: null,
    status: "clear",
  };
}

export function recoveryLossLimit(referenceBalance: number, percent: number): number {
  if (!Number.isFinite(referenceBalance) || referenceBalance <= 0 || !Number.isFinite(percent) || percent <= 0 || percent > 50) {
    throw new Error("Recovery loss protection requires a positive balance and a limit between 0 and 50 percent.");
  }
  return money(referenceBalance * percent / 100);
}

export function applyRecoverySettlement(
  current: RecoveryLedger,
  profit: number,
  referenceBalance: number,
  lossLimitPercent: number,
): RecoverySettlementResult {
  if (!Number.isFinite(profit)) throw new Error("A finite settled profit/loss is required for recovery accounting.");
  const next: RecoveryLedger = { ...current };
  if (next.referenceBalance === null) next.referenceBalance = referenceBalance;
  if (next.lossLimitAmount === null) next.lossLimitAmount = recoveryLossLimit(referenceBalance, lossLimitPercent);

  if (profit < 0) {
    next.outstandingLoss = money(next.outstandingLoss + Math.abs(profit));
    next.status = "pending";
  } else if (profit > 0) {
    const appliedToDebt = Math.min(next.outstandingLoss, profit);
    next.outstandingLoss = money(Math.max(0, next.outstandingLoss - appliedToDebt));
    next.recoveryProfit = money(next.recoveryProfit + (profit - appliedToDebt));
    if (next.outstandingLoss > 0 || next.recoveryProfit < next.recoveryTarget) next.status = "pending";
  }

  const safetyLimitReached = next.lossLimitAmount !== null && next.outstandingLoss >= next.lossLimitAmount;
  if (safetyLimitReached) next.status = "paused";
  else if (next.outstandingLoss > 0 || next.recoveryProfit < next.recoveryTarget) next.status = "pending";
  const recovered = !safetyLimitReached && next.outstandingLoss === 0 && next.recoveryProfit >= next.recoveryTarget;
  if (recovered) {
    next.outstandingLoss = 0;
    next.recoveryProfit = 0;
    next.referenceBalance = null;
    next.lossLimitAmount = null;
    next.status = "clear";
  }
  return { ledger: next, recovered, safetyLimitReached };
}

export function canPlaceRecoveryExposure(
  current: RecoveryLedger,
  nextAndCommittedExposure: number,
  referenceBalance: number,
  lossLimitPercent: number,
): boolean {
  if (!Number.isFinite(nextAndCommittedExposure) || nextAndCommittedExposure < 0) return false;
  if (current.status === "paused") return false;
  const limit = current.lossLimitAmount ?? recoveryLossLimit(current.referenceBalance ?? referenceBalance, lossLimitPercent);
  return current.outstandingLoss + nextAndCommittedExposure <= limit + 1e-8;
}

export type RecoveryStakeQuote = {
  stake: number;
  netPayoutRate: number;
  requiredRecoveryProfit: number;
};

export function calculateRecoveryStake(
  ledger: RecoveryLedger,
  askPrice: number,
  payout: number,
  baseStake: number,
  currentStake: number,
  maxStakeMultiplier = 2,
  minimumStake = 0.35,
): RecoveryStakeQuote | null {
  if (!Number.isFinite(askPrice) || askPrice <= 0 || !Number.isFinite(payout) || payout <= askPrice ||
      !Number.isFinite(baseStake) || baseStake < minimumStake || !Number.isFinite(currentStake) ||
      currentStake < minimumStake || !Number.isFinite(maxStakeMultiplier) || maxStakeMultiplier < 1) return null;
  const netPayoutRate = (payout - askPrice) / askPrice;
  const requiredRecoveryProfit = Math.max(0, ledger.outstandingLoss) +
    Math.max(0, ledger.recoveryTarget - ledger.recoveryProfit);
  const calculated = requiredRecoveryProfit > 0 ? requiredRecoveryProfit / netPayoutRate : currentStake;
  const stake = Math.max(minimumStake, currentStake, Math.ceil((calculated - 1e-10) * 100) / 100);
  const maximumStake = Math.max(baseStake, currentStake, baseStake * maxStakeMultiplier);
  if (!Number.isFinite(stake) || stake > maximumStake + 1e-8) return null;
  return { stake, netPayoutRate, requiredRecoveryProfit };
}
