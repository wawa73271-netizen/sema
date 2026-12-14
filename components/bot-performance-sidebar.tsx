"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Tab = "summary" | "transactions" | "journal";
type Performance = {
  contracts_total: number;
  contracts_won: number;
  contracts_lost: number;
  contracts_open: number;
  total_stake: number;
  total_payout: number;
  total_profit: number;
  currency: string | null;
};
type Transaction = {
  id: string;
  transaction_type: string;
  amount: number;
  currency: string;
  occurred_at: string;
  balance_after: number | null;
};
type JournalEvent = {
  id: string;
  event_type: string;
  message: string | null;
  signal_side: string | null;
  created_at: string;
};

const EMPTY_PERFORMANCE: Performance = {
  contracts_total: 0,
  contracts_won: 0,
  contracts_lost: 0,
  contracts_open: 0,
  total_stake: 0,
  total_payout: 0,
  total_profit: 0,
  currency: null,
};

type Props = { running: boolean; paused: boolean; started: boolean; contractOpen: boolean; ticks: number | null; duration: number; result: "won" | "lost" | null; marketSignal: "DIGITEVEN" | "DIGITODD" | "RISE" | "FALL" | null; observedTicks: number; observedTarget?: number; observedUnit?: string; accountBalance: number | null; accountCurrency: string | null; recoveryDebt: number; recoveryStatus: "clear" | "pending" | "paused"; recoveryTargetRemaining: number | null; recoveryEnabled: boolean; onStartRun: () => void; onStopRun: () => void; onTogglePause: () => void };

function amount(value: number, currency: string | null) {
  return `${Number(value ?? 0).toFixed(2)} ${currency ?? ""}`.trim();
}

function dateTime(value: string) {
  return new Date(value).toLocaleString();
}

export function BotPerformanceSidebar({ running, paused, started, contractOpen, ticks, duration, result, marketSignal, observedTicks, observedTarget = 1000, observedUnit = "ticks", accountBalance, accountCurrency, recoveryDebt, recoveryStatus, recoveryTargetRemaining, recoveryEnabled, onStartRun, onStopRun, onTogglePause }: Props) {
  const signalName = marketSignal === "DIGITEVEN" ? "EVEN" : marketSignal === "DIGITODD" ? "ODD" : marketSignal ?? "WAIT";
  const signalLetter = marketSignal === "DIGITEVEN" ? "E" : marketSignal === "DIGITODD" ? "O" : marketSignal === "RISE" ? "R" : marketSignal === "FALL" ? "F" : "·";
  const isEvenSignal = marketSignal === "DIGITEVEN" || marketSignal === "RISE";
  const isOddSignal = marketSignal === "DIGITODD" || marketSignal === "FALL";
  const signalProgress = Math.min(observedTicks, observedTarget) / Math.max(1, observedTarget) * 100;
  const [collapsed, setCollapsed] = useState(false);
  const [collapsePreferenceLoaded, setCollapsePreferenceLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>("summary");
  const [performance, setPerformance] = useState(EMPTY_PERFORMANCE);
  const [runs, setRuns] = useState(0);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [journal, setJournal] = useState<JournalEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    setCollapsed(window.localStorage.getItem("sema-performance-sidebar-collapsed") === "true");
    setCollapsePreferenceLoaded(true);
  }, []);

  useEffect(() => {
    if (collapsePreferenceLoaded) {
      window.localStorage.setItem("sema-performance-sidebar-collapsed", String(collapsed));
    }
  }, [collapsed, collapsePreferenceLoaded]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setMessage("");
    try {
      const supabase = createClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      if (!user) {
        setPerformance(EMPTY_PERFORMANCE);
        setRuns(0);
        setTransactions([]);
        setJournal([]);
        setMessage("Login to view your activity.");
        return;
      }

      const [performanceResult, runsResult, transactionsResult, journalResult] = await Promise.all([
        supabase.from("bot_performance")
          .select("contracts_total,contracts_won,contracts_lost,contracts_open,total_stake,total_payout,total_profit,currency"),
        supabase.from("bot_sessions").select("id", { count: "exact", head: true }),
        supabase.from("trade_transactions")
          .select("id,transaction_type,amount,currency,occurred_at,balance_after")
          .order("occurred_at", { ascending: false }).limit(30),
        supabase.from("strategy_events")
          .select("id,event_type,message,signal_side,created_at")
          .order("created_at", { ascending: false }).limit(30),
      ]);
      if (performanceResult.error) throw performanceResult.error;
      if (runsResult.error) throw runsResult.error;
      if (transactionsResult.error) throw transactionsResult.error;
      if (journalResult.error) throw journalResult.error;

      const rows = (performanceResult.data ?? []) as Performance[];
      setPerformance(rows.reduce((total, row) => ({
        contracts_total: total.contracts_total + Number(row.contracts_total ?? 0),
        contracts_won: total.contracts_won + Number(row.contracts_won ?? 0),
        contracts_lost: total.contracts_lost + Number(row.contracts_lost ?? 0),
        contracts_open: total.contracts_open + Number(row.contracts_open ?? 0),
        total_stake: total.total_stake + Number(row.total_stake ?? 0),
        total_payout: total.total_payout + Number(row.total_payout ?? 0),
        total_profit: total.total_profit + Number(row.total_profit ?? 0),
        currency: total.currency ?? row.currency,
      }), EMPTY_PERFORMANCE));
      setRuns(runsResult.count ?? 0);
      setTransactions((transactionsResult.data ?? []) as Transaction[]);
      setJournal((journalResult.data ?? []) as JournalEvent[]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load bot activity.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    let subscription: { unsubscribe: () => void } | undefined;
    try {
      const { data } = createClient().auth.onAuthStateChange(() => {
        window.setTimeout(() => { void refresh(); }, 0);
      });
      subscription = data.subscription;
    } catch {
      setMessage("App setup is incomplete.");
      setLoading(false);
    }
    return () => subscription?.unsubscribe();
  }, [refresh]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => { void refresh(); }, 10_000);
    return () => window.clearInterval(timer);
  }, [refresh, running]);

  if (collapsed) {
    return <aside className="bot-performance-sidebar bot-performance-collapsed">
      <button type="button" onClick={() => setCollapsed(false)} aria-label={`Expand performance panel. Background signal: ${signalName}`} aria-expanded="false" title="Expand performance panel">
        <span className={`block size-3 rounded-full ${isEvenSignal ? "bg-emerald-500" : isOddSignal ? "bg-sky-500" : "bg-amber-400"}`} />
      </button>
    </aside>;
  }

  return <aside className="bot-performance-sidebar">
    <div className="bot-performance-topbar">
      {!running && (!started || !contractOpen) ? <button type="button" className="bot-performance-run" onClick={onStartRun} title="Start the configured bot">
        <span aria-hidden="true">▶</span> RUN
      </button> : running ? <button type="button" className="bot-performance-run" onClick={onTogglePause} title={paused ? "Resume automation" : "Pause automation"}>
        {paused ? "RESUME" : "PAUSE"}
      </button> : <span className="bot-performance-run" aria-label="Automation stopped">STOPPED</span>}
      <div className="bot-performance-speed">
        <span><small>Automation</small><strong>{running ? (paused ? "PAUSED" : "RUNNING") : contractOpen ? "SETTLING" : "STOPPED"}</strong></span>
      </div>
      {running && <button type="button" className="bot-performance-run" onClick={onStopRun} title="Stop new purchases">STOP</button>}
      <button type="button" className="bot-performance-collapse" onClick={() => setCollapsed(true)} aria-label="Collapse performance panel" aria-expanded="true" title="Collapse performance panel">›</button>
    </div>
    <section aria-label="Background market signal" className="mx-3 mb-3 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className={`grid size-9 place-items-center rounded-full text-lg font-black text-white ${isEvenSignal ? "bg-emerald-500" : isOddSignal ? "bg-sky-500" : "bg-amber-400"}`}>
            {signalLetter}
          </span>
          <div className="leading-tight">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">Market signal</p>
            <p className="text-sm font-extrabold">{signalName}</p>
          </div>
        </div>
        <span aria-label={observedTicks >= observedTarget ? "Analysis window ready" : `Collecting ${observedUnit}`} className={`size-2.5 rounded-full ${observedTicks >= observedTarget ? marketSignal ? "bg-emerald-500" : "bg-amber-400" : "bg-slate-400"}`} />
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full bg-sky-500 transition-all" style={{ width: `${signalProgress}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-[var(--muted)]">
        <span>{observedTicks >= observedTarget ? marketSignal ? "Signal active" : "No signal" : "Collecting"}</span>
        <span>{Math.min(observedTicks, observedTarget).toLocaleString()}/{observedTarget.toLocaleString()} {observedUnit}</span>
      </div>
    </section>
    {started && <div className="px-3 pb-3">
      <div className="h-3 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-label="Contract execution progress" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={result ? 100 : ticks === null ? undefined : Math.round(Math.min(ticks, duration) / Math.max(1, duration) * 100)}>
        <div className={`h-full rounded-full transition-all duration-300 ${result === "won" ? "bg-emerald-500" : result === "lost" ? "bg-rose-500" : "bg-sky-500"} ${contractOpen && ticks === null ? "w-1/3 animate-pulse" : ""}`}
          style={{ width: contractOpen && ticks === null ? undefined : `${result ? 100 : Math.round(Math.min(ticks ?? 0, duration) / Math.max(1, duration) * 100)}%` }} />
      </div>
      <p className="mt-1 text-center text-[10px] text-[var(--muted)]">
        {result ? (result === "won" ? "Contract settled · profit" : "Contract settled · loss") : contractOpen ? `Contract progress · ${ticks ?? 0}/${duration} ticks` : running && paused ? "Paused · monitoring any open contract" : "Waiting for next contract"}
      </p>
    </div>}

    <div className="bot-performance-tabs" role="tablist" aria-label="Bot activity">
      {(["summary", "transactions", "journal"] as const).map((value) => <button key={value} type="button" role="tab" aria-selected={tab === value}
        onClick={() => setTab(value)}>{value === "journal" ? "Activity" : value[0].toUpperCase() + value.slice(1)}</button>)}
    </div>

    <div className="bot-performance-content">
      {tab === "summary" && <>
        <div className="space-y-3 px-4 py-4">
          <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-3" aria-label="Account position">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Account position</h3>
            <div className="mt-2 flex items-end justify-between gap-3">
              <div><p className="text-[11px] text-[var(--muted)]">Account balance</p><p className="text-lg font-semibold tabular-nums">{accountBalance === null ? "—" : amount(accountBalance, accountCurrency)}</p></div>
              <span className="text-[10px] text-[var(--muted)]">{accountBalance === null ? "Connect account" : "Deriv balance"}</span>
            </div>
          </section>
          <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-3" aria-label="Recovery overview">
            <div className="flex items-center justify-between gap-2"><h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Recovery overview</h3><span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${recoveryStatus === "paused" ? "bg-amber-100 text-amber-800" : recoveryStatus === "pending" ? "bg-sky-100 text-sky-800" : "bg-slate-100 text-slate-700"}`}>{recoveryStatus === "paused" ? "Safety paused" : recoveryStatus === "pending" ? "Recovering" : recoveryEnabled ? "Clear" : "Off · clear"}</span></div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div><p className="text-[11px] text-[var(--muted)]">Outstanding debt</p><p className="text-base font-semibold tabular-nums">{amount(recoveryDebt, accountCurrency)}</p></div>
              <div><p className="text-[11px] text-[var(--muted)]">Recovery target remaining</p><p className="text-base font-semibold tabular-nums">{recoveryTargetRemaining === null ? "—" : amount(recoveryTargetRemaining, accountCurrency)}</p></div>
            </div>
          </section>
        </div>
        <div className="bot-performance-metrics">
          <div><strong>Total stake</strong><span>{amount(performance.total_stake, performance.currency)}</span></div>
          <div><strong>Total payout</strong><span>{amount(performance.total_payout, performance.currency)}</span></div>
          <div><strong>Runs</strong><span>{runs}</span></div>
          <div><strong>Trades lost</strong><span>{performance.contracts_lost}</span></div>
          <div><strong>Trades won</strong><span>{performance.contracts_won}</span></div>
          <div><strong>Total profit/loss</strong><span className={performance.total_profit >= 0 ? "text-emerald-700" : "text-rose-700"}>{amount(performance.total_profit, performance.currency)}</span></div>
        </div>
      </>}

      {tab === "transactions" && <div className="bot-performance-list">
        {transactions.map((transaction) => <article key={transaction.id}>
          <div><strong>{transaction.transaction_type}</strong><time>{dateTime(transaction.occurred_at)}</time></div>
          <span>{amount(Number(transaction.amount), transaction.currency)}</span>
          {transaction.balance_after !== null && <small>Balance after: {amount(Number(transaction.balance_after), transaction.currency)}</small>}
        </article>)}
        {!transactions.length && !loading && <p className="bot-performance-no-data">No transactions recorded yet.</p>}
      </div>}

      {tab === "journal" && <div className="bot-performance-list">
        {journal.map((event) => <article key={event.id}>
          <div><strong>{event.event_type}</strong><time>{dateTime(event.created_at)}</time></div>
          {event.signal_side && <span>Signal: {event.signal_side}</span>}
          {event.message && <small>{event.message}</small>}
        </article>)}
        {!journal.length && !loading && <p className="bot-performance-no-data">No journal events recorded yet.</p>}
      </div>}
    </div>

    <div className="bot-performance-footer">
      {message && <p role="status">{message}</p>}
      {loading && <span>Loading activity…</span>}
      <button type="button" onClick={() => void refresh()} disabled={loading}>Refresh</button>
    </div>
  </aside>;
}
