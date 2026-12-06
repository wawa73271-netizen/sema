"use client";

import { useEffect, useRef, useState } from "react";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { BuyAttemptGuard, buildDigitProposal, buildOpenContractSubscription, buildProposalBuy, parseAvailableDigitContracts, supportsContractDuration, type AvailableDigitContracts, type DigitContractType } from "@/lib/deriv-trading";

type Account = { account_id: string; account_type: string; currency: string; balance?: number };
type ProposalQuote = { id: string; askPrice: number; payout: number; receivedAt: number };
const CONTRACTS_REQ_ID = 9001;
const EVEN_PROPOSAL_REQ_ID = 9101;
const ODD_PROPOSAL_REQ_ID = 9102;
const BUY_REQ_ID = 9201;
const STATEMENT_REQ_ID = 9202;
const OPEN_CONTRACT_REQ_ID = 9203;
const AUTO_PROPOSAL_REQ_ID = 9301;
type PendingBuy = { side: DigitContractType; proposalId: string; price: number; stake: number; currency: string; symbol: string; sentAt: number; rowId: string; sessionId: string; automated: boolean };
type RunCommand = { id: number; action: "start" | "stop" };
type RunConfig = { baseStake: number; currentStake: number; duration: number; mode: "run" | "strategy"; side: DigitContractType; targetProfit: number | null; stopLoss: number | null; symbol: string };
type AutoProposal = { side: DigitContractType; stake: number };
type Props = {
  symbol: string;
  stake: string;
  targetProfit: string;
  stopLoss: string;
  durationTicks: string;
  mode: "run" | "strategy";
  tradeSide: DigitContractType;
  strategySignal: DigitContractType | null;
  latestTickEpoch: number | null;
  runCommand: RunCommand | null;
  onRunStateChange: (running: boolean) => void;
  onBalanceChange: (accountId: string, balance: number | null, currency: string | null) => void;
};

export function DerivAccountPanel({ symbol, stake, targetProfit, stopLoss, durationTicks, mode, tradeSide, strategySignal, latestTickEpoch, runCommand, onRunStateChange, onBalanceChange }: Props) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState("");
  const [authStatus, setAuthStatus] = useState("disconnected");
  const derivAppIdRef = useRef("");
  const [wsStatus, setWsStatus] = useState("disconnected");
  const [identityStatus, setIdentityStatus] = useState("not linked");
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
  const [activeContractId, setActiveContractId] = useState("");
  const [lastBalance, setLastBalance] = useState<number | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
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
  const statementTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const balanceRef = useRef<number | null>(null);
  const lastPersistedBalanceRef = useRef<number | null>(null);
  const autoRunningRef = useRef(false);
  const autoStopInProgressRef = useRef(false);
  const autoConfigRef = useRef<RunConfig | null>(null);
  const autoProposalRef = useRef<AutoProposal | null>(null);
  const autoTradeInFlightRef = useRef(false);
  const consecutiveLossesRef = useRef(0);
  const sessionProfitRef = useRef(0);
  const queuedSignalRef = useRef<{ side: DigitContractType; epoch: number } | null>(null);
  const activeContractRef = useRef("");
  const activeTradeRef = useRef<{ automated: boolean; stake: number; side: DigitContractType } | null>(null);
  const startAutomaticRunRef = useRef<() => Promise<void>>(async () => {});
  const stopAutomaticRunRef = useRef<() => Promise<void>>(async () => {});
  const requestAutomaticProposalRef = useRef<(side: DigitContractType, amount: number) => void>(() => {});

  function setAutomaticRunning(running: boolean) {
    autoRunningRef.current = running;
    setAutoRunning(running);
    onRunStateChange(running);
  }

  async function loadAccounts() {
    if (autoRunningRef.current) {
      setMessage("Stop automation before refreshing or changing the connected account.");
      return;
    }
    setAuthStatus("loading");
    setMessage("");
    try {
      const response = await fetch("/api/deriv/accounts", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Unable to retrieve Deriv accounts.");
      const root = payload.data ?? payload;
      const rows = Array.isArray(root) ? root : Array.isArray(root.accounts) ? root.accounts : [];
      const parsed = rows.map((item: Record<string, unknown>) => ({
        account_id: String(item.account_id ?? item.accountId ?? item.id ?? ""),
        account_type: String(item.account_type ?? item.type ?? "unknown"),
        currency: String(item.currency ?? ""),
        balance: typeof item.balance === "number" ? item.balance : undefined,
      })).filter((item: Account) => item.account_id);
      if (!parsed.length) throw new Error("No Options accounts were returned. Check the Deriv app permissions.");
      setAccounts(parsed);

      const supabase = createSupabaseClient();
      const { data: { user } } = await supabase.auth.getUser();
      const linkedAccountId = typeof user?.app_metadata?.deriv_account_key === "string"
        ? user.app_metadata.deriv_account_key
        : "";
      let accountToConnect = "";
      if (linkedAccountId && parsed.some((item: Account) => item.account_id === linkedAccountId)) {
        setAccountId(linkedAccountId);
        setIdentityStatus("linked");
        accountToConnect = linkedAccountId;
      } else {
        if (user) await supabase.auth.signOut();
        const onlyAccount = parsed.length === 1 ? parsed[0].account_id : "";
        setAccountId(onlyAccount);
        setIdentityStatus("not linked");
        accountToConnect = onlyAccount;
      }
      setAuthStatus("connected");
      const selectedAccount = parsed.find((account: Account) => account.account_id === accountToConnect);
      onBalanceChange(accountToConnect, selectedAccount?.balance ?? null, selectedAccount?.currency || null);
      setMessage(accountToConnect
        ? "Account list retrieved. Connecting the selected Deriv account…"
        : "Choose the Deriv account you want SEMA to connect.");
      if (accountToConnect) void connectAccountSocket(accountToConnect);
    } catch (error) {
      setAuthStatus("error");
      setMessage(error instanceof Error ? error.message : "Could not load accounts.");
    }
  }

  async function ensureSemaIdentity(selectedAccountId: string) {
    const supabase = createSupabaseClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;

    if (user?.app_metadata?.deriv_account_key === selectedAccountId) {
      setIdentityStatus("linked");
      return;
    }

    if (user) {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    }

    setIdentityStatus("linking");
    try {
      const response = await fetch("/api/deriv/identity-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: selectedAccountId }),
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok || !result.email || !result.token_hash) {
        throw new Error(result.error ?? "Could not link your SEMA identity.");
      }
      const { error } = await supabase.auth.verifyOtp({
        email: result.email,
        token_hash: result.token_hash,
        type: "magiclink",
      });
      if (error) throw error;
      setIdentityStatus("linked");
      setMessage(`Connected to Deriv account ${result.account_id}.`);
    } catch (error) {
      setIdentityStatus("error");
      throw error;
    }
  }

  function requestContractCheck(socket: WebSocket, marketSymbol: string) {
    if (socket.readyState !== WebSocket.OPEN || !marketSymbol) return;
    setContracts(null);
    setContractsSymbol(marketSymbol);
    socket.send(JSON.stringify({ contracts_for: marketSymbol, req_id: CONTRACTS_REQ_ID }));
  }

  function requestProposalQuotes() {
    const socket = socketRef.current;
    const amount = Number(stake);
    const duration = Number(durationTicks);
    if (!socket || socket.readyState !== WebSocket.OPEN) { setProposalError("Connect the authenticated Deriv account first."); return; }
    if (!selected?.currency) { setProposalError("Waiting for the selected account currency from the balance subscription."); return; }
    if (!Number.isFinite(amount) || amount < 0.35) { setProposalError("Stake must be at least 0.35 in the selected account currency."); return; }
    if (!contracts || !supportsContractDuration(contracts, "DIGITEVEN", duration) || !supportsContractDuration(contracts, "DIGITODD", duration)) {
      setProposalError(`The selected market has not confirmed ${duration}-tick support for both Even and Odd.`);
      return;
    }
    try {
      const common = { amount, currency: selected.currency, underlyingSymbol: symbol, duration };
      const even = buildDigitProposal({ ...common, contractType: "DIGITEVEN" });
      const odd = buildDigitProposal({ ...common, contractType: "DIGITODD" });
      setQuotes({}); setProposalError(""); setRequestingQuotes(true);
      socket.send(JSON.stringify({ ...even, req_id: EVEN_PROPOSAL_REQ_ID }));
      socket.send(JSON.stringify({ ...odd, req_id: ODD_PROPOSAL_REQ_ID }));
    } catch (error) { setRequestingQuotes(false); setProposalError(error instanceof Error ? error.message : "Could not request proposal quotes."); }
  }

  async function ensureTradingSession(): Promise<string> {
    if (sessionIdRef.current) return sessionIdRef.current;
    const supabase = createSupabaseClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!user) throw new Error("Sign in to SEMA through Deriv before purchasing.");
    const { data, error } = await supabase.from("bot_sessions").insert({
      user_id: user.id, operating_mode: autoConfigRef.current?.mode ?? mode, underlying_symbol: autoConfigRef.current?.symbol ?? symbol, status: "running",
      start_balance: selectedAccountRef.current?.balance ?? balanceRef.current, currency: selectedAccountRef.current?.currency ?? null,
      started_at: new Date().toISOString(),
      metadata: { execution: autoRunningRef.current ? "automatic_run" : "manual_confirmed_buy", duration: autoConfigRef.current?.duration ?? Number(durationTicks), duration_unit: "t", amount_basis: "stake" },
    }).select("id").single();
    if (error) throw error;
    sessionIdRef.current = data.id;
    return data.id;
  }

  async function recordConfirmedBuy(buy: Record<string, unknown>, recovered = false) {
    const pending = pendingBuyRef.current;
    if (!pending) return;
    const contractId = String(buy.contract_id ?? "");
    if (!/^\d+$/.test(contractId)) throw new Error("Deriv confirmed a buy without a valid contract ID.");
    const supabase = createSupabaseClient();
    const buyPrice = Number(buy.buy_price ?? pending.price);
    const payout = Number(buy.payout);
    const transactionId = buy.transaction_id == null ? null : String(buy.transaction_id);
    const { error: contractError } = await supabase.from("trading_contracts").update({
      deriv_contract_id: contractId, deriv_transaction_id: transactionId,
      buy_price: Number.isFinite(buyPrice) ? buyPrice : pending.price,
      payout: Number.isFinite(payout) ? payout : null, status: "open", purchased_at: new Date().toISOString(),
      details: { proposal_id: pending.proposalId, recovered_from_statement: recovered, buy_response: buy },
    }).eq("id", pending.rowId);
    if (contractError) throw contractError;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error("SEMA session expired while recording the purchase.");
    const balanceAfter = Number(buy.balance_after);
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
    if (buyGuardRef.current.currentState === "uncertain") buyGuardRef.current.resolveUncertain(true);
    else if (buyGuardRef.current.currentState === "pending") buyGuardRef.current.confirm();
    pendingBuyRef.current = null;
    if (statementTimerRef.current) clearTimeout(statementTimerRef.current);
    activeTradeRef.current = { automated: pending.automated, stake: pending.stake, side: pending.side };
    activeContractRef.current = contractId;
    setExecutionBusy(false); setActiveContractId(contractId); setExecutionMessage(`Purchase confirmed: contract ${contractId}. Monitoring settlement.`);
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ ...buildOpenContractSubscription(Number(contractId)), req_id: OPEN_CONTRACT_REQ_ID }));
  }

  async function reconcileUncertainBuy() {
    const pending = pendingBuyRef.current;
    const socket = socketRef.current;
    if (!pending) return;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setExecutionMessage("Buy outcome is uncertain. Reconnect and reconcile before attempting another purchase.");
      return;
    }
    if (buyGuardRef.current.currentState === "pending") buyGuardRef.current.markUncertain();
    setExecutionMessage("Buy response not received. Checking Deriv statement; another purchase is blocked.");
    socket.send(JSON.stringify({ statement: 1, action_type: "buy", date_from: Math.max(0, Math.floor(pending.sentAt / 1000) - 10), description: 1, limit: 50, req_id: STATEMENT_REQ_ID }));
  }

  async function submitPurchase(type: DigitContractType, quote: ProposalQuote, amount: number, automated: boolean) {
    const socket = socketRef.current;
    const currentAccount = selectedAccountRef.current;
    if (!automated && autoRunningRef.current) {
      setExecutionMessage("Stop automation before placing a manual purchase.");
      return;
    }
    if (executionBusy || pendingBuyRef.current || activeContractRef.current) {
      if (!automated) setExecutionMessage("Wait for the current contract to settle before another manual purchase.");
      return;
    }
    if (!socket || socket.readyState !== WebSocket.OPEN || socketAccountIdRef.current !== accountIdRef.current) {
      if (automated) void finishAutomaticRun("Deriv connection was lost.", "error");
      else setExecutionMessage("Connect the selected Deriv account before purchasing.");
      return;
    }
    if (!quote || Date.now() - quote.receivedAt > 10_000) { setExecutionMessage("Request a fresh quote before buying. SEMA accepts quotes for 10 seconds."); return; }
    const activeContracts = contractsRef.current;
    const activeSymbol = contractsSymbolRef.current;
    const duration = automated ? autoConfigRef.current?.duration : Number(durationTicks);
    if (!activeContracts || activeSymbol !== (automated ? autoConfigRef.current?.symbol : symbol) ||
      !supportsContractDuration(activeContracts, type, Number(duration))) {
      setExecutionMessage(`This contract is not verified as available for ${duration} ticks on the selected market.`);
      if (automated) void finishAutomaticRun("Selected contract duration is unavailable.", "error");
      return;
    }
    if (!Number.isFinite(amount) || amount < 0.35 || !currentAccount?.currency) {
      setExecutionMessage("A valid stake of at least 0.35 and account currency are required.");
      if (automated) void finishAutomaticRun("Invalid stake or account currency.", "error");
      return;
    }
    if (automated && (balanceRef.current === null || amount > balanceRef.current)) {
      setExecutionMessage("The next stake exceeds the selected account's live balance. Automation stopped.");
      void finishAutomaticRun("Next stake exceeds live account balance.");
      return;
    }
    if (!automated && currentAccount.account_type.toLowerCase().includes("real") &&
      !window.confirm(`You are about to place a REAL ${type === "DIGITEVEN" ? "EVEN" : "ODD"} trade for ${amount} ${currentAccount.currency} on ${symbol}. Continue?`)) return;
    try {
      setExecutionBusy(true); setExecutionMessage("");
      const currentSessionId = await ensureTradingSession();
      if (automated && !autoRunningRef.current) {
        setExecutionBusy(false);
        autoTradeInFlightRef.current = false;
        return;
      }
      const supabase = createSupabaseClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) throw userError ?? new Error("SEMA sign-in is required.");
      const { data: row, error: rowError } = await supabase.from("trading_contracts").insert({
        user_id: user.id, session_id: currentSessionId, contract_type: type, underlying_symbol: automated ? autoConfigRef.current?.symbol : symbol,
        stake: amount, currency: currentAccount.currency, status: "pending",
        details: { proposal_id: quote.id, quote_ask_price: quote.askPrice, quote_received_at: new Date(quote.receivedAt).toISOString(), automated },
      }).select("id").single();
      if (rowError) throw rowError;
      if (automated && !autoRunningRef.current) {
        const { error: cancelError } = await supabase.from("trading_contracts").update({
          status: "error", details: { purchase_cancelled: "Automation stopped before submitting the buy." },
        }).eq("id", row.id);
        if (cancelError) throw cancelError;
        setExecutionBusy(false);
        autoTradeInFlightRef.current = false;
        return;
      }
      buyGuardRef.current.begin();
      pendingBuyRef.current = { side: type, proposalId: quote.id, price: quote.askPrice, stake: amount, currency: currentAccount.currency,
        symbol: automated ? autoConfigRef.current?.symbol ?? symbol : symbol, sentAt: Date.now(), rowId: row.id,
        sessionId: currentSessionId, automated };
      activeTradeRef.current = { automated, stake: amount, side: type };
      socket.send(JSON.stringify({ ...buildProposalBuy(quote.id, quote.askPrice), req_id: BUY_REQ_ID }));
      statementTimerRef.current = setTimeout(() => { void reconcileUncertainBuy(); }, 8000);
      setExecutionMessage(`${automated ? "Automated " : ""}purchase request sent. Waiting for Deriv confirmation.`);
    } catch (error) {
      if (pendingBuyRef.current && buyGuardRef.current.currentState === "pending") {
        buyGuardRef.current.markUncertain();
        setExecutionMessage("Purchase send outcome is uncertain. Reconnect and reconcile before another purchase.");
      } else {
        setExecutionBusy(false);
        setExecutionMessage(error instanceof Error ? error.message : "Could not submit purchase.");
        if (automated) void finishAutomaticRun(error instanceof Error ? error.message : "Could not submit automated purchase.", "error");
      }
    }
  }

  function requestAutomatedProposal(side: DigitContractType, amount: number) {
    const socket = socketRef.current;
    const config = autoConfigRef.current;
    const currentAccount = selectedAccountRef.current;
    if (!autoRunningRef.current || !config || autoTradeInFlightRef.current) return;
    if (!socket || socket.readyState !== WebSocket.OPEN || socketAccountIdRef.current !== accountIdRef.current) {
      void finishAutomaticRun("Deriv connection was lost.", "error");
      return;
    }
    if (balanceRef.current === null || amount > balanceRef.current) {
      setExecutionMessage("The next stake exceeds the selected account's live balance. Automation stopped.");
      void finishAutomaticRun("Next stake exceeds live account balance.");
      return;
    }
    const activeContracts = contractsRef.current;
    if (!currentAccount?.currency || !activeContracts || contractsSymbolRef.current !== config.symbol ||
      !supportsContractDuration(activeContracts, side, config.duration)) {
      void finishAutomaticRun("The selected market or contract duration is not verified as available.", "error");
      return;
    }
    try {
      const request = buildDigitProposal({
        amount, currency: currentAccount.currency, contractType: side, underlyingSymbol: config.symbol, duration: config.duration,
      });
      autoProposalRef.current = { side, stake: amount };
      autoTradeInFlightRef.current = true;
      socket.send(JSON.stringify({ ...request, req_id: AUTO_PROPOSAL_REQ_ID }));
      setExecutionMessage(`Requesting fresh ${side === "DIGITEVEN" ? "Even" : "Odd"} proposal for ${amount.toFixed(2)} ${currentAccount.currency}.`);
    } catch (error) {
      autoTradeInFlightRef.current = false;
      void finishAutomaticRun(error instanceof Error ? error.message : "Could not request an automated proposal.", "error");
    }
  }

  async function finishAutomaticRun(reason: string, status: "stopped" | "completed" | "error" = "stopped") {
    if (!autoRunningRef.current) return;
    autoStopInProgressRef.current = true;
    setAutomaticRunning(false);
    autoConfigRef.current = null;
    autoProposalRef.current = null;
    autoTradeInFlightRef.current = false;
    queuedSignalRef.current = null;
    const sessionId = sessionIdRef.current;
    if (sessionId) {
      try {
        const { error } = await createSupabaseClient().from("bot_sessions").update({
          status, ended_at: new Date().toISOString(), end_balance: balanceRef.current, stop_reason: reason,
        }).eq("id", sessionId);
        if (error) throw error;
      } catch (error) {
        setExecutionMessage(`${reason} Session update failed: ${error instanceof Error ? error.message : "unknown error"}`);
        autoStopInProgressRef.current = false;
        return;
      }
    }
    if (!pendingBuyRef.current && !activeContractRef.current) sessionIdRef.current = "";
    setExecutionMessage(reason);
    autoStopInProgressRef.current = false;
  }

  async function executeBuy(type: DigitContractType) {
    const quote = quotes[type];
    const amount = Number(stake);
    if (!quote) { setExecutionMessage("Request a fresh quote before buying."); return; }
    await submitPurchase(type, quote, amount, false);
  }

  async function startAutomaticRun() {
    if (autoStopInProgressRef.current) {
      setExecutionMessage("Wait for the previous bot session to stop before starting another.");
      return;
    }
    if (autoRunningRef.current || executionBusy || pendingBuyRef.current || activeContractRef.current) {
      setExecutionMessage("Resolve the current purchase or contract before starting automation.");
      return;
    }
    const amount = Number(stake);
    const duration = Number(durationTicks);
    const parsedTarget = targetProfit === "" ? null : Number(targetProfit);
    const parsedStop = stopLoss === "" ? null : Number(stopLoss);
    const currentAccount = selectedAccountRef.current;
    if (!currentAccount || !accountId || wsStatus !== "connected" || socketAccountIdRef.current !== accountId) {
      setExecutionMessage("Authorize and connect a Deriv account before starting the bot.");
      return;
    }
    if (!Number.isFinite(amount) || amount < 0.35 || !Number.isSafeInteger(duration) || duration < 1 || duration > 100) {
      setExecutionMessage("Set a valid stake (minimum 0.35) and duration (1–100 ticks).");
      return;
    }
    if ((parsedTarget !== null && (!Number.isFinite(parsedTarget) || parsedTarget <= 0)) ||
      (parsedStop !== null && (!Number.isFinite(parsedStop) || parsedStop <= 0))) {
      setExecutionMessage("Target profit and stop loss must be positive values or left blank.");
      return;
    }
    if (!contracts || contractsSymbol !== symbol || !supportsContractDuration(contracts, "DIGITEVEN", duration) ||
      !supportsContractDuration(contracts, "DIGITODD", duration)) {
      setExecutionMessage(`The selected market has not confirmed ${duration}-tick support for both Even and Odd.`);
      return;
    }
    if (balanceRef.current === null || amount > balanceRef.current) {
      setExecutionMessage("The starting stake must not exceed the selected account's live balance.");
      return;
    }
    const realAccount = currentAccount.account_type.toLowerCase().includes("real");
    const confirmation = `Start automatic ${mode === "run" ? "RUN" : "Strategy"} trading on ${realAccount ? "REAL" : "demo"} account ${currentAccount.account_id}?\n\n${realAccount ? "REAL MONEY WILL BE TRADED. " : ""}Stake: ${amount} ${currentAccount.currency}\nDuration: ${duration} tick(s)\nMarket: ${symbol}\nMartingale: double after loss; stop after 2 consecutive losses.\n\nNo confirmation will be requested for each trade.`;
    if (!window.confirm(confirmation)) return;

    sessionIdRef.current = "";
    lastPersistedBalanceRef.current = null;
    autoConfigRef.current = {
      baseStake: amount, currentStake: amount, duration, mode, side: tradeSide,
      targetProfit: parsedTarget, stopLoss: parsedStop, symbol,
    };
    autoProposalRef.current = null;
    autoTradeInFlightRef.current = false;
    consecutiveLossesRef.current = 0;
    sessionProfitRef.current = 0;
    queuedSignalRef.current = null;
    setAutomaticRunning(true);
    try {
      await ensureTradingSession();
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
      setExecutionMessage(mode === "run" ? "Automation started." : "Strategy is active and waiting for its next qualifying signal.");
      if (mode === "run") requestAutomatedProposal(tradeSide, amount);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Could not start the bot.";
      if (autoRunningRef.current) await finishAutomaticRun(reason, "error");
      else setExecutionMessage(`Could not finalize the stopped run: ${reason}`);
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
    else void stopAutomaticRunRef.current();
  }, [runCommand]);

  useEffect(() => {
    if (!autoRunningRef.current || autoConfigRef.current?.mode !== "strategy" || latestTickEpoch === null) return;
    const queued = queuedSignalRef.current;
    if (queued && latestTickEpoch > queued.epoch) {
      queuedSignalRef.current = null;
      const config = autoConfigRef.current;
      if (config) requestAutomaticProposalRef.current(queued.side, config.currentStake);
      return;
    }
    if (strategySignal && (!queued || queued.side !== strategySignal)) {
      queuedSignalRef.current = { side: strategySignal, epoch: latestTickEpoch };
    }
  }, [strategySignal, latestTickEpoch]);
  async function settleContract(contract: Record<string, unknown>) {
    const contractId = String(contract.contract_id ?? "");
    if (!contractId || settledContractsRef.current.has(contractId)) return;
    settledContractsRef.current.add(contractId);
    const rowId = contractRowRef.current;
    if (!rowId) return;
    const profit = Number(contract.profit);
    const settledTrade = activeTradeRef.current;
    const payout = Number(contract.payout);
    const status = contract.status === "won" || Number(contract.is_won) === 1 ? "won"
      : contract.status === "lost" || Number(contract.is_lost) === 1 ? "lost"
      : contract.status === "sold" ? "sold" : "expired";
    const settledAt = new Date().toISOString();
    try {
      const supabase = createSupabaseClient();
      const { error } = await supabase.from("trading_contracts").update({
        status, payout: Number.isFinite(payout) ? payout : null, profit: Number.isFinite(profit) ? profit : null,
        entry_tick: contract.entry_spot == null ? null : String(contract.entry_spot),
        exit_tick: contract.exit_spot == null ? null : String(contract.exit_spot),
        settled_at: settledAt, details: { settlement: contract },
      }).eq("id", rowId);
      if (error) throw error;
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("SEMA session expired while recording settlement.");
      const { error: txError } = await supabase.from("trade_transactions").insert({
        user_id: user.id, session_id: sessionIdRef.current || null, contract_id: rowId,
        transaction_type: "settlement", amount: Number.isFinite(profit) ? profit : 0,
        currency: selectedAccountRef.current?.currency ?? "USD", balance_after: balanceRef.current,
        details: { contract_id: contractId, payout, profit, status },
      });
      if (txError) throw txError;
      if (openSubIdRef.current && socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ forget: openSubIdRef.current }));
      openSubIdRef.current = null; setActiveContractId(""); activeContractRef.current = ""; activeTradeRef.current = null;
      autoTradeInFlightRef.current = false;
      setExecutionMessage(`Contract ${contractId} settled: ${status.toUpperCase()} · P/L ${Number.isFinite(profit) ? profit.toFixed(2) : "—"} ${selectedAccountRef.current?.currency ?? ""}.`);
      if (buyGuardRef.current.currentState === "confirmed") buyGuardRef.current.resetAfterSettlement();
      contractRowRef.current = null;
      if (settledTrade?.automated && autoRunningRef.current) {
        const config = autoConfigRef.current;
        if (!config || !Number.isFinite(profit)) {
          await finishAutomaticRun("Could not determine the contract result.", "error");
          return;
        }
        sessionProfitRef.current += profit;
        if (config.targetProfit !== null && sessionProfitRef.current >= config.targetProfit) {
          await finishAutomaticRun(`Target profit reached (${sessionProfitRef.current.toFixed(2)} ${selectedAccountRef.current?.currency ?? ""}).`, "completed");
          return;
        }
        if (config.stopLoss !== null && sessionProfitRef.current <= -config.stopLoss) {
          await finishAutomaticRun(`Stop loss reached (${sessionProfitRef.current.toFixed(2)} ${selectedAccountRef.current?.currency ?? ""}).`, "completed");
          return;
        }
        if (status === "lost") {
          consecutiveLossesRef.current += 1;
          if (consecutiveLossesRef.current >= 2) {
            await finishAutomaticRun("Automation stopped after two consecutive losses.");
            return;
          }
          config.currentStake = settledTrade.stake * 2;
        } else if (status === "won") {
          consecutiveLossesRef.current = 0;
          config.currentStake = config.baseStake;
        } else {
          await finishAutomaticRun(`Automation stopped after an unexpected ${status} settlement.`, "error");
          return;
        }
        if (config.mode === "run") requestAutomatedProposal(config.side, config.currentStake);
      }
      if (settledTrade?.automated && !autoRunningRef.current) sessionIdRef.current = "";
    } catch (error) {
      settledContractsRef.current.delete(contractId);
      setExecutionMessage(error instanceof Error ? error.message : "Could not save contract settlement.");
    }
  }

  async function recoverPersistedExecution() {
    const supabase = createSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data: pending } = await supabase.from("trading_contracts")
      .select("id,session_id,contract_type,underlying_symbol,stake,currency,details,created_at")
      .eq("user_id", user.id).eq("status", "pending").order("created_at", { ascending: false }).limit(1).maybeSingle();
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
        };
        contractRowRef.current = pending.id;
        sessionIdRef.current = pending.session_id;
        buyGuardRef.current = new BuyAttemptGuard();
        buyGuardRef.current.begin();
        buyGuardRef.current.markUncertain();
        setExecutionBusy(true);
        setExecutionMessage("Recovered an unresolved purchase record. Checking Deriv statement before allowing another buy.");
        await reconcileUncertainBuy();
        return;
      }
    }
    const { data: open } = await supabase.from("trading_contracts")
      .select("id,session_id,deriv_contract_id,deriv_transaction_id,stake,currency")
      .eq("user_id", user.id).eq("status", "open").order("purchased_at", { ascending: false }).limit(1).maybeSingle();
    if (open?.deriv_contract_id) {
      const contractId = Number(open.deriv_contract_id);
      if (Number.isSafeInteger(contractId) && contractId > 0) {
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
        contractRowRef.current = open.id;
        sessionIdRef.current = open.session_id;
        activeContractRef.current = String(contractId);
        activeTradeRef.current = { automated: false, stake: Number(open.stake), side: "DIGITEVEN" };
        setActiveContractId(String(contractId));
        socketRef.current?.send(JSON.stringify({ ...buildOpenContractSubscription(contractId), req_id: OPEN_CONTRACT_REQ_ID }));
        setExecutionMessage(`Recovered open contract ${contractId}; monitoring until settlement.`);
      }
    } else {
      activeContractRef.current = "";
      activeTradeRef.current = null;
      setActiveContractId("");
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
    setWsStatus("connecting");
    setContracts(null);
    setMessage("Preparing the selected account…");
    try {
      await ensureSemaIdentity(selectedAccountId);
      setMessage("SEMA sign-in ready. Connecting to Deriv…");
      const response = await fetch("/api/deriv/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: selectedAccountId }),
      });
      const result = await response.json();
      if (!response.ok || !result.url) throw new Error(result.error ?? "Unable to get authenticated WebSocket URL.");
      derivAppIdRef.current = String(result.app_id ?? "");
      socketRef.current?.close();
      const socket = new WebSocket(result.url);
      socketRef.current = socket;
      socketAccountIdRef.current = selectedAccountId;
      socket.onopen = () => {
        setWsStatus("connected");
        socket.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: 1 }));
        requestContractCheck(socket, symbol);
        void recoverPersistedExecution();
      };
      socket.onerror = () => {
        if (socketRef.current !== socket) return;
        setWsStatus("error");
        setMessage("Authenticated WebSocket connection failed.");
        if (autoRunningRef.current) void finishAutomaticRun("Deriv connection failed during automation.", "error");
      };
      socket.onclose = () => {
        if (socketRef.current !== socket) return;
        setWsStatus("disconnected");
        if (autoRunningRef.current) void finishAutomaticRun("Deriv connection closed; automation stopped.", "error");
        if (pendingBuyRef.current) {
          if (buyGuardRef.current.currentState === "pending") buyGuardRef.current.markUncertain();
          setExecutionMessage("Connection lost during a purchase. Outcome unresolved; reconnect to reconcile before another purchase.");
        }
      };
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data));
          if (data.error) {
            const errorMessage = String(data.error.message ?? "Deriv WebSocket error.");
            setMessage(errorMessage);
            if (data.req_id === EVEN_PROPOSAL_REQ_ID || data.req_id === ODD_PROPOSAL_REQ_ID) { setProposalError(errorMessage); setRequestingQuotes(false); }
            if (data.req_id === AUTO_PROPOSAL_REQ_ID) {
              autoProposalRef.current = null;
              autoTradeInFlightRef.current = false;
              setExecutionMessage(`Automated proposal failed: ${errorMessage}`);
              void finishAutomaticRun(`Automated proposal failed: ${errorMessage}`, "error");
            }
            if (data.req_id === BUY_REQ_ID && pendingBuyRef.current) {
              const pending = pendingBuyRef.current; pendingBuyRef.current = null; contractRowRef.current = null; setExecutionBusy(false); buyGuardRef.current = new BuyAttemptGuard();
              activeTradeRef.current = null;
              if (statementTimerRef.current) clearTimeout(statementTimerRef.current);
              void createSupabaseClient().from("trading_contracts").update({ status: "error", details: { buy_error: errorMessage } }).eq("id", pending.rowId);
              setExecutionMessage(errorMessage);
              if (pending.automated) void finishAutomaticRun(`Automated buy rejected: ${errorMessage}`, "error");
            }
          }
          if (data.msg_type === "balance" && data.balance) {
            const currency = String(data.balance.currency ?? "");
            const balance = Number(data.balance.balance);
            if (Number.isFinite(balance)) {
              balanceRef.current = balance; setLastBalance(balance);
              onBalanceChange(selectedAccountId, balance, currency || null);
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
          if (data.msg_type === "contracts_for" && data.req_id === CONTRACTS_REQ_ID) {
            setContracts(parseAvailableDigitContracts(data));
            setContractsSymbol(String(data.echo_req?.contracts_for ?? symbol));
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
                .catch((error) => setExecutionMessage(error instanceof Error ? error.message : "Could not persist recovered purchase."));
            } else if (pending && candidates?.length) {
              setExecutionMessage("A matching buy debit exists, but Deriv's statement did not identify its Even/Odd side. Purchase remains blocked for manual reconciliation.");
            } else if (pending) {
              if (buyGuardRef.current.currentState === "uncertain") buyGuardRef.current.resolveUncertain(false);
              pendingBuyRef.current = null; setExecutionBusy(false);
              if (statementTimerRef.current) clearTimeout(statementTimerRef.current);
              void createSupabaseClient().from("trading_contracts").update({ status: "error", details: { reconciliation: "No matching buy transaction found in Deriv statement." } }).eq("id", pending.rowId);
              setExecutionMessage("Deriv statement shows no matching purchase. You may request a new quote and try again.");
            }
          }
          if (data.msg_type === "proposal_open_contract" && data.proposal_open_contract) {
            const contract = data.proposal_open_contract as Record<string, unknown>;
            if (data.subscription?.id) openSubIdRef.current = String(data.subscription.id);
            if (Number(contract.is_sold) === 1) void settleContract(contract);
          }
          if (data.msg_type === "proposal" && data.req_id === AUTO_PROPOSAL_REQ_ID) {
            const proposal = data.proposal;
            const expected = autoProposalRef.current;
            const askPrice = Number(proposal?.ask_price);
            const payout = Number(proposal?.payout);
            if (!expected || !proposal?.id || !Number.isFinite(askPrice) || !Number.isFinite(payout)) {
              autoProposalRef.current = null;
              autoTradeInFlightRef.current = false;
              void finishAutomaticRun("Deriv returned an incomplete automated proposal.", "error");
            } else {
              autoProposalRef.current = null;
              void submitPurchase(expected.side, { id: String(proposal.id), askPrice, payout, receivedAt: Date.now() }, expected.stake, true);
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
            } else { setProposalError("Deriv returned an incomplete proposal quote."); setRequestingQuotes(false); }
          }
        } catch { /* Ignore non-JSON messages. */ }
      };
    } catch (error) {
      setWsStatus("error");
      setMessage(error instanceof Error ? error.message : "Could not connect the selected Deriv account.");
    }
  }

  async function disconnect() {
    if (autoRunningRef.current) await finishAutomaticRun("Automation stopped because the Deriv account was disconnected.");
    socketRef.current?.close();
    socketRef.current = null;
    socketAccountIdRef.current = "";
    await fetch("/api/deriv/auth/logout", { method: "POST" });
    try { await createSupabaseClient().auth.signOut(); } catch { /* Supabase identity may not have been configured. */ }
    setAccounts([]);
    setAccountId("");
    onBalanceChange("", null, null);
    setAuthStatus("disconnected");
    setWsStatus("disconnected");
    setIdentityStatus("not linked");
    derivAppIdRef.current = "";
    sessionIdRef.current = ""; setActiveContractId(""); setExecutionBusy(false); pendingBuyRef.current = null; contractRowRef.current = null; openSubIdRef.current = null; buyGuardRef.current = new BuyAttemptGuard();
    setContracts(null);
    setContractsSymbol("");
    setQuotes({}); setProposalError(""); setRequestingQuotes(false);
    if (statementTimerRef.current) clearTimeout(statementTimerRef.current);
    setMessage("Deriv session and SEMA sign-in disconnected.");
  }

  async function switchAccount(nextAccountId: string) {
    if (autoRunningRef.current) {
      setExecutionMessage("Stop automation before switching accounts.");
      return;
    }
    if (pendingBuyRef.current || activeContractRef.current || activeContractId) {
      setExecutionMessage("Finish or reconcile the current contract before switching accounts.");
      return;
    }
    if (!nextAccountId) return;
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
    onBalanceChange(nextAccountId, nextAccount?.balance ?? null, nextAccount?.currency || null);
    setIdentityStatus("not linked");
    try {
      await createSupabaseClient().auth.signOut();
    } catch {
      // A missing or already-cleared Supabase identity is safe to ignore.
    }
    if (nextAccountId) void connectAccountSocket(nextAccountId);
  }

  const loadAccountsRef = useRef(loadAccounts);
  loadAccountsRef.current = loadAccounts;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("deriv_error");
    const connected = params.get("deriv_connected") === "1";
    if (error || connected) {
      window.history.replaceState({}, "", window.location.pathname);
    }
    if (error) {
      setAuthStatus("error");
      setMessage(error);
      return;
    }

    void (async () => {
      try {
        const statusResponse = await fetch("/api/deriv/session", { cache: "no-store" });
        if (!statusResponse.ok) {
          setAuthStatus("disconnected");
          setAccounts([]);
          return;
        }
        setAuthStatus("loading");
        await loadAccountsRef.current();
      } catch {
        setAuthStatus("disconnected");
      }
    })();
  }, []);

  useEffect(() => {
    setQuotes({}); setProposalError("");
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN && symbol) {
      setContracts(null);
      setContractsSymbol(symbol);
      socket.send(JSON.stringify({ contracts_for: symbol, req_id: CONTRACTS_REQ_ID }));
    }
  }, [symbol]);

  useEffect(() => { setQuotes({}); setProposalError(""); }, [stake, durationTicks, accountId]);

  useEffect(() => () => socketRef.current?.close(), []);

  const selected = accounts.find((account) => account.account_id === accountId);
  accountIdRef.current = accountId;
  selectedAccountRef.current = selected;
  contractsRef.current = contracts;
  contractsSymbolRef.current = contractsSymbol;

  return <section id="manual-execution" className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5 xl:col-span-2">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h3 className="font-semibold">Deriv authorization</h3><p className="mt-1 text-sm text-[var(--muted)]">Choose an account; SEMA links and connects it automatically.</p></div>
      <span className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs">{authStatus.toUpperCase()}</span>
    </div>
    <div className="mt-5 flex flex-wrap gap-3">
      <a href="/api/deriv/auth/start" aria-disabled={autoRunning} onClick={(event) => {
        if (autoRunning) { event.preventDefault(); setMessage("Stop automation before authorizing or changing the connected account."); }
      }} className={`rounded-lg bg-emerald-400 px-4 py-3 text-sm font-semibold text-slate-950 ${autoRunning ? "pointer-events-none opacity-50" : ""}`}>Authorize with Deriv</a>
      <button onClick={() => void loadAccounts()} disabled={autoRunning} className="rounded-lg border border-[var(--border)] px-4 py-3 text-sm disabled:opacity-50">Refresh accounts</button>
      <button onClick={disconnect} className="rounded-lg border border-[var(--border)] px-4 py-3 text-sm">Disconnect</button>
    </div>
    {accounts.length > 0 && <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
      <label className="flex flex-col gap-2 text-xs text-[var(--muted)]">DERIV OPTIONS ACCOUNT
        <select value={accountId} disabled={wsStatus === "connecting"} onChange={(event) => { void switchAccount(event.target.value); }} className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-3 text-sm text-white disabled:opacity-50">
          <option value="" disabled>Choose an account…</option>
          {accounts.map((account) => <option key={account.account_id} value={account.account_id}>{account.account_id} · {account.account_type} · {account.currency || "Currency unavailable"}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        {accountId && wsStatus !== "connected" && wsStatus !== "connecting" && <button onClick={() => { void connectAccountSocket(); }} className="rounded-lg border border-emerald-400/40 px-4 py-3 text-sm font-semibold text-emerald-200">{wsStatus === "error" ? "Retry connection" : "Connect account"}</button>}
      </div>
    </div>}
    {selected && <p className="mt-3 text-xs text-[var(--muted)]">Currency: <strong className="text-white">{selected.currency || "Awaiting balance subscription"}</strong> · Account type: {selected.account_type}{selected.balance !== undefined ? ` · Balance: ${selected.balance.toFixed(2)} ${selected.currency}` : ""}</p>}
    <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] p-3">
      <p className="text-xs font-semibold">DIGIT CONTRACT AVAILABILITY · {contractsSymbol || symbol}</p>
      {contracts ? <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
        <p>Even: <strong className={contracts.even ? "text-emerald-300" : "text-rose-300"}>{contracts.even ? "Listed" : "Not listed"}</strong> · {durationTicks} tick(s): {supportsContractDuration(contracts, "DIGITEVEN", Number(durationTicks)) ? "Supported" : "Not confirmed"}</p>
        <p>Odd: <strong className={contracts.odd ? "text-emerald-300" : "text-rose-300"}>{contracts.odd ? "Listed" : "Not listed"}</strong> · {durationTicks} tick(s): {supportsContractDuration(contracts, "DIGITODD", Number(durationTicks)) ? "Supported" : "Not confirmed"}</p>
      </div> : <p className="mt-2 text-xs text-[var(--muted)]">Connect the authenticated WebSocket to check DIGITEVEN and DIGITODD for the selected market. This check does not place an order.</p>}
    </div>
    <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h4 className="text-sm font-semibold">Live proposal preview</h4><p className="mt-1 text-xs text-[var(--muted)]">Fresh {durationTicks}-tick stake quotes for Even and Odd. Preview only — no purchase is made.</p></div>
        <button onClick={requestProposalQuotes} disabled={requestingQuotes || wsStatus !== "connected" || autoRunning} className="rounded-lg border border-emerald-400/40 px-4 py-2 text-xs font-semibold text-emerald-200 disabled:opacity-50">{requestingQuotes ? "Requesting quotes…" : "Preview Even / Odd prices"}</button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {(["DIGITEVEN", "DIGITODD"] as const).map((type) => {
          const quote = quotes[type];
          return <div key={type} className="rounded-lg border border-[var(--border)] p-3 text-xs">
            <p className="font-semibold">{type === "DIGITEVEN" ? "Even" : "Odd"}</p>
            {quote ? <p className="mt-2">Stake cost: <strong>{quote.askPrice.toFixed(2)} {selected?.currency}</strong><br />Potential payout: <strong>{quote.payout.toFixed(2)} {selected?.currency}</strong><br /><span className="text-[var(--muted)]">Quote received {new Date(quote.receivedAt).toLocaleTimeString()}</span></p> : <p className="mt-2 text-[var(--muted)]">No current quote</p>}
          </div>;
        })}
      </div>
      {proposalError && <p role="alert" className="mt-3 text-xs text-rose-300">{proposalError}</p>}
    </div>
    <div className="mt-4 rounded-lg border border-amber-400/25 bg-[var(--panel-soft)] p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h4 className="text-sm font-semibold">Contract execution</h4><p className="mt-1 text-xs text-[var(--muted)]">{autoRunning ? "Automation active · one open contract at a time." : "Manual purchase confirmation · one unresolved purchase at a time."}</p></div><div className="flex flex-wrap items-center gap-2"><span className="text-xs text-[var(--muted)]">Balance: {lastBalance === null ? "—" : `${lastBalance.toFixed(2)} ${selected?.currency ?? ""}`}</span><button type="button" aria-label={autoRunning ? "Stop bot" : "Run bot"} onClick={() => void (autoRunning ? finishAutomaticRun("Automation stopped by user.") : startAutomaticRun())} disabled={!autoRunning && (executionBusy || !!pendingBuyRef.current || !!activeContractId)} className={`rounded-lg px-3 py-2 text-xs font-bold ${autoRunning ? "border border-rose-300 text-rose-200" : "bg-emerald-400 text-slate-950 disabled:opacity-40"}`}>{autoRunning ? "Stop" : "Run"}</button></div></div><div className="mt-3 grid gap-2 sm:grid-cols-2"><button onClick={() => void executeBuy("DIGITEVEN")} disabled={autoRunning || executionBusy || !!activeContractId || wsStatus !== "connected" || !quotes.DIGITEVEN} className="rounded-lg bg-emerald-400 px-4 py-3 text-sm font-semibold text-slate-950 disabled:opacity-40">Buy Even · {quotes.DIGITEVEN ? quotes.DIGITEVEN.askPrice.toFixed(2) : "Quote needed"}</button><button onClick={() => void executeBuy("DIGITODD")} disabled={autoRunning || executionBusy || !!activeContractId || wsStatus !== "connected" || !quotes.DIGITODD} className="rounded-lg bg-sky-400 px-4 py-3 text-sm font-semibold text-slate-950 disabled:opacity-40">Buy Odd · {quotes.DIGITODD ? quotes.DIGITODD.askPrice.toFixed(2) : "Quote needed"}</button></div>{activeContractId && <p className="mt-3 text-xs text-emerald-200">Monitoring Deriv contract {activeContractId} until settlement.</p>}{executionMessage && <p role="status" className="mt-3 text-xs text-[var(--muted)]">{executionMessage}</p>}{executionBusy && (executionMessage.toLowerCase().includes("uncertain") || executionMessage.toLowerCase().includes("remains blocked")) && <button onClick={() => void reconcileUncertainBuy()} className="mt-2 text-xs text-amber-200 underline">Recheck Deriv statement</button>}<p className="mt-3 text-[11px] text-[var(--muted)]">A buy uses a fresh proposal and ask-price limit. If confirmation is lost, SEMA checks the Deriv statement and blocks another buy until resolved. Purchases and settlement results are saved to your signed-in Supabase account.</p></div>
    <p className="mt-3 text-xs text-[var(--muted)]">SEMA identity: {identityStatus}. Each selected Deriv account currently has its own SEMA identity. Authenticated WebSocket: {wsStatus}. Automation requires one start confirmation and stops on disconnect.</p>
    {message && <p role="status" className="mt-3 text-sm text-[var(--muted)]">{message}</p>}
  </section>;
}
