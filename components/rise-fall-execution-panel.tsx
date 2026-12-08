"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  buildRiseFallBuy, buildRiseFallProposal, findMatchingRiseFallBuy, hasRecentBuyAfterAttempt, isRiseFallContractSettled,
  parseAvailableRiseFallContracts, riseFallResult, supportsRiseFallDuration,
  type AvailableRiseFallContracts, type RiseFallDirection,
} from "@/lib/rise-fall-trading";

type Account = { account_id: string; account_type: string; currency: string; balance?: number };
type PendingTrade = { rowId: string; sessionId: string; direction: RiseFallDirection; contractType: "PUT" | "CALL"; stake: number; duration: number; appId: number | null; accountId: string; proposalId: string; price: number; sentAt: number };
type ProposalAttempt = { reqId: number; direction: RiseFallDirection; epoch: number; socket: WebSocket; sessionId: string; appId: number | null; accountId: string };
type OpenRiseFallTrade = { rowId: string; sessionId: string; direction: RiseFallDirection; subscriptionId: string };
type DerivMessage = {
  error?: { message?: string };
  msg_type?: string;
  req_id?: number;
  balance?: { balance?: number; currency?: string };
  proposal?: Record<string, unknown>;
  buy?: Record<string, unknown>;
  statement?: { transactions?: Array<Record<string, unknown>> };
  proposal_open_contract?: Record<string, unknown>;
  subscription?: { id?: string | number };
};
type RunCommand = { id: number; action: "start" | "stop" | "pause" | "resume" };
type ExecutionUiState = { started: boolean; running: boolean; paused: boolean; contractOpen: boolean; ticks: number | null; duration: number; result: "won" | "lost" | null };
type Props = {
  symbol: string;
  signal: "RISE" | "FALL" | "WAIT";
  signalEpoch: number;
  signalVersion: number;
  candleRemainingSeconds: number;
  signalIntervalMinutes: number;
  enabled: boolean;
  stake: string;
  stake2: string;
  durationTicks: string;
  targetProfit: string;
  stopLoss: string;
  maxConsecutiveLosses: string;
  runCommand: RunCommand | null;
  onExecutionUiStateChange: (state: ExecutionUiState) => void;
  onRunStateChange: (running: boolean) => void;
  onConnectionStatusChange: (status: "connected" | "connecting" | "error" | "disconnected") => void;
  onLoginStateChange: (loggedIn: boolean) => void;
  onBalanceChange: (accountId: string, balance: number | null, currency: string | null, accountType: "Demo" | "Real" | null) => void;
};
const CONTRACTS_ID = 8101, BUY_ID = 8103, STATEMENT_ID = 8104, OPEN_ID = 8105;

export function RiseFallExecutionPanel({ symbol, signal, signalEpoch, signalVersion, candleRemainingSeconds, signalIntervalMinutes, enabled, stake, stake2, durationTicks, targetProfit, stopLoss, maxConsecutiveLosses, runCommand, onExecutionUiStateChange, onRunStateChange, onConnectionStatusChange, onLoginStateChange, onBalanceChange }: Props) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showAccountPicker, setShowAccountPicker] = useState(false);
  const pendingStartRef = useRef(false);
  const [accountId, setAccountId] = useState("");
  const [connection, setConnection] = useState<"disconnected" | "connecting" | "connected" | "error">("disconnected");
  const [balance, setBalance] = useState<number | null>(null);
  const [currency, setCurrency] = useState("");
  const [available, setAvailable] = useState<AvailableRiseFallContracts | null>(null);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [openContract, setOpenContract] = useState("");
  const [message, setMessage] = useState("Connect a Deriv account to enable Rise/Fall execution.");
  const [lastResult, setLastResult] = useState<"won" | "lost" | "sold" | "expired" | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastSocketMessageAtRef = useRef(0);
  const reconnectAttemptsRef = useRef(0);
  const intentionallyClosedSocketsRef = useRef(new WeakSet<WebSocket>());
  const contractsRequestIdRef = useRef(CONTRACTS_ID);
  const accountRef = useRef<Account | null>(null);
  const availableRef = useRef<AvailableRiseFallContracts | null>(null);
  const sessionRef = useRef("");
  const userRef = useRef("");
  const appIdRef = useRef<number | null>(null);
  const requiredAccountIdRef = useRef("");
  const pendingRef = useRef<PendingTrade | null>(null);
  const rowRef = useRef("");
  const contractRef = useRef("");
  const openSubscriptionRef = useRef("");
  const openTradesRef = useRef(new Map<string, OpenRiseFallTrade>());
  const burstRemainingRef = useRef(0);
  const burstStakeRef = useRef(0.35);
  const burstEpochRef = useRef(0);
  const burstDirectionRef = useRef<RiseFallDirection>("RISE");
  const lastSignalRef = useRef(0);
  const candleRemainingRef = useRef(candleRemainingSeconds);
  const signalEpochRef = useRef(signalEpoch);
  const signalVersionRef = useRef(signalVersion);
  useEffect(() => {
    candleRemainingRef.current = candleRemainingSeconds;
    signalEpochRef.current = signalEpoch;
    signalVersionRef.current = signalVersion;
    if (burstEpochRef.current && signalEpoch !== burstEpochRef.current) burstRemainingRef.current = 0;
  }, [candleRemainingSeconds, signalEpoch, signalVersion]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const proposalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const proposalAttemptRef = useRef<ProposalAttempt | null>(null);
  const nextRequestIdRef = useRef(8200);
  const runningRef = useRef(false);
  const pausedRef = useRef(false);
  const profitRef = useRef(0);
  const lossesRef = useRef(0);
  const configRef = useRef({ stake: 0.35, baseStake: 0.35, secondStake: 0.70, duration: 1, target: null as number | null, stop: null as number | null, maxLosses: 2 });
  const settledRef = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [burstContinue, setBurstContinue] = useState(0);
  const [recoveryRequired, setRecoveryRequired] = useState(false);
  const lastCommandIdRef = useRef(0);
  const commandHandlersRef = useRef<{ start: () => void; stop: () => void; pause: () => void; resume: () => void }>({
    start: () => {}, stop: () => {}, pause: () => {}, resume: () => {},
  });

  const setRun = useCallback((value: boolean) => {
    runningRef.current = value;
    setRunning(value);
    onRunStateChange(value);
  }, [onRunStateChange]);
  const setPause = useCallback((value: boolean) => { pausedRef.current = value; setPaused(value); }, []);

  async function loadAccounts() {
    try {
      const response = await fetch("/api/deriv/accounts", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Could not load Deriv accounts.");
      const root = payload.data ?? payload;
      const rows = Array.isArray(root) ? root : Array.isArray(root.accounts) ? root.accounts : [];
      const parsed = rows.map((item: Record<string, unknown>) => ({
        account_id: String(item.account_id ?? item.accountId ?? item.id ?? ""),
        account_type: String(item.account_type ?? item.type ?? "unknown"),
        currency: String(item.currency ?? ""),
        balance: typeof item.balance === "number" ? item.balance : undefined,
      })).filter((item: Account) => item.account_id);
      setAccounts(parsed);
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Sign in to connect a Deriv account.");
      userRef.current = user.id;
      onLoginStateChange(true);
      const { data: profile } = await supabase.from("profiles").select("deriv_account_id").eq("user_id", user.id).maybeSingle();
      const saved = String(profile?.deriv_account_id ?? "");
      const chosen = parsed.find((item: Account) => item.account_id === saved) ?? parsed[0] ?? null;
      if (chosen) {
        setAccountId(chosen.account_id); accountRef.current = chosen;
        setBalance(chosen.balance ?? null); setCurrency(chosen.currency ?? "");
      }
      const { data: unresolved } = await supabase.from("trading_contracts")
        .select("id,session_id,deriv_contract_id,contract_type,stake,currency,details,created_at,status")
        .eq("user_id", user.id).eq("strategy_type", "rise_fall").in("status", ["pending", "open"])
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (unresolved) {
        const unresolvedDetails = (unresolved.details ?? {}) as Record<string, unknown>;
        requiredAccountIdRef.current = String(unresolvedDetails.account_id ?? saved);
        rowRef.current = unresolved.id; sessionRef.current = unresolved.session_id;
        if (unresolved.status === "open" && unresolved.deriv_contract_id) {
          contractRef.current = String(unresolved.deriv_contract_id);
          setOpenContract(contractRef.current);
          setMessage("An existing Rise/Fall contract needs settlement monitoring. Connect the account to resume monitoring.");
        } else {
          const details = unresolvedDetails;
          const contractType = unresolved.contract_type === "PUT" ? "PUT" : "CALL";
          const direction = contractType === "PUT" ? "RISE" : "FALL";
          pendingRef.current = {
            rowId: unresolved.id, sessionId: unresolved.session_id, direction, contractType,
            stake: Number(unresolved.stake), duration: Number(details.duration_ticks ?? 1), accountId: requiredAccountIdRef.current, appId: details.app_id != null && Number.isSafeInteger(Number(details.app_id)) && Number(details.app_id) > 0 ? Number(details.app_id) : null, proposalId: String(details.proposal_id ?? ""),
            price: Number(details.quote_ask_price ?? 0), sentAt: new Date(unresolved.created_at).getTime(),
          };
          setRecoveryRequired(true);
          setMessage("A previous Rise/Fall purchase is unresolved. Reconnect to reconcile the Deriv statement before RUN.");
        }
      } else { requiredAccountIdRef.current = ""; }
      if (chosen && (!socketRef.current || socketRef.current.readyState !== WebSocket.OPEN)) void connect(chosen.account_id);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load accounts."); }
  }

  async function connect(selectedId = accountId, isRecovery = false) {
    if (!selectedId) { setMessage("Choose a Deriv account first."); return; }
    const requiredAccountId = pendingRef.current?.accountId || requiredAccountIdRef.current;
    if ((pendingRef.current || contractRef.current) && !requiredAccountId) { setMessage("The original Deriv account for this unresolved trade cannot be verified. Do not switch accounts; manual reconciliation is required."); return; }
    if (requiredAccountId && selectedId !== requiredAccountId) { setMessage("This unresolved Rise/Fall trade belongs to Deriv account " + requiredAccountId + ". Reconnect to that same account to reconcile it safely."); return; }
    if (runningRef.current && !isRecovery) { setMessage("The running strategy manages its own connection recovery."); return; }
    if (reconnectTimerRef.current) { clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
    setConnection("connecting");
    onConnectionStatusChange("connecting");
    try {
      const supabase = createClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error("Your SEMA login has expired. Sign in again.");
      userRef.current = user.id;
      const link = await fetch("/api/deriv/identity-link", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: selectedId }), cache: "no-store",
      });
      const linkData = await link.json();
      if (!link.ok || !linkData.ok) throw new Error(linkData.error ?? "Could not save the selected account.");
      const otp = await fetch("/api/deriv/otp", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: selectedId }), cache: "no-store",
      });
      const otpData = await otp.json();
      if (!otp.ok || !otpData.url) throw new Error(otpData.error ?? "Could not open the Deriv trading connection.");
      const returnedAppId = Number(otpData.app_id);
      appIdRef.current = Number.isSafeInteger(returnedAppId) && returnedAppId > 0 ? returnedAppId : null;
      if (pendingRef.current) pendingRef.current = { ...pendingRef.current, appId: appIdRef.current };
      if (socketRef.current) { intentionallyClosedSocketsRef.current.add(socketRef.current); socketRef.current.close(); }
      const socket = new WebSocket(otpData.url);
      socketRef.current = socket;
      setMessage("Connecting to Deriv…");
      socket.onopen = () => {
        if (socketRef.current !== socket) return;
        reconnectAttemptsRef.current = 0;
        lastSocketMessageAtRef.current = Date.now();
        if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = setInterval(() => {
          if (socketRef.current !== socket || socket.readyState !== WebSocket.OPEN) return;
          if (Date.now() - lastSocketMessageAtRef.current > 45000) {
            setMessage("Deriv heartbeat timed out. Reconnecting automatically…");
            socket.close();
            return;
          }
          socket.send(JSON.stringify({ ping: 1 }));
        }, 20000);
        setConnection("connected");
        onConnectionStatusChange("connected");
        socket.send(JSON.stringify({ balance: 1, subscribe: 1 }));
        const contractsReqId = ++contractsRequestIdRef.current;
        socket.send(JSON.stringify({ contracts_for: symbol, req_id: contractsReqId }));
        setMessage("Connected. Checking Rise/Fall availability…");
        if (contractRef.current) socket.send(JSON.stringify({ proposal_open_contract: 1, contract_id: Number(contractRef.current), subscribe: 1, req_id: OPEN_ID }));
      for (const contractId of openTradesRef.current.keys()) socket.send(JSON.stringify({ proposal_open_contract: 1, contract_id: Number(contractId), subscribe: 1, req_id: OPEN_ID }));
        if (pendingRef.current) {
          setBusy(true);
          const pending = pendingRef.current;
          socket.send(JSON.stringify({ statement: 1, action_type: "buy", date_from: Math.max(0, Math.floor(pending.sentAt / 1000) - 10), description: 1, limit: 50, req_id: STATEMENT_ID }));
        }
      };
      socket.onmessage = (event) => {
        if (socketRef.current !== socket) return;
        lastSocketMessageAtRef.current = Date.now();
        let data: DerivMessage;
        try { data = JSON.parse(String(event.data)); } catch { return; }
        if (data.error) {
          const text = String(data.error.message ?? "Deriv API error.");
          if (proposalAttemptRef.current && data.req_id === proposalAttemptRef.current.reqId) {
            if (proposalTimerRef.current) clearTimeout(proposalTimerRef.current);
            proposalAttemptRef.current = null;
            burstRemainingRef.current = 0; setBusy(false); setMessage("Proposal rejected: " + text);
          } else if (data.req_id === BUY_ID && pendingRef.current) {
            const pending = pendingRef.current;
            pendingRef.current = null; burstRemainingRef.current = 0; requiredAccountIdRef.current = "";
            if (timerRef.current) clearTimeout(timerRef.current);
            void createClient().from("trading_contracts").update({ status: "error", details: { buy_error: text } }).eq("id", pending.rowId);
            setBusy(false); setMessage("Deriv rejected the purchase: " + text);
            if (!runningRef.current) void closeSession("stopped", "The pending purchase was rejected after the strategy stopped.");
          } else setMessage(text);
          return;
        }
        if (data.msg_type === "balance" && data.balance) {
          const nextBalance = Number(data.balance.balance);
          const nextCurrency = String(data.balance.currency ?? "");
          if (Number.isFinite(nextBalance)) setBalance(nextBalance);
          setCurrency(nextCurrency);
          const account = accounts.find((item) => item.account_id === selectedId) ?? accountRef.current;
          if (account) {
            accountRef.current = { ...account, currency: nextCurrency, balance: nextBalance };
            onBalanceChange(selectedId, Number.isFinite(nextBalance) ? nextBalance : null, nextCurrency || null,
              account.account_type.toLowerCase().includes("real") ? "Real" : "Demo");
          }
        }
        if (data.msg_type === "contracts_for" && data.req_id === contractsRequestIdRef.current) {
          const parsed = parseAvailableRiseFallContracts(data);
          availableRef.current = parsed; setAvailable(parsed);
          setMessage(parsed.rise && parsed.fall ? "Rise and Fall contracts are available. Configure risk limits before RUN." : "Rise/Fall contracts are not both available for this market.");
        }
        if (proposalAttemptRef.current && data.req_id === proposalAttemptRef.current.reqId && data.msg_type === "proposal" && data.proposal) {
          const attempt = proposalAttemptRef.current;
          proposalAttemptRef.current = null;
          if (proposalTimerRef.current) clearTimeout(proposalTimerRef.current);
          void buyFromProposal(data.proposal, socket, attempt);
        }
        if (data.req_id === BUY_ID && data.buy && pendingRef.current) void recordBuy(data.buy);
        if (data.req_id === STATEMENT_ID && data.msg_type === "statement") void reconcileStatement(data);
        if (data.msg_type === "proposal_open_contract" && data.proposal_open_contract) {
          const contract = data.proposal_open_contract;
          const id = String(contract.contract_id ?? "");
          const tracked = openTradesRef.current.get(id);
          if (tracked && data.subscription?.id != null) {
            tracked.subscriptionId = String(data.subscription.id);
            openTradesRef.current.set(id, tracked);
          }
          if (tracked && isRiseFallContractSettled(contract)) void settle(contract);
          if (id && id === contractRef.current && isRiseFallContractSettled(contract) && !tracked) void settle(contract);
        }
      };
      socket.onerror = () => {
        if (socketRef.current !== socket) return;
        setConnection("error"); onConnectionStatusChange("error");
        setMessage("Connection interrupted. SEMA is attempting automatic recovery.");
        try { socket.close(); } catch { scheduleReconnect(selectedId); }
      };
      socket.onclose = () => {
        if (socketRef.current !== socket) return;
        if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
        setConnection("disconnected");
        onConnectionStatusChange("disconnected");
        if (intentionallyClosedSocketsRef.current.has(socket)) return;
        if (pendingRef.current) setMessage("Connection interrupted during purchase confirmation. Checking the account statement after reconnect; duplicate purchases are blocked.");
        else if (contractRef.current || openTradesRef.current.size > 0) setMessage("Connection interrupted. Reconnecting to resume monitoring open contracts.");
        else if (runningRef.current) setMessage("Connection interrupted. Reconnecting; the strategy is paused from submitting new purchases until recovery.");
        if (runningRef.current || pendingRef.current || contractRef.current || openTradesRef.current.size > 0) scheduleReconnect(selectedId);
      };
    } catch (error) {
      setConnection("error"); onConnectionStatusChange("error");
      setMessage(error instanceof Error ? error.message : "Could not connect to Deriv.");
      if (isRecovery && (runningRef.current || pendingRef.current || contractRef.current || openTradesRef.current.size > 0)) scheduleReconnect(selectedId);
    }
  }

  function scheduleReconnect(selectedId: string) {
    if (reconnectTimerRef.current || !(runningRef.current || pendingRef.current || contractRef.current || openTradesRef.current.size > 0)) return;
    // Keep the active strategy intent and unresolved contract state intact.
    // After repeated failures, continue retrying at the capped interval rather
    // than silently converting a transient outage into a stopped strategy.
    const attempt = reconnectAttemptsRef.current;
    const baseDelay = Math.min(30000, 1000 * (2 ** Math.min(attempt, 5)));
    const delay = Math.round(baseDelay * (0.8 + Math.random() * 0.4));
    reconnectAttemptsRef.current += 1;
    setMessage("Connection recovery attempt " + reconnectAttemptsRef.current + " in progress…");
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      void connect(selectedId, true);
    }, delay);
  }

  async function ensureSession() {
    if (sessionRef.current) return sessionRef.current;
    const supabase = createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) throw new Error("Sign in before starting Rise/Fall.");
    userRef.current = user.id;
    const settings = {
      strategy: "rsi_bollinger_reversal", candle_seconds: signalIntervalMinutes * 60, candle_interval_minutes: signalIntervalMinutes, rsi_period: 14,
      rsi_oversold: 30, rsi_overbought: 70, bollinger_period: 20, bollinger_deviation: 2,
      target_profit: configRef.current.target, stop_loss: configRef.current.stop,
      max_consecutive_losses: configRef.current.maxLosses,
    };
    const { data: botConfig, error: configError } = await supabase.from("bot_configs").upsert({
      user_id: user.id, strategy_type: "rise_fall", name: "Rise/Fall RSI + Bollinger",
      underlying_symbol: symbol, contract_type: null, stake: configRef.current.baseStake, currency,
      duration: configRef.current.duration, duration_unit: "t", amount_basis: "stake",
      operating_mode: "strategy", strategy_settings: settings,
    }, { onConflict: "user_id,strategy_type" }).select("id").single();
    if (configError) throw configError;
    const { data, error: insertError } = await supabase.from("bot_sessions").insert({
      user_id: user.id, bot_config_id: botConfig.id, operating_mode: "strategy", strategy_type: "rise_fall",
      underlying_symbol: symbol, status: "running", start_balance: balance, currency,
      started_at: new Date().toISOString(), metadata: settings,
    }).select("id").single();
    if (insertError) throw insertError;
    sessionRef.current = data.id;
    return data.id;
  }

  async function requestTrade(direction: RiseFallDirection, epoch: number, version: number) {
    const socket = socketRef.current, account = accountRef.current, config = configRef.current;
    if (!runningRef.current || pausedRef.current || candleRemainingRef.current <= 5 || signalEpochRef.current !== epoch || busy || pendingRef.current || !socket || socket.readyState !== WebSocket.OPEN) return;
    const availableNow = availableRef.current;
    if (!availableNow || !(direction === "RISE" ? availableNow.rise : availableNow.fall)) {
      stop("The selected Rise/Fall contract is unavailable on this market."); return;
    }
    // contracts_for duration metadata is not reliable for tick contracts on every market.
    // The exact proposal response is the authoritative duration/price validation; a rejected
    // proposal is never passed to the buy endpoint.
    const plannedExposure = (burstStakeRef.current || config.stake) * (1 + burstRemainingRef.current);
      if (balance === null || plannedExposure > balance || !account?.currency) { stop("The live balance cannot cover the remaining burst purchases or account currency is missing."); return; }
    try {
      setBusy(true);
      lastSignalRef.current = version;
      const orderStake = burstStakeRef.current || config.stake;
      const request = buildRiseFallProposal({ amount: orderStake, currency: account.currency, underlyingSymbol: symbol, duration: config.duration }, direction);
      const sessionId = await ensureSession();
      if (!runningRef.current || pausedRef.current || socketRef.current !== socket || socket.readyState !== WebSocket.OPEN) { setBusy(false); await closeSession("stopped", "Strategy stopped before proposal request."); return; }
      const { error: eventError } = await createClient().from("strategy_events").insert({
        user_id: userRef.current, session_id: sessionId, strategy_type: "rise_fall",
        event_type: "entry_signal_confirmed", signal_side: direction.toLowerCase(),
        message: "RSI and Bollinger trend confirmed; a per-candle pullback or continuous-momentum pattern triggered entry. Repeated sequential entries are allowed while the signal remains valid.",
        event_data: { signal_epoch: epoch, signal_interval_minutes: signalIntervalMinutes, signal_version: version, duration_ticks: config.duration, burst_size: 3, pullback_ticks: 3, confirmation_ticks: 1, candle_entry_cutoff_seconds: 5, rsi_period: 14, bollinger_period: 20, bollinger_deviation: 2 },
      });
      if (eventError) throw eventError;
      const reqId = ++nextRequestIdRef.current;
      const attempt: ProposalAttempt = { reqId, direction, epoch, socket, sessionId, appId: appIdRef.current, accountId: account.account_id };
      proposalAttemptRef.current = attempt;
      socket.send(JSON.stringify({ ...request, req_id: reqId }));
      if (proposalTimerRef.current) clearTimeout(proposalTimerRef.current);
      proposalTimerRef.current = setTimeout(() => {
        if (proposalAttemptRef.current?.reqId !== reqId) return;
        proposalAttemptRef.current = null;
        burstRemainingRef.current = 0; setBusy(false);
        setMessage("Proposal timed out. No purchase was sent; waiting for a fresh signal.");
      }, 8000);
      setMessage("Requesting a fresh " + direction + " proposal…");
    } catch (error) { setBusy(false); stop(error instanceof Error ? error.message : "Could not request proposal."); }
  }

  async function buyFromProposal(proposal: Record<string, unknown>, socket: WebSocket, attempt: ProposalAttempt) {
    const id = String(proposal.id ?? ""), price = Number(proposal.ask_price);
    const account = accountRef.current, direction = attempt.direction;
    if (!id || !Number.isFinite(price) || price <= 0 || !account?.currency || account.account_id !== attempt.accountId || !sessionRef.current || !runningRef.current || pausedRef.current) {
      setBusy(false); setMessage("Proposal is incomplete or the strategy is no longer running."); return;
    }
    if (signalEpochRef.current !== attempt.epoch || candleRemainingRef.current <= 5) {
      setBusy(false); setMessage("Candle entry window closed before the proposal returned. No purchase was sent; waiting for the next candle pattern."); return;
    }
    try {
      const supabase = createClient();
      const contractType = direction === "RISE" ? "PUT" : "CALL";
      const { data: row, error } = await supabase.from("trading_contracts").insert({
        user_id: userRef.current, session_id: sessionRef.current, strategy_type: "rise_fall",
        contract_type: contractType, underlying_symbol: symbol, stake: burstStakeRef.current || configRef.current.stake,
        currency: account.currency, status: "pending",
        details: { strategy: "rsi_bollinger_reversal", direction, proposal_id: id, quote_ask_price: price, signal_epoch: attempt.epoch, duration_ticks: configRef.current.duration, account_id: attempt.accountId, app_id: attempt.appId },
      }).select("id").single();
      if (error) throw error;
      const pending: PendingTrade = { rowId: row.id, sessionId: attempt.sessionId, direction, contractType, stake: burstStakeRef.current || configRef.current.stake, duration: configRef.current.duration, appId: attempt.appId, accountId: attempt.accountId, proposalId: id, price, sentAt: Date.now() };
      if (!runningRef.current || pausedRef.current || signalEpochRef.current !== attempt.epoch || candleRemainingRef.current <= 5 || socketRef.current !== socket || socket.readyState !== WebSocket.OPEN) {
        await supabase.from("trading_contracts").update({ status: "error", details: { purchase_cancelled: "Strategy stopped, candle entry window closed, or connection changed before purchase." } }).eq("id", row.id);
        setBusy(false); return;
      }
      pendingRef.current = pending;
      socket.send(JSON.stringify({ ...buildRiseFallBuy(id, price), req_id: BUY_ID }));
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        if (pendingRef.current !== pending) return;
        if (socket.readyState !== WebSocket.OPEN) { setMessage("Buy is unresolved. Reconnect to check the Deriv statement; another purchase remains blocked."); return; }
        socket.send(JSON.stringify({ statement: 1, action_type: "buy", date_from: Math.max(0, Math.floor(pending.sentAt / 1000) - 10), description: 1, limit: 50, req_id: STATEMENT_ID }));
        setMessage("Buy response timed out. Checking Deriv statement; duplicate purchases are blocked.");
      }, 8000);
      setMessage("Purchase sent. Waiting for Deriv confirmation…");
    } catch (error) {
      setBusy(false); setMessage(error instanceof Error ? error.message : "Could not submit the purchase.");
    }
  }

  async function recordBuy(buy: Record<string, unknown>, recovered = false) {
    const pending = pendingRef.current;
    if (!pending) return;
    const contractId = String(buy.contract_id ?? "");
    if (!/^\d+$/.test(contractId)) { setMessage("Deriv buy confirmation did not contain a contract ID."); return; }
    try {
      const supabase = createClient();
      const transactionId = buy.transaction_id == null ? null : String(buy.transaction_id);
      const { error } = await supabase.from("trading_contracts").update({
        deriv_contract_id: contractId, deriv_transaction_id: transactionId, buy_price: Number(buy.buy_price ?? pending.price),
        payout: Number.isFinite(Number(buy.payout)) ? Number(buy.payout) : null, status: "open",
        purchased_at: new Date().toISOString(), details: { strategy: "rsi_bollinger_reversal", proposal_id: pending.proposalId, direction: pending.direction, duration_ticks: pending.duration, account_id: pending.accountId, app_id: pending.appId, quote_ask_price: pending.price, recovered_from_statement: recovered },
      }).eq("id", pending.rowId);
      if (error) throw error;
      const { data: existingBuy, error: lookupError } = await supabase.from("trade_transactions")
        .select("id").eq("contract_id", pending.rowId).eq("transaction_type", "buy").maybeSingle();
      if (lookupError) throw lookupError;
      const alreadyRecorded = Boolean(existingBuy);
      if (!alreadyRecorded) {
        const { error: txError } = await supabase.from("trade_transactions").insert({
          user_id: userRef.current, session_id: pending.sessionId, contract_id: pending.rowId,
          deriv_transaction_id: transactionId, transaction_type: "buy", amount: -pending.stake,
          currency, balance_after: Number.isFinite(Number(buy.balance_after)) ? Number(buy.balance_after) : balance,
          details: { contract_id: contractId, proposal_id: pending.proposalId, recovered_from_statement: recovered },
        });
        if (txError) throw txError;
      }
      if (timerRef.current) clearTimeout(timerRef.current);
      pendingRef.current = null; setRecoveryRequired(false); requiredAccountIdRef.current = pending.accountId;
      openTradesRef.current.set(contractId, { rowId: pending.rowId, sessionId: pending.sessionId, direction: pending.direction, subscriptionId: "" });
      setOpenContract(Array.from(openTradesRef.current.keys()).join(", ")); setBusy(false);
      socketRef.current?.send(JSON.stringify({ proposal_open_contract: 1, contract_id: Number(contractId), subscribe: 1, req_id: OPEN_ID }));
      setMessage("Burst purchase confirmed (" + openTradesRef.current.size + " open). Monitoring each contract independently.");
      if (burstRemainingRef.current > 0 && runningRef.current && !pausedRef.current &&
          signalEpochRef.current === burstEpochRef.current && candleRemainingRef.current > 5 &&
          socketRef.current?.readyState === WebSocket.OPEN) {
        burstRemainingRef.current -= 1;
        setBurstContinue((value) => value + 1);
      }
    } catch (error) {
      setMessage("Trade was bought, but persistence needs attention: " + (error instanceof Error ? error.message : "database error"));
      stop("Trade persistence failed; automation stopped for safety.");
    }
  }

  async function reconcileStatement(data: DerivMessage) {
    const pending = pendingRef.current;
    if (!pending) return;
    const rows = data.statement?.transactions ?? [];
    const pendingCurrency = accountRef.current?.currency ?? currency;
    const match = findMatchingRiseFallBuy(rows, {
      contractType: pending.contractType, stake: pending.stake,
      sentAtEpoch: Math.floor(pending.sentAt / 1000), currency: pendingCurrency, appId: pending.appId,
    });
    if (match) {
      await recordBuy({ contract_id: match.contract_id, transaction_id: match.transaction_id, buy_price: pending.price, balance_after: match.balance_after }, true);
    } else if (hasRecentBuyAfterAttempt(rows, Math.floor(pending.sentAt / 1000), pending.appId)) {
      if (timerRef.current) clearTimeout(timerRef.current);
      setRecoveryRequired(true); setBusy(true);
      setMessage("A recent Deriv buy exists but could not be matched safely to this proposal. Another purchase remains blocked; reconnect to reconcile again.");
    } else {
      pendingRef.current = null; setRecoveryRequired(false); requiredAccountIdRef.current = "";
      if (timerRef.current) clearTimeout(timerRef.current);
      await createClient().from("trading_contracts").update({ status: "error", details: { reconciliation: "No buy transaction exists after the proposal request." } }).eq("id", pending.rowId);
      setBusy(false); setMessage("No buy transaction was found after the proposal request. A fresh signal may be used.");
      if (!runningRef.current) await closeSession("stopped", "Statement reconciliation confirmed no purchase was made.");
    }
  }

  async function settle(contract: Record<string, unknown>) {
    const id = String(contract.contract_id ?? "");
    const tracked = openTradesRef.current.get(id);
    const rowIdForSettlement = tracked?.rowId ?? (id === contractRef.current ? rowRef.current : "");
    if (!id || settledRef.current.has(id) || !rowIdForSettlement) return;
    const result = riseFallResult(contract);
    const profit = Number(contract.profit), payout = Number(contract.payout);
    if (!Number.isFinite(profit)) { setMessage("Settlement profit is missing. Automation paused for reconciliation."); setRun(false); return; }
    settledRef.current.add(id);
    try {
      const supabase = createClient();
      const rowId = rowIdForSettlement;
      const { data: existingRow, error: detailsError } = await supabase.from("trading_contracts").select("details").eq("id", rowId).single();
      if (detailsError) throw detailsError;
      const existingDetails = (existingRow?.details ?? {}) as Record<string, unknown>;
      const { error } = await supabase.from("trading_contracts").update({
        status: result, profit, payout: Number.isFinite(payout) ? payout : null,
        entry_tick: contract.entry_spot == null ? null : String(contract.entry_spot),
        exit_tick: contract.exit_spot == null ? null : String(contract.exit_spot),
        settled_at: new Date().toISOString(), details: { ...existingDetails, settlement: contract, strategy_type: "rise_fall" },
      }).eq("id", rowId);
      if (error) throw error;
      const { data: existingSettlement, error: settlementLookupError } = await supabase.from("trade_transactions")
        .select("id").eq("contract_id", rowId).eq("transaction_type", "settlement").maybeSingle();
      if (settlementLookupError) throw settlementLookupError;
      if (!existingSettlement) {
        const { error: txError } = await supabase.from("trade_transactions").insert({
          user_id: userRef.current, session_id: sessionRef.current || null, contract_id: rowId,
          transaction_type: "settlement", amount: profit, currency, balance_after: balance,
          details: { contract_id: id, direction: contractTypeDirection(contract), payout, profit, status: result },
        });
        if (txError) throw txError;
      }
      if (tracked?.subscriptionId) socketRef.current?.send(JSON.stringify({ forget: tracked.subscriptionId }));
      openTradesRef.current.delete(id);
      if (id === contractRef.current) { contractRef.current = ""; rowRef.current = ""; }
      setLastResult(result);
      setOpenContract(Array.from(openTradesRef.current.keys()).join(", "));
      if (openTradesRef.current.size === 0 && burstRemainingRef.current === 0) requiredAccountIdRef.current = "";
      profitRef.current += profit;
      if (result === "lost") {
        lossesRef.current += 1;
        configRef.current.stake = configRef.current.secondStake;
      } else if (result === "won") {
        lossesRef.current = 0;
        configRef.current.stake = configRef.current.baseStake;
      }
      if (configRef.current.target !== null && profitRef.current >= configRef.current.target) stop("Target profit reached.");
      else if (configRef.current.stop !== null && profitRef.current <= -configRef.current.stop) stop("Stop loss reached.");
      else if (lossesRef.current >= configRef.current.maxLosses) stop("Maximum consecutive losses reached.");
      else if (runningRef.current && openTradesRef.current.size === 0 && burstRemainingRef.current === 0) {
        if (signalEpochRef.current === burstEpochRef.current && candleRemainingRef.current > 5) {
          lastSignalRef.current = -1;
          setMessage("Burst settled. A fresh burst may start while the current candle signal remains valid.");
        } else {
          lastSignalRef.current = Math.max(lastSignalRef.current, signalVersionRef.current);
          setMessage("Burst settled. Waiting for a fresh signal in the next eligible candle.");
        }
      } else if (!runningRef.current && openTradesRef.current.size === 0) await closeSession("stopped", "Automation stopped by user.");
    } catch (error) {
      settledRef.current.delete(id); setRun(false);
      setMessage("Settlement could not be saved. Automation stopped: " + (error instanceof Error ? error.message : "database error"));
    }
  }

  function contractTypeDirection(contract: Record<string, unknown>) {
    return String(contract.contract_type ?? "") === "PUT" ? "RISE" : "FALL";
  }

  async function closeSession(status: "stopped" | "completed" | "error", reason: string) {
    if (!sessionRef.current) return;
    const id = sessionRef.current;
    const { error } = await createClient().from("bot_sessions").update({
      status, ended_at: new Date().toISOString(), end_balance: balance, stop_reason: reason,
      metadata: { final_profit: profitRef.current, consecutive_losses: lossesRef.current },
    }).eq("id", id);
    if (error) { setMessage("Could not save the Rise/Fall session status: " + error.message); return; }
    sessionRef.current = "";
  }

  function stop(reason: string) {
    setRun(false); setPause(false); setMessage(reason);
    if (!pendingRef.current && !contractRef.current && reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    proposalAttemptRef.current = null;
    if (proposalTimerRef.current) clearTimeout(proposalTimerRef.current);
    if (!pendingRef.current) setBusy(false);
    burstRemainingRef.current = 0;
    if (!contractRef.current && !pendingRef.current && openTradesRef.current.size === 0) void closeSession("stopped", reason);
  }

  async function start() {
    const amount = Number(stake), nextAmount = Number(stake2), ticks = Number(durationTicks), target = targetProfit === "" ? null : Number(targetProfit);
    const stopAmount = stopLoss === "" ? null : Number(stopLoss), max = Number(maxConsecutiveLosses), account = accountRef.current;
    if (busy || proposalAttemptRef.current || pendingRef.current || contractRef.current || openTradesRef.current.size > 0 || sessionRef.current || recoveryRequired) { setMessage("Resolve the previous session, proposal, or open contracts before starting another run."); return; }
    if (!enabled) { setMessage("Open the Rise/Fall strategy tab before running."); return; }
    if (connection !== "connected" || !socketRef.current || socketRef.current.readyState !== WebSocket.OPEN || !available || !account || !currency || balance === null) {
      pendingStartRef.current = true;
      setMessage("Connecting your saved Deriv account and checking this market. RUN will continue automatically when ready.");
      if (accountId && connection !== "connecting" && connection !== "connected") void connect(accountId);
      else if (!accountId && connection !== "connecting") void loadAccounts();
      return;
    }
    if (!Number.isFinite(amount) || amount < 0.35 || !Number.isFinite(nextAmount) || nextAmount < 0.35 || ![1, 5, 10].includes(ticks) || !Number.isSafeInteger(max) || max < 1 || max > 20 ||
      (target !== null && (!Number.isFinite(target) || target <= 0)) || (stopAmount !== null && (!Number.isFinite(stopAmount) || stopAmount <= 0))) {
      setMessage("Check stake, duration, target, stop loss, and consecutive-loss limit."); return;
    }
    if (!available.rise || !available.fall) { setMessage("Rise and Fall are not both available on the selected market."); return; }
    if (balance === null || amount * 3 > balance) { setMessage("The account balance must cover the full 3-contract burst (three times the per-contract stake)."); return; }
    const real = account.account_type.toLowerCase().includes("real");
    if (!window.confirm("Start Rise/Fall RSI + Bollinger strategy on " + (real ? "REAL" : "demo") + " account " + account.account_id + "?\n\n" +
      (real ? "REAL MONEY WILL BE TRADED. " : "") + "Stake per contract: " + amount + " " + currency + "\nBurst: 3 contracts (up to " + (amount * 3).toFixed(2) + " " + currency + " per signal)\nStake 2 after a loss: " + nextAmount + " " + currency + "\nDuration: " + ticks + " tick(s)\nStop after " + max + " consecutive losses.\nAll 3 purchases must be sent within the same forming candle; no new purchase in the final 5 seconds. SEMA waits for all burst contracts to settle before another burst.")) return;
    configRef.current = { stake: amount, baseStake: amount, secondStake: nextAmount, duration: ticks, target, stop: stopAmount, maxLosses: max };
    lastSignalRef.current = signalVersion; profitRef.current = 0; lossesRef.current = 0; burstRemainingRef.current = 0; openTradesRef.current.clear(); setLastResult(null);
    try {
      await ensureSession(); setRun(true); setPause(false);
      setMessage("RUN started. On a confirmed candle signal, SEMA sends a burst of 3 one-tick contracts within that same candle, then waits for all three settlements. No new burst starts in the final 5 seconds.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not start Rise/Fall."); }
  }

  commandHandlersRef.current = {
    start: () => { void start(); },
    stop: () => stop("Automation stopped by user."),
    pause: () => { burstRemainingRef.current = 0; setPause(true); setMessage("Paused. Unsent burst purchases are cancelled; open contracts will still be monitored."); },
    resume: () => { lastSignalRef.current = signalVersion; setPause(false); setMessage("Resumed. Waiting for a valid candle signal before the next burst."); },
  };

  useEffect(() => {
    if (!enabled) {
      if (runCommand) lastCommandIdRef.current = runCommand.id;
      return;
    }
    if (!runCommand || runCommand.id === lastCommandIdRef.current) return;
    lastCommandIdRef.current = runCommand.id;
    commandHandlersRef.current[runCommand.action]();
  }, [enabled, runCommand]);

  useEffect(() => {
    onExecutionUiStateChange({
      started: running || Boolean(openContract) || Boolean(lastResult),
      running, paused, contractOpen: Boolean(openContract), ticks: null,
      duration: Number(durationTicks) || 1,
      result: lastResult === "won" || lastResult === "lost" ? lastResult : null,
    });
  }, [running, paused, openContract, lastResult, durationTicks, onExecutionUiStateChange]);

  useEffect(() => { if (enabled) void loadAccounts(); }, [enabled]);
  useEffect(() => {
    if (!pendingStartRef.current || !enabled || connection !== "connected" || !socketRef.current || socketRef.current.readyState !== WebSocket.OPEN || !available || !accountRef.current || !currency || balance === null) return;
    pendingStartRef.current = false;
    void start();
  }, [enabled, connection, available, accountId, currency, balance, stake, stake2, durationTicks, targetProfit, stopLoss, maxConsecutiveLosses, signalVersion]);
  useEffect(() => {
    const socket = socketRef.current;
    if (!enabled || !symbol || !socket || socket.readyState !== WebSocket.OPEN) return;
    availableRef.current = null;
    setAvailable(null);
    const reqId = ++contractsRequestIdRef.current;
    setMessage("Checking Rise/Fall availability for the selected market…");
    socket.send(JSON.stringify({ contracts_for: symbol, req_id: reqId }));
  }, [symbol, enabled]);
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (proposalTimerRef.current) clearTimeout(proposalTimerRef.current);
    if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
    if (socketRef.current) intentionallyClosedSocketsRef.current.add(socketRef.current);
    socketRef.current?.close();
  }, []);
  useEffect(() => {
    if (burstContinue <= 0 || !enabled || !running || paused || burstRemainingRef.current <= 0 ||
        signalEpochRef.current !== burstEpochRef.current || candleRemainingRef.current <= 5 ||
        busy || pendingRef.current || !socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) return;
    void requestTrade(burstDirectionRef.current, burstEpochRef.current, lastSignalRef.current);
  }, [burstContinue, enabled, running, paused, busy, openContract, signalEpoch, candleRemainingSeconds]);

  useEffect(() => {
    if (!enabled || !running || paused || signal === "WAIT" || !signalEpoch || candleRemainingSeconds <= 5 ||
        signalVersion <= lastSignalRef.current || busy || openTradesRef.current.size > 0 || pendingRef.current || burstRemainingRef.current > 0) return;
    burstEpochRef.current = signalEpoch;
    burstDirectionRef.current = signal;
    burstStakeRef.current = configRef.current.stake;
    burstRemainingRef.current = 2;
    void requestTrade(signal, signalEpoch, signalVersion);
  }, [enabled, running, paused, signal, signalEpoch, signalVersion, candleRemainingSeconds, busy, openContract, symbol]);

  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-2 text-xs"><span>Deriv account</span><strong>{connection === "connected" ? "Connected" : connection === "connecting" ? "Connecting…" : connection === "error" ? "Needs attention" : "Reconnecting…"}</strong></div>
    <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm"><span>{accountId || "Finding your authorized account…"}</span><button type="button" onClick={() => setShowAccountPicker((value) => !value)} disabled={running || Boolean(openContract) || Boolean(pendingRef.current)} className="text-xs font-semibold text-emerald-800 disabled:opacity-50">{showAccountPicker ? "Close" : "Change account"}</button></div>
    {showAccountPicker && <select aria-label="Change Deriv account" className="w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2 text-sm" value={accountId} onChange={(event) => {
      const id = event.target.value; setAccountId(id);
      const selected = accounts.find((item) => item.account_id === id) ?? null;
      accountRef.current = selected; setBalance(selected?.balance ?? null); setCurrency(selected?.currency ?? "");
      setAvailable(null); void connect(id); setShowAccountPicker(false);
    }}>{accounts.map((item) => <option key={item.account_id} value={item.account_id}>{item.account_id} · {item.account_type}</option>)}</select>}
    <div className="rounded-lg bg-[var(--panel-soft)] p-3 text-xs">Balance: <strong>{balance === null ? "—" : balance.toFixed(2) + " " + currency}</strong><br/>Rise: {available?.rise ? "Available · proposal checks duration" : "Not verified"} · Fall: {available?.fall ? "Available · proposal checks duration" : "Not verified"}</div>
    {openContract && <p className="rounded-lg bg-sky-50 p-2 text-xs text-sky-900">Open Deriv contracts: {openContract}. Waiting for every contract in the burst to settle.</p>}
    {recoveryRequired && <p className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">The previous purchase must be reconciled before another RUN.</p>}
    <p role="status" className="rounded-lg border border-[var(--border)] p-3 text-xs leading-5">{message}</p>
  </div>;
}