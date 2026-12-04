"use client";

import { useState } from "react";

type Tab = "analyzer" | "bot-builder";

const markets = [
  "Volatility 75 (1s) Index",
  "Volatility 10 Index",
  "Volatility 25 Index",
  "Volatility 50 Index",
  "Volatility 75 Index",
  "Volatility 100 Index",
  "Volatility 10 (1s) Index",
  "Volatility 25 (1s) Index",
  "Volatility 50 (1s) Index",
  "Volatility 100 (1s) Index",
];

function Metric({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4">
      <p className="text-xs text-[var(--muted)]">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-1 text-xs text-[var(--muted)]">{note}</p>
    </div>
  );
}

export default function Home() {
  const [activeTab, setActiveTab] = useState<Tab>("analyzer");
  const [market, setMarket] = useState(markets[0]);
  const [stake, setStake] = useState("0.35");

  return (
    <main className="mx-auto min-h-screen w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
      <header className="flex flex-col justify-between gap-5 border-b border-[var(--border)] pb-6 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-emerald-400/15 text-lg font-black text-emerald-300">
              S
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-[0.18em]">SEMA</h1>
              <p className="text-xs text-[var(--muted)]">
                DERIV VOLATILITY SYSTEM
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="rounded-full border border-amber-400/25 bg-amber-400/10 px-3 py-1.5 text-amber-200">
            API NOT CONNECTED
          </span>
          <span className="rounded-full border border-[var(--border)] px-3 py-1.5 text-[var(--muted)]">
            READ-ONLY FOUNDATION
          </span>
        </div>
      </header>

      <nav
        aria-label="Main navigation"
        className="mt-6 flex w-full gap-2 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-1 sm:w-fit"
      >
        <button
          type="button"
          onClick={() => setActiveTab("analyzer")}
          aria-current={activeTab === "analyzer" ? "page" : undefined}
          className={`rounded-lg px-5 py-3 text-sm font-semibold transition ${activeTab === "analyzer" ? "bg-emerald-400 text-slate-950" : "text-[var(--muted)] hover:bg-white/5 hover:text-white"}`}
        >
          Analyzer
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("bot-builder")}
          aria-current={activeTab === "bot-builder" ? "page" : undefined}
          className={`rounded-lg px-5 py-3 text-sm font-semibold transition ${activeTab === "bot-builder" ? "bg-emerald-400 text-slate-950" : "text-[var(--muted)] hover:bg-white/5 hover:text-white"}`}
        >
          Bot Builder
        </button>
      </nav>

      <section className="mt-7 flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-300">
            {activeTab === "analyzer" ? "Market intelligence" : "Automation workspace"}
          </p>
          <h2 className="mt-2 text-2xl font-semibold sm:text-3xl">
            {activeTab === "analyzer" ? "Volatility Analyzer" : "Bot Builder"}
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-[var(--muted)]">
            {activeTab === "analyzer"
              ? "Monitor tick behaviour and inspect digit statistics. Live analysis will be enabled after the Deriv connection is implemented."
              : "Configure strategies and execution settings. Trading is intentionally disabled in this initial foundation."}
          </p>
        </div>

        <label className="flex flex-col gap-2 text-xs text-[var(--muted)]">
          ACTIVE VOLATILITY MARKET
          <select
            value={market}
            onChange={(event) => setMarket(event.target.value)}
            className="min-w-64 rounded-lg border border-[var(--border)] bg-[var(--panel)] px-3 py-3 text-sm text-white outline-none focus:border-emerald-400"
          >
            {markets.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      </section>

      {activeTab === "analyzer" ? (
        <>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="OBSERVATION WINDOW" value="1,000" note="Ticks · configured target" />
            <Metric label="LATEST QUOTE" value="—" note="Waiting for Deriv connection" />
            <Metric label="EVEN / ODD" value="— / —" note="No live tick data yet" />
            <Metric label="ANALYSIS STATUS" value="Standby" note="No market subscription" />
          </div>

          <div className="mt-5 grid gap-4 xl:grid-cols-[1.4fr_1fr]">
            <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-semibold">Last 1,000 ticks · digit distribution</h3>
                <span className="text-xs text-[var(--muted)]">0–9</span>
              </div>
              <div className="mt-6 grid grid-cols-5 gap-3 sm:grid-cols-10">
                {Array.from({ length: 10 }, (_, digit) => (
                  <div key={digit} className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-2 py-3 text-center">
                    <p className="text-lg font-semibold">{digit}</p>
                    <p className="mt-1 text-xs text-[var(--muted)]">—%</p>
                  </div>
                ))}
              </div>
              <p className="mt-5 text-xs text-[var(--muted)]">
                Frequency rankings and strong-digit markers will populate from actual tick data.
              </p>
            </section>

            <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
              <h3 className="font-semibold">Signal checklist</h3>
              <div className="mt-4 space-y-3 text-sm">
                {["Even/Odd dominance", "Green and Blue digit ranks", "Strong digits (≥10%)", "Consecutive-side runs", "Digit movement speed"].map((item) => (
                  <div key={item} className="flex items-center justify-between border-b border-[var(--border)] pb-3 last:border-0">
                    <span className="text-[var(--muted)]">{item}</span>
                    <span className="text-xs text-slate-500">Awaiting data</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      ) : (
        <div className="mt-6 grid gap-4 xl:grid-cols-[1.1fr_1fr]">
          <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
            <h3 className="font-semibold">Execution settings</h3>
            <p className="mt-1 text-sm text-[var(--muted)]">Initial defaults for the bot builder.</p>
            <label className="mt-5 flex flex-col gap-2 text-xs text-[var(--muted)]">
              DEFAULT STAKE
              <input
                type="number"
                min="0.35"
                step="0.01"
                value={stake}
                onChange={(event) => setStake(event.target.value)}
                className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-3 text-base text-white outline-none focus:border-emerald-400"
              />
              <span>Minimum permitted stake: 0.35 · account currency not yet selected</span>
            </label>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] p-4">
                <p className="text-sm font-semibold">RUN mode</p>
                <p className="mt-1 text-xs text-[var(--muted)]">Continuous immediate buying. Not enabled yet.</p>
              </div>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] p-4">
                <p className="text-sm font-semibold">Strategy mode</p>
                <p className="mt-1 text-xs text-[var(--muted)]">Signal-based buying. Not enabled yet.</p>
              </div>
            </div>
            <button type="button" disabled className="mt-5 w-full cursor-not-allowed rounded-lg bg-slate-700 px-4 py-3 text-sm font-semibold text-slate-300">
              Trading disabled · API not connected
            </button>
          </section>

          <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
            <h3 className="font-semibold">Bot workspace</h3>
            <div className="mt-4 space-y-3">
              {["Strategy configuration", "Risk controls", "Transactions", "Trading journal", "Performance summary"].map((item) => (
                <div key={item} className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-4 py-3">
                  <span className="text-sm">{item}</span>
                  <span className="text-xs text-[var(--muted)]">Planned</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      <footer className="mt-10 border-t border-[var(--border)] py-5 text-xs text-[var(--muted)]">
        SEMA · Volatility indices only · No live trading is enabled in this build.
      </footer>
    </main>
  );
}
