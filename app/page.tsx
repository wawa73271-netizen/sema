"use client";

import { useMemo, useState } from "react";
import { useDerivMarket } from "@/hooks/use-deriv-market";
import { DerivAccountPanel } from "@/components/deriv-account-panel";
import { BotPersistencePanel } from "@/components/bot-persistence-panel";
import { BotPerformanceSidebar } from "@/components/bot-performance-sidebar";
import { BotBuilderWorkspace, BotWidget } from "@/components/bot-builder-workspace";

type Tab = "analyzer" | "bot-builder";
type Mode = "run" | "strategy";
type AccountBalance = { accountId: string; balance: number | null; currency: string | null };
type RunCommand = { id: number; action: "start" | "stop" };

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4">
    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">{label}</p>
    <p className="mt-2 text-2xl font-semibold tracking-tight">{value}</p>
    <p className="mt-1 text-xs text-[var(--muted)]">{note}</p>
  </div>;
}

export default function Home() {
  const [activeTab, setActiveTab] = useState<Tab>("analyzer");
  const [stake, setStake] = useState("0.35");
  const [targetProfit, setTargetProfit] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [durationTicks, setDurationTicks] = useState("1");
  const [tradeSide, setTradeSide] = useState<"DIGITEVEN" | "DIGITODD">("DIGITEVEN");
  const [mode, setMode] = useState<Mode>("strategy");
  const [accountBalance, setAccountBalance] = useState<AccountBalance | null>(null);
  const [runCommand, setRunCommand] = useState<RunCommand | null>(null);
  const [botRunning, setBotRunning] = useState(false);
  const market = useDerivMarket();
  const total = market.ticks.length;
  const evenPercent = total ? (market.evenCount / total * 100).toFixed(1) : "—";
  const oddPercent = total ? (market.oddCount / total * 100).toFixed(1) : "—";
  const ranked = useMemo(() => [...market.stats].sort((a, b) => b.count - a.count), [market.stats]);
  const greenDigit = total ? ranked[0]?.digit : undefined;
  const blueDigit = total ? ranked[1]?.digit : undefined;
  const redDigit = total ? ranked[9]?.digit : undefined;
  const yellowDigit = total ? ranked[8]?.digit : undefined;
  const strongDigitMinimum = Math.ceil(total * 0.1);
  const strongEven = total ? market.stats.filter((x) => x.digit % 2 === 0 && x.count >= strongDigitMinimum).length : 0;
  const strongOdd = total ? market.stats.filter((x) => x.digit % 2 === 1 && x.count >= strongDigitMinimum).length : 0;
  const strategySignal = useMemo(() => {
    if (total < 1000) return null;
    const mostFrequent = ranked[0];
    if (!mostFrequent) return null;
    if (mostFrequent.digit % 2 === 0 && strongEven > strongOdd) return "DIGITEVEN" as const;
    if (mostFrequent.digit % 2 === 1 && strongOdd > strongEven) return "DIGITODD" as const;
    return null;
  }, [ranked, strongEven, strongOdd, total]);
  const connectionLabel = market.connection === "connected" ? "CONNECTED" :
    market.connection === "connecting" ? "CONNECTING" :
    market.connection === "error" ? "CONNECTION ERROR" : "DISCONNECTED";

  return <main className="mx-auto min-h-screen w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
    <header className="flex flex-col justify-between gap-5 border-b border-[var(--border)] pb-6 sm:flex-row sm:items-center">
      <div className="flex items-center gap-3">
        <div className="grid size-10 place-items-center rounded-xl bg-emerald-100 text-lg font-black text-emerald-800">S</div>
        <div><h1 className="text-xl font-bold tracking-[0.18em]">SEMA</h1><p className="text-xs text-[var(--muted)]">DERIV VOLATILITY SYSTEM</p></div>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <div className="rounded-full border border-[var(--border)] bg-[var(--panel)] px-3 py-1.5">
          <span className="text-[var(--muted)]">ACCOUNT BALANCE</span>
          <strong className="ml-2 text-sm text-slate-900">
            {accountBalance?.balance === null || accountBalance?.balance === undefined
              ? "—"
              : `${accountBalance.balance.toFixed(2)} ${accountBalance.currency ?? ""}`}
          </strong>
          {accountBalance?.accountId && <span className="ml-2 text-[var(--muted)]">{accountBalance.accountId}</span>}
        </div>
        <span className={`rounded-full border px-3 py-1.5 ${market.connection === "connected" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>{connectionLabel}</span>
        <span className="rounded-full border border-[var(--border)] px-3 py-1.5 text-[var(--muted)]">PUBLIC MARKET DATA</span>
      </div>
    </header>

    <nav aria-label="Main navigation" className="mt-6 flex w-full gap-2 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-1 sm:w-fit">
      {(["analyzer", "bot-builder"] as const).map((tab) => <button key={tab} type="button" onClick={() => setActiveTab(tab)}
        aria-current={activeTab === tab ? "page" : undefined}
        className={`rounded-lg px-5 py-3 text-sm font-semibold transition ${activeTab === tab ? "bg-emerald-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-slate-950"}`}>
        {tab === "analyzer" ? "Analyzer" : "Bot Builder"}
      </button>)}
    </nav>

    <section className="mt-7 flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
      <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-800">{activeTab === "analyzer" ? "Market intelligence" : "Automation workspace"}</p>
        <h2 className="mt-2 text-2xl font-semibold sm:text-3xl">{activeTab === "analyzer" ? "Volatility Analyzer" : "Bot Builder"}</h2>
        <p className="mt-2 max-w-2xl text-sm text-[var(--muted)]">{activeTab === "analyzer" ? "Live digit distribution, Even/Odd balance and recent tick behaviour." : "Configure your Even/Odd execution mode, stake and strategy settings."}</p>
      </div>
      {activeTab === "analyzer" && <label className="flex min-w-64 flex-col gap-2 text-xs font-bold uppercase tracking-[0.08em] text-slate-700">ACTIVE VOLATILITY MARKET
        <select value={market.selectedSymbol} onChange={(e) => market.setSelectedSymbol(e.target.value)} disabled={!market.markets.length || botRunning}
          className="min-w-64 rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm font-semibold text-slate-900 shadow-sm outline-none transition hover:border-slate-400 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100">
          {market.markets.length ? market.markets.map((item) => <option className="bg-white text-slate-900" key={item.symbol} value={item.symbol}>{item.name}</option>) : <option className="bg-white text-slate-900" value="">Discovering available markets…</option>}
        </select>
      </label>}
    </section>

    {market.error && <div role="alert" className="mt-4 rounded-lg border border-rose-400/25 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">{market.error}
      <button className="ml-3 underline" onClick={market.reconnect}>Reconnect</button></div>}

    <div hidden={activeTab !== "analyzer"}>
      <section aria-label="Live price ticker" className="mt-6 flex min-h-20 items-center justify-between gap-4 rounded-xl border border-sky-200 bg-sky-100 px-5 py-4 text-slate-900 shadow-sm sm:px-7">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">LIVE PRICE</p>
          <p className="mt-1 truncate text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl">{market.latestTick?.quote ?? "—"}</p>
          <p className="mt-1 truncate text-xs text-slate-500">{market.selectedMarket?.name ?? "Waiting for market data"}</p>
        </div>
        <div className="shrink-0 border-l border-sky-200 pl-6 text-right sm:pl-8">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">LAST DIGIT</p>
          <p className="mt-0.5 text-4xl font-bold tabular-nums leading-none sm:text-5xl">{market.latestTick?.digit ?? "—"}</p>
        </div>
      </section>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Metric label="OBSERVATION WINDOW" value={total.toLocaleString()} note="Of 1,000 target ticks" />
        <Metric label="EVEN / ODD" value={total ? `${market.evenCount} / ${market.oddCount}` : "— / —"} note={total ? `${evenPercent}% Even · ${oddPercent}% Odd` : "Waiting for tick history"} />
        <Metric label="ANALYSIS STATUS" value={total >= 1000 ? "1,000 ready" : total ? "Collecting" : "Standby"} note={market.connection === "connected" ? "Market data connection open" : "Market connection unavailable"} />
      </div>
      <div className="mt-5 grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
          <div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Last 1,000 ticks · digit distribution</h3><span className="text-xs text-[var(--muted)]">{total}/1,000 ticks</span></div>
          <div className="mt-6 grid grid-cols-5 gap-x-2 gap-y-4 sm:grid-cols-10">
            {market.stats.map((item) => {
              const isCurrent = market.latestTick?.digit === item.digit;
              const isMost = item.digit === greenDigit;
              const isSecond = item.digit === blueDigit;
              const isLeast = item.digit === redDigit;
              const isSecondLeast = item.digit === yellowDigit;
              const rankColor = isMost ? "border-emerald-600 bg-emerald-500 text-white shadow-sm" : isSecond ? "border-sky-600 bg-sky-500 text-white shadow-sm" : isLeast ? "border-rose-600 bg-rose-500 text-white shadow-sm" : isSecondLeast ? "border-amber-500 bg-amber-400 text-slate-900 shadow-sm" : "border-slate-300 bg-slate-100 text-slate-700";
              return <div key={item.digit} className="relative flex min-w-0 flex-col items-center pt-4 text-center">
                {isCurrent && <span aria-label="Current digit" title="Current digit" className="absolute top-0 left-1/2 z-10 -translate-x-1/2 border-x-[9px] border-t-[14px] border-x-transparent border-t-sky-500 drop-shadow-sm" />}
                <div className={`grid size-11 place-items-center rounded-full border-2 text-base font-bold tabular-nums ${rankColor} ${isCurrent ? "ring-2 ring-sky-300/70 ring-offset-2 ring-offset-[var(--panel)]" : ""}`}>{item.digit}</div>
                <p className="mt-2 text-xs font-semibold tabular-nums">{item.percent.toFixed(1)}%</p>
                <p className="text-[10px] text-[var(--muted)] tabular-nums">{item.count}</p>
                <div className="mt-1 min-h-8 text-[10px] font-semibold leading-3">
                  {isCurrent && <span className="block text-sky-700">Current digit</span>}
                  {isMost && <span className="block text-emerald-700">Most frequent</span>}
                  {isSecond && <span className="block text-sky-700">2nd</span>}
                  {isLeast && <span className="block text-rose-700">Least</span>}
                  {isSecondLeast && <span className="block text-amber-700">2nd least</span>}
                </div>
              </div>;
            })}
          </div>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-[var(--border)] pt-3 text-xs font-medium">
            <span className="text-emerald-700">Green · most frequent</span><span className="text-sky-700">Blue · second</span><span className="text-rose-700">Red · least</span><span className="text-amber-700">Yellow · second least</span><span className="text-sky-700">Blue triangle · current digit</span>
          </div>
        </section>
        <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
          <h3 className="font-semibold">Even/Odd analysis</h3>
          <div className="mt-4 space-y-4">
            <div>
              <div className="flex items-center justify-between text-sm"><span>Even <span className="ml-1 text-xs text-[var(--muted)]">({market.evenCount})</span></span><strong className="tabular-nums">{total ? `${evenPercent}%` : "—"}</strong></div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-emerald-400 transition-all" style={{ width: total ? `${evenPercent}%` : "0%" }} /></div>
            </div>
            <div>
              <div className="flex items-center justify-between text-sm"><span>Odd <span className="ml-1 text-xs text-[var(--muted)]">({market.oddCount})</span></span><strong className="tabular-nums">{total ? `${oddPercent}%` : "—"}</strong></div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-700"><div className="h-full rounded-full bg-sky-400 transition-all" style={{ width: total ? `${oddPercent}%` : "0%" }} /></div>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Strong Even digits</p><p className="mt-1 text-xl font-semibold tabular-nums">{strongEven}</p></div>
            <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Strong Odd digits</p><p className="mt-1 text-xl font-semibold tabular-nums">{strongOdd}</p></div>
          </div>
          <p className="mt-4 text-xs text-[var(--muted)]">Strong digit threshold: 10% of the current observation window.</p>
        </section>
      </div>
      <section className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
        <div className="flex items-center justify-between"><h3 className="font-semibold">Recent E/O history</h3><span className="text-xs text-[var(--muted)]">Latest 10 outcomes</span></div>
        <div className="mt-4 flex flex-wrap gap-2">{market.ticks.slice(-10).map((tick, index) => {
          const isEven = tick.digit % 2 === 0;
          return <span key={`${tick.epoch}-${index}`} title={`Digit ${tick.digit} · ${isEven ? "Even" : "Odd"}`} className={`grid size-8 place-items-center rounded-full text-xs font-bold shadow-sm ${isEven ? "bg-emerald-500 text-white" : "bg-rose-500 text-white"}`}>{isEven ? "E" : "O"}</span>;
        })}</div>
      </section>
    </div>
    <div hidden={activeTab !== "bot-builder"}>
      <div className="bot-builder-layout">
        <div className="bot-builder-main">
        <div className="bot-builder-canvas">
        <BotBuilderWorkspace>
        <BotWidget id="trade-parameters" title="1. Trade parameters">
          <div className="bot-block-body">
            <div className="bot-row">
              <span>Market:</span>
              <select aria-label="Market provider" value="Deriv" disabled className="bot-select"><option>Deriv</option></select>
              <select aria-label="Market category" value="continuous_indices" disabled className="bot-select"><option value="continuous_indices">Continuous Indices</option></select>
              <select aria-label="Volatility market" value={market.selectedSymbol} onChange={(event) => market.setSelectedSymbol(event.target.value)} disabled={!market.markets.length || botRunning} className="bot-select bot-select-wide">
                {market.markets.length ? market.markets.map((item) => <option key={item.symbol} value={item.symbol}>{item.name}</option>) : <option value="">Loading markets…</option>}
              </select>
            </div>
            <div className="bot-row">
              <span>Virtual Hook:</span>
              <span className="bot-note">RUN automates the selected side; Strategy follows the 1,000-tick signal.</span>
            </div>
            <div className="bot-row">
              <span>Trade type:</span>
              <select aria-label="Trade type" value="Digits" disabled className="bot-select"><option>Digits</option></select>
              <select aria-label="Even or odd" value={tradeSide} onChange={(event) => setTradeSide(event.target.value as "DIGITEVEN" | "DIGITODD")} disabled={botRunning} className="bot-select">
                <option value="DIGITEVEN">Even/Odd · Even</option>
                <option value="DIGITODD">Even/Odd · Odd</option>
              </select>
            </div>
            <div className="bot-row">
              <label htmlFor="contract-type">Contract Type:</label>
              <select id="contract-type" value={tradeSide === "DIGITEVEN" ? "Even" : "Odd"} onChange={(event) => setTradeSide(event.target.value === "Even" ? "DIGITEVEN" : "DIGITODD")} disabled={botRunning} className="bot-select">
                <option>Even</option><option>Odd</option>
              </select>
            </div>
            <label className="bot-row bot-check-row">
              <input type="checkbox" checked readOnly />
              <span>One explicit confirmation before automated trading starts</span>
            </label>
            <label className="bot-row bot-check-row">
              <input type="checkbox" checked readOnly />
              <span>Only one unresolved or open contract at a time</span>
            </label>
          </div>
        </BotWidget>

        <BotWidget id="run-once" title="Run once at start">
          <div className="bot-block-body">
            <div className="bot-row">
              <span>Execution:</span>
              <span className="bot-note">Automatic proposals, purchases, settlement tracking</span>
            </div>
            <div className="bot-row">
              <label htmlFor="execution-mode">Execution mode:</label>
              <select id="execution-mode" value={mode} onChange={(event) => setMode(event.target.value as Mode)} disabled={botRunning} className="bot-select">
                <option value="run">RUN</option><option value="strategy">Strategy</option>
              </select>
            </div>
            <label className="bot-row">
              <span>Set Loss to</span>
              <input aria-label="Stop loss" type="number" min="0.01" step="0.01" value={stopLoss} onChange={(event) => setStopLoss(event.target.value)} placeholder="Not set" disabled={botRunning} className="bot-number" />
            </label>
            <label className="bot-row">
              <span>Set Target Profit to</span>
              <input aria-label="Target profit" type="number" min="0.01" step="0.01" value={targetProfit} onChange={(event) => setTargetProfit(event.target.value)} placeholder="Not set" disabled={botRunning} className="bot-number" />
            </label>
            <label className="bot-row">
              <span>Set Stake to</span>
              <input aria-label="Stake" type="number" min="0.35" step="0.01" value={stake} onChange={(event) => setStake(event.target.value)} disabled={botRunning} className="bot-number" />
              <span className="bot-note">minimum 0.35</span>
            </label>
            <label className="bot-row">
              <span>Martingale:</span>
              <span className="bot-note">Double after a loss · reset to Stake 1 after a win · stop after 2 consecutive losses</span>
            </label>
          </div>
        </BotWidget>

        <BotWidget id="trade-options" title="Trade options">
          <div className="bot-block-body">
            <div className="bot-row">
              <label htmlFor="duration-ticks">Duration:</label>
              <span>Ticks</span>
              <select id="duration-ticks" value={durationTicks} onChange={(event) => setDurationTicks(event.target.value)} disabled={botRunning} className="bot-select">
                <option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="5">5</option><option value="10">10</option><option value="15">15</option><option value="20">20</option><option value="30">30</option><option value="50">50</option><option value="100">100</option>
              </select>
              <span>Stake:</span>
              <strong>{accountBalance?.currency ?? "—"}</strong>
              <span>Amount basis:</span>
              <span className="bot-value">Stake</span>
            </div>
          </div>
        </BotWidget>
        </BotBuilderWorkspace>
        </div>

        <div className="grid gap-4 xl:grid-cols-2">
          <section className="bot-support-panel">
            <h3 className="font-semibold text-slate-900">Deriv account & execution</h3>
            <DerivAccountPanel
              symbol={market.selectedSymbol}
              stake={stake}
              targetProfit={targetProfit}
              stopLoss={stopLoss}
              durationTicks={durationTicks}
              mode={mode}
              tradeSide={tradeSide}
              strategySignal={strategySignal}
              latestTickEpoch={market.latestTick?.epoch ?? null}
              runCommand={runCommand}
              onRunStateChange={setBotRunning}
              onBalanceChange={(accountId, balance, currency) => setAccountBalance(
                accountId ? { accountId, balance, currency } : null,
              )}
            />
          </section>
          <section className="bot-support-panel">
            <h3 className="font-semibold text-slate-900">Strategy & risk notes</h3>
            <p className="mt-1 text-xs text-slate-600">Strategy checks the 1,000-tick window. It enters on the next tick when the most frequent digit is on the leading strong-digit side; ties wait.</p>
              <p className="mt-3 rounded bg-amber-50 p-2 text-xs text-amber-900">Run automates purchases after one start confirmation. Target profit and stop loss are optional; the bot also stops after two consecutive losses or when the next doubled stake exceeds the live balance.</p>
              <p className="mt-3 text-xs text-slate-600">Automatic runs are browser-session only and stop on disconnect. Real accounts show a prominent start confirmation; purchases after start do not prompt individually.</p>
          </section>
        </div>
        <section className="bot-support-panel">
          <BotPersistencePanel disabled={botRunning} stake={stake} setStake={setStake} targetProfit={targetProfit} setTargetProfit={setTargetProfit} stopLoss={stopLoss} setStopLoss={setStopLoss} durationTicks={durationTicks} setDurationTicks={setDurationTicks} contractType={tradeSide} setContractType={setTradeSide} symbol={market.selectedSymbol} setSymbol={market.setSelectedSymbol} mode={mode} setMode={setMode} />
        </section>
        </div>
        <BotPerformanceSidebar
          running={botRunning}
          onToggleRun={() => setRunCommand((current) => ({
            id: (current?.id ?? 0) + 1,
            action: botRunning ? "stop" : "start",
          }))}
        />
      </div>
    </div>


    <footer className="mt-10 border-t border-[var(--border)] py-5 text-xs text-[var(--muted)]">SEMA · Volatility indices only · Analyzer uses public market data.</footer>
  </main>;
}
