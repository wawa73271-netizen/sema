"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { summarizeHistoricalPerformance, type HistoricalOutcome } from "@/lib/even-odd-intelligence";

type EntryContext = {
  triggerRunLength?: number; lockedSide?: "EVEN" | "ODD";
  overallEvenPercent?: number | null; overallOddPercent?: number | null;
  strongEven?: number; strongOdd?: number; greenDigit?: number | null; blueDigit?: number | null;
  momentum50?: string; evenPercent50?: number | null; oddPercent50?: number | null;
  momentum10?: string; evenPercent10?: number | null; oddPercent10?: number | null; parityTrend?: string;
};
type ContractRow = {
  profit: number | string | null; status: string; contract_type?: string | null; details: Record<string, unknown> | null;
  underlying_symbol: string | null; currency: string | null; stake: number | string | null;
  buy_price: number | string | null; payout: number | string | null; settled_at?: string | null;
};
type Enriched = { outcome: HistoricalOutcome; context: EntryContext; runLength: 3 | 4; market: string; currency: string };

const PAGE_SIZE = 500;
const MIN_RELIABLE_SAMPLE = 30;
const side = (value: string | undefined | null): "EVEN" | "ODD" | "NEUTRAL" | "UNKNOWN" => value === "DIGITEVEN" ? "EVEN" : value === "DIGITODD" ? "ODD" : value === "EVEN" || value === "ODD" || value === "NEUTRAL" ? value : "UNKNOWN";
const formatRate = (value: number | null) => value === null ? "—" : `${(value * 100).toFixed(1)}%`;
const formatMoney = (value: number | null, currency: string) => value === null ? "—" : `${value.toFixed(2)} ${currency}`;
const formatFactor = (value: number | null) => value === null ? "—" : Number.isFinite(value) ? value.toFixed(2) : "∞";
const sampleLabel = (n: number) => n < MIN_RELIABLE_SAMPLE ? "Preliminary · small sample" : "Larger sample · still requires validation";

function relation(value: string | undefined, locked: "EVEN" | "ODD" | "NEUTRAL" | "UNKNOWN") {
  const normalized = side(value);
  if (normalized === "UNKNOWN" || locked === "UNKNOWN") return "UNKNOWN";
  return normalized === "NEUTRAL" ? "NEUTRAL" : normalized === locked ? "AGREES" : "OPPOSES";
}
function percentageBand(evenPercent: number | null | undefined, oddPercent: number | null | undefined, lockedSide: "EVEN" | "ODD" | undefined) {
  if (evenPercent == null || oddPercent == null || (lockedSide !== "EVEN" && lockedSide !== "ODD")) return "Percentage snapshot missing";
  const entryShare = lockedSide === "EVEN" ? Number(evenPercent) : Number(oddPercent);
  if (!Number.isFinite(entryShare)) return "Percentage snapshot missing";
  if (entryShare < 45) return "Entry side below 45%";
  if (entryShare < 50) return "Entry side 45–50%";
  if (entryShare < 55) return "Entry side 50–55%";
  return "Entry side 55% or higher";
}

function groupRows(items: Enriched[], getLabel: (item: Enriched) => string) {
  const map = new Map<string, Enriched[]>();
  for (const item of items) {
    const label = getLabel(item);
    const key = `${label} · ${item.currency}`;
    map.set(key, [...(map.get(key) ?? []), item]);
  }
  return [...map.entries()].map(([label, values]) => ({ label, values, stats: summarizeHistoricalPerformance(values.map((item) => item.outcome)) }))
    .sort((a, b) => b.stats.sampleSize - a.stats.sampleSize);
}

function PerformanceTable({ title, note, groups }: { title: string; note: string; groups: ReturnType<typeof groupRows> }) {
  return <section className="mt-5 rounded-lg border border-[var(--border)] p-3">
    <div className="mb-3"><h4 className="text-sm font-semibold">{title}</h4><p className="mt-1 text-xs text-[var(--muted)]">{note}</p></div>
    <div className="overflow-x-auto">
      <table className="w-full min-w-[780px] text-left text-xs">
        <thead><tr className="border-b border-[var(--border)] text-[var(--muted)]">
          <th className="py-2 pr-3">Condition · currency</th><th className="py-2 pr-3">Trades</th><th className="py-2 pr-3">Wins / losses</th><th className="py-2 pr-3">Win rate</th><th className="py-2 pr-3">Break-even</th><th className="py-2 pr-3">Win-rate edge</th><th className="py-2 pr-3">Net P/L</th><th className="py-2 pr-3">Profit factor</th><th className="py-2 pr-3">Avg P/L</th><th className="py-2">Max drawdown</th>
        </tr></thead>
        <tbody>{groups.map((group) => <tr key={group.label} className="border-b border-[var(--border)] last:border-0">
          <td className="py-2 pr-3 font-medium">{group.label}<div className="mt-1 text-[10px] text-[var(--muted)]">{sampleLabel(group.stats.sampleSize)}</div></td>
          <td className="py-2 pr-3 tabular-nums">{group.stats.sampleSize}</td><td className="py-2 pr-3 tabular-nums">{group.stats.wins} / {group.stats.losses}</td>
          <td className="py-2 pr-3 tabular-nums">{formatRate(group.stats.winRate)}</td><td className="py-2 pr-3 tabular-nums">{formatRate(group.stats.breakEvenWinRate)}</td>
          <td className={`py-2 pr-3 tabular-nums ${(group.stats.winRateEdge ?? 0) > 0 ? "text-emerald-700" : (group.stats.winRateEdge ?? 0) < 0 ? "text-rose-700" : ""}`}>{formatRate(group.stats.winRateEdge)}</td>
          <td className="py-2 pr-3 tabular-nums">{formatMoney(group.stats.netProfit, group.values[0]?.currency ?? "")}</td><td className="py-2 pr-3 tabular-nums">{formatFactor(group.stats.profitFactor)}</td>
          <td className="py-2 pr-3 tabular-nums">{formatMoney(group.stats.averageProfit, group.values[0]?.currency ?? "")}</td><td className="py-2 tabular-nums">{formatMoney(group.stats.maxDrawdown, group.values[0]?.currency ?? "")}</td>
        </tr>)}
        {!groups.length && <tr><td colSpan={10} className="py-4 text-center text-[var(--muted)]">No qualifying entry snapshots yet.</td></tr>}</tbody>
      </table>
    </div>
  </section>;
}

export function EvenOddHistoricalPerformance() {
  const [rows, setRows] = useState<ContractRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState("");
  const [loadedCount, setLoadedCount] = useState(0);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const supabase = createSupabaseClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) { setRows([]); setLoadedCount(0); return; }
      const all: ContractRow[] = [];
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error: queryError } = await supabase.from("trading_contracts")
          .select("profit,status,contract_type,details,underlying_symbol,currency,stake,buy_price,payout,settled_at")
          .eq("user_id", user.id).eq("strategy_type", "even_odd").in("status", ["won", "lost"])
          .order("settled_at", { ascending: true }).range(offset, offset + PAGE_SIZE - 1);
        if (queryError) throw queryError;
        const page = (data ?? []) as ContractRow[];
        all.push(...page);
        if (page.length < PAGE_SIZE) break;
      }
      setRows(all); setLoadedCount(all.length); setUpdatedAt(new Date().toLocaleTimeString());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load historical Even/Odd results.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const enriched = useMemo(() => rows.flatMap((row): Enriched[] => {
    const context = (row.details?.entry_context ?? null) as EntryContext | null;
    const runLength = Number(context?.triggerRunLength);
    const profit = Number(row.profit);
    if ((runLength !== 3 && runLength !== 4) || !context || !Number.isFinite(profit)) return [];
    return [{
      outcome: { profit, won: row.status === "won", buyPrice: Number(row.buy_price ?? row.stake), payout: Number(row.payout) },
      context, runLength: runLength as 3 | 4, market: row.underlying_symbol || "Unknown market", currency: row.currency || "Unknown currency",
    }];
  }), [rows]);

  const patternGroups = useMemo(() => groupRows(enriched, (item) => `${item.runLength}-bit entry`), [enriched]);
  const momentum50Groups = useMemo(() => groupRows(enriched, (item) => `50-tick momentum ${relation(item.context.momentum50, side(item.context.lockedSide))}`), [enriched]);
  const momentum10Groups = useMemo(() => groupRows(enriched, (item) => `10-tick momentum ${relation(item.context.momentum10, side(item.context.lockedSide))}`), [enriched]);
  const momentumAgreementGroups = useMemo(() => groupRows(enriched, (item) => {
    const a = relation(item.context.momentum50, side(item.context.lockedSide));
    const b = relation(item.context.momentum10, side(item.context.lockedSide));
    if (a === "UNKNOWN" || b === "UNKNOWN") return "10/50-tick data incomplete";
    if (a === "NEUTRAL" || b === "NEUTRAL") return "At least one momentum neutral";
    return a === b ? `10/50 momentum both ${a.toLowerCase()}` : "10/50 momentum conflict";
  }), [enriched]);
  const greenGroups = useMemo(() => groupRows(enriched, (item) => {
    const digit = item.context.greenDigit;
    if (digit == null || !Number.isInteger(Number(digit))) return "Green digit missing";
    return Number(digit) % 2 === (item.context.lockedSide === "EVEN" ? 0 : 1) ? "Green supports entry side" : "Green opposes entry side";
  }), [enriched]);
  const greenBlueGroups = useMemo(() => groupRows(enriched, (item) => {
    const parity = item.context.lockedSide === "EVEN" ? 0 : 1;
    const green = item.context.greenDigit == null ? null : Number(item.context.greenDigit) % 2 === parity;
    const blue = item.context.blueDigit == null ? null : Number(item.context.blueDigit) % 2 === parity;
    if (green === null && blue === null) return "Green + Blue missing";
    if (green && blue) return "Green and Blue both support";
    if (green) return "Green only supports";
    if (blue) return "Blue only supports";
    return "Neither supports";
  }), [enriched]);
  const strongGroups = useMemo(() => groupRows(enriched, (item) => {
    const own = item.context.lockedSide === "EVEN" ? Number(item.context.strongEven) : Number(item.context.strongOdd);
    const other = item.context.lockedSide === "EVEN" ? Number(item.context.strongOdd) : Number(item.context.strongEven);
    if (!Number.isFinite(own) || !Number.isFinite(other)) return "Strong-digit counts missing";
    return own > other ? "More strong digits on entry side" : own < other ? "Fewer strong digits on entry side" : "Equal strong-digit counts";
  }), [enriched]);
  const overallParityGroups = useMemo(() => groupRows(enriched, (item) => percentageBand(item.context.overallEvenPercent, item.context.overallOddPercent, item.context.lockedSide)), [enriched]);
  const momentum50ShareGroups = useMemo(() => groupRows(enriched, (item) => percentageBand(item.context.evenPercent50, item.context.oddPercent50, item.context.lockedSide)), [enriched]);
  const momentum10ShareGroups = useMemo(() => groupRows(enriched, (item) => percentageBand(item.context.evenPercent10, item.context.oddPercent10, item.context.lockedSide)), [enriched]);
  const trendGroups = useMemo(() => groupRows(enriched, (item) => `Parity trend ${relation(item.context.parityTrend, side(item.context.lockedSide))}`), [enriched]);
  const combinedGroups = useMemo(() => groupRows(enriched, (item) => {
    const ownStrong = item.context.lockedSide === "EVEN" ? Number(item.context.strongEven) : Number(item.context.strongOdd);
    const oppositeStrong = item.context.lockedSide === "EVEN" ? Number(item.context.strongOdd) : Number(item.context.strongEven);
    const strongRelation = !Number.isFinite(ownStrong) || !Number.isFinite(oppositeStrong) ? "UNKNOWN" : ownStrong === oppositeStrong ? "NEUTRAL" : ownStrong > oppositeStrong ? "AGREES" : "OPPOSES";
    const checks = [
      relation(item.context.momentum50, side(item.context.lockedSide)),
      relation(item.context.momentum10, side(item.context.lockedSide)),
      relation(item.context.parityTrend, side(item.context.lockedSide)),
      item.context.greenDigit == null ? "UNKNOWN" : Number(item.context.greenDigit) % 2 === (item.context.lockedSide === "EVEN" ? 0 : 1) ? "AGREES" : "OPPOSES",
      strongRelation,
    ];
    const agree = checks.filter((x) => x === "AGREES").length;
    const oppose = checks.filter((x) => x === "OPPOSES").length;
    if (agree >= 4 && oppose === 0) return "4–5 indicators aligned";
    if (agree >= 2 && oppose === 0) return "2–3 indicators aligned";
    if (oppose >= 2 && agree === 0) return "2+ indicators opposed";
    if (agree + oppose === 0) return "Insufficient indicator data";
    return "Mixed indicator conditions";
  }), [enriched]);
  const marketGroups = useMemo(() => groupRows(enriched, (item) => item.market), [enriched]);
  const overall = useMemo(() => summarizeHistoricalPerformance(enriched.map((item) => item.outcome)), [enriched]);
  // All settled contracts are shown separately from first-entry attribution so the headline win/loss rate cannot hide follow-on trade outcomes.
  const allSettled = useMemo(() => summarizeHistoricalPerformance(rows.flatMap((row) => {
    const profit = Number(row.profit);
    return Number.isFinite(profit) ? [{ profit, won: row.status === "won", buyPrice: Number(row.buy_price ?? row.stake), payout: Number(row.payout) }] : [];
  })), [rows]);
  const allSettledLossRate = allSettled.sampleSize ? allSettled.losses / allSettled.sampleSize : null;
  const everyTickGroups = useMemo(() => {
    const grouped = new Map<string, { opportunity: number; side: string; currency: string; trades: number; wins: number; losses: number; net: number; grossWins: number; grossLosses: number }>();
    for (const row of rows) {
      const diagnostics = row.details?.execution_diagnostics as Record<string, unknown> | undefined;
      const opportunity = Number(diagnostics?.everyTickOpportunity);
      const profit = Number(row.profit);
      if (!Number.isInteger(opportunity) || opportunity < 1 || opportunity > 7 || !Number.isFinite(profit)) continue;
      const contractType = String(row.contract_type ?? "");
      const tradeSide = contractType === "DIGITEVEN" ? "EVEN" : contractType === "DIGITODD" ? "ODD" : "UNKNOWN";
      const currency = row.currency || "Unknown currency";
      const key = `${opportunity}|${tradeSide}|${currency}`;
      const current = grouped.get(key) ?? { opportunity, side: tradeSide, currency, trades: 0, wins: 0, losses: 0, net: 0, grossWins: 0, grossLosses: 0 };
      current.trades += 1;
      current.net += profit;
      if (profit > 0) { current.wins += 1; current.grossWins += profit; }
      else if (profit < 0) { current.losses += 1; current.grossLosses += Math.abs(profit); }
      grouped.set(key, current);
    }
    return [...grouped.values()].sort((a, b) => a.opportunity - b.opportunity || a.side.localeCompare(b.side) || a.currency.localeCompare(b.currency));
  }, [rows]);
  const everyTickAttributedCount = everyTickGroups.reduce((sum, group) => sum + group.trades, 0);
  const currencies = useMemo(() => [...new Set(enriched.map((item) => item.currency))], [enriched]);
  const patternCounts = useMemo(() => ({ three: enriched.filter((item) => item.runLength === 3).length, four: enriched.filter((item) => item.runLength === 4).length }), [enriched]);

  return <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="font-semibold">Historical entry performance & strategy research</h3>
        <p className="mt-1 max-w-3xl text-xs text-[var(--muted)]">Connects the first confirmed contract after each qualifying 3/4-bit entry to its saved market snapshot and settled result. Follow-on and burst contracts are deliberately excluded.</p></div>
      <button type="button" onClick={() => void load()} disabled={loading} className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold disabled:opacity-50">{loading ? "Refreshing…" : "Refresh results"}</button>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
    {loading && <p className="mt-3 text-sm text-[var(--muted)]">Loading all settled Even/Odd history in pages…</p>}
    {!loading && !error && <>
      <div className="mt-4 rounded-lg border border-[var(--border)] p-3">
        <h4 className="text-sm font-semibold">All settled Even/Odd trades</h4>
        <p className="mt-1 text-xs text-[var(--muted)]">This is the complete win/loss result, including follow-on and burst contracts. It is separate from the first-entry research sample below.</p>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div><p className="text-2xl font-bold tabular-nums">{allSettled.sampleSize}</p><p className="text-xs text-[var(--muted)]">Settled trades</p></div>
          <div><p className="text-2xl font-bold tabular-nums">{formatRate(allSettled.winRate)}</p><p className="text-xs text-[var(--muted)]">Win rate · {allSettled.wins} wins</p></div>
          <div><p className="text-2xl font-bold tabular-nums">{formatRate(allSettledLossRate)}</p><p className="text-xs text-[var(--muted)]">Loss rate · {allSettled.losses} losses</p></div>
          <div><p className="text-2xl font-bold tabular-nums">{formatRate(allSettled.winRate !== null && allSettledLossRate !== null ? allSettled.winRate - allSettledLossRate : null)}</p><p className="text-xs text-[var(--muted)]">Win/loss rate gap</p></div>
        </div>
      </div>
      <section className="mt-5 rounded-lg border border-[var(--border)] p-3">
        <h4 className="text-sm font-semibold">Every Tick profitability · Buy 1–7</h4>
        <p className="mt-1 text-xs text-[var(--muted)]">Groups settled Every Tick contracts by their actual opportunity number in the 7-tick cycle. Profit is summed from contract settlement, not inferred from win rate. Each side and currency is kept separate. Historical rows without an opportunity marker are not assigned a guessed position.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead><tr className="border-b border-[var(--border)] text-[var(--muted)]"><th className="py-2 pr-3">Buy position</th><th className="py-2 pr-3">Side · currency</th><th className="py-2 pr-3">Trades</th><th className="py-2 pr-3">Wins / losses</th><th className="py-2 pr-3">Win rate</th><th className="py-2 pr-3">Net P/L</th><th className="py-2">Average P/L</th></tr></thead>
            <tbody>{everyTickGroups.map((group) => <tr key={`${group.opportunity}-${group.side}-${group.currency}`} className="border-b border-[var(--border)] last:border-0">
              <td className="py-2 pr-3 font-semibold">BUY {group.opportunity}</td><td className="py-2 pr-3">{group.side} · {group.currency}</td><td className="py-2 pr-3 tabular-nums">{group.trades}</td><td className="py-2 pr-3 tabular-nums">{group.wins} / {group.losses}</td><td className="py-2 pr-3 tabular-nums">{formatRate(group.trades ? group.wins / group.trades : null)}</td><td className={`py-2 pr-3 tabular-nums ${group.net > 0 ? "text-emerald-700" : group.net < 0 ? "text-rose-700" : ""}`}>{formatMoney(group.net, group.currency)}</td><td className="py-2 tabular-nums">{formatMoney(group.net / group.trades, group.currency)}</td>
            </tr>)}
            {!everyTickGroups.length && <tr><td colSpan={7} className="py-4 text-center text-[var(--muted)]">No settled Every Tick opportunities recorded yet. New runs will populate this report.</td></tr>}</tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-[var(--muted)]">Attributed {everyTickAttributedCount} settled trades. Positions with fewer than 30 trades are preliminary. This report is observational only; it does not change which buys the bot sends.</p>
      </section>
      <h4 className="mt-5 text-sm font-semibold">First-entry research sample</h4>
      <p className="mt-1 text-xs text-[var(--muted)]">Only the first confirmed contract after a qualifying 3/4-bit pattern is included in this section; follow-on and burst trades are excluded.</p>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-[var(--border)] p-3"><p className="text-2xl font-bold tabular-nums">{overall.sampleSize}</p><p className="text-xs text-[var(--muted)]">Qualifying entries</p></div>
        <div className="rounded-lg border border-[var(--border)] p-3"><p className="text-2xl font-bold tabular-nums">{formatRate(overall.winRate)}</p><p className="text-xs text-[var(--muted)]">Win rate · {overall.wins}W / {overall.losses}L</p></div>
        <div className="rounded-lg border border-[var(--border)] p-3"><p className="text-2xl font-bold tabular-nums">{patternCounts.three} / {patternCounts.four}</p><p className="text-xs text-[var(--muted)]">3-bit / 4-bit entries</p></div>
        <div className="rounded-lg border border-[var(--border)] p-3"><p className="text-2xl font-bold tabular-nums">{loadedCount.toLocaleString()}</p><p className="text-xs text-[var(--muted)]">Settled Even/Odd contracts scanned</p></div>
      </div>
      {currencies.length === 1 && <p className="mt-3 text-sm">Net P/L: <strong>{formatMoney(overall.netProfit, currencies[0])}</strong> · Profit factor: <strong>{formatFactor(overall.profitFactor)}</strong> · Average P/L: <strong>{formatMoney(overall.averageProfit, currencies[0])}</strong> · Max drawdown: <strong>{formatMoney(overall.maxDrawdown, currencies[0])}</strong></p>}
      {currencies.length > 1 && <p className="mt-3 text-xs text-amber-700">Multiple currencies found. Profit and loss are separated by currency in the tables; no cross-currency total is calculated.</p>}
      <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3">
        <h4 className="text-sm font-semibold">How to read the evidence</h4>
        <p className="mt-1 text-xs text-[var(--muted)]">Break-even is estimated from each contract&apos;s buy price ÷ quoted total payout. Win-rate edge is actual win rate minus that break-even rate. Positive edge and positive net P/L are useful clues, not proof of a durable advantage. Groups under 30 trades are preliminary. All groups remain descriptive and do not change live trading.</p>
      </div>
      <PerformanceTable title="1. Entry pattern comparison" note="Compares the 3-opposite-bit and 4-opposite-bit entry patterns." groups={patternGroups}/>
      <PerformanceTable title="2. 50-tick momentum" note="Tests whether short-term 50-tick momentum agreed with, opposed, or was neutral to the entry side." groups={momentum50Groups}/>
      <PerformanceTable title="3. 10-tick momentum" note="Tests the faster 10-tick momentum independently." groups={momentum10Groups}/>
      <PerformanceTable title="4. Momentum agreement" note="Checks whether the 10-tick and 50-tick momentum readings agreed or conflicted." groups={momentumAgreementGroups}/>
      <PerformanceTable title="5. Green digit support" note="Checks whether the most frequent digit belonged to the selected entry parity." groups={greenGroups}/>
      <PerformanceTable title="6. Green + Blue support" note="Separates both digits supporting, only one supporting, neither supporting, and missing snapshots." groups={greenBlueGroups}/>
      <PerformanceTable title="7. Strong-digit balance" note="Compares the number of strong digits (10% threshold in the captured observation window) on the entry side versus the opposite side." groups={strongGroups}/>
      <PerformanceTable title="8. Overall parity trend" note="Checks whether the rolling parity percentage trend agreed with the entry side." groups={trendGroups}/>
      <PerformanceTable title="9. Initial 1,000-tick parity percentages" note="Buckets the entry-side share of the captured overall Even/Odd distribution to test whether the size of the parity imbalance matters." groups={overallParityGroups}/>
      <PerformanceTable title="10. 50-tick parity percentages" note="Compares the actual 50-tick Even/Odd percentage split, not just its momentum direction." groups={momentum50ShareGroups}/>
      <PerformanceTable title="11. 10-tick parity percentages" note="Compares the actual fast 10-tick Even/Odd percentage split." groups={momentum10ShareGroups}/>
      <PerformanceTable title="12. Combined indicator conditions" note="Groups entries by how many of five recorded signals aligned: 50-tick momentum, 10-tick momentum, parity trend, Green digit, and strong-digit advantage." groups={combinedGroups}/>
      <PerformanceTable title="13. Market comparison" note="Keeps different Volatility markets separate so one market does not hide another market's results." groups={marketGroups}/>
      <div className="mt-4 rounded-lg border border-[var(--border)] p-3">
        <h4 className="text-sm font-semibold">Risk and loss diagnostics</h4>
        <div className="mt-2 grid gap-2 text-xs sm:grid-cols-3">
          <p>Maximum consecutive losses: <strong>{overall.maxLosingStreak}</strong></p>
          <p>Gross winning P/L: <strong>{currencies.length === 1 ? formatMoney(overall.grossProfit, currencies[0]) : "See currency-separated tables"}</strong></p>
          <p>Gross losing P/L: <strong>{currencies.length === 1 ? formatMoney(overall.grossLoss, currencies[0]) : "See currency-separated tables"}</strong></p>
        </div>
      </div>
      <p className="mt-3 text-[11px] text-[var(--muted)]">Data isolation: current signed-in user only. All pages of settled Even/Odd history are scanned, then rows with a valid saved 3/4-bit entry snapshot are attributed. {loadedCount - enriched.length} settled contracts had no qualifying entry snapshot and are excluded. Results updated {updatedAt || "—"}. Historical relationships do not guarantee future outcomes.</p>
    </>}
  </section>;
}
