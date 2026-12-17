"use client";

import { useEffect, useRef, useState } from "react";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { classifyOppositeStreak, isSlidingWindowDirectionEligible, isSlidingWindowReversalConfirmed, isSlidingWindowRecoveryConfirmed, type SlidingWindowIntelligence } from "@/lib/even-odd-intelligence";
import { applyRecoverySettlement, calculateRecoveryStake, canPlaceRecoveryExposure, createRecoveryLedger, type RecoveryLedger } from "@/lib/recovery-strategy";
import { BuyAttemptGuard, buildDigitProposal, buildOpenContractSubscription, buildProposalBuy, parseAvailableDigitContracts, supportsContractDuration, isContractDurationExplicitlyUnsupported, type AvailableDigitContracts, type DigitContractType } from "@/lib/deriv-trading";
import type { LiveMarketEntryCandidate } from "@/lib/per-market-even-odd-engine";
import { evaluateBalancedTradeRisk } from "@/lib/balanced-risk";

type Account = { account_id: string; account_type: string; currency: string; balance?: number };
type ProposalQuote = { id: string; askPrice: number; payout: number; receivedAt: number };
const CONTRACTS_REQ_ID = 9001;
const EVEN_PROPOSAL_REQ_ID = 9101;
const ODD_PROPOSAL_REQ_ID = 9102;
const BUY_REQ_ID = 9201;
const STATEMENT_REQ_ID = 9202;
const OPEN_CONTRACT_REQ_ID = 9203;
const AUTO_PROPOSAL_REQ_ID = 9301;
const EVERY_TICK_PROPOSAL_REQ_ID_BASE = 10000;
export type EntryContext = { triggerRunLength: 3 | 4; lockedSide: "EVEN" | "ODD"; overallEvenPercent: number | null; overallOddPercent: number | null; strongEven: number; strongOdd: number; greenDigit: number | null; blueDigit: number | null; momentum50: string; evenPercent50: number | null; oddPercent50: number | null; momentum10: string; evenPercent10: number | null; oddPercent10: number | null; parityTrend: string };
export type LiveTickSnapshot = { sequence: number; epoch: number; digit: number | null; sampledAt: string };
export type MarketContextSnapshot = {
  tickSequence: number; tickEpoch: number; latestDigit: number | null; observedTicks: number;
  evenPercent: number | null; oddPercent: number | null; strongEven: number; strongOdd: number;
  strongDigits: number[]; digitCounts: Array<{ digit: number; count: number }>;
  greenDigit: number | null; blueDigit: number | null;
  momentum200: string; momentum100: string; momentum50: string;
  evenPercent200: number | null; oddPercent200: number | null;
  evenPercent100: number | null; oddPercent100: number | null;
  evenPercent50: number | null; oddPercent50: number | null;
  momentum10: string; evenPercent10: number | null; oddPercent10: number | null; parityTrend: string;
  slidingWindow: SlidingWindowIntelligence | null;
};
type TickDiagnosticSnapshot = LiveTickSnapshot;
type ExecutionDiagnostics = { entrySignal: TickDiagnosticSnapshot | null; proposalRequestedAt: string; proposalRequestTick: TickDiagnosticSnapshot; previousSettlement: TickDiagnosticSnapshot | null; ticksFromSettlementToProposal: number | null; ticksFromEntrySignalToProposal: number | null; ticksFromEntrySignalToBuyConfirmation?: number | null; proposalReceivedAt?: string; proposalResponseTick?: TickDiagnosticSnapshot; proposalElapsedMs?: number | null; buyRequestedAt?: string; buyRequestTick?: TickDiagnosticSnapshot; buyElapsedSinceProposalMs?: number | null; marketContextAtPurchase?: MarketContextSnapshot | null; marketContextAgeTicksAtBuyRequest?: number | null; buyConfirmedAt?: string; buyConfirmationTick?: TickDiagnosticSnapshot; buyConfirmationElapsedMs?: number | null; marketContextAtBuyConfirmation?: MarketContextSnapshot | null; ticksFromSettlementToBuyConfirmation?: number | null; everyTickOpportunity?: number | null; settlementAt?: string; settlementTick?: TickDiagnosticSnapshot; settlementElapsedMs?: number | null };
type PendingBuy = { side: DigitContractType; proposalId: string; price: number; stake: number; currency: string; symbol: string; sentAt: number; rowId: string; sessionId: string; rowPromise?: Promise<{ rowId: string; sessionId: string }>; automated: boolean; everyTick?: boolean; entryContext: EntryContext | null; executionDiagnostics: ExecutionDiagnostics | null };
type RunCommand = { id: number; action: "start" | "stop" | "pause" | "resume" };
type ExecutionUiState = { started: boolean; running: boolean; paused: boolean; contractOpen: boolean; marketSwitchBlocked?: boolean; ticks: number | null; duration: number; result: "won" | "lost" | null };
type RunConfig = { multiMarketEntryActive?: boolean; baseStake: number; secondStake: number; currentStake: number; maxConsecutiveLosses: number; duration: number; mode: "run" | "strategy"; side: DigitContractType; strategySide: DigitContractType | null; strategyEntryTriggered: boolean; strategyLastTickSequence: number; entryContext: EntryContext | null; targetProfit: number | null; stopLoss: number | null; symbol: string; burstEnabled: boolean; everyTickEnabled: boolean; everyTickCycleTicks: number; everyTickRunBuyLimit: number; everyTickRunsCompleted: number; everyTickCycleHadLoss: boolean; everyTickPreviousRunHadLoss: boolean; directionWarningActive: boolean; directionConfirmTicks: number; oppositeSideConsecutiveCount: number; recoveryEnabled: boolean; recoveryLossLimitPercent: number; recoveryTarget: number };
type AutoProposal = { side: DigitContractType; stake: number; executionDiagnostics: ExecutionDiagnostics; recoverySizingAttempted?: boolean };
type TrackedDigitTrade = { rowId: string; sessionId: string; trade: { automated: boolean; stake: number; side: DigitContractType }; subscriptionId: string | null; entryContext: EntryContext | null; executionDiagnostics: ExecutionDiagnostics | null };
type ConnectionStatus = "connected" | "connecting" | "error" | "disconnected";
type Props = {
  symbol: string;
  stake: string;
  stake2: string;
  maxConsecutiveLosses: string;
  targetProfit: string;
  stopLoss: string;
  durationTicks: string;
  mode: "run" | "strategy";
  burstEnabled: boolean;
  everyTickEnabled: boolean;
  adaptiveRunBuyLimit: number;
  recoveryEnabled: boolean;
  recoveryLossLimitPercent: number;
  recoveryTarget: number;
  tradeSide: DigitContractType;
  strategyDirection: DigitContractType | null;
  onStrategyDirectionChange: (side: "EVEN" | "ODD" | null) => void;
  strategyEntrySignal: DigitContractType | null;
  liveMarketEntryCandidates: LiveMarketEntryCandidate[];
  strategyTickEpoch: number;
  strategyTickSequence: number;
  strategyLatestDigit: number | null;
  strategyEntryContext: EntryContext | null;
  strategyTickSnapshotRef: { current: LiveTickSnapshot };
  strategyMarketContextRef: { current: MarketContextSnapshot };
  runCommand: RunCommand | null;
  onRunStateChange: (running: boolean) => void;
  onRecoveryStateChange: (state: { status: "clear" | "pending" | "paused"; outstandingLoss: number; symbol: string | null }) => void;
  onSettlement: (contractId: string, profit: number) => void;
  onExecutionUiStateChange: (state: ExecutionUiState) => void;
  onConnectionStatusChange: (status: ConnectionStatus) => void;
  onLoginStateChange: (loggedIn: boolean) => void;
  onChooseAccountRequired: () => void;
  onLoginError: (message: string) => void;
  onBalanceChange: (accountId: string, balance: number | null, currency: string | null, accountType: "Demo" | "Real" | null) => void;
};

function accountTypeLabel(accountType: string): "Demo" | "Real" {
  return accountType.toLowerCase().includes("real") ? "Real" : "Demo";
}

export function DerivAccountPanel({ symbol, stake, stake2, maxConsecutiveLosses, targetProfit, stopLoss, durationTicks, mode, burstEnabled, everyTickEnabled, adaptiveRunBuyLimit, recoveryEnabled, recoveryLossLimitPercent, recoveryTarget, tradeSide, strategyDirection, onStrategyDirectionChange, strategyEntrySignal, liveMarketEntryCandidates, strategyTickEpoch, strategyTickSequence, strategyLatestDigit, strategyEntryContext, strategyTickSnapshotRef, strategyMarketContextRef, runCommand, onRunStateChange, onRecoveryStateChange, onSettlement, onExecutionUiStateChange, onConnectionStatusChange, onLoginStateChange, onChooseAccountRequired, onLoginError, onBalanceChange }: Props) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState("");
  const derivAppIdRef = useRef("");
  const [wsStatus, setWsStatus] = useState<ConnectionStatus>("disconnected");
  const [message, setMessage] = useState("");
  const [contracts, setContracts] = useState<AvailableDigitContracts | null>(null);
  const [contractsSymbol, setContractsSymbol] = useState("");
  const [quotes, setQuotes] = useState<Partial<Record<DigitContractType, ProposalQuote>>>({});
  const [proposalError, setProposalError] = useState("");
  const [requestingQuotes, setRequestingQuotes] = useState(false);
  const [executionMessage, setExecutionMessage] = useState("");
  const [executionBusy, setExecutionBusy] = useState(false);
  const [autoRunning, setAutoRunning] = useState(false);
  const sessionIdRef = useRef("");
  const sessionUserIdRef = useRef("");
  const sessionCreationPromiseRef = useRef<Promise<string> | null>(null);
  const settlementPersistRef = useRef<Promise<void> | null>(null);
  const chooseAccountRef = useRef(false);
  const [activeContractId, setActiveContractId] = useState("");
  const [hasStartedRun, setHasStartedRun] = useState(false);
  const [autoPaused, setAutoPaused] = useState(false);
  const [executionProgress, setExecutionProgress] = useState<{ ticks: number | null; duration: number; result: "won" | "lost" | null }>({ ticks: null, duration: 1, result: null });
  const socketRef = useRef<WebSocket | null>(null);
  const marketSymbolRef = useRef(symbol);
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const staleSocketTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastSocketMessageAtRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const intentionallyClosedRef = useRef(new WeakSet<WebSocket>());
  const socketAccountIdRef = useRef("");
  const accountIdRef = useRef("");
  const selectedAccountRef = useRef<Account | undefined>(undefined);
  const contractsRef = useRef<AvailableDigitContracts | null>(null);
  const contractsSymbolRef = useRef("");
  const buyGuardRef = useRef(new BuyAttemptGuard());
  const pendingBuyRef = useRef<PendingBuy | null>(null);
  const contractRowRef = useRef<string | null>(null);
  const openSubIdRef = useRef<string | null>(null);
  const settledContractsRef = useRef(new Set<string>());
  const openTradesRef = useRef(new Map<string, TrackedDigitTrade>());
  const burstRemainingRef = useRef(0);
  const burstStakeRef = useRef(0.35);
  const sharedRequestTimesRef = useRef<number[]>([]);
  const [everyTickProgress, setEveryTickProgress] = useState(0);
  const statementTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const balanceRef = useRef<number | null>(null);
  const lastPersistedBalanceRef = useRef<number | null>(null);
  const autoRunningRef = useRef(false);
  const autoPausedRef = useRef(false);
  const autoStopInProgressRef = useRef(false);
  const autoConfigRef = useRef<RunConfig | null>(null);
  const autoProposalRef = useRef<AutoProposal | null>(null);
  const nextEveryTickRequestIdRef = useRef(EVERY_TICK_PROPOSAL_REQ_ID_BASE);
  const everyTickProposalsRef = useRef(new Map<number, AutoProposal>());
  const everyTickRowsRef = useRef(new Map<number, Promise<{ rowId: string; sessionId: string }>>());
  const everyTickBuysRef = useRef(new Map<number, PendingBuy>());
  const everyTickReservedStakeRef = useRef(new Map<number, number>());
  const everyTickBuyTimersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  // A single market tick may produce at most one proposal and one buy attempt.
  // These monotonic sequence guards also prevent late async proposal responses
  // from turning a missed tick into a delayed purchase on a later tick.
  const lastEveryTickProposalSequenceRef = useRef(-1);
  const lastEveryTickBuySequenceRef = useRef(-1);
  const autoPendingRowPromiseRef = useRef<Promise<{ rowId: string; sessionId: string }> | null>(null);
  const autoTradeInFlightRef = useRef(false);
  const consecutiveLossesRef = useRef(0);
  const sessionProfitRef = useRef(0);
  const recoveryLedgerRef = useRef<RecoveryLedger>(createRecoveryLedger());
  const recoveryRunConfigRef = useRef<{ enabled: boolean; lossLimitPercent: number; recoveryTarget: number; referenceBalance: number; symbol: string } | null>(null);
  const recoveryPersistRef = useRef<Promise<void>>(Promise.resolve());
  const activeContractRef = useRef("");
  const activeContractSymbolRef = useRef("");
  const activeTradeRef = useRef<{ automated: boolean; stake: number; side: DigitContractType } | null>(null);
  const startAutomaticRunRef = useRef<() => Promise<void>>(async () => {});
  const stopAutomaticRunRef = useRef<() => Promise<void>>(async () => {});
  const requestAutomaticProposalRef = useRef<(side: DigitContractType, amount: number) => void>(() => {});
  // Read the market hook's source-updated ref directly, not through React renders.
  const currentTickSnapshotRef = strategyTickSnapshotRef;
  const entrySignalSnapshotRef = useRef<TickDiagnosticSnapshot | null>(null);
  const liveMarketCandidatesRef = useRef<LiveMarketEntryCandidate[]>(liveMarketEntryCandidates);
  useEffect(() => { liveMarketCandidatesRef.current = liveMarketEntryCandidates; }, [liveMarketEntryCandidates]);
  const multiMarketCatalogueRequestIdRef = useRef(30000);
  const multiMarketCatalogueRequestsRef = useRef(new Map<number, LiveMarketEntryCandidate>());
  const processedMultiMarketCandidatesRef = useRef(new Set<string>());
  const multiMarketCandidateCacheRef = useRef(new Map<string, { candidate: LiveMarketEntryCandidate; receivedAt: number }>());
  const multiMarketCandidateKey = (candidate: LiveMarketEntryCandidate) => [candidate.symbol, candidate.side, candidate.tickEpoch, candidate.latestDigit, candidate.tickSequence].join(":");
  const isMultiMarketCandidateFresh = (candidate: LiveMarketEntryCandidate) => {
    const cached = multiMarketCandidateCacheRef.current.get(multiMarketCandidateKey(candidate));
    return Boolean(cached && Date.now() - cached.receivedAt <= 2500);
  };

  // Refresh the next-run recommendation continuously. Never alter the
  // purchase limit of a run already in progress.
  useEffect(() => {
    const config = autoConfigRef.current;
    if (!everyTickEnabled || !config?.everyTickEnabled || !autoRunningRef.current) return;
    const rawSuggested = Math.max(1, Math.min(10, Math.floor(adaptiveRunBuyLimit || 3)));
    const suggested = Math.max(1, rawSuggested - (config.everyTickPreviousRunHadLoss ? 1 : 0));
    const cycleInProgress = config.strategyEntryTriggered || config.everyTickCycleTicks > 0;
    if (!cycleInProgress && config.everyTickRunBuyLimit !== suggested) {
      const previous = config.everyTickRunBuyLimit;
      config.everyTickRunBuyLimit = suggested;
      setExecutionMessage(`Pending run purchase limit updated: ${suggested} (previous recommendation: ${previous}). No run is active.`);
      void recordStrategyEvent(
        "adaptive_next_run_buy_count_updated",
        `Background market reassessment selected ${suggested} purchases for the pending run.`,
        config.strategySide,
        { previous_buy_limit: previous, next_buy_limit: suggested, completed_runs: config.everyTickRunsCompleted },
      );
    }
  }, [adaptiveRunBuyLimit, everyTickEnabled, strategyTickSequence]);
  const lastSettlementSnapshotRef = useRef<TickDiagnosticSnapshot | null>(null);

  useEffect(() => {
    onExecutionUiStateChange({ started: hasStartedRun, running: autoRunning, paused: autoPaused, contractOpen: Boolean(activeContractId || executionBusy || pendingBuyRef.current), marketSwitchBlocked: Boolean(activeContractId || executionBusy || pendingBuyRef.current || autoTradeInFlightRef.current || everyTickProposalsRef.current.size || everyTickRowsRef.current.size || everyTickBuysRef.current.size || everyTickReservedStakeRef.current.size || (autoConfigRef.current?.everyTickEnabled && autoConfigRef.current.everyTickCycleTicks > 0)), ticks: executionProgress.ticks, duration: executionProgress.duration, result: executionProgress.result });
  }, [hasStartedRun, autoRunning, autoPaused, activeContractId, executionBusy, executionProgress, executionMessage, onExecutionUiStateChange]);

  function reserveSharedRequestBudget(count = 1): boolean {
    const now = Date.now();
    sharedRequestTimesRef.current = sharedRequestTimesRef.current.filter((sentAt) => now - sentAt < 60_000);
    // Keep a 20-request reserve below the documented shared Deriv bucket.
    if (sharedRequestTimesRef.current.length + count > 60) return false;
    for (let index = 0; index < count; index += 1) sharedRequestTimesRef.current.push(now);
    return true;
  }

  function setAutomaticRunning(running: boolean) {
    autoRunningRef.current = running;
    setAutoRunning(running);
    onRunStateChange(running);
  }

  useEffect(() => {
    onConnectionStatusChange(wsStatus);
  }, [wsStatus, onConnectionStatusChange]);

  async function loadAccounts() {
    if (autoRunningRef.current) {
      setMessage("Stop the bot before refreshing or changing accounts.");
      return;
    }
    setMessage("");
    try {
      const response = await fetch("/api/deriv/accounts", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Could not load your accounts.");
      const root = payload.data ?? payload;
      const rows = Array.isArray(root) ? root : Array.isArray(root.accounts) ? root.accounts : [];
      const parsed = rows.map((item: Record<string, unknown>) => ({
        account_id: String(item.account_id ?? item.accountId ?? item.id ?? ""),
        account_type: String(item.account_type ?? item.type ?? "unknown"),
        currency: String(item.currency ?? ""),
        balance: typeof item.balance === "number" ? item.balance : undefined,
      })).filter((item: Account) => item.account_id);
      if (!parsed.length) throw new Error("No trading accounts found. Check your account and try again.");
      setAccounts(parsed);

      const supabase = createSupabaseClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) {
        onLoginStateChange(false);
        throw new Error("Login again to connect a trading account.");
      }
      onLoginStateChange(true);
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("deriv_account_id")
        .eq("user_id", user.id)
        .maybeSingle();
      if (profileError) throw new Error("Could not load your saved account selection.");
      const linkedAccountId = profile?.deriv_account_id ?? "";
      const accountToConnect = parsed.some((item: Account) => item.account_id === linkedAccountId)
        ? linkedAccountId
        : "";
      setAccountId(accountToConnect);
      const selectedAccount = parsed.find((account: Account) => account.account_id === accountToConnect);
      onBalanceChange(
        accountToConnect,
        selectedAccount?.balance ?? null,
        selectedAccount?.currency || null,
        selectedAccount ? accountTypeLabel(selectedAccount.account_type) : null,
      );
      setMessage(accountToConnect
        ? "Account found. Connecting…"
        : chooseAccountRef.current ? "Choose an account to finish login." : "Choose an account to connect.");
      if (accountToConnect) void connectAccountSocket(accountToConnect);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load accounts.");
    }
  }

  async function saveActiveAccount(selectedAccountId: string) {
    const supabase = createSupabaseClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!user) throw new Error("Login again to select an account.");

    const response = await fetch("/api/deriv/identity-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: selectedAccountId }),
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error ?? "Could not save your selected account.");
    setMessage("Account selected.");
  }

  function requestMultiMarketCandidateCatalogue(candidate: LiveMarketEntryCandidate) {
    const socket = socketRef.current;
    const config = autoConfigRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN || !config || config.mode !== "strategy" || config.everyTickEnabled ||
        !autoRunningRef.current || autoPausedRef.current || executionBusy || pendingBuyRef.current ||
        activeContractRef.current || openTradesRef.current.size || autoTradeInFlightRef.current || multiMarketCatalogueRequestsRef.current.size) return;
    if (config.recoveryEnabled && recoveryLedgerRef.current.status !== "clear" &&
        recoveryRunConfigRef.current?.symbol && recoveryRunConfigRef.current.symbol !== candidate.symbol) return;
    const key = multiMarketCandidateKey(candidate);
    if (processedMultiMarketCandidatesRef.current.has(key)) return;
    processedMultiMarketCandidatesRef.current.add(key);
    if (!reserveSharedRequestBudget(1)) {
      setExecutionMessage("Multi-market entry skipped: Deriv request safety budget is temporarily full.");
      return;
    }
    const requestId = multiMarketCatalogueRequestIdRef.current++;
    multiMarketCatalogueRequestsRef.current.set(requestId, candidate);
    setExecutionBusy(true);
    try {
      socket.send(JSON.stringify({ contracts_for: candidate.symbol, req_id: requestId }));
      setExecutionMessage("Valid entry detected on " + candidate.symbol + ". Verifying its contract before purchase…");
    } catch (error) {
      multiMarketCatalogueRequestsRef.current.delete(requestId);
      setExecutionBusy(false);
      setExecutionMessage(error instanceof Error ? error.message : "Could not verify the cross-market contract.");
    }
  }

  useEffect(() => {
    for (const candidate of liveMarketEntryCandidates) {
      multiMarketCandidateCacheRef.current.set(multiMarketCandidateKey(candidate), { candidate, receivedAt: Date.now() });
    }
    while (multiMarketCandidateCacheRef.current.size > 100) {
      const oldest = multiMarketCandidateCacheRef.current.keys().next().value;
      if (oldest === undefined) break;
      multiMarketCandidateCacheRef.current.delete(oldest);
    }
    if (!liveMarketEntryCandidates.length || !autoRunning || autoPaused || autoConfigRef.current?.mode !== "strategy") return;
    const ranked = [...liveMarketEntryCandidates].sort((a, b) => {
      const rank = (strength: LiveMarketEntryCandidate["strength"]) => strength === "very_strong" ? 3 : strength === "strong" ? 2 : 1;
      return rank(b.strength) - rank(a.strength) || a.tickEpoch - b.tickEpoch;
    });
    requestMultiMarketCandidateCatalogue(ranked[0]);
  }, [liveMarketEntryCandidates, autoRunning, autoPaused]);

  function requestContractCheck(socket: WebSocket, marketSymbol: string) {
    if (socket.readyState !== WebSocket.OPEN || !marketSymbol) return;
    if (multiMarketCatalogueRequestsRef.current.size || autoConfigRef.current?.multiMarketEntryActive) return;
    contractsRef.current = null;
    contractsSymbolRef.current = marketSymbol;
    setContracts(null);
    setContractsSymbol(marketSymbol);
    socket.send(JSON.stringify({ contracts_for: marketSymbol, req_id: CONTRACTS_REQ_ID }));
  }

  function requestProposalQuotes() {
    const socket = socketRef.current;
    const amount = Number(stake);
    const duration = Number(durationTicks);
    if (!socket || socket.readyState !== WebSocket.OPEN) { setProposalError("Connect your account first."); return; }
    if (!selected?.currency) { setProposalError("Waiting for your balance."); return; }
    if (!Number.isFinite(amount) || amount < 0.35) { setProposalError("Stake must be at least 0.35."); return; }
    if (!contracts || !supportsContractDuration(contracts, "DIGITEVEN", duration) || !supportsContractDuration(contracts, "DIGITODD", duration)) {
      setProposalError(`Even and Odd trades aren't available for ${duration} ticks on this market.`);
      return;
    }
    try {
      const common = { amount, currency: selected.currency, underlyingSymbol: symbol, duration };
      const even = buildDigitProposal({ ...common, contractType: "DIGITEVEN" });
      const odd = buildDigitProposal({ ...common, contractType: "DIGITODD" });
      if (!reserveSharedRequestBudget(2)) { setProposalError("Deriv request safety limit reached. Wait for capacity to recover."); return; }
      setQuotes({}); setProposalError(""); setRequestingQuotes(true);
      socket.send(JSON.stringify({ ...even, req_id: EVEN_PROPOSAL_REQ_ID }));
      socket.send(JSON.stringify({ ...odd, req_id: ODD_PROPOSAL_REQ_ID }));
    } catch (error) { setRequestingQuotes(false); setProposalError(error instanceof Error ? error.message : "Could not request proposal quotes."); }
  }

  async function ensureTradingSession(): Promise<string> {
    if (sessionIdRef.current) return sessionIdRef.current;
    if (sessionCreationPromiseRef.current) return sessionCreationPromiseRef.current;
    const creation = (async () => {
      const supabase = createSupabaseClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      if (!user) throw new Error("Login before placing a trade.");
      sessionUserIdRef.current = user.id;
      const { data, error } = await supabase.from("bot_sessions").insert({
        user_id: user.id, operating_mode: autoConfigRef.current?.mode ?? mode, underlying_symbol: autoConfigRef.current?.symbol ?? symbol, status: "running",
        start_balance: selectedAccountRef.current?.balance ?? balanceRef.current, currency: selectedAccountRef.current?.currency ?? null,
        started_at: new Date().toISOString(),
        metadata: { execution: autoRunningRef.current ? "automatic_run" : "manual_confirmed_buy", duration: autoConfigRef.current?.duration ?? Number(durationTicks), duration_unit: "t", amount_basis: "stake" },
      }).select("id").single();
      if (error) throw error;
      sessionIdRef.current = data.id;
      return data.id;
    })();
    sessionCreationPromiseRef.current = creation;
    try { return await creation; }
    finally { if (sessionCreationPromiseRef.current === creation) sessionCreationPromiseRef.current = null; }
  }

  async function recordStrategyEvent(
    eventType: string,
    message: string,
    signalSide?: DigitContractType | null,
    eventData: Record<string, unknown> = {},
  ) {
    try {
      const supabase = createSupabaseClient();
      const userId = sessionUserIdRef.current || (await supabase.auth.getUser()).data.user?.id;
      if (!userId) return;
      const config = autoConfigRef.current;
      const { error } = await supabase.from("strategy_events").insert({
        user_id: userId,
        session_id: sessionIdRef.current || null,
        event_type: eventType,
        message,
        // strategy_events.signal_side is constrained to lowercase "even" | "odd".
        // Contract types use DIGITEVEN / DIGITODD, so normalize before insert.
        signal_side: signalSide === "DIGITEVEN" ? "even" : signalSide === "DIGITODD" ? "odd" : null,
        tick_window: 1000,
        strategy_type: "even_odd",
        event_data: {
          symbol: config?.symbol ?? symbol,
          tick: currentTickSnapshotRef.current,
          market_context: strategyMarketContextRef.current,
          ...eventData,
        },
      });
      if (error) {
        console.error("Could not persist strategy event:", error.message);
        setExecutionMessage(`Strategy audit logging failed: ${error.message}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown database error";
      console.error("Could not persist strategy event:", error);
      setExecutionMessage(`Strategy audit logging failed: ${message}`);
    }
  }

  async function recordConfirmedBuy(buy: Record<string, unknown>, recovered = false, pendingOverride?: PendingBuy, requestId?: number) {
    const pending = pendingOverride ?? pendingBuyRef.current;
    if (!pending) return;
    const contractId = String(buy.contract_id ?? "");
    if (!/^\d+$/.test(contractId)) throw new Error("Trade confirmation was incomplete.");
    // The Deriv buy is sent without waiting for Supabase. Resolve the audit row
    // only after confirmation, then attach the confirmed contract to that row.
    if (pending.rowPromise && (!pending.rowId || !pending.sessionId)) {
      const prepared = await pending.rowPromise;
      pending.rowId = prepared.rowId;
      pending.sessionId = prepared.sessionId;
      pending.rowPromise = undefined;
      if (pendingBuyRef.current === pending) contractRowRef.current = prepared.rowId;
    }
    if (!pending.rowId || !pending.sessionId) throw new Error("The trade was confirmed, but its audit record is not available yet. Do not retry the purchase; reconcile this contract.");
    const supabase = createSupabaseClient();
    const buyPrice = Number(buy.buy_price ?? pending.price);
    const payout = Number(buy.payout);
    const transactionId = buy.transaction_id == null ? null : String(buy.transaction_id);
    const confirmationTick = currentTickSnapshotRef.current;
    const confirmedDiagnostics = pending.executionDiagnostics ? {
      ...pending.executionDiagnostics,
      buyConfirmedAt: new Date().toISOString(),
      buyConfirmationTick: confirmationTick,
      buyConfirmationElapsedMs: pending.executionDiagnostics.buyRequestedAt ? Math.max(0, Date.now() - Date.parse(pending.executionDiagnostics.buyRequestedAt)) : null,
      marketContextAtBuyConfirmation: pending.executionDiagnostics.marketContextAtPurchase ? strategyMarketContextRef.current : null,
      ticksFromSettlementToBuyConfirmation: pending.executionDiagnostics.previousSettlement
        ? Math.max(0, confirmationTick.sequence - pending.executionDiagnostics.previousSettlement.sequence) : null,
      ticksFromEntrySignalToBuyConfirmation: pending.executionDiagnostics.entrySignal
        ? Math.max(0, confirmationTick.sequence - pending.executionDiagnostics.entrySignal.sequence) : null,
    } : null;
    const { error: contractError } = await supabase.from("trading_contracts").update({
      deriv_contract_id: contractId, deriv_transaction_id: transactionId,
      buy_price: Number.isFinite(buyPrice) ? buyPrice : pending.price,
      payout: Number.isFinite(payout) ? payout : null, status: "open", purchased_at: new Date().toISOString(),
      details: { proposal_id: pending.proposalId, recovered_from_statement: recovered, buy_response: buy, entry_context: pending.entryContext, execution_diagnostics: confirmedDiagnostics },
    }).eq("id", pending.rowId);
    if (contractError) throw contractError;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error("Your session expired. Login again.");
    const balanceAfter = Number(buy.balance_after);
    if (Number.isFinite(balanceAfter)) balanceRef.current = balanceAfter;
    if (transactionId) {
      const { data: existingTx, error: lookupError } = await supabase.from("trade_transactions").select("id")
        .eq("deriv_transaction_id", transactionId).eq("transaction_type", "buy").maybeSingle();
      if (lookupError) throw lookupError;
      if (!existingTx) {
        const { error: txError } = await supabase.from("trade_transactions").insert({
          user_id: user.id, session_id: pending.sessionId, contract_id: pending.rowId,
          deriv_transaction_id: transactionId, transaction_type: "buy", amount: -pending.stake,
          currency: pending.currency, balance_after: Number.isFinite(balanceAfter) ? balanceAfter : balanceRef.current,
          details: { contract_id: contractId, proposal_id: pending.proposalId, recovered_from_statement: recovered },
        });
        if (txError) throw txError;
      }
    } else {
      const { error: txError } = await supabase.from("trade_transactions").insert({
        user_id: user.id, session_id: pending.sessionId, contract_id: pending.rowId,
        transaction_type: "buy", amount: -pending.stake, currency: pending.currency,
        balance_after: Number.isFinite(balanceAfter) ? balanceAfter : balanceRef.current,
        details: { contract_id: contractId, proposal_id: pending.proposalId, recovered_from_statement: recovered },
      });
      if (txError) throw txError;
    }
    if (!pending.everyTick) {
      if (buyGuardRef.current.currentState === "uncertain") buyGuardRef.current.resolveUncertain(true);
      else if (buyGuardRef.current.currentState === "pending") buyGuardRef.current.confirm();
      if (buyGuardRef.current.currentState === "confirmed") buyGuardRef.current.resetAfterSettlement();
      pendingBuyRef.current = null;
    } else if (requestId !== undefined) {
      everyTickBuysRef.current.delete(requestId);
      everyTickReservedStakeRef.current.delete(requestId - 1);
      const timer = everyTickBuyTimersRef.current.get(requestId);
      if (timer) clearTimeout(timer);
      everyTickBuyTimersRef.current.delete(requestId);
    }
    if (pending.automated && autoConfigRef.current?.mode === "strategy") {
      // Attribute only the first confirmed contract to the entry trigger.
      // Continuous follow-on trades do not represent new pattern entries.
      autoConfigRef.current.entryContext = null;
    }
    if (!pending.everyTick && statementTimerRef.current) clearTimeout(statementTimerRef.current);
    const trackedTrade = { automated: pending.automated, stake: pending.stake, side: pending.side };
    activeTradeRef.current = trackedTrade;
    activeContractRef.current = contractId;
    contractRowRef.current = pending.rowId;
    openTradesRef.current.set(contractId, { rowId: pending.rowId, sessionId: pending.sessionId, trade: trackedTrade, subscriptionId: null, entryContext: pending.entryContext, executionDiagnostics: confirmedDiagnostics });
    setExecutionProgress({ ticks: 0, duration: autoConfigRef.current?.duration ?? Number(durationTicks), result: null });
    setExecutionBusy(false); setActiveContractId(Array.from(openTradesRef.current.keys()).join(", "));
    setExecutionMessage(pending.automated && autoConfigRef.current?.everyTickEnabled ? `Every Tick purchase confirmed (${openTradesRef.current.size} open).` : pending.automated && autoConfigRef.current?.burstEnabled ? `Burst purchase confirmed (${openTradesRef.current.size} open).` : "Trade placed. Waiting for the result.");
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ ...buildOpenContractSubscription(Number(contractId)), req_id: OPEN_CONTRACT_REQ_ID }));
    if (pending.automated && !pending.everyTick) {
      autoTradeInFlightRef.current = false;
      if (autoConfigRef.current?.burstEnabled && burstRemainingRef.current > 0 && autoRunningRef.current && !autoPausedRef.current) {
        burstRemainingRef.current -= 1;
        const nextSide = autoConfigRef.current.mode === "strategy" ? autoConfigRef.current.strategySide : autoConfigRef.current.side;
        if (nextSide) requestAutomatedProposal(nextSide, burstStakeRef.current);
      }
    }
  }

  async function reconcileUncertainBuy() {
    const pending = pendingBuyRef.current;
    const socket = socketRef.current;
    if (!pending) return;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setExecutionMessage("Trade status is unclear. Reconnect before trying again.");
      return;
    }
    if (buyGuardRef.current.currentState === "pending") buyGuardRef.current.markUncertain();
    setExecutionMessage("Checking your activity. Another trade is blocked until this one is confirmed.");
    socket.send(JSON.stringify({ statement: 1, action_type: "buy", date_from: Math.max(0, Math.floor(pending.sentAt / 1000) - 10), description: 1, limit: 50, req_id: STATEMENT_REQ_ID }));
  }

  function isStrategyPurchaseBlocked(type: DigitContractType) {
    const config = autoConfigRef.current;
    if (config?.mode !== "strategy") return false;
    if (config.multiMarketEntryActive) return false;
    if (config.directionWarningActive || config.strategySide !== type || (config.oppositeSideConsecutiveCount >= 4 && config.oppositeSideConsecutiveCount <= 6)) return true;

    // React effects may not yet have processed the latest incoming tick when
    // an asynchronous proposal/database response arrives. Project that tick
    // before allowing a buy; if multiple ticks are unprocessed, fail closed.
    const unprocessedTicks = strategyTickSequence - config.strategyLastTickSequence;
    if (unprocessedTicks > 1) return true;
    if (unprocessedTicks === 1 && strategyLatestDigit !== null) {
      const latestIsOpposite = (strategyLatestDigit % 2 === 0) !== (config.strategySide === "DIGITEVEN");
      const projectedRun = latestIsOpposite ? config.oppositeSideConsecutiveCount + 1 : 0;
      return classifyOppositeStreak(projectedRun) === "shift" || (projectedRun >= 4 && projectedRun <= 6);
    }
    return false;
  }

  async function submitPurchase(type: DigitContractType, quote: ProposalQuote, amount: number, automated: boolean, executionDiagnostics: ExecutionDiagnostics | null = null) {
    const socket = socketRef.current;
    const currentAccount = selectedAccountRef.current;
    if (automated && (!autoRunningRef.current || autoPausedRef.current)) { autoTradeInFlightRef.current = false; return; }
    if (!automated && autoRunningRef.current) {
      setExecutionMessage("Stop the bot before placing a manual trade.");
      return;
    }
    if (executionBusy || pendingBuyRef.current || (activeContractRef.current && !(automated && (autoConfigRef.current?.burstEnabled || autoConfigRef.current?.everyTickEnabled)))) {
      if (!automated) setExecutionMessage("Wait for this trade to finish before placing another.");
      return;
    }
    if (!socket || socket.readyState !== WebSocket.OPEN || socketAccountIdRef.current !== accountIdRef.current) {
      if (automated) void finishAutomaticRun("Connection lost.", "error");
      else setExecutionMessage("Connect your account before placing a trade.");
      return;
    }
    if (!quote || Date.now() - quote.receivedAt > 10_000) { setExecutionMessage("Get a new price before buying."); return; }
    const activeContracts = contractsRef.current;
    const activeSymbol = contractsSymbolRef.current;
    const duration = automated ? autoConfigRef.current?.duration : Number(durationTicks);
    if (activeContracts && activeSymbol === (automated ? autoConfigRef.current?.symbol : symbol) &&
      isContractDurationExplicitlyUnsupported(activeContracts, type, Number(duration))) {
      setExecutionMessage(`Deriv's catalogue explicitly excludes ${duration}-tick ${type === "DIGITEVEN" ? "Even" : "Odd"} contracts on this market.`);
      if (automated) autoTradeInFlightRef.current = false;
      return;
    }
    // Missing or stale duration metadata is inconclusive. The fresh Deriv
    // proposal is the authoritative check before any purchase.
    if (!Number.isFinite(amount) || amount < 0.35 || !currentAccount?.currency) {
      setExecutionMessage("Enter a stake of at least 0.35 and wait for your balance to load.");
      if (automated) void finishAutomaticRun("Invalid stake or account currency.", "error");
      return;
    }
    if (automated && (balanceRef.current === null || amount > balanceRef.current)) {
      setExecutionMessage("The next stake exceeds the selected account's live balance. Automation stopped.");
      void finishAutomaticRun("Next stake exceeds live account balance.");
      return;
    }
    if (automated) {
      const config = autoConfigRef.current;
      const committedExposure = Array.from(openTradesRef.current.values()).reduce((total, trade) => total + trade.trade.stake, 0)
        + Array.from(everyTickReservedStakeRef.current.values()).reduce((total, reserved) => total + reserved, 0)
        + (pendingBuyRef.current?.stake ?? 0);
      if (!config) { autoTradeInFlightRef.current = false; return; }
      const decision = evaluateBalancedTradeRisk({
        stake: amount, baseStake: config.baseStake, balance: balanceRef.current,
        openExposure: committedExposure, pendingExposure: 0,
        sessionProfit: sessionProfitRef.current, stopLoss: config.stopLoss,
        targetProfit: config.targetProfit, consecutiveLosses: consecutiveLossesRef.current,
        maxConsecutiveLosses: config.maxConsecutiveLosses,
      });
      if (!decision.allowed) {
        setExecutionMessage("BALANCED RISK HOLD: " + decision.reason);
        autoTradeInFlightRef.current = false;
        void recordStrategyEvent("balanced_risk_block", decision.reason, type, { stake: amount, open_exposure: committedExposure, session_profit: sessionProfitRef.current });
        if (decision.reason.includes("limit reached") || decision.reason.includes("stop-loss") || decision.reason.includes("profit target")) {
          void finishAutomaticRun("Balanced risk protection stopped the session: " + decision.reason);
        }
        return;
      }
    }
    if (!automated && currentAccount.account_type.toLowerCase().includes("real") &&
      !window.confirm(`You are about to place a REAL ${type === "DIGITEVEN" ? "EVEN" : "ODD"} trade for ${amount} ${currentAccount.currency} on ${symbol}. Continue?`)) return;
    try {
      setExecutionBusy(true); setExecutionMessage("");
      let currentSessionId = "";
      let rowId = "";
      let automatedRowPromise: Promise<{ rowId: string; sessionId: string }> | undefined;
      if (automated) {
        automatedRowPromise = autoPendingRowPromiseRef.current ?? undefined;
        if (!automatedRowPromise) throw new Error("The trade record was not prepared. Request a fresh price.");
        // The audit row is already being inserted in parallel with the quote.
        // Do not await Supabase here: submit the fresh, validated Deriv buy first.
        if (autoPendingRowPromiseRef.current === automatedRowPromise) autoPendingRowPromiseRef.current = null;
      } else {
        currentSessionId = await ensureTradingSession();
        const supabase = createSupabaseClient();
        const userId = sessionUserIdRef.current || (await supabase.auth.getUser()).data.user?.id;
        if (!userId) throw new Error("SEMA sign-in is required.");
        sessionUserIdRef.current = userId;
        const { data: row, error: rowError } = await supabase.from("trading_contracts").insert({
          user_id: userId, session_id: currentSessionId, contract_type: type, underlying_symbol: symbol,
          stake: amount, currency: currentAccount.currency, status: "pending",
          details: { proposal_id: quote.id, quote_ask_price: quote.askPrice, quote_received_at: new Date(quote.receivedAt).toISOString(), automated: false, entry_context: null },
        }).select("id").single();
        if (rowError) throw rowError;
        rowId = row.id;
      }
      const strategyPurchaseBlocked = isStrategyPurchaseBlocked(type);
      const activeConfigForPurchase = autoConfigRef.current;
      const multiMarketSignalExpired = Boolean(activeConfigForPurchase?.multiMarketEntryActive &&
        !entrySignalSnapshotRef.current || activeConfigForPurchase?.multiMarketEntryActive &&
        Date.now() - (multiMarketCandidateCacheRef.current.get(
          [activeConfigForPurchase.symbol, type, entrySignalSnapshotRef.current?.epoch, entrySignalSnapshotRef.current?.digit, entrySignalSnapshotRef.current?.sequence].join(":")
        )?.receivedAt ?? 0) > 2500);
      if (automated && (!autoRunningRef.current || autoPausedRef.current || strategyPurchaseBlocked || multiMarketSignalExpired)) {
        const reason = multiMarketSignalExpired
          ? "The cross-market entry tick passed before the proposal was ready. No stale purchase was sent."
          : strategyPurchaseBlocked
            ? "Strategy direction changed or an opposite-side streak paused this purchase."
            : "Automation stopped before submitting the buy.";
        const cancelledRow = automatedRowPromise ? await automatedRowPromise : null;
        const { error: cancelError } = await createSupabaseClient().from("trading_contracts").update({
          status: "error", details: { purchase_cancelled: reason },
        }).eq("id", cancelledRow?.rowId ?? rowId).eq("status", "pending");
        if (cancelError) throw cancelError;
        setExecutionBusy(false);
        autoTradeInFlightRef.current = false;
        if (multiMarketSignalExpired) { activeConfigForPurchase!.multiMarketEntryActive = false; setExecutionMessage(reason); }
        return;
      }
      const proposalTickDelta = executionDiagnostics
        ? currentTickSnapshotRef.current.sequence - executionDiagnostics.proposalRequestTick.sequence
        : 0;
      const everyTickOpportunityExpired = Boolean(automated && autoConfigRef.current?.everyTickEnabled &&
        executionDiagnostics && proposalTickDelta > 0);
      // A strategy entry is tied to the exact signal tick. Allow at most one
      // subsequent tick for quote transport; after that, discard the proposal
      // instead of buying several ticks late on an expired entry signal.
      const strategyEntryExpired = Boolean(automated && autoConfigRef.current?.mode === "strategy" &&
        !autoConfigRef.current.everyTickEnabled && executionDiagnostics && proposalTickDelta > 1);
      if (everyTickOpportunityExpired || strategyEntryExpired) {
        const skippedRow = automatedRowPromise ? await automatedRowPromise : null;
        const reason = everyTickOpportunityExpired
          ? "Tick advanced while the trade record was prepared; stale Every Tick proposal was not purchased."
          : "The strategy entry moved more than one tick while the quote was in transit; stale proposal was not purchased.";
        const { error: skipError } = await createSupabaseClient().from("trading_contracts").update({
          status: "error", details: { purchase_skipped: reason },
        }).eq("id", skippedRow?.rowId ?? rowId).eq("status", "pending");
        if (skipError) throw skipError;
        setExecutionBusy(false);
        autoTradeInFlightRef.current = false;
        if (strategyEntryExpired && autoConfigRef.current) {
          autoConfigRef.current.strategyEntryTriggered = false;
          autoConfigRef.current.entryContext = null;
          entrySignalSnapshotRef.current = null;
        }
        setExecutionMessage(everyTickOpportunityExpired
          ? "Tick advanced while preparing the trade record. Stale quote discarded; waiting for the next tick."
          : "The entry signal became stale while waiting for Deriv's quote. No late purchase was sent; monitoring for the next valid entry.");
        return;
      }
      // The database preparation above may have outlived the WebSocket that
      // was captured at function entry. Never send a buy through a stale socket.
      if (socketRef.current !== socket || socket.readyState !== WebSocket.OPEN ||
        socketAccountIdRef.current !== accountIdRef.current) {
        const cancelledRow = automatedRowPromise ? await automatedRowPromise : null;
        await createSupabaseClient().from("trading_contracts").update({
          status: "error", details: { purchase_cancelled: "Connection was lost before the buy request was submitted." },
        }).eq("id", cancelledRow?.rowId ?? rowId).eq("status", "pending");
        setExecutionBusy(false);
        autoTradeInFlightRef.current = false;
        setExecutionMessage("Connection lost before the buy request was sent. Reconnect before trying again.");
        if (automated && autoRunningRef.current) void finishAutomaticRun("Connection lost before purchase.", "error");
        return;
      }
      if (!reserveSharedRequestBudget(2)) {
        const skippedRow = automatedRowPromise ? await automatedRowPromise : null;
        await createSupabaseClient().from("trading_contracts").update({ status: "error", details: { purchase_skipped: "Deriv rolling request safety budget exhausted before buy." } }).eq("id", skippedRow?.rowId ?? rowId).eq("status", "pending");
        setExecutionBusy(false);
        autoTradeInFlightRef.current = false;
        setExecutionMessage("Deriv request safety limit reached (60 per rolling minute). This tick was skipped; waiting for the next tick.");
        return;
      }
      buyGuardRef.current.begin();
      const buyRequestTick = currentTickSnapshotRef.current;
      const marketContextAtPurchase = automated ? strategyMarketContextRef.current : null;
      pendingBuyRef.current = { side: type, proposalId: quote.id, price: quote.askPrice, stake: amount, currency: currentAccount.currency,
        symbol: automated ? autoConfigRef.current?.symbol ?? symbol : symbol, sentAt: Date.now(), rowId,
        sessionId: currentSessionId, rowPromise: automatedRowPromise, automated, entryContext: automated ? autoConfigRef.current?.entryContext ?? null : null,
        executionDiagnostics: executionDiagnostics ? { ...executionDiagnostics, buyRequestedAt: new Date().toISOString(), buyRequestTick,
          marketContextAtPurchase,
          marketContextAgeTicksAtBuyRequest: marketContextAtPurchase ? Math.max(0, buyRequestTick.sequence - marketContextAtPurchase.tickSequence) : null,
          buyElapsedSinceProposalMs: executionDiagnostics.proposalReceivedAt ? Math.max(0, Date.now() - Date.parse(executionDiagnostics.proposalReceivedAt)) : null } : null };
      activeTradeRef.current = { automated, stake: amount, side: type };
      socket.send(JSON.stringify({ ...buildProposalBuy(quote.id, quote.askPrice), req_id: BUY_REQ_ID }));
      // This timer is only a fallback for a buy request that has not been confirmed.
      // Capture this exact attempt so a late timer can never reconcile a later trade.
      const submittedBuy = pendingBuyRef.current;
      statementTimerRef.current = setTimeout(() => {
        if (!submittedBuy || pendingBuyRef.current !== submittedBuy) return;
        if (buyGuardRef.current.currentState !== "pending" && buyGuardRef.current.currentState !== "uncertain") return;
        void reconcileUncertainBuy();
      }, 8000);
      setExecutionMessage("Trade request sent. Waiting for confirmation.");
    } catch (error) {
      if (pendingBuyRef.current && buyGuardRef.current.currentState === "pending") {
        buyGuardRef.current.markUncertain();
        setExecutionMessage("Trade status is unclear. Reconnect before trying again.");
      } else {
        setExecutionBusy(false);
        setExecutionMessage(error instanceof Error ? error.message : "Could not place the trade.");
        if (automated) void finishAutomaticRun(error instanceof Error ? error.message : "Could not place the trade.", "error");
      }
    }
  }

  async function submitEveryTickPurchase(requestId: number, type: DigitContractType, quote: ProposalQuote, amount: number, executionDiagnostics: ExecutionDiagnostics) {
    const socket = socketRef.current;
    const account = selectedAccountRef.current;
    const prepared = everyTickRowsRef.current.get(requestId);
    if (!prepared) throw new Error("The Every Tick trade record was not prepared.");
    let preparedRow: { rowId: string; sessionId: string };
    try { preparedRow = await prepared; }
    catch (error) { everyTickRowsRef.current.delete(requestId); everyTickReservedStakeRef.current.delete(requestId); throw error; }
    const { rowId, sessionId: currentSessionId } = preparedRow;
    everyTickRowsRef.current.delete(requestId);
    const strategyPurchaseBlocked = isStrategyPurchaseBlocked(type);
    if (!autoRunningRef.current || autoPausedRef.current || strategyPurchaseBlocked) {
      everyTickReservedStakeRef.current.delete(requestId);
      const reason = strategyPurchaseBlocked
        ? "Strategy direction changed or an opposite-side streak paused this purchase."
        : "Automation was paused or stopped before this buy was sent.";
      await createSupabaseClient().from("trading_contracts").update({ status: "error", details: { purchase_cancelled: reason } }).eq("id", rowId).eq("status", "pending");
      return;
    }
    if (!socket || socketRef.current !== socket || socket.readyState !== WebSocket.OPEN || socketAccountIdRef.current !== accountIdRef.current || !account?.currency) {
      everyTickReservedStakeRef.current.delete(requestId);
      await createSupabaseClient().from("trading_contracts").update({ status: "error", details: { purchase_cancelled: "Deriv connection or selected account changed before buy." } }).eq("id", rowId).eq("status", "pending");
      throw new Error("Connection lost before an Every Tick buy could be sent.");
    }
    const buyRequestTick = currentTickSnapshotRef.current;
    if (buyRequestTick.sequence !== executionDiagnostics.proposalRequestTick.sequence) {
      everyTickReservedStakeRef.current.delete(requestId);
      await createSupabaseClient().from("trading_contracts").update({
        status: "error",
        details: { purchase_skipped: "Every Tick quote arrived after its originating market tick; stale opportunity discarded.", proposal_tick_sequence: executionDiagnostics.proposalRequestTick.sequence, current_tick_sequence: buyRequestTick.sequence },
      }).eq("id", rowId).eq("status", "pending");
      setExecutionMessage("Tick advanced before the quote was ready. Stale opportunity discarded; waiting for the next tick.");
      return;
    }
    if (buyRequestTick.sequence <= lastEveryTickBuySequenceRef.current) {
      everyTickReservedStakeRef.current.delete(requestId);
      await createSupabaseClient().from("trading_contracts").update({
        status: "error",
        details: { purchase_skipped: "A purchase was already submitted for this market tick.", duplicate_tick_sequence: buyRequestTick.sequence },
      }).eq("id", rowId).eq("status", "pending");
      setExecutionMessage("Duplicate tick opportunity blocked. Only one purchase is allowed per unique tick.");
      return;
    }
    if (!reserveSharedRequestBudget(2)) {
      everyTickReservedStakeRef.current.delete(requestId);
      await createSupabaseClient().from("trading_contracts").update({ status: "error", details: { purchase_skipped: "Deriv rolling request safety budget exhausted before buy." } }).eq("id", rowId).eq("status", "pending");
      setExecutionMessage("Deriv request safety limit reached. This tick was skipped; no stale buy was queued.");
      return;
    }
    const marketContextAtPurchase = strategyMarketContextRef.current;
    const pending: PendingBuy = {
      side: type, proposalId: quote.id, price: quote.askPrice, stake: amount, currency: account.currency,
      symbol: autoConfigRef.current?.symbol ?? symbol, sentAt: Date.now(), rowId, sessionId: currentSessionId,
      automated: true, everyTick: true, entryContext: autoConfigRef.current?.entryContext ?? null,
      executionDiagnostics: {
        ...executionDiagnostics, buyRequestedAt: new Date().toISOString(), buyRequestTick, marketContextAtPurchase,
        marketContextAgeTicksAtBuyRequest: Math.max(0, buyRequestTick.sequence - marketContextAtPurchase.tickSequence),
        buyElapsedSinceProposalMs: executionDiagnostics.proposalReceivedAt ? Math.max(0, Date.now() - Date.parse(executionDiagnostics.proposalReceivedAt)) : null,
      },
    };
    const buyRequestId = requestId + 1;
    everyTickBuysRef.current.set(buyRequestId, pending);
    // Set synchronously immediately before send so concurrent quote callbacks
    // cannot submit a second contract against this same incoming tick.
    lastEveryTickBuySequenceRef.current = buyRequestTick.sequence;
    try { socket.send(JSON.stringify({ ...buildProposalBuy(quote.id, quote.askPrice), req_id: buyRequestId })); }
    catch (error) {
      everyTickBuysRef.current.delete(buyRequestId);
      everyTickReservedStakeRef.current.delete(requestId);
      await createSupabaseClient().from("trading_contracts").update({ status: "error", details: { buy_send_error: error instanceof Error ? error.message : "WebSocket send failed." } }).eq("id", rowId).eq("status", "pending");
      throw error;
    }
    const timer = setTimeout(() => {
      if (!everyTickBuysRef.current.has(buyRequestId)) return;
      setExecutionMessage("An Every Tick buy confirmation is delayed. Automation is stopping to avoid duplicate purchases; check Deriv activity before retrying.");
      void finishAutomaticRun("An Every Tick buy confirmation is uncertain. No automatic retry was made.", "error");
    }, 8000);
    everyTickBuyTimersRef.current.set(buyRequestId, timer);
    setExecutionMessage(`Every Tick buy sent · ${autoConfigRef.current?.everyTickCycleTicks ?? 0}/${autoConfigRef.current?.everyTickRunBuyLimit ?? 3} · previous contracts settle independently.`);
  }

  function requestAutomatedProposal(side: DigitContractType, amount: number) {
    const socket = socketRef.current;
    const config = autoConfigRef.current;
    const currentAccount = selectedAccountRef.current;
    if (!autoRunningRef.current || autoPausedRef.current || !config) return;
    const concurrentEveryTick = config.everyTickEnabled;
    // Every Tick gives each market tick its own proposal and buy request. Pending
    // confirmations and open contracts do not serialize later opportunities.
    if (!concurrentEveryTick && (autoTradeInFlightRef.current || pendingBuyRef.current ||
      (activeContractRef.current && !config.burstEnabled))) return;
    if (!socket || socket.readyState !== WebSocket.OPEN || socketAccountIdRef.current !== accountIdRef.current) {
      void finishAutomaticRun("Connection lost.", "error");
      return;
    }
    const plannedExposure = amount * (config.burstEnabled ? Math.max(1, burstRemainingRef.current) : 1);
    if (balanceRef.current === null || plannedExposure > balanceRef.current) {
      setExecutionMessage("The next stake exceeds the selected account's live balance. Automation stopped.");
      void finishAutomaticRun("Next stake exceeds live account balance.");
      return;
    }
    const activeContracts = contractsRef.current;
    if (!currentAccount?.currency) {
      void finishAutomaticRun("The selected account currency is unavailable.", "error");
      return;
    }
    if (activeContracts && contractsSymbolRef.current === config.symbol &&
      isContractDurationExplicitlyUnsupported(activeContracts, side, config.duration)) {
      setExecutionMessage(`Skipping ${config.symbol}: Deriv's catalogue explicitly excludes this ${side === "DIGITEVEN" ? "Even" : "Odd"} duration.`);
      autoTradeInFlightRef.current = false;
      return;
    }
    // If the catalogue cannot verify the range, continue to a fresh proposal.
    const committedExposure = Array.from(openTradesRef.current.values()).reduce((total, trade) => total + trade.trade.stake, 0)
      + Array.from(everyTickReservedStakeRef.current.values()).reduce((total, reserved) => total + reserved, 0)
      + (pendingBuyRef.current?.stake ?? 0);
    const riskDecision = evaluateBalancedTradeRisk({
      stake: amount, baseStake: config.baseStake, balance: balanceRef.current,
      openExposure: committedExposure, pendingExposure: Math.max(0, plannedExposure - amount),
      sessionProfit: sessionProfitRef.current, stopLoss: config.stopLoss,
      targetProfit: config.targetProfit, consecutiveLosses: consecutiveLossesRef.current,
      maxConsecutiveLosses: config.maxConsecutiveLosses,
    });
    if (!riskDecision.allowed) {
      setExecutionMessage("BALANCED RISK HOLD: " + riskDecision.reason);
      void recordStrategyEvent("balanced_risk_block", riskDecision.reason, side, {
        stake: amount, base_stake: config.baseStake, open_exposure: committedExposure,
        planned_exposure: plannedExposure, session_profit: sessionProfitRef.current,
        stop_loss: config.stopLoss, target_profit: config.targetProfit,
      });
      if (riskDecision.reason.includes("limit reached") || riskDecision.reason.includes("stop-loss") || riskDecision.reason.includes("profit target")) {
        void finishAutomaticRun("Balanced risk protection stopped the session: " + riskDecision.reason);
      }
      autoTradeInFlightRef.current = false;
      return;
    }
    if (config.recoveryEnabled && !canPlaceRecoveryExposure(
      recoveryLedgerRef.current,
      committedExposure + plannedExposure,
      recoveryRunConfigRef.current?.referenceBalance ?? balanceRef.current ?? 0,
      config.recoveryLossLimitPercent,
    )) {
      setExecutionMessage("Recovery safety stop: this purchase could push the outstanding loss beyond the account limit. The current market session is ending; recovery debt remains saved.");
      void finishAutomaticRun("Recovery safety limit would be exceeded by the next possible loss. No new purchase was sent.", "stopped");
      return;
    }
    if (balanceRef.current === null || committedExposure + amount > balanceRef.current) {
      setExecutionMessage("Every Tick stopped for account safety: the next stake plus unsettled and pending purchases would exceed the live balance.");
      void finishAutomaticRun("Insufficient uncommitted balance for the next Every Tick purchase.");
      return;
    }
    if (!reserveSharedRequestBudget(1)) {
      setExecutionMessage("Deriv request safety limit reached (60 per rolling minute). This tick opportunity is skipped; waiting for capacity.");
      return;
    }
    if (concurrentEveryTick) {
      const opportunitySequence = currentTickSnapshotRef.current.sequence;
      if (opportunitySequence <= lastEveryTickProposalSequenceRef.current) return;
      lastEveryTickProposalSequenceRef.current = opportunitySequence;
    }
    try {
      const request = buildDigitProposal({
        amount, currency: currentAccount.currency, contractType: side, underlyingSymbol: config.symbol, duration: config.duration,
      });
      const proposalRequestTick = currentTickSnapshotRef.current;
      const previousSettlement = lastSettlementSnapshotRef.current;
      const executionDiagnostics: ExecutionDiagnostics = {
        entrySignal: entrySignalSnapshotRef.current,
        proposalRequestedAt: new Date().toISOString(),
        proposalRequestTick,
        previousSettlement,
        ticksFromSettlementToProposal: previousSettlement ? Math.max(0, proposalRequestTick.sequence - previousSettlement.sequence) : null,
        ticksFromEntrySignalToProposal: entrySignalSnapshotRef.current ? Math.max(0, proposalRequestTick.sequence - entrySignalSnapshotRef.current.sequence) : null,
        everyTickOpportunity: config.everyTickEnabled ? config.everyTickCycleTicks : null,
      };
      // Prepare the durable pending-trade row while Deriv calculates the proposal.
      // This overlaps database latency with quote latency instead of waiting for
      // Supabase after the quote has already arrived.
      const rowPromise = (async () => {
        const currentSessionId = await ensureTradingSession();
        const supabase = createSupabaseClient();
        const userId = sessionUserIdRef.current || (await supabase.auth.getUser()).data.user?.id;
        if (!userId) throw new Error("SEMA sign-in is required.");
        sessionUserIdRef.current = userId;
        const { data: row, error } = await supabase.from("trading_contracts").insert({
          user_id: userId, session_id: currentSessionId, contract_type: side, underlying_symbol: config.symbol,
          stake: amount, currency: currentAccount.currency, status: "pending",
          details: { automated: true, preparation: "created alongside Deriv proposal request", entry_context: config.entryContext, execution_diagnostics: executionDiagnostics },
        }).select("id").single();
        if (error) throw error;
        return { rowId: row.id, sessionId: currentSessionId };
      })();
      if (concurrentEveryTick) {
        const requestId = nextEveryTickRequestIdRef.current;
        nextEveryTickRequestIdRef.current += 2;
        everyTickRowsRef.current.set(requestId, rowPromise);
        everyTickProposalsRef.current.set(requestId, { side, stake: amount, executionDiagnostics });
        everyTickReservedStakeRef.current.set(requestId, amount);
        socket.send(JSON.stringify({ ...request, req_id: requestId }));
      } else {
        autoPendingRowPromiseRef.current = rowPromise;
        autoProposalRef.current = { side, stake: amount, executionDiagnostics };
        autoTradeInFlightRef.current = true;
        socket.send(JSON.stringify({ ...request, req_id: AUTO_PROPOSAL_REQ_ID }));
      }
      setExecutionMessage(`Getting a price for ${side === "DIGITEVEN" ? "Even" : "Odd"} · ${amount.toFixed(2)} ${currentAccount.currency}.`);
    } catch (error) {
      if (!concurrentEveryTick) {
        autoPendingRowPromiseRef.current = null;
        autoTradeInFlightRef.current = false;
        void finishAutomaticRun(error instanceof Error ? error.message : "Could not get a trade price.", "error");
      } else setExecutionMessage(error instanceof Error ? error.message : "Could not prepare this Every Tick opportunity.");
    }
  }

  async function persistRecoverySettlement(profit: number): Promise<{ recovered: boolean; safetyLimitReached: boolean; ledger: RecoveryLedger } | null> {
    const settings = recoveryRunConfigRef.current;
    if (!settings?.enabled) return null;
    const operation = recoveryPersistRef.current.then(async () => {
      const current = recoveryLedgerRef.current;
      if (current.status === "clear" && current.outstandingLoss === 0 && profit >= 0) return null;
      const result = applyRecoverySettlement(current, profit, settings.referenceBalance, settings.lossLimitPercent);
      recoveryLedgerRef.current = result.ledger;
      const supabase = createSupabaseClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      const account = selectedAccountRef.current;
      if (userError || !user || !account) throw new Error("Could not identify the Deriv account for recovery persistence.");
      const { error } = await supabase.from("recovery_accounts").upsert({
        user_id: user.id, deriv_account_id: account.account_id, currency: account.currency,
        outstanding_loss: result.ledger.outstandingLoss, recovery_profit: result.ledger.recoveryProfit,
        recovery_target: settings.recoveryTarget, reference_balance: result.ledger.referenceBalance,
        loss_limit_amount: result.ledger.lossLimitAmount, status: result.ledger.status,
        last_market_symbol: settings.symbol, last_stop_reason: result.safetyLimitReached ? "Account recovery loss safety limit reached" : null, updated_at: new Date().toISOString(),
      }, { onConflict: "user_id,deriv_account_id,currency" });
      if (error) throw error;
      onRecoveryStateChange({ status: result.ledger.status, outstandingLoss: result.ledger.outstandingLoss, symbol: result.ledger.status === "clear" ? null : settings.symbol });
      return result;
    });
    recoveryPersistRef.current = operation.then(() => undefined, () => undefined);
    return await operation;
  }

  async function finishAutomaticRun(reason: string, status: "stopped" | "completed" | "error" = "stopped") {
    if (!autoRunningRef.current) return;
    autoStopInProgressRef.current = true;
    autoPausedRef.current = false;
    setAutoPaused(false);
    setAutomaticRunning(false);
    autoConfigRef.current = null;
    burstRemainingRef.current = 0;
    autoProposalRef.current = null;
    autoTradeInFlightRef.current = false;
    multiMarketCatalogueRequestsRef.current.clear();
    setExecutionBusy(false);
    const sessionId = sessionIdRef.current;
    if (sessionId) {
      try {
        const { error } = await createSupabaseClient().from("bot_sessions").update({
          status, ended_at: new Date().toISOString(), end_balance: balanceRef.current, stop_reason: reason,
        }).eq("id", sessionId);
        if (error) throw error;
      } catch (error) {
        setExecutionMessage(`${reason} Could not save the run status: ${error instanceof Error ? error.message : "unknown error"}`);
        autoStopInProgressRef.current = false;
        return;
      }
    }
    if (!pendingBuyRef.current && !activeContractRef.current) {
      sessionIdRef.current = "";
    }
    setExecutionMessage(reason);
    autoStopInProgressRef.current = false;
  }

  function pauseAutomaticRun() {
    if (!autoRunningRef.current || autoPausedRef.current) return;
    burstRemainingRef.current = 0;
    autoPausedRef.current = true;
    setAutoPaused(true);
    autoProposalRef.current = null;
    // In Every Tick mode keep the in-flight lock until its outstanding async
    // proposal/preparation resolves; this prevents a late response colliding
    // with a new request after Resume.
    if (!autoConfigRef.current?.everyTickEnabled) autoTradeInFlightRef.current = false;
    setExecutionMessage("Automation paused. Any purchased contract will still be monitored to settlement.");
  }

  function resumeAutomaticRun() {
    if (!autoRunningRef.current || !autoPausedRef.current) return;
    autoPausedRef.current = false;
    setAutoPaused(false);
    setExecutionMessage("Automation resumed.");
    const config = autoConfigRef.current;
    if (config?.everyTickEnabled) {
      config.strategyLastTickSequence = currentTickSnapshotRef.current.sequence;
      setExecutionMessage("Every Tick resumed. Waiting for the next tick opportunity in the current cycle.");
      return;
    }
    if (config && !pendingBuyRef.current && !autoTradeInFlightRef.current && openTradesRef.current.size === 0) {
      const nextSide = config.mode === "strategy" ? (config.strategyEntryTriggered ? config.strategySide : null) : config.side;
      if (nextSide) {
        if (config.burstEnabled) { burstRemainingRef.current = 3; burstStakeRef.current = config.currentStake; }
        requestAutomatedProposal(nextSide, config.burstEnabled ? burstStakeRef.current : config.currentStake);
      }
    }
  }

  async function executeBuy(type: DigitContractType) {
    const quote = quotes[type];
    const amount = Number(stake);
    if (!quote) { setExecutionMessage("Get a new price before buying."); return; }
    await submitPurchase(type, quote, amount, false);
  }

  async function startAutomaticRun() {
    if (autoStopInProgressRef.current) {
      setExecutionMessage("Wait for the bot to stop before starting it again.");
      return;
    }
    if (autoRunningRef.current || executionBusy || pendingBuyRef.current || activeContractRef.current || everyTickProposalsRef.current.size > 0 || everyTickRowsRef.current.size > 0 || everyTickBuysRef.current.size > 0 || everyTickReservedStakeRef.current.size > 0) {
      setExecutionMessage("Finish the current trade before starting the bot.");
      return;
    }
    const amount = Number(stake);
    const secondAmount = Number(stake2);
    const lossLimit = Number(maxConsecutiveLosses);
    const duration = Number(durationTicks);
    const parsedTarget = targetProfit === "" ? null : Number(targetProfit);
    const parsedStop = stopLoss === "" ? null : Number(stopLoss);
    const currentAccount = selectedAccountRef.current;
    if (!currentAccount || !accountId || wsStatus !== "connected" || socketAccountIdRef.current !== accountId) {
      setExecutionMessage("Login and connect an account before starting the bot.");
      return;
    }
    if (!Number.isFinite(amount) || amount < 0.35 || !Number.isFinite(secondAmount) || secondAmount < 0.35 || !Number.isSafeInteger(lossLimit) || lossLimit < 1 || lossLimit > 20 || !Number.isSafeInteger(duration) || duration < 1 || duration > 100) {
      setExecutionMessage("Set a valid stake (minimum 0.35) and duration (1–100 ticks).");
      return;
    }
    if ((parsedTarget !== null && (!Number.isFinite(parsedTarget) || parsedTarget <= 0)) ||
      (parsedStop !== null && (!Number.isFinite(parsedStop) || parsedStop <= 0))) {
      setExecutionMessage("Enter positive amounts for your target profit and stop loss.");
      return;
    }
    if (secondAmount > amount * 2 + 1e-9) {
      setExecutionMessage("Balanced risk limit: Stake 2 cannot exceed twice Stake 1.");
      return;
    }
    if (recoveryEnabled && (!Number.isFinite(recoveryLossLimitPercent) || recoveryLossLimitPercent < 1 || recoveryLossLimitPercent > 50 || !Number.isFinite(recoveryTarget) || recoveryTarget < 0)) {
      setExecutionMessage("Recovery requires a 1–50% account safety limit and a non-negative recovery target.");
      return;
    }
    if (contracts && contractsSymbol === symbol &&
      (isContractDurationExplicitlyUnsupported(contracts, "DIGITEVEN", duration) ||
       isContractDurationExplicitlyUnsupported(contracts, "DIGITODD", duration))) {
      setExecutionMessage("Deriv's catalogue explicitly excludes one or both Even/Odd contracts at this duration.");
      return;
    }
    // An absent/stale catalogue or missing range is not a stop condition.
    // RUN may start; the proposal response validates each actual entry.
    if (everyTickEnabled && mode !== "strategy") {
      setExecutionMessage("EVERY TICK is available only in Strategy mode because each cycle must begin with a fresh valid entry.");
      return;
    }
    const requiredStartBalance = everyTickEnabled ? Math.max(amount, secondAmount) : amount * (burstEnabled ? 3 : 1);
    if (balanceRef.current === null || requiredStartBalance > balanceRef.current) {
      setExecutionMessage(everyTickEnabled ? "Your balance must cover at least the larger configured stake to begin." : burstEnabled ? "Your balance must cover all 3 contracts in the burst." : "Your stake is higher than your current balance.");
      return;
    }
    let loadedRecoveryLedger = createRecoveryLedger(recoveryTarget);
    if (recoveryEnabled) {
      try {
        const supabase = createSupabaseClient();
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError || !user) throw new Error("Login again before starting account recovery.");
        const { data, error } = await supabase.from("recovery_accounts").select("outstanding_loss,recovery_profit,recovery_target,reference_balance,loss_limit_amount,status").eq("user_id", user.id).eq("deriv_account_id", currentAccount.account_id).eq("currency", currentAccount.currency).maybeSingle();
        if (error) throw error;
        if (data) {
          loadedRecoveryLedger = { outstandingLoss: Number(data.outstanding_loss ?? 0), recoveryProfit: Number(data.recovery_profit ?? 0), recoveryTarget, referenceBalance: data.reference_balance == null ? null : Number(data.reference_balance), lossLimitAmount: data.loss_limit_amount == null ? null : Number(data.loss_limit_amount), status: data.status as RecoveryLedger["status"] };
          if (loadedRecoveryLedger.status === "paused") {
            const nextLimit = loadedRecoveryLedger.referenceBalance ? loadedRecoveryLedger.referenceBalance * recoveryLossLimitPercent / 100 : 0;
            if (nextLimit <= loadedRecoveryLedger.outstandingLoss) {
              setExecutionMessage("Recovery is safety-paused: outstanding loss has reached its account limit. Increase the Recovery loss safety limit deliberately before restarting, or leave recovery disabled.");
              return;
            }
            loadedRecoveryLedger.status = "pending";
            loadedRecoveryLedger.lossLimitAmount = nextLimit;
          }
        }
      } catch (error) {
        setExecutionMessage(error instanceof Error ? error.message : "Could not verify the recovery ledger. Trading was not started.");
        return;
      }
    }
    const realAccount = currentAccount.account_type.toLowerCase().includes("real");
    const recoverySummary = recoveryEnabled ? `\nRecovery Strategy: ON · outstanding debt ${loadedRecoveryLedger.outstandingLoss.toFixed(2)} ${currentAccount.currency} · account safety limit ${recoveryLossLimitPercent}% · recovery target ${recoveryTarget.toFixed(2)}` : "\nRecovery Strategy: OFF";
    const confirmation = `Start automatic ${mode === "run" ? "RUN" : "Strategy"} trading on ${realAccount ? "REAL" : "demo"} account ${currentAccount.account_id}?\n\n${realAccount ? "REAL MONEY WILL BE TRADED. " : ""}Stake 1: ${amount} ${currentAccount.currency}\nStake 2 after one loss: ${secondAmount} ${currentAccount.currency}\nStop after: ${lossLimit} consecutive loss(es)\nDuration: ${duration} tick(s)\nMarket: ${symbol}\nBurst buying: ${burstEnabled ? "ON · 3 contracts per signal" : "OFF"}\nEvery Tick: ${everyTickEnabled ? `ON · ${Math.max(1, Math.min(10, adaptiveRunBuyLimit))} purchases selected for the pending run (1–10)` : "OFF"}${recoverySummary}\nStarting stake reserve: ${requiredStartBalance.toFixed(2)} ${currentAccount.currency}\n\nNo confirmation will be requested for each trade.`;
    if (!window.confirm(confirmation)) return;

    onStrategyDirectionChange(null);
    for (const candidate of liveMarketCandidatesRef.current) {
      processedMultiMarketCandidatesRef.current.add(multiMarketCandidateKey(candidate));
    }
    sessionIdRef.current = "";
    sessionUserIdRef.current = "";
    sessionCreationPromiseRef.current = null;
    lastPersistedBalanceRef.current = null;
    entrySignalSnapshotRef.current = null;
    lastSettlementSnapshotRef.current = null;
    lastEveryTickProposalSequenceRef.current = -1;
    lastEveryTickBuySequenceRef.current = -1;
    autoConfigRef.current = {
      baseStake: amount, secondStake: secondAmount, currentStake: amount, maxConsecutiveLosses: lossLimit, duration, mode, side: tradeSide,
      // Strategy RUN may begin before the initial 1,000-tick analysis is ready.
      // Lock the first valid direction later, before allowing any purchase.
      strategySide: null,
      strategyEntryTriggered: false,
      strategyLastTickSequence: strategyTickSequence,
      directionWarningActive: false,
      directionConfirmTicks: 0,
      oppositeSideConsecutiveCount: 0,
      entryContext: null,
      targetProfit: parsedTarget, stopLoss: parsedStop, symbol, burstEnabled, everyTickEnabled, everyTickCycleTicks: 0,
      everyTickRunBuyLimit: Math.max(1, Math.min(10, Math.floor(adaptiveRunBuyLimit || 3))), everyTickRunsCompleted: 0, everyTickCycleHadLoss: false, everyTickPreviousRunHadLoss: false,
      recoveryEnabled, recoveryLossLimitPercent, recoveryTarget,
    };
    burstRemainingRef.current = burstEnabled ? 3 : 0;
    burstStakeRef.current = amount;
    setEveryTickProgress(0);
    openTradesRef.current.clear();
    autoProposalRef.current = null;
    autoTradeInFlightRef.current = false;
    consecutiveLossesRef.current = 0;
    sessionProfitRef.current = 0;
    recoveryLedgerRef.current = loadedRecoveryLedger;
    recoveryRunConfigRef.current = recoveryEnabled ? { enabled: true, lossLimitPercent: recoveryLossLimitPercent, recoveryTarget, referenceBalance: loadedRecoveryLedger.referenceBalance ?? balanceRef.current ?? currentAccount.balance ?? 0, symbol } : null;
    onRecoveryStateChange({ status: recoveryEnabled ? loadedRecoveryLedger.status : "clear", outstandingLoss: recoveryEnabled ? loadedRecoveryLedger.outstandingLoss : 0, symbol: recoveryEnabled && loadedRecoveryLedger.status !== "clear" ? symbol : null });
    autoPausedRef.current = false;
    setAutoPaused(false);
    setHasStartedRun(true);
    setExecutionProgress({ ticks: null, duration, result: null });
    setAutomaticRunning(true);
    try {
      const sessionReady = ensureTradingSession();
      if (mode === "run") requestAutomatedProposal(tradeSide, amount);
      await sessionReady;
      if (!autoRunningRef.current) {
        const stoppedSessionId = sessionIdRef.current;
        if (stoppedSessionId) {
          const { error } = await createSupabaseClient().from("bot_sessions").update({
            status: "stopped", ended_at: new Date().toISOString(), end_balance: balanceRef.current,
            stop_reason: "Automation stopped while starting.",
          }).eq("id", stoppedSessionId);
          if (error) throw error;
          sessionIdRef.current = "";
        }
        return;
      }
      if (mode === "run") setExecutionMessage("Bot started. Preparing the first trade.");
      else setExecutionMessage("Checking the initial 1,000/200/100-tick direction before locking; no entry is authorized yet.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Could not start the bot.";
      if (autoRunningRef.current) await finishAutomaticRun(reason, "error");
      else setExecutionMessage(`Could not save the stopped run: ${reason}`);
    }
  }

  startAutomaticRunRef.current = startAutomaticRun;
  stopAutomaticRunRef.current = () => finishAutomaticRun("Automation stopped by user.");
  requestAutomaticProposalRef.current = requestAutomatedProposal;
  const processedRunCommandRef = useRef(0);
  useEffect(() => {
    if (!runCommand || runCommand.id === processedRunCommandRef.current) return;
    processedRunCommandRef.current = runCommand.id;
    if (runCommand.action === "start") void startAutomaticRunRef.current();
    else if (runCommand.action === "pause") pauseAutomaticRun();
    else if (runCommand.action === "resume") resumeAutomaticRun();
    else void stopAutomaticRunRef.current();
  }, [runCommand]);

  useEffect(() => {
    const config = autoConfigRef.current;
    if (!autoRunningRef.current || autoPausedRef.current || config?.mode !== "strategy" || config.multiMarketEntryActive) return;
    // Do not lock a new market's direction or authorize an entry until its
    // contract catalogue has been verified on the account socket.
    if (config.symbol !== symbol || contractsSymbolRef.current !== config.symbol || !contractsRef.current || !contracts) return;

    // Lock the initial direction once. Entry checks begin only on later ticks.
    if (!config.strategySide) {
      if (!strategyDirection) return;
      const proposedSide = strategyDirection === "DIGITEVEN" ? "EVEN" : "ODD";
      if (!isSlidingWindowDirectionEligible(strategyMarketContextRef.current.slidingWindow, proposedSide)) {
        setExecutionMessage("Initial direction is not yet confirmed by the full 1,000/200/100-tick windows. Monitoring continues; no trade is authorized.");
        return;
      }
      config.strategySide = strategyDirection;
      onStrategyDirectionChange(strategyDirection === "DIGITEVEN" ? "EVEN" : "ODD");
      config.strategyLastTickSequence = strategyTickSequence;
      void recordStrategyEvent(
        "direction_locked",
        `Initial 1,000-tick analysis locked ${strategyDirection === "DIGITEVEN" ? "EVEN" : "ODD"}.`,
        strategyDirection,
        { source: "initial_1000_tick_analysis", direction: strategyDirection, direction_context: strategyMarketContextRef.current },
      );
      setExecutionMessage(`Strategy direction locked: ${strategyDirection === "DIGITEVEN" ? "EVEN" : "ODD"}. Waiting for the entry pattern.`);
      return;
    }

    if (strategyTickSequence <= config.strategyLastTickSequence) return;
    config.strategyLastTickSequence = strategyTickSequence;

    // Count consecutive ticks on the OPPOSITE side to detect a change in control.
    // 0-3: normal; 4-6: pause the current side; 7+: shift preferred direction.
    const marketContext = strategyMarketContextRef.current;
    const oldSide = config.strategySide;
    const oldLabel = oldSide === "DIGITEVEN" ? "EVEN" : "ODD";
    const oppositeSide: DigitContractType = oldSide === "DIGITEVEN" ? "DIGITODD" : "DIGITEVEN";
    const oppositeLabel = oppositeSide === "DIGITEVEN" ? "EVEN" : "ODD";
    const latestIsOpposite = strategyLatestDigit !== null &&
      (strategyLatestDigit % 2 === 0) === (oppositeSide === "DIGITEVEN");
    config.oppositeSideConsecutiveCount = latestIsOpposite ? config.oppositeSideConsecutiveCount + 1 : 0;
    const oppositeRun = config.oppositeSideConsecutiveCount;

    const reversalConfirmed = oppositeRun >= 7 &&
      isSlidingWindowReversalConfirmed(marketContext.slidingWindow, oldLabel);
    if (reversalConfirmed) {
      config.strategySide = oppositeSide;
      onStrategyDirectionChange(oppositeSide === "DIGITEVEN" ? "EVEN" : "ODD");
      config.side = oppositeSide;
      config.oppositeSideConsecutiveCount = 0;
      config.directionWarningActive = false;
      config.directionConfirmTicks = 0;
      config.strategyEntryTriggered = false;
      config.entryContext = null;
      config.everyTickCycleTicks = 0;
      setEveryTickProgress(0);
      void recordStrategyEvent(
        "direction_shift_confirmed",
        `A ${oppositeRun}-tick opposite streak was confirmed by persistent 1,000/200/100/50-tick reversal evidence. Direction changed from ${oldLabel} to ${oppositeLabel}; waiting for a fresh entry.`,
        oppositeSide,
        { previous_side: oldSide, new_side: oppositeSide, opposite_consecutive_digits: oppositeRun, momentum_200: marketContext.momentum200, momentum_100: marketContext.momentum100, momentum_50: marketContext.momentum50, parity_trend: marketContext.parityTrend, even_percent_200: marketContext.evenPercent200, odd_percent_200: marketContext.oddPercent200, even_percent_100: marketContext.evenPercent100, odd_percent_100: marketContext.oddPercent100, even_percent_50: marketContext.evenPercent50, odd_percent_50: marketContext.oddPercent50, candle_confirmation: "not_available_from_tick_feed", existing_contracts_unchanged: true },
      );
      setExecutionMessage(`DIRECTION SHIFT CONFIRMED: ${oppositeRun}+ opposite ticks and momentum reversal. Preferred side is now ${oppositeLabel}; waiting for a fresh entry pattern.`);
      return;
    }
    // Four to six opposite ticks pause new purchases until the streak breaks.
    // A 7+ run pauses buys unless the multi-window reversal is confirmed.
    const warningNow = oppositeRun >= 7;
    if (oppositeRun >= 4 && oppositeRun <= 6) {
      setExecutionMessage(`CAUTION / ENTRY PAUSED: ${oppositeRun} consecutive ${oppositeLabel}. New purchases are paused until the opposite streak breaks.`);
      return;
    }
    if (warningNow) {
      if (!config.directionWarningActive) {
        config.directionWarningActive = true;
        void recordStrategyEvent(
          "direction_warning_started",
          `${oppositeRun} consecutive ${oppositeLabel} digits. Pausing new ${oldLabel} purchases while monitoring for a shift.`,
          oppositeSide,
          { locked_side: oldSide, opposite_side: oppositeSide, opposite_consecutive_digits: oppositeRun, momentum_10: marketContext.momentum10, momentum_50: marketContext.momentum50 },
        );
      }
      setExecutionMessage(oppositeRun >= 7
        ? `EXTREME IMBALANCE: ${oppositeRun} consecutive ${oppositeLabel}. New ${oldLabel} purchases remain paused while 200/100/50 momentum and parity trend are checked; streak length alone cannot switch direction.`
        : `DIRECTION WARNING: ${oppositeRun} consecutive ${oppositeLabel}. New ${oldLabel} purchases paused; monitoring until the streak breaks or reversal evidence confirms.`);
      return;
    }

    if (config.directionWarningActive) {
      if (!isSlidingWindowRecoveryConfirmed(marketContext.slidingWindow, oldLabel)) {
        setExecutionMessage(`The ${oppositeLabel} streak has broken, but ${oldLabel} momentum has not recovered across the broad windows. New purchases remain paused.`);
        return;
      }
      config.directionWarningActive = false;
      config.directionConfirmTicks = 0;
      void recordStrategyEvent(
        "direction_warning_cleared",
        `The ${oppositeLabel} streak broke and persistent 1,000/200/100/50-tick evidence reconfirmed ${oldLabel}. Resuming the preferred side.`,
        oldSide,
        { locked_side: oldSide, opposite_side: oppositeSide, opposite_consecutive_digits: oppositeRun, sliding_window: marketContext.slidingWindow },
      );
      setExecutionMessage(`Shift warning cleared. Persistent broad momentum has reconfirmed ${oldLabel}; continuing strategy.`);
    }

    if (config.everyTickEnabled && config.strategyEntryTriggered) {
      // Each incoming tick consumes one opportunity. Busy requests are not queued.
      if (config.everyTickCycleTicks >= config.everyTickRunBuyLimit) {
        if (openTradesRef.current.size === 0 && !pendingBuyRef.current && !autoTradeInFlightRef.current && everyTickProposalsRef.current.size === 0 && everyTickRowsRef.current.size === 0 && everyTickBuysRef.current.size === 0) {
          const completedRuns = config.everyTickRunsCompleted + 1;
          const cycleHadLoss = config.everyTickCycleHadLoss;
          const previousBuyLimit = config.everyTickRunBuyLimit;
          // Decide the number of purchases for the NEXT run. A loss trims one
          // purchase from the latest market recommendation.
          const nextBuyLimit = Math.max(1, Math.min(10, Math.floor(adaptiveRunBuyLimit || 3) - (cycleHadLoss ? 1 : 0)));
          config.everyTickRunBuyLimit = nextBuyLimit;
          config.everyTickRunsCompleted = completedRuns;
          config.everyTickPreviousRunHadLoss = cycleHadLoss;
          config.everyTickCycleHadLoss = false;
          void recordStrategyEvent(
            "every_tick_cycle_completed",
            `Run ${completedRuns} completed: ${config.everyTickCycleTicks} purchases submitted and all contracts settled. Pending run limit: ${nextBuyLimit} purchases.`,
            config.strategySide,
            { purchases_in_run: config.everyTickCycleTicks, completed_runs: completedRuns, previous_buy_limit: previousBuyLimit, next_buy_limit: nextBuyLimit, cycle_had_loss: cycleHadLoss, settled_contracts_in_cycle: "see linked trading_contracts for this session" },
          );
          config.strategyEntryTriggered = false;
          config.everyTickCycleTicks = 0;
          config.entryContext = null;
          setEveryTickProgress(0);
          if (strategyEntrySignal === config.strategySide) {
            config.everyTickPreviousRunHadLoss = false;
            config.entryContext = strategyEntryContext;
            entrySignalSnapshotRef.current = currentTickSnapshotRef.current;
            config.strategyEntryTriggered = true;
            config.everyTickCycleTicks = 1;
            setEveryTickProgress(1);
            setExecutionMessage(`Entry confirmed. Run ${completedRuns + 1} is active · 1/${config.everyTickRunBuyLimit} purchases · ${config.strategySide === "DIGITEVEN" ? "EVEN" : "ODD"}.`);
            requestAutomaticProposalRef.current(config.strategySide, config.currentStake);
          } else {
            setExecutionMessage(`Run ${completedRuns} complete. ${cycleHadLoss ? "A loss occurred; the pending run purchase limit was reduced by one." : "The market pattern was reassessed;"} waiting for a fresh valid entry.`);
          }
        }
        return;
      }
      config.everyTickCycleTicks += 1;
      setEveryTickProgress(config.everyTickCycleTicks);
      requestAutomaticProposalRef.current(config.strategySide, config.currentStake);
      if (config.everyTickCycleTicks === config.everyTickRunBuyLimit) setExecutionMessage(`${config.everyTickRunBuyLimit}/${config.everyTickRunBuyLimit} purchases submitted. No more buys will be initiated in this run; waiting for settlement.`);
      return;
    }

    if (config.strategyEntryTriggered) return;
    if (strategyEntrySignal !== config.strategySide) return;
    config.entryContext = strategyEntryContext;
    entrySignalSnapshotRef.current = currentTickSnapshotRef.current;
    config.strategyEntryTriggered = true;
    void recordStrategyEvent(
      "entry_triggered",
      `${strategyEntryContext?.triggerRunLength ?? "3/4"}-opposite-parity entry triggered for ${config.strategySide}.`,
      config.strategySide,
      { entry_context: strategyEntryContext, every_tick_enabled: config.everyTickEnabled, every_tick_opportunity: config.everyTickEnabled ? 1 : null },
    );
    if (config.everyTickEnabled) {
      config.everyTickPreviousRunHadLoss = false;
      config.everyTickCycleTicks = 1;
      setEveryTickProgress(1);
      setExecutionMessage(`Entry confirmed. EVERY TICK run ${config.everyTickRunsCompleted + 1} is active · 1/${config.everyTickRunBuyLimit} purchases · ${config.strategySide === "DIGITEVEN" ? "EVEN" : "ODD"}.`);
    } else {
      setExecutionMessage(`Entry confirmed. Starting continuous ${config.strategySide === "DIGITEVEN" ? "EVEN" : "ODD"} trading.`);
    }
    requestAutomaticProposalRef.current(config.strategySide, config.currentStake);
  }, [strategyDirection, strategyEntrySignal, strategyTickEpoch, strategyTickSequence, strategyEntryContext, autoRunning, autoPaused, contracts, symbol]);
  async function settleContract(contract: Record<string, unknown>) {
    const contractId = String(contract.contract_id ?? "");
    if (!contractId || settledContractsRef.current.has(contractId)) return;
    const tracked = openTradesRef.current.get(contractId);
    const profit = Number(contract.profit);
    // Notify audio from the confirmed Deriv settlement even if the optional DB row is missing.
    if (Number.isFinite(profit)) onSettlement(contractId, profit);
    const rowId = tracked?.rowId ?? (contractId === activeContractRef.current ? contractRowRef.current : null);
    if (!rowId) return;
    settledContractsRef.current.add(contractId);
    const settledTrade = tracked?.trade ?? activeTradeRef.current;
    const payout = Number(contract.payout);
    const status = contract.status === "won" || Number(contract.is_won) === 1 ? "won"
      : contract.status === "lost" || Number(contract.is_lost) === 1 ? "lost"
      : contract.status === "sold" ? "sold" : "expired";
    const settledAt = new Date().toISOString();
    const settlementTick = currentTickSnapshotRef.current;
    const executionDiagnostics: ExecutionDiagnostics | null = tracked?.executionDiagnostics ? {
      ...tracked.executionDiagnostics,
      settlementAt: settledAt,
      settlementTick,
      settlementElapsedMs: tracked?.executionDiagnostics?.buyConfirmedAt ? Math.max(0, Date.parse(settledAt) - Date.parse(tracked.executionDiagnostics.buyConfirmedAt)) : null,
    } : null;
    lastSettlementSnapshotRef.current = settlementTick;
    const settlementSessionId = tracked?.sessionId ?? sessionIdRef.current;
    const settlementUserId = sessionUserIdRef.current;
    const settlementPromise = (async () => {
      const supabase = createSupabaseClient();
      const { error } = await supabase.from("trading_contracts").update({
        status, payout: Number.isFinite(payout) ? payout : null, profit: Number.isFinite(profit) ? profit : null,
        entry_tick: contract.entry_spot == null ? null : String(contract.entry_spot),
        exit_tick: contract.exit_spot == null ? null : String(contract.exit_spot),
        settled_at: settledAt, details: { settlement: contract, entry_context: tracked?.entryContext ?? null, execution_diagnostics: executionDiagnostics },
      }).eq("id", rowId);
      if (error) throw error;
      const userId = settlementUserId || (await supabase.auth.getUser()).data.user?.id;
      if (!userId) throw new Error("Your session expired. Login again.");
      const { data: existingSettlement, error: lookupError } = await supabase.from("trade_transactions")
        .select("id").eq("contract_id", rowId).eq("transaction_type", "settlement").maybeSingle();
      if (lookupError) throw lookupError;
      if (!existingSettlement) {
        const { error: txError } = await supabase.from("trade_transactions").insert({
          user_id: userId, session_id: settlementSessionId || null, contract_id: rowId,
          transaction_type: "settlement", amount: Number.isFinite(profit) ? profit : 0,
          currency: selectedAccountRef.current?.currency ?? "USD", balance_after: balanceRef.current,
          details: { contract_id: contractId, payout, profit, status },
        });
        if (txError) throw txError;
      }
    })();
    settlementPersistRef.current = settlementPromise;
    if (tracked?.subscriptionId && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ forget: tracked.subscriptionId }));
    else if (contractId === activeContractRef.current && openSubIdRef.current && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ forget: openSubIdRef.current }));
    openTradesRef.current.delete(contractId);
    const remainingIds = Array.from(openTradesRef.current.keys());
    activeContractRef.current = remainingIds[remainingIds.length - 1] ?? "";
    contractRowRef.current = activeContractRef.current ? openTradesRef.current.get(activeContractRef.current)?.rowId ?? null : null;
    activeTradeRef.current = activeContractRef.current ? openTradesRef.current.get(activeContractRef.current)?.trade ?? null : null;
    openSubIdRef.current = null;
    setActiveContractId(remainingIds.join(", "));
    setExecutionProgress({
      ticks: autoConfigRef.current?.duration ?? Number(durationTicks),
      duration: autoConfigRef.current?.duration ?? Number(durationTicks),
      result: Number.isFinite(profit) ? (profit >= 0 ? "won" : "lost") : status === "won" || status === "lost" ? status : null,
    });
    if (!autoConfigRef.current?.burstEnabled) autoTradeInFlightRef.current = false;
    setExecutionMessage("Trade " + status + ": " + (Number.isFinite(profit) ? profit.toFixed(2) : "—") + " " + (selectedAccountRef.current?.currency ?? "") + ".");
    if (buyGuardRef.current.currentState === "confirmed") buyGuardRef.current.resetAfterSettlement();

    let recoverySettlement: Awaited<ReturnType<typeof persistRecoverySettlement>> = null;
    if (settledTrade?.automated && recoveryRunConfigRef.current?.enabled && Number.isFinite(profit)) {
      try { recoverySettlement = await persistRecoverySettlement(profit); }
      catch (error) {
        setExecutionMessage("Recovery ledger could not be saved. New purchases are stopped for safety.");
        if (autoRunningRef.current) await finishAutomaticRun("Recovery ledger persistence failed. Automation stopped for safety.", "error");
      }
    }
    if (settledTrade?.automated && autoRunningRef.current) {
      const config = autoConfigRef.current;
      if (!config || !Number.isFinite(profit)) {
        await finishAutomaticRun("Could not determine the contract result.", "error");
      } else {
        sessionProfitRef.current += profit;
        if (recoverySettlement?.safetyLimitReached) {
          burstRemainingRef.current = 0;
          await finishAutomaticRun("Account recovery safety limit reached. SEMA has ended trading on this market at a loss; the outstanding recovery debt is saved and no new purchases will be made.", "stopped");
        } else if (recoverySettlement?.recovered) {
          burstRemainingRef.current = 0;
          await finishAutomaticRun("Recovery completed: outstanding loss and recovery target have been covered. Waiting for all open contracts to settle before releasing the market.", "completed");
        } else if (config.targetProfit !== null && sessionProfitRef.current >= config.targetProfit && (!config.recoveryEnabled || recoveryLedgerRef.current.status === "clear")) {
          burstRemainingRef.current = 0;
          await finishAutomaticRun("Target profit reached (" + sessionProfitRef.current.toFixed(2) + " " + (selectedAccountRef.current?.currency ?? "") + ").", "completed");
        } else if (config.stopLoss !== null && sessionProfitRef.current <= -config.stopLoss) {
          burstRemainingRef.current = 0;
          await finishAutomaticRun(config.recoveryEnabled && recoveryLedgerRef.current.status !== "clear" ? "Configured stop-loss reached. SEMA ended this market session; outstanding recovery debt remains saved for a later eligible market." : "Stop loss reached (" + sessionProfitRef.current.toFixed(2) + " " + (selectedAccountRef.current?.currency ?? "") + ").", "stopped");
        } else if (status === "lost") {
          if (config.everyTickEnabled) config.everyTickCycleHadLoss = true;
          consecutiveLossesRef.current += 1;
          config.currentStake = config.secondStake;
          if (consecutiveLossesRef.current >= config.maxConsecutiveLosses) {
            burstRemainingRef.current = 0;
            await finishAutomaticRun(config.recoveryEnabled && recoveryLedgerRef.current.status !== "clear" ? "Market session ended after " + config.maxConsecutiveLosses + " consecutive losses. Outstanding recovery debt remains saved for a later eligible market." : "Automation stopped after " + config.maxConsecutiveLosses + " consecutive losses.");
          }
        } else if (status === "won") {
          consecutiveLossesRef.current = 0;
          config.currentStake = config.baseStake;
        } else {
          burstRemainingRef.current = 0;
          await finishAutomaticRun("Automation stopped after an unexpected " + status + " settlement.", "error");
        }
        if (autoPausedRef.current) setExecutionMessage("Trade " + status + ". Automation is paused.");
        else if (autoRunningRef.current && config.everyTickEnabled) {
          if (config.everyTickCycleTicks >= config.everyTickRunBuyLimit && openTradesRef.current.size === 0 && !pendingBuyRef.current && !autoTradeInFlightRef.current && everyTickProposalsRef.current.size === 0 && everyTickRowsRef.current.size === 0 && everyTickBuysRef.current.size === 0) {
            setExecutionMessage("All purchases in this run have settled. Waiting for a fresh valid entry.");
          }
        } else if (autoRunningRef.current && openTradesRef.current.size === 0 && burstRemainingRef.current === 0 && !pendingBuyRef.current && !autoTradeInFlightRef.current) {
          if (config.mode === "strategy" && !config.everyTickEnabled) {
            // Strategy mode now gives the always-on multi-market scanner a
            // clean boundary after settlement. Do not immediately consume the
            // old market again; the next purchase must follow a fresh valid
            // entry on whichever eligible market the scanner selects.
            config.strategyEntryTriggered = false;
            config.multiMarketEntryActive = false;
            config.entryContext = null;
            config.strategyLastTickSequence = currentTickSnapshotRef.current.sequence;
            setExecutionMessage("Trade settled. Scanning all eligible Volatility markets for the next fresh Even/Odd entry.");
          } else {
            const nextSide = config.mode === "strategy" ? config.strategySide : config.side;
            if (!nextSide) await finishAutomaticRun("Strategy direction was not locked.", "error");
            else if (config.burstEnabled) {
              burstRemainingRef.current = 3;
              burstStakeRef.current = config.currentStake;
              requestAutomatedProposal(nextSide, burstStakeRef.current);
            } else requestAutomatedProposal(nextSide, config.currentStake);
          }
        }
      }
    }
    if (settledTrade?.automated && !autoRunningRef.current && openTradesRef.current.size === 0 && !pendingBuyRef.current && everyTickProposalsRef.current.size === 0 && everyTickRowsRef.current.size === 0 && everyTickBuysRef.current.size === 0) { sessionIdRef.current = ""; recoveryRunConfigRef.current = null; }
    try {
      await settlementPromise;
    } catch (error) {
      settledContractsRef.current.delete(contractId);
      setExecutionMessage(error instanceof Error ? error.message : "Could not save the trade result.");
      if (settledTrade?.automated && autoRunningRef.current) await finishAutomaticRun("Settlement could not be saved. Automation stopped for safety.", "error");
    } finally {
      if (settlementPersistRef.current === settlementPromise) settlementPersistRef.current = null;
    }
  }

  async function recoverPersistedExecution() {
    const marketSymbol = marketSymbolRef.current;
    const supabase = createSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data: pending } = await supabase.from("trading_contracts")
      .select("id,session_id,contract_type,underlying_symbol,stake,currency,details,created_at")
      .eq("user_id", user.id).eq("underlying_symbol", marketSymbol).eq("status", "pending").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (pending) {
      const details = (pending.details ?? {}) as Record<string, unknown>;
      const proposalId = String(details.proposal_id ?? "");
      const price = Number(details.quote_ask_price);
      if (proposalId && Number.isFinite(price)) {
        const sentAt = new Date(String(pending.created_at)).getTime();
        pendingBuyRef.current = {
          side: pending.contract_type as DigitContractType, proposalId, price, stake: Number(pending.stake),
          currency: String(pending.currency), symbol: String(pending.underlying_symbol), sentAt,
          rowId: pending.id, sessionId: pending.session_id, automated: false,
          entryContext: (details.entry_context as EntryContext | null) ?? null, executionDiagnostics: (details.execution_diagnostics as ExecutionDiagnostics | null) ?? null,
        };
        contractRowRef.current = pending.id;
        sessionIdRef.current = pending.session_id;
        buyGuardRef.current = new BuyAttemptGuard();
        buyGuardRef.current.begin();
        buyGuardRef.current.markUncertain();
        setExecutionBusy(true);
        setExecutionMessage("A previous trade needs checking. Checking your activity before allowing another.");
        await reconcileUncertainBuy();
        return;
      }
    }
    const { data: openRows } = await supabase.from("trading_contracts")
      .select("id,session_id,deriv_contract_id,deriv_transaction_id,stake,currency,contract_type,details")
      .eq("user_id", user.id).eq("underlying_symbol", marketSymbol).eq("status", "open").order("purchased_at", { ascending: false }).limit(20);
    openTradesRef.current.clear();
    for (const open of openRows ?? []) {
      const contractId = Number(open.deriv_contract_id);
      if (!Number.isSafeInteger(contractId) || contractId <= 0) continue;
      const { data: buyTx } = await supabase.from("trade_transactions").select("id")
        .eq("contract_id", open.id).eq("transaction_type", "buy").maybeSingle();
      if (!buyTx) {
        await supabase.from("trade_transactions").insert({
          user_id: user.id, session_id: open.session_id, contract_id: open.id,
          deriv_transaction_id: open.deriv_transaction_id, transaction_type: "buy",
          amount: -Number(open.stake), currency: open.currency, balance_after: balanceRef.current,
          details: { recovered_from_open_contract_record: true, contract_id: contractId },
        });
      }
      const side: DigitContractType = open.contract_type === "DIGITODD" ? "DIGITODD" : "DIGITEVEN";
      const trackedTrade = { automated: false, stake: Number(open.stake), side };
      openTradesRef.current.set(String(contractId), { rowId: open.id, sessionId: open.session_id, trade: trackedTrade, subscriptionId: null, entryContext: ((open.details ?? {}) as Record<string, unknown>).entry_context as EntryContext | null ?? null, executionDiagnostics: ((open.details ?? {}) as Record<string, unknown>).execution_diagnostics as ExecutionDiagnostics | null ?? null });
      sessionIdRef.current = open.session_id;
      socketRef.current?.send(JSON.stringify({ ...buildOpenContractSubscription(contractId), req_id: OPEN_CONTRACT_REQ_ID }));
    }
    const recoveredIds = Array.from(openTradesRef.current.keys());
    activeContractRef.current = recoveredIds[recoveredIds.length - 1] ?? "";
    const latestRecovered = activeContractRef.current ? openTradesRef.current.get(activeContractRef.current) : null;
    contractRowRef.current = latestRecovered?.rowId ?? null;
    activeTradeRef.current = latestRecovered?.trade ?? null;
    setActiveContractId(recoveredIds.join(", "));
    if (recoveredIds.length) setExecutionMessage("Recovered " + recoveredIds.length + " open contract(s). Monitoring each until settlement.");
    else {
      activeContractRef.current = "";
      activeTradeRef.current = null;
    }
    const { data: settledRows } = await supabase.from("trading_contracts")
      .select("id,session_id,deriv_contract_id,status,profit,currency,settled_at")
      .eq("user_id", user.id).in("status", ["won", "lost", "sold", "expired"])
      .order("settled_at", { ascending: false }).limit(10);
    for (const settled of settledRows ?? []) {
      const { data: settlementTx } = await supabase.from("trade_transactions").select("id")
        .eq("contract_id", settled.id).eq("transaction_type", "settlement").maybeSingle();
      if (!settlementTx) {
        await supabase.from("trade_transactions").insert({
          user_id: user.id, session_id: settled.session_id, contract_id: settled.id,
          transaction_type: "settlement", amount: Number(settled.profit ?? 0),
          currency: settled.currency, balance_after: balanceRef.current,
          details: { recovered_from_settled_contract: true, contract_id: settled.deriv_contract_id, status: settled.status, settled_at: settled.settled_at },
        });
      }
    }
  }

  async function connectAccountSocket(selectedAccountId = accountId) {
    if (!selectedAccountId) return;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    setWsStatus("connecting");
    setContracts(null);
    setMessage("Preparing your account…");
    try {
      await saveActiveAccount(selectedAccountId);
      setMessage("Connecting…");
      const response = await fetch("/api/deriv/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: selectedAccountId }),
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json();
      if (!response.ok || !result.url) throw new Error(result.error ?? "Could not connect your account.");
      derivAppIdRef.current = String(result.app_id ?? "");
      const previousSocket = socketRef.current;
      if (previousSocket) intentionallyClosedRef.current.add(previousSocket);
      previousSocket?.close();
      const socket = new WebSocket(result.url);
      socketRef.current = socket;
      socketAccountIdRef.current = selectedAccountId;
      const connectionTimeout = setTimeout(() => {
        if (socketRef.current === socket && socket.readyState !== WebSocket.OPEN) {
          setWsStatus("error");
          setMessage("Deriv connection timed out. Reconnecting…");
          try { socket.close(); } catch { /* onclose owns reconnect scheduling. */ }
        }
      }, 15000);
      socket.onopen = () => {
        clearTimeout(connectionTimeout);
        reconnectAttemptsRef.current = 0;
        setWsStatus("connected");
        socket.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: 1 }));
        lastSocketMessageAtRef.current = Date.now();
        heartbeatTimerRef.current = setInterval(() => {
          if (socketRef.current === socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ ping: 1, req_id: 9401 }));
        }, 25000);
        staleSocketTimerRef.current = setInterval(() => {
          if (socketRef.current === socket && Date.now() - lastSocketMessageAtRef.current > 65000) socket.close();
        }, 10000);
        requestContractCheck(socket, marketSymbolRef.current);
        void recoverPersistedExecution();
      };
      socket.onerror = () => {
        clearTimeout(connectionTimeout);
        if (socketRef.current !== socket) return;
        setWsStatus("error");
        setMessage("Could not connect your account.");
        if (autoRunningRef.current) void finishAutomaticRun("Connection lost.", "error");
        try { socket.close(); } catch { /* onclose schedules the reconnect. */ }
      };
      socket.onclose = () => {
        clearTimeout(connectionTimeout);
        if (socketRef.current !== socket) return;
        if (intentionallyClosedRef.current.has(socket)) return;
        if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
        if (staleSocketTimerRef.current) clearInterval(staleSocketTimerRef.current);
        heartbeatTimerRef.current = null;
        staleSocketTimerRef.current = null;
        setWsStatus("disconnected");
        if (autoRunningRef.current) void finishAutomaticRun("Connection closed. Bot stopped.", "error");
        if (pendingBuyRef.current) {
          // A buy request may already have reached Deriv. Keep the execution
          // lock and reconcile the statement before permitting another trade.
          if (buyGuardRef.current.currentState === "pending") buyGuardRef.current.markUncertain();
          setExecutionMessage("Connection lost before the trade was confirmed. Reconnect before trying again.");
        } else {
          // No buy request was handed to Deriv. Release the local execution
          // lock and close any prepared-but-unused audit row.
          setExecutionBusy(false);
          autoTradeInFlightRef.current = false;
          const prepared = autoPendingRowPromiseRef.current;
          autoPendingRowPromiseRef.current = null;
          if (prepared) {
            void prepared.then(async ({ rowId }) => {
              const { error } = await createSupabaseClient().from("trading_contracts").update({
                status: "error",
                details: { preparation_error: "Connection closed before the buy request was submitted." },
              }).eq("id", rowId).eq("status", "pending");
              if (error) setExecutionMessage("Connection closed. Could not finalize the unused trade record.");
            }).catch(() => {
              setExecutionMessage("Connection closed before the trade record could be prepared.");
            });
          }
        }
        const delay = Math.min(30000, 1000 * (2 ** reconnectAttemptsRef.current));
        reconnectAttemptsRef.current += 1;
        setMessage("Connection lost. Reconnecting…");
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          void connectAccountSocket(selectedAccountId);
        }, delay);
      };
      socket.onmessage = (event) => {
        if (socketRef.current !== socket) return;
        lastSocketMessageAtRef.current = Date.now();
        try {
          const data = JSON.parse(String(event.data));
          if (data.error) {
            const errorMessage = String(data.error.message ?? "Account connection error.");
            if (typeof data.req_id === "number" && multiMarketCatalogueRequestsRef.current.has(data.req_id)) {
              multiMarketCatalogueRequestsRef.current.delete(data.req_id);
              setExecutionBusy(false);
              setExecutionMessage("Cross-market contract lookup failed: " + errorMessage + ". Waiting for another valid entry.");
            }
            setMessage(errorMessage);
            if (data.req_id === EVEN_PROPOSAL_REQ_ID || data.req_id === ODD_PROPOSAL_REQ_ID) { setProposalError(errorMessage); setRequestingQuotes(false); }
            if (data.req_id === AUTO_PROPOSAL_REQ_ID || (typeof data.req_id === "number" && everyTickProposalsRef.current.has(data.req_id))) {
              if (typeof data.req_id === "number" && everyTickProposalsRef.current.has(data.req_id)) {
                const requestId = data.req_id;
                everyTickProposalsRef.current.delete(requestId);
                const prepared = everyTickRowsRef.current.get(requestId);
                everyTickRowsRef.current.delete(requestId);
                everyTickReservedStakeRef.current.delete(requestId);
                if (prepared) void prepared.then(({ rowId }) => createSupabaseClient().from("trading_contracts").update({ status: "error", details: { proposal_error: errorMessage } }).eq("id", rowId));
                setExecutionMessage(`Every Tick proposal rejected; this opportunity is skipped: ${errorMessage}`);
              } else {
              autoProposalRef.current = null;
              autoTradeInFlightRef.current = false;
              const prepared = autoPendingRowPromiseRef.current;
              autoPendingRowPromiseRef.current = null;
              if (prepared) void prepared.then(({ rowId }) => createSupabaseClient().from("trading_contracts").update({
                status: "error", details: { proposal_error: errorMessage },
              }).eq("id", rowId));
              const activeConfig = autoConfigRef.current;
              if (activeConfig?.everyTickEnabled || activeConfig?.mode === "strategy") {
                setExecutionMessage(`Deriv rejected this ${activeConfig?.mode === "strategy" ? "strategy" : "Every Tick"} proposal; this opportunity was skipped and monitoring continues: ${errorMessage}`);
              } else {
                setExecutionMessage(`Could not get a trade price: ${errorMessage}`);
                void finishAutomaticRun(`Could not get a trade price: ${errorMessage}`, "error");
              }
              }
            }
            if (typeof data.req_id === "number" && everyTickBuysRef.current.has(data.req_id)) {
              const pending = everyTickBuysRef.current.get(data.req_id)!;
              everyTickBuysRef.current.delete(data.req_id);
              const timer = everyTickBuyTimersRef.current.get(data.req_id);
              if (timer) clearTimeout(timer);
              everyTickBuyTimersRef.current.delete(data.req_id);
              everyTickReservedStakeRef.current.delete(data.req_id - 1);
              void createSupabaseClient().from("trading_contracts").update({ status: "error", details: { buy_error: errorMessage } }).eq("id", pending.rowId);
              setExecutionMessage(`Every Tick purchase rejected; that opportunity was skipped: ${errorMessage}`);
            }
            if (data.req_id === BUY_REQ_ID && pendingBuyRef.current) {
              const pending = pendingBuyRef.current; pendingBuyRef.current = null; contractRowRef.current = null; setExecutionBusy(false); buyGuardRef.current = new BuyAttemptGuard();
              activeTradeRef.current = null;
              if (statementTimerRef.current) clearTimeout(statementTimerRef.current);
              void (async () => {
                const prepared = pending.rowPromise ? await pending.rowPromise : { rowId: pending.rowId, sessionId: pending.sessionId };
                if (!prepared.rowId) return;
                await createSupabaseClient().from("trading_contracts").update({
                  status: "error", details: { buy_error: errorMessage },
                }).eq("id", prepared.rowId).eq("status", "pending");
              })().catch((error) => console.error("Could not finalize rejected buy record:", error));
              setExecutionMessage(errorMessage);
              if (pending.automated) {
                autoTradeInFlightRef.current = false;
                if (autoConfigRef.current?.everyTickEnabled) setExecutionMessage(`Every Tick purchase rejected; this opportunity is skipped: ${errorMessage}`);
                else void finishAutomaticRun(`Automated buy rejected: ${errorMessage}`, "error");
              }
            }
          }
          if (data.msg_type === "balance" && data.balance) {
            const currency = String(data.balance.currency ?? "");
            const balance = Number(data.balance.balance);
            if (Number.isFinite(balance)) {
              balanceRef.current = balance;
              onBalanceChange(
                selectedAccountId,
                balance,
                currency || null,
                selectedAccountRef.current ? accountTypeLabel(selectedAccountRef.current.account_type) : null,
              );
              if (sessionIdRef.current && currency && (lastPersistedBalanceRef.current === null || Math.abs(lastPersistedBalanceRef.current - balance) > 0.0000001)) {
                lastPersistedBalanceRef.current = balance;
                void (async () => {
                  const supabase = createSupabaseClient();
                  const { data: { user } } = await supabase.auth.getUser();
                  if (user) await supabase.from("trade_transactions").insert({ user_id: user.id, session_id: sessionIdRef.current, transaction_type: "adjustment", amount: 0, currency, balance_after: balance, details: { source: "deriv_balance_subscription", snapshot: true } });
                })();
              }
            }
            setAccounts((current) => current.map((account) => account.account_id === selectedAccountId
              ? { ...account, currency: currency || account.currency, balance: Number.isFinite(balance) ? balance : account.balance }
              : account));
          }
          if (data.msg_type === "contracts_for" && typeof data.req_id === "number" &&
              multiMarketCatalogueRequestsRef.current.has(data.req_id)) {
            const requestId = data.req_id as number;
            const candidate = multiMarketCatalogueRequestsRef.current.get(requestId)!;
            multiMarketCatalogueRequestsRef.current.delete(requestId);
            setExecutionBusy(false);
            const keyStillLive = isMultiMarketCandidateFresh(candidate);
            const config = autoConfigRef.current;
            if (!keyStillLive || !config || !autoRunningRef.current || autoPausedRef.current) {
              setExecutionMessage("The cross-market entry expired before its contract was verified. Waiting for a fresh signal.");
              return;
            }
            const marketContracts = parseAvailableDigitContracts(data);
            if (isContractDurationExplicitlyUnsupported(marketContracts, candidate.side, config.duration)) {
              setExecutionMessage(candidate.symbol + " explicitly excludes the required " + config.duration + "-tick " +
                (candidate.side === "DIGITEVEN" ? "Even" : "Odd") + " contract. This signal was skipped.");
              return;
            }
            contractsRef.current = marketContracts;
            contractsSymbolRef.current = candidate.symbol;
            config.symbol = candidate.symbol;
            config.strategySide = candidate.side;
            config.multiMarketEntryActive = true;
            config.strategyEntryTriggered = true;
            config.directionWarningActive = false;
            config.oppositeSideConsecutiveCount = 0;
            config.strategyLastTickSequence = strategyTickSequence;
            config.entryContext = {
              ...(config.entryContext ?? {
                triggerRunLength: candidate.oppositeRunLength, lockedSide: candidate.lockedSide,
                overallEvenPercent: null, overallOddPercent: null, strongEven: 0, strongOdd: 0,
                greenDigit: null, blueDigit: null, momentum50: candidate.intelligence.momentumSide,
                evenPercent50: null, oddPercent50: null, momentum10: "NEUTRAL",
                evenPercent10: null, oddPercent10: null, parityTrend: candidate.intelligence.longTermTrendSide,
              }),
              triggerRunLength: candidate.oppositeRunLength,
              lockedSide: candidate.lockedSide,
            };
            entrySignalSnapshotRef.current = {
              sequence: candidate.tickSequence, epoch: candidate.tickEpoch, digit: candidate.latestDigit,
              sampledAt: new Date().toISOString(),
            };
            autoTradeInFlightRef.current = false;
            setExecutionMessage("Entry verified on " + candidate.symbol + ". Requesting a fresh " +
              (candidate.side === "DIGITEVEN" ? "EVEN" : "ODD") + " proposal.");
            requestAutomatedProposal(candidate.side, config.currentStake);
            return;
          }
          if (data.msg_type === "contracts_for" && data.req_id === CONTRACTS_REQ_ID) {
            const responseSymbol = String(data.echo_req?.contracts_for ?? "");
            // A slower response for the previous market must never overwrite
            // the contract catalogue for the newly selected market.
            if (!responseSymbol || responseSymbol !== marketSymbolRef.current) return;
            const parsedContracts = parseAvailableDigitContracts(data);
            contractsRef.current = parsedContracts;
            contractsSymbolRef.current = responseSymbol;
            setContracts(parsedContracts);
            setContractsSymbol(responseSymbol);
          }
          if (typeof data.req_id === "number" && everyTickBuysRef.current.has(data.req_id) && data.buy) {
            const pending = everyTickBuysRef.current.get(data.req_id)!;
            void recordConfirmedBuy(data.buy as Record<string, unknown>, false, pending, data.req_id).catch((error) => {
              const reason = error instanceof Error ? error.message : "Every Tick purchase persistence failed.";
              setExecutionMessage(reason);
              void finishAutomaticRun(reason, "error");
            });
          }
          if (data.req_id === BUY_REQ_ID && data.buy) {
            contractRowRef.current = pendingBuyRef.current?.rowId ?? null;
            void recordConfirmedBuy(data.buy as Record<string, unknown>).catch((error) => {
              const reason = error instanceof Error ? error.message : "Purchase persistence failed.";
              setExecutionMessage(reason);
              if (pendingBuyRef.current?.automated) void finishAutomaticRun(reason, "error");
            });
          }
          if (data.req_id === STATEMENT_REQ_ID && data.msg_type === "statement") {
            const pending = pendingBuyRef.current;
            const rows = (data.statement?.transactions ?? []) as Array<Record<string, unknown>>;
            const candidates = pending && rows.filter((tx) => {
              const txTime = Number(tx.transaction_time);
              const amount = Math.abs(Number(tx.amount));
              return tx.action_type === "buy" && (!derivAppIdRef.current || String(tx.app_id ?? "") === derivAppIdRef.current) && Number.isFinite(txTime) && txTime >= Math.floor(pending.sentAt / 1000) - 10
                && Number.isFinite(amount) && Math.abs(amount - pending.stake) < 0.000001 && tx.contract_id != null;
            });
            const match = pending && candidates?.find((tx) => {
              const desc = `${String(tx.shortcode ?? "")} ${String(tx.longcode ?? "")}`.toUpperCase();
              return desc.includes(pending.side === "DIGITEVEN" ? "EVEN" : "ODD");
            });
            if (match && pending) {
              contractRowRef.current = pending.rowId;
              void recordConfirmedBuy({ contract_id: match.contract_id, transaction_id: match.transaction_id, buy_price: pending.price, balance_after: match.balance_after }, true)
                .catch((error) => setExecutionMessage(error instanceof Error ? error.message : "Could not save your trade."));
            } else if (pending && candidates?.length) {
              setExecutionMessage("A trade was found, but its result is unclear. Another trade is blocked until it is checked.");
            } else if (pending) {
              // The automated buy path may still be waiting for its parallel
              // audit-row insert. Resolve that row before closing reconciliation;
              // otherwise an empty rowId leaves a permanent pending database row.
              void (async () => {
                try {
                  if (pending.rowPromise && (!pending.rowId || !pending.sessionId)) {
                    const prepared = await pending.rowPromise;
                    pending.rowId = prepared.rowId;
                    pending.sessionId = prepared.sessionId;
                    pending.rowPromise = undefined;
                    if (pendingBuyRef.current === pending) contractRowRef.current = prepared.rowId;
                  }
                  if (!pending.rowId) throw new Error("The trade audit record is still unavailable.");
                  const { error: updateError } = await createSupabaseClient().from("trading_contracts").update({
                    status: "error",
                    details: { reconciliation: "No matching buy transaction found in Deriv statement.", checked_at: new Date().toISOString() },
                  }).eq("id", pending.rowId).eq("status", "pending");
                  if (updateError) throw updateError;
                  // Do not clear a newer attempt if another event has replaced this one.
                  if (pendingBuyRef.current !== pending) return;
                  if (buyGuardRef.current.currentState === "uncertain") buyGuardRef.current.resolveUncertain(false);
                  pendingBuyRef.current = null;
                  contractRowRef.current = null;
                  setExecutionBusy(false);
                  if (statementTimerRef.current) clearTimeout(statementTimerRef.current);
                  setExecutionMessage("Deriv's statement shows no matching purchase. You can request a fresh price.");
                } catch (error) {
                  // Fail closed: keep the uncertain attempt locked until its
                  // audit/reconciliation state can be checked safely.
                  setExecutionMessage(error instanceof Error
                    ? error.message + " Another purchase remains blocked until reconciliation succeeds."
                    : "Could not finish trade reconciliation. Another purchase remains blocked.");
                }
              })();
            }
          }
          if (data.msg_type === "proposal_open_contract" && data.proposal_open_contract) {
            const contract = data.proposal_open_contract as Record<string, unknown>;
            if (data.subscription?.id) {
              const contractId = String(contract.contract_id ?? "");
              const tracked = openTradesRef.current.get(contractId);
              if (tracked) tracked.subscriptionId = String(data.subscription.id);
              if (contractId === activeContractRef.current) openSubIdRef.current = String(data.subscription.id);
            }
            const tickCount = Number(contract.tick_count);
            const configuredDuration = autoConfigRef.current?.duration ?? Number(durationTicks);
            if (Number.isFinite(configuredDuration) && configuredDuration > 0) {
              setExecutionProgress((current) => ({
                ticks: Number.isFinite(tickCount) ? Math.max(0, Math.min(configuredDuration, tickCount)) : current.ticks,
                duration: configuredDuration,
                result: current.result,
              }));
            }
            if (Number(contract.is_sold) === 1) void settleContract(contract);
          }
          if (data.msg_type === "proposal" && typeof data.req_id === "number" && everyTickProposalsRef.current.has(data.req_id)) {
            const requestId = data.req_id as number;
            const expected = everyTickProposalsRef.current.get(requestId)!;
            everyTickProposalsRef.current.delete(requestId);
            const proposal = data.proposal;
            const askPrice = Number(proposal?.ask_price);
            const payout = Number(proposal?.payout);
            if (autoPausedRef.current || !autoRunningRef.current) {
              const prepared = everyTickRowsRef.current.get(requestId);
              everyTickRowsRef.current.delete(requestId);
              everyTickReservedStakeRef.current.delete(requestId);
              if (prepared) void prepared.then(({ rowId }) => createSupabaseClient().from("trading_contracts").update({ status: "error", details: { purchase_cancelled: "Bot paused or stopped before proposal was bought." } }).eq("id", rowId));
            } else if (!proposal?.id || !Number.isFinite(askPrice) || !Number.isFinite(payout)) {
              const prepared = everyTickRowsRef.current.get(requestId);
              everyTickRowsRef.current.delete(requestId);
              everyTickReservedStakeRef.current.delete(requestId);
              if (prepared) void prepared.then(({ rowId }) => createSupabaseClient().from("trading_contracts").update({ status: "error", details: { proposal_error: "Deriv returned an incomplete proposal." } }).eq("id", rowId));
              setExecutionMessage("Every Tick proposal was incomplete; this opportunity was skipped.");
            } else {
              const quote = { id: String(proposal.id), askPrice, payout, receivedAt: Date.now() };
              const proposalDiagnostics: ExecutionDiagnostics = {
                ...expected.executionDiagnostics, proposalReceivedAt: new Date().toISOString(),
                proposalResponseTick: currentTickSnapshotRef.current,
                proposalElapsedMs: Math.max(0, Date.now() - Date.parse(expected.executionDiagnostics.proposalRequestedAt)),
              };
              void submitEveryTickPurchase(requestId, expected.side, quote, expected.stake, proposalDiagnostics).catch((error) => {
                const reason = error instanceof Error ? error.message : "Could not send the Every Tick buy.";
                setExecutionMessage(reason);
                void finishAutomaticRun(reason, "error");
              });
            }
          }
          if (data.msg_type === "proposal" && data.req_id === AUTO_PROPOSAL_REQ_ID) {
            if (autoPausedRef.current) {
              autoProposalRef.current = null;
              autoTradeInFlightRef.current = false;
              const prepared = autoPendingRowPromiseRef.current;
              autoPendingRowPromiseRef.current = null;
              if (prepared) void prepared.then(({ rowId }) => createSupabaseClient().from("trading_contracts").update({
                status: "error", details: { purchase_cancelled: "Bot was paused before the proposal could be bought." },
              }).eq("id", rowId).eq("status", "pending"));
              setExecutionMessage("Automation paused. Outstanding proposal discarded; open contracts remain monitored.");
              return;
            }
            const proposal = data.proposal;
            const expected = autoProposalRef.current;
            const askPrice = Number(proposal?.ask_price);
            const payout = Number(proposal?.payout);
            if (!expected || !proposal?.id || !Number.isFinite(askPrice) || !Number.isFinite(payout)) {
              autoProposalRef.current = null;
              autoTradeInFlightRef.current = false;
              const prepared = autoPendingRowPromiseRef.current;
              autoPendingRowPromiseRef.current = null;
              if (prepared) void prepared.then(({ rowId }) => createSupabaseClient().from("trading_contracts").update({
                status: "error", details: { proposal_error: "Deriv returned an incomplete proposal." },
              }).eq("id", rowId));
              if (autoConfigRef.current?.everyTickEnabled || autoConfigRef.current?.mode === "strategy") {
                setExecutionMessage("Deriv returned an incomplete proposal; this entry was skipped and strategy monitoring continues.");
              } else void finishAutomaticRun("Could not get a trade price.", "error");
            } else {
              const activeConfig = autoConfigRef.current;
              const currentLedger = recoveryLedgerRef.current;
              if (activeConfig?.recoveryEnabled && expected.recoverySizingAttempted) {
                const verifiedSizing = calculateRecoveryStake(currentLedger, askPrice, payout, activeConfig.baseStake, expected.stake, 2, 0.35);
                if (!verifiedSizing || verifiedSizing.stake > expected.stake + 0.001) {
                  autoProposalRef.current = null;
                  autoTradeInFlightRef.current = false;
                  const prepared = autoPendingRowPromiseRef.current;
                  autoPendingRowPromiseRef.current = null;
                  if (prepared) void prepared.then(({ rowId }) => createSupabaseClient().from("trading_contracts").update({
                    status: "error", details: { recovery_sizing: "The final fresh quote has a lower net payout than the sizing quote; required recovery stake exceeds the approved cap. No purchase was sent." },
                  }).eq("id", rowId).eq("status", "pending"));
                  void finishAutomaticRun("Recovery paused: the final live quote cannot cover the outstanding recovery amount within the approved stake cap. Debt remains saved.", "stopped");
                  return;
                }
              }
              if (activeConfig?.recoveryEnabled && !expected.recoverySizingAttempted &&
                  (currentLedger.outstandingLoss > 0 || currentLedger.recoveryProfit < currentLedger.recoveryTarget)) {
                const sized = calculateRecoveryStake(currentLedger, askPrice, payout, activeConfig.baseStake, expected.stake, 2, 0.35);
                if (!sized) {
                  autoProposalRef.current = null;
                  autoTradeInFlightRef.current = false;
                  const prepared = autoPendingRowPromiseRef.current;
                  autoPendingRowPromiseRef.current = null;
                  if (prepared) void prepared.then(({ rowId }) => createSupabaseClient().from("trading_contracts").update({
                    status: "error", details: { recovery_sizing: "The live quote requires more than the 2x base-stake cap. No purchase was sent." },
                  }).eq("id", rowId).eq("status", "pending"));
                  void finishAutomaticRun("Recovery paused: the actual quoted payout would require a stake above the 2x base-stake cap. Outstanding recovery debt remains saved; no purchase was sent.", "stopped");
                  return;
                }
                if (sized.stake > expected.stake + 0.001) {
                  const committed = Array.from(openTradesRef.current.values()).reduce((total, trade) => total + trade.trade.stake, 0)
                    + Array.from(everyTickReservedStakeRef.current.values()).reduce((total, reserved) => total + reserved, 0)
                    + (pendingBuyRef.current?.stake ?? 0);
                  const referenceBalance = recoveryRunConfigRef.current?.referenceBalance ?? balanceRef.current ?? 0;
                  const recoveryExposureMultiplier = activeConfig.burstEnabled ? Math.max(1, burstRemainingRef.current) : 1;
                  const plannedRecoveryExposure = sized.stake * recoveryExposureMultiplier;
                  if (balanceRef.current === null || committed + plannedRecoveryExposure > balanceRef.current ||
                      !canPlaceRecoveryExposure(currentLedger, committed + plannedRecoveryExposure, referenceBalance, activeConfig.recoveryLossLimitPercent)) {
                    autoProposalRef.current = null;
                    autoTradeInFlightRef.current = false;
                    const prepared = autoPendingRowPromiseRef.current;
                    autoPendingRowPromiseRef.current = null;
                    if (prepared) void prepared.then(({ rowId }) => createSupabaseClient().from("trading_contracts").update({
                      status: "error", details: { recovery_sizing: "The calculated stake exceeds available balance or the account loss limit." },
                    }).eq("id", rowId).eq("status", "pending"));
                    void finishAutomaticRun("Recovery paused: the calculated stake exceeds the remaining account risk allowance or available balance. Debt remains saved.", "stopped");
                    return;
                  }
                  void (async () => {
                    const prepared = autoPendingRowPromiseRef.current;
                    if (!prepared) throw new Error("Recovery stake adjustment lost its pending trade record.");
                    const { rowId } = await prepared;
                    const { error } = await createSupabaseClient().from("trading_contracts").update({
                      stake: sized.stake,
                      details: {
                        automated: true, recovery_sized: true, recovery_initial_stake: expected.stake,
                        recovery_net_payout_rate: sized.netPayoutRate, recovery_required_profit: sized.requiredRecoveryProfit,
                        recovery_outstanding_loss: currentLedger.outstandingLoss, recovery_target: currentLedger.recoveryTarget,
                      },
                    }).eq("id", rowId).eq("status", "pending");
                    if (error) throw error;
                    const currentAccount = selectedAccountRef.current;
                    const socket = socketRef.current;
                    if (!currentAccount?.currency || !socket || socket.readyState !== WebSocket.OPEN) throw new Error("Connection lost while requesting the recovery-sized quote.");
                    if (!reserveSharedRequestBudget(1)) throw new Error("Deriv request budget is exhausted; recovery-sized purchase was not sent.");
                    if (activeConfig.burstEnabled) burstStakeRef.current = sized.stake;
                    autoProposalRef.current = { ...expected, stake: sized.stake, recoverySizingAttempted: true };
                    const recoveryRequest = buildDigitProposal({
                      amount: sized.stake, currency: currentAccount.currency, contractType: expected.side,
                      underlyingSymbol: activeConfig.symbol, duration: activeConfig.duration,
                    });
                    socket.send(JSON.stringify({ ...recoveryRequest, req_id: AUTO_PROPOSAL_REQ_ID }));
                    setExecutionMessage("Recovery sizing: requesting a fresh Deriv quote for " + sized.stake.toFixed(2) +
                      " using the actual net payout rate of " + (sized.netPayoutRate * 100).toFixed(1) + "%.");
                  })().catch((error) => {
                    autoProposalRef.current = null;
                    autoTradeInFlightRef.current = false;
                    void finishAutomaticRun(error instanceof Error ? error.message : "Could not request the recovery-sized quote.", "error");
                  });
                  return;
                }
              }
              autoProposalRef.current = null;
              const quote = { id: String(proposal.id), askPrice, payout, receivedAt: Date.now() };
              const proposalDiagnostics: ExecutionDiagnostics = {
                ...expected.executionDiagnostics,
                proposalReceivedAt: new Date().toISOString(),
                proposalResponseTick: currentTickSnapshotRef.current,
                proposalElapsedMs: Math.max(0, Date.now() - Date.parse(expected.executionDiagnostics.proposalRequestedAt)),
              };
              void (async () => {
                // Settlement persistence runs independently. Do not hold up the next
                // valid purchase while the previous result is being written to the database.
                if (!autoRunningRef.current || autoPausedRef.current) {
                  autoTradeInFlightRef.current = false;
                  return;
                }
                const activeConfig = autoConfigRef.current;
                const proposalTick = expected.executionDiagnostics.proposalRequestTick.sequence;
                if (activeConfig?.everyTickEnabled && currentTickSnapshotRef.current.sequence > proposalTick) {
                  const prepared = autoPendingRowPromiseRef.current;
                  autoPendingRowPromiseRef.current = null;
                  if (prepared) {
                    const { rowId } = await prepared;
                    await createSupabaseClient().from("trading_contracts").update({ status: "error", details: { purchase_skipped: activeConfig.everyTickCycleTicks >= activeConfig.everyTickRunBuyLimit ? "The run purchase limit was reached before proposal arrived; stale quote was not purchased." : "Proposal arrived after its tick opportunity; stale quote was not purchased." } }).eq("id", rowId).eq("status", "pending");
                  }
                  autoTradeInFlightRef.current = false;
                  setExecutionMessage(activeConfig.everyTickCycleTicks >= activeConfig.everyTickRunBuyLimit ? "Run purchase limit reached. Late proposal discarded; waiting for settlement." : "Proposal arrived after its tick. Stale quote discarded; waiting for the next tick.");
                  return;
                }
                await submitPurchase(expected.side, quote, expected.stake, true, proposalDiagnostics);
              })().catch((error) => {
                autoTradeInFlightRef.current = false;
                void finishAutomaticRun(error instanceof Error ? error.message : "Could not prepare the next trade.", "error");
              });
            }
          }
          if (data.msg_type === "proposal" && (data.req_id === EVEN_PROPOSAL_REQ_ID || data.req_id === ODD_PROPOSAL_REQ_ID)) {
            const proposal = data.proposal;
            const type: DigitContractType = data.req_id === EVEN_PROPOSAL_REQ_ID ? "DIGITEVEN" : "DIGITODD";
            const askPrice = Number(proposal?.ask_price);
            const payout = Number(proposal?.payout);
            if (proposal?.id && Number.isFinite(askPrice) && Number.isFinite(payout)) {
              setQuotes((current) => {
                const next = { ...current, [type]: { id: String(proposal.id), askPrice, payout, receivedAt: Date.now() } };
                if (next.DIGITEVEN && next.DIGITODD) setRequestingQuotes(false);
                return next;
              });
            } else { setProposalError("Could not get a complete price. Try again."); setRequestingQuotes(false); }
          }
        } catch { /* Ignore non-JSON messages. */ }
      };
    } catch (error) {
      setWsStatus("error");
      setMessage(error instanceof Error ? error.message : "Could not connect your account.");
    }
  }

  async function disconnect() {
    if (autoRunningRef.current) await finishAutomaticRun("Bot stopped because you logged out.");
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
    if (staleSocketTimerRef.current) clearInterval(staleSocketTimerRef.current);
    heartbeatTimerRef.current = null;
    staleSocketTimerRef.current = null;
    if (socketRef.current) intentionallyClosedRef.current.add(socketRef.current);
    socketRef.current?.close();
    socketRef.current = null;
    socketAccountIdRef.current = "";
    await fetch("/api/deriv/auth/logout", { method: "POST" });
    try { await createSupabaseClient().auth.signOut(); } catch { /* Supabase identity may not have been configured. */ }
    onLoginStateChange(false);
    setAccounts([]);
    setAccountId("");
    onBalanceChange("", null, null, null);
    setWsStatus("disconnected");
    derivAppIdRef.current = "";
    sessionIdRef.current = ""; setActiveContractId(""); setExecutionBusy(false); pendingBuyRef.current = null; contractRowRef.current = null; openSubIdRef.current = null; buyGuardRef.current = new BuyAttemptGuard();
    setContracts(null);
    setContractsSymbol("");
    setQuotes({}); setProposalError(""); setRequestingQuotes(false);
    if (statementTimerRef.current) clearTimeout(statementTimerRef.current);
    setMessage("Logged out.");
  }

  async function switchAccount(nextAccountId: string) {
    if (autoRunningRef.current) {
      setExecutionMessage("Stop the bot before switching accounts.");
      return;
    }
    if (pendingBuyRef.current || activeContractRef.current || activeContractId) {
      setExecutionMessage("Finish the current trade before switching accounts.");
      return;
    }
    if (!nextAccountId) return;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
    if (staleSocketTimerRef.current) clearInterval(staleSocketTimerRef.current);
    heartbeatTimerRef.current = null;
    staleSocketTimerRef.current = null;
    if (socketRef.current) intentionallyClosedRef.current.add(socketRef.current);
    socketRef.current?.close();
    socketRef.current = null;
    socketAccountIdRef.current = "";
    setWsStatus("connecting");
    setContracts(null);
    setContractsSymbol("");
    setQuotes({});
    setProposalError("");
    setExecutionMessage("");
    sessionIdRef.current = "";
    balanceRef.current = null;
    lastPersistedBalanceRef.current = null;
    setAccountId(nextAccountId);
    const nextAccount = accounts.find((account) => account.account_id === nextAccountId);
    onBalanceChange(
      nextAccountId,
      nextAccount?.balance ?? null,
      nextAccount?.currency || null,
      nextAccount ? accountTypeLabel(nextAccount.account_type) : null,
    );
    if (nextAccountId) void connectAccountSocket(nextAccountId);
  }

  const loadAccountsRef = useRef(loadAccounts);
  loadAccountsRef.current = loadAccounts;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("login_error");
    const loginCompleted = params.get("login") === "success";
    const chooseAccount = params.get("choose_account") === "1";
    chooseAccountRef.current = chooseAccount;
    if (error || loginCompleted || chooseAccount) {
      window.history.replaceState({}, "", window.location.pathname);
    }
    if (error) {
      setMessage(error);
      onLoginError(error);
      return;
    }
    if (chooseAccount) onChooseAccountRequired();

    void (async () => {
      try {
        const statusResponse = await fetch("/api/deriv/session", { cache: "no-store" });
        if (!statusResponse.ok) {
          setAccounts([]);
          return;
        }
        await loadAccountsRef.current();
      } catch {
        setWsStatus("disconnected");
      }
    })();
  }, [onChooseAccountRequired, onLoginError]);

  useEffect(() => {
    const config = autoConfigRef.current;
    if (autoRunningRef.current && config && config.symbol !== symbol) {
      // The parent only requests a handoff at a clean purchase boundary. Keep
      // this second guard here so a late render can never retarget an in-flight
      // proposal, pending buy, or already-purchased contract.
      if (activeContractRef.current || pendingBuyRef.current || autoTradeInFlightRef.current) {
        setExecutionMessage("Market handoff deferred until the current purchase is fully reconciled.");
        return;
      }
      const previousSymbol = config.symbol;
      config.symbol = symbol;
      config.strategySide = null;
      config.strategyEntryTriggered = false;
      config.strategyLastTickSequence = strategyTickSequence;
      config.oppositeSideConsecutiveCount = 0;
      config.directionWarningActive = false;
      config.directionConfirmTicks = 0;
      config.entryContext = null;
      config.everyTickCycleTicks = 0;
      setEveryTickProgress(0);
      onStrategyDirectionChange(null);

      void recordStrategyEvent("market_handoff", `Strategy market changed from ${previousSymbol} to ${symbol} at a safe settlement boundary. The new market must establish its own 1,000/200/100-tick direction before another entry.`, null, { previous_symbol: previousSymbol, next_symbol: symbol, existing_contracts_unchanged: true });
      setExecutionMessage(`Market handoff: ${symbol}. Establishing its own direction and entry conditions.`);
    }
    setQuotes({}); setProposalError("");
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN && symbol) {
      contractsRef.current = null;
      contractsSymbolRef.current = symbol;
      setContracts(null);
      setContractsSymbol(symbol);
      socket.send(JSON.stringify({ contracts_for: symbol, req_id: CONTRACTS_REQ_ID }));
    }
  }, [symbol, onStrategyDirectionChange]);

  useEffect(() => { setQuotes({}); setProposalError(""); }, [stake, stake2, durationTicks, accountId]);

  useEffect(() => () => {
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
    if (staleSocketTimerRef.current) clearInterval(staleSocketTimerRef.current);
    heartbeatTimerRef.current = null;
    staleSocketTimerRef.current = null;
    if (socketRef.current) intentionallyClosedRef.current.add(socketRef.current);
    socketRef.current?.close();
  }, []);

  marketSymbolRef.current = symbol;
  const selected = accounts.find((account) => account.account_id === accountId);
  accountIdRef.current = accountId;
  selectedAccountRef.current = selected;
  contractsRef.current = contracts;
  contractsSymbolRef.current = contractsSymbol;

  return <section id="manual-execution" className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5 xl:col-span-2">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h3 className="font-semibold">Trading account</h3><p className="mt-1 text-sm text-[var(--muted)]">Choose an account to get started.</p></div>
    </div>
    {accounts.length > 0 && <div className="mt-5 flex flex-wrap gap-3">
      <button onClick={() => void loadAccounts()} disabled={autoRunning} className="rounded-lg border border-[var(--border)] px-4 py-3 text-sm disabled:opacity-50">Refresh accounts</button>
      <button onClick={disconnect} className="rounded-lg border border-[var(--border)] px-4 py-3 text-sm">Disconnect</button>
    </div>}
    {accounts.length > 0 && <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
      <label className="flex flex-col gap-2 text-xs text-[var(--muted)]">ACCOUNT
        <select value={accountId} disabled={wsStatus === "connecting"} onChange={(event) => { void switchAccount(event.target.value); }} className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-3 text-sm text-white disabled:opacity-50">
          <option value="" disabled>Choose an account…</option>
          {accounts.map((account) => <option key={account.account_id} value={account.account_id}>
            {accountTypeLabel(account.account_type)}{account.currency ? ` · ${account.currency}` : ""}
          </option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        {accountId && wsStatus !== "connected" && wsStatus !== "connecting" && <button onClick={() => { void connectAccountSocket(); }} className="rounded-lg border border-emerald-400/40 px-4 py-3 text-sm font-semibold text-emerald-200">{wsStatus === "error" ? "Reconnect" : "Connect"}</button>}
      </div>
    </div>}
    <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] p-3">
      <p className="text-xs font-semibold">TRADE AVAILABILITY · {contractsSymbol || symbol}</p>
      {contracts ? <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
        <p>Even: <strong className={contracts.even ? "text-emerald-300" : "text-rose-300"}>{contracts.even ? "Listed" : "Not listed"}</strong> · {durationTicks} ticks: {contracts.evenDurationRange ? (supportsContractDuration(contracts, "DIGITEVEN", Number(durationTicks)) ? "Within listed range" : "Outside listed range") : contracts.even ? "Verify by proposal" : "Not listed"}</p>
        <p>Odd: <strong className={contracts.odd ? "text-emerald-300" : "text-rose-300"}>{contracts.odd ? "Listed" : "Not listed"}</strong> · {durationTicks} ticks: {contracts.oddDurationRange ? (supportsContractDuration(contracts, "DIGITODD", Number(durationTicks)) ? "Within listed range" : "Outside listed range") : contracts.odd ? "Verify by proposal" : "Not listed"}</p>
      </div> : <p className="mt-2 text-xs text-[var(--muted)]">Connect your account to check which trades are available. This check does not place a trade.</p>}
    </div>
    <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h4 className="text-sm font-semibold">Trade prices</h4><p className="mt-1 text-xs text-[var(--muted)]">Current prices for Even and Odd. Preview only; no trade is placed.</p></div>
        <button onClick={requestProposalQuotes} disabled={requestingQuotes || wsStatus !== "connected" || autoRunning} className="rounded-lg border border-emerald-400/40 px-4 py-2 text-xs font-semibold text-emerald-200 disabled:opacity-50">{requestingQuotes ? "Getting prices…" : "Get prices"}</button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {(["DIGITEVEN", "DIGITODD"] as const).map((type) => {
          const quote = quotes[type];
          return <div key={type} className="rounded-lg border border-[var(--border)] p-3 text-xs">
            <p className="font-semibold">{type === "DIGITEVEN" ? "Even" : "Odd"}</p>
            {quote ? <p className="mt-2">Cost: <strong>{quote.askPrice.toFixed(2)} {selected?.currency}</strong><br />Possible payout: <strong>{quote.payout.toFixed(2)} {selected?.currency}</strong><br /><span className="text-[var(--muted)]">Updated {new Date(quote.receivedAt).toLocaleTimeString()}</span></p> : <p className="mt-2 text-[var(--muted)]">No price yet</p>}
          </div>;
        })}
      </div>
      {proposalError && <p role="alert" className="mt-3 text-xs text-rose-300">{proposalError}</p>}
    </div>
    <div className="mt-4 rounded-lg border border-amber-400/25 bg-[var(--panel-soft)] p-4">
      <div>
        <h4 className="text-sm font-semibold">Trade</h4>
        <p className="mt-1 text-xs text-[var(--muted)]">{autoRunning ? (autoPaused ? "Bot paused · open contracts will still be monitored." : autoConfigRef.current?.everyTickEnabled ? (autoConfigRef.current?.strategyEntryTriggered ? `EVERY TICK · active run · ${everyTickProgress}/${autoConfigRef.current?.everyTickRunBuyLimit ?? 3} purchases.` : "EVERY TICK · waiting for a valid entry · no run is active.") : autoConfigRef.current?.burstEnabled ? "Bot is running · up to 3 contracts per burst." : "Bot is running · one trade at a time.") : activeContractId ? "Automation stopped · monitoring open contracts." : "Automation is stopped · ready to start."}</p>
        {mode === "strategy" && <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[var(--muted)]">Trading direction</span>
            {autoRunning && autoConfigRef.current?.strategySide ? <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-bold text-emerald-300">LOCKED · {autoConfigRef.current.strategySide === "DIGITEVEN" ? "EVEN" : "ODD"}</span> : autoRunning ? <span className="text-xs font-semibold text-amber-300">ANALYZING · NOT LOCKED</span> : <span className="text-xs font-semibold text-[var(--muted)]">NOT LOCKED</span>}
          </div>
          <p className="mt-2 text-xs text-[var(--muted)]">{autoRunning && autoConfigRef.current?.strategySide ? `Automatic purchases stay on ${autoConfigRef.current.strategySide === "DIGITEVEN" ? "EVEN" : "ODD"} until a confirmed direction shift. EVEN and ODD do not alternate.` : "The direction is selected from the initial 1,000-tick analysis after RUN starts."}</p>
          <p className="mt-1 text-xs text-[var(--muted)]">Entry: exactly 3 or 4 consecutive opposite-parity digits, then the first digit on the locked side. Two, five or more are rejected.</p>
        </div>}
        {autoRunning && autoConfigRef.current?.everyTickEnabled && <p className="mt-2 text-xs font-semibold text-sky-300">Pending run · {autoConfigRef.current.strategyEntryTriggered ? "active run has started" : "no run active"} · {autoConfigRef.current.everyTickRunBuyLimit} purchases selected</p>}
      </div>
      <div className="mt-3 flex items-center gap-3">
        {!autoRunning ? (
          <button type="button" aria-label="Run bot" onClick={() => void startAutomaticRun()}
            disabled={executionBusy || !!pendingBuyRef.current || !!activeContractId}
            className="shrink-0 rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-bold text-slate-950 disabled:opacity-40">RUN</button>
        ) : (
          <button type="button" aria-label={autoPaused ? "Resume bot" : "Pause bot"}
            onClick={autoPaused ? resumeAutomaticRun : pauseAutomaticRun}
            className="shrink-0 rounded-lg border border-amber-300 px-4 py-2.5 text-xs font-bold text-amber-100">{autoPaused ? "RESUME" : "PAUSE"}</button>
        )}
        {hasStartedRun && (
          <div className="min-w-0 flex-1" role="progressbar" aria-label="Contract execution progress"
            aria-valuemin={0} aria-valuemax={100}
            aria-valuenow={executionProgress.result ? 100 : executionProgress.ticks === null ? undefined : Math.round(executionProgress.ticks / Math.max(1, executionProgress.duration) * 100)}>
            <div className="h-3 overflow-hidden rounded-full bg-slate-700/70">
              <div className={`h-full rounded-full transition-all duration-300 ${executionProgress.result === "won" ? "bg-emerald-500" : executionProgress.result === "lost" ? "bg-rose-500" : "bg-sky-400"} ${activeContractId && executionProgress.ticks === null ? "w-1/3 animate-pulse" : ""}`}
                style={{ width: activeContractId && executionProgress.ticks === null ? undefined : `${executionProgress.result ? 100 : Math.round((executionProgress.ticks ?? 0) / Math.max(1, executionProgress.duration) * 100)}%` }} />
            </div>
            <p className="mt-1 text-center text-[10px] text-[var(--muted)]">
              {executionProgress.result ? (executionProgress.result === "won" ? "Contract settled · profit" : "Contract settled · loss") : activeContractId ? `Contract progress · ${executionProgress.ticks ?? 0}/${executionProgress.duration} ticks` : mode === "strategy" ? "Waiting for a valid entry · no contract is active" : "Waiting for a contract"}
            </p>
          </div>
        )}
        {autoRunning && <button type="button" aria-label="Stop bot" onClick={() => void finishAutomaticRun("Automation stopped by user.")}
          className="shrink-0 rounded-lg border border-rose-300 px-4 py-2.5 text-xs font-bold text-rose-200">STOP</button>}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <button onClick={() => void executeBuy("DIGITEVEN")}
          disabled={autoRunning || executionBusy || !!activeContractId || wsStatus !== "connected" || !quotes.DIGITEVEN}
          className="rounded-lg bg-emerald-400 px-4 py-3 text-sm font-semibold text-slate-950 disabled:opacity-40">
          Buy Even · {quotes.DIGITEVEN ? quotes.DIGITEVEN.askPrice.toFixed(2) : "Get a price"}
        </button>
        <button onClick={() => void executeBuy("DIGITODD")}
          disabled={autoRunning || executionBusy || !!activeContractId || wsStatus !== "connected" || !quotes.DIGITODD}
          className="rounded-lg bg-sky-400 px-4 py-3 text-sm font-semibold text-slate-950 disabled:opacity-40">
          Buy Odd · {quotes.DIGITODD ? quotes.DIGITODD.askPrice.toFixed(2) : "Get a price"}
        </button>
      </div>
      {activeContractId && <p className="mt-3 text-xs text-emerald-200">Trade in progress. Waiting for the result.</p>}
      {autoRunning && autoConfigRef.current?.everyTickEnabled && autoConfigRef.current.strategyEntryTriggered && <p className="mt-2 text-xs font-semibold text-sky-300">Active run: {everyTickProgress}/{autoConfigRef.current.everyTickRunBuyLimit} purchases · request safety ceiling: 60/80 per rolling minute</p>}
      {executionMessage && <p role="status" className="mt-3 text-xs text-[var(--muted)]">{executionMessage}</p>}
      {executionBusy && (executionMessage.toLowerCase().includes("unclear") || executionMessage.toLowerCase().includes("uncertain") || executionMessage.toLowerCase().includes("blocked")) &&
        <button onClick={() => void reconcileUncertainBuy()} className="mt-2 text-xs text-amber-200 underline">Check trade status</button>}
      <p className="mt-3 text-[11px] text-[var(--muted)]">If a trade result is unclear, SEMA checks before allowing another trade.</p>
    </div>
    <p className="mt-3 text-xs text-[var(--muted)]">Automation requires one start confirmation and stops if the connection is lost.</p>
    {message && <p role="status" className="mt-3 text-sm text-[var(--muted)]">{message}</p>}
  </section>;
}
