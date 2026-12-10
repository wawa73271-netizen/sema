"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { summarizeHistoricalPerformance, type HistoricalOutcome } from "@/lib/even-odd-intelligence";

type EntryContext = { triggerRunLength?: number; momentum50?: string };
type ContractRow = { profit: number | string | null; status: string; details: Record<string, unknown> | null };

function formatRate(value: number | null) {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}
function formatFactor(value: number | null) {
  return value === null ? "—" : Number.isFinite(value) ? value.toFixed(2) : "∞";
}

export function EvenOddHistoricalPerformance() {
  const [rows, setRows] = useState<ContractRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const supabase = createSupabaseClient();
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user) {
        setRows([]);
        setLoading(false);
        return;
      }
      const { data, error: queryError } = await supabase
        .from("trading_contracts")
        .select("profit,status,details")
        .eq("user_id", user.id)
        .eq("strategy_type", "even_odd")
        .in("status", ["won", "lost"])
        .order("settled_at", { ascending: false })
        .limit(1000);
      if (queryError) throw queryError;
      setRows((data ?? []) as ContractRow[]);
      setUpdatedAt(new Date().toLocaleTimeString());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load historical Even/Odd results.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const enriched = rows.flatMap((row) => {
    const context = (row.details?.entry_context ?? null) as EntryContext | null;
    const runLength = Number(context?.triggerRunLength);
    const profit = Number(row.profit);
    if ((runLength !== 3 && runLength !== 4) || !Number.isFinite(profit)) return [];
    return [{ outcome: { profit, won: row.status === "won" } satisfies HistoricalOutcome, runLength, momentum: context?.momentum50 ?? "UNKNOWN" }];
  });

  const summarize = (items: typeof enriched) => summarizeHistoricalPerformance(items.map((item) => item.outcome));
  const groups = [3, 4].map((length) => {
    const items = enriched.filter((item) => item.runLength === length);
    return { length, stats: summarize(items), evenMomentum: summarize(items.filter((item) => item.momentum === "EVEN")), oddMomentum: summarize(items.filter((item) => item.momentum === "ODD")), neutralMomentum: summarize(items.filter((item) => item.momentum === "NEUTRAL")) };
  });

  return <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="font-semibold">Historical entry performance</h3><p className="mt-1 text-xs text-[var(--muted)]">Only the first confirmed trade from each 3-bit or 4-bit strategy entry is counted; continuous follow-on trades are excluded.</p></div>
      <button type="button" onClick={() => void load()} disabled={loading} className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold disabled:opacity-50">{loading ? "Refreshing…" : "Refresh results"}</button>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
    {loading && <p className="mt-3 text-sm text-[var(--muted)]">Loading settled trade history…</p>}
    {!loading && !error && <>
      <div className="mt-4 grid grid-cols-2 gap-3">
        {groups.map(({ length, stats }) => <div key={length} className="rounded-lg border border-[var(--border)] p-3">
          <p className="text-sm font-semibold">{length} opposite bits</p>
          <p className="mt-2 text-xl font-bold tabular-nums">{formatRate(stats.winRate)}</p>
          <p className="text-xs text-[var(--muted)]">Win rate · {stats.sampleSize} trades</p>
          <div className="mt-2 flex justify-between gap-2 text-xs"><span className="text-[var(--muted)]">Net P/L</span><strong className="tabular-nums">{stats.netProfit.toFixed(2)}</strong></div>
          <div className="mt-1 flex justify-between gap-2 text-xs"><span className="text-[var(--muted)]">Profit factor</span><strong className="tabular-nums">{formatFactor(stats.profitFactor)}</strong></div>
          <div className="mt-1 flex justify-between gap-2 text-xs"><span className="text-[var(--muted)]">Average P/L per trade</span><strong className="tabular-nums">{stats.averageProfit === null ? "—" : stats.averageProfit.toFixed(3)}</strong></div>
        </div>)}
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[460px] text-left text-xs">
          <thead><tr className="border-b border-[var(--border)] text-[var(--muted)]"><th className="py-2 pr-3">Entry pattern</th><th className="py-2 pr-3">50-tick momentum</th><th className="py-2 pr-3">Trades</th><th className="py-2 pr-3">Win rate</th><th className="py-2">Net P/L</th></tr></thead>
          <tbody>{groups.flatMap(({ length, evenMomentum, oddMomentum, neutralMomentum }) => [
            { label: `${length} bits`, momentum: "EVEN", stats: evenMomentum },
            { label: `${length} bits`, momentum: "ODD", stats: oddMomentum },
            { label: `${length} bits`, momentum: "NEUTRAL", stats: neutralMomentum },
          ]).map((item, index) => <tr key={`${item.label}-${item.momentum}`} className={index % 3 === 2 ? "" : "border-b border-[var(--border)]"}>
            <td className="py-2 pr-3">{item.label}</td><td className="py-2 pr-3">{item.momentum}</td><td className="py-2 pr-3 tabular-nums">{item.stats.sampleSize}</td><td className="py-2 pr-3 tabular-nums">{formatRate(item.stats.winRate)}</td><td className="py-2 tabular-nums">{item.stats.netProfit.toFixed(2)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="mt-3 text-[11px] text-[var(--muted)]">Only contracts with a saved entry snapshot are included. Results are descriptive, not predictions. Treat groups with fewer than 30 trades as preliminary. {updatedAt ? `Updated ${updatedAt}.` : ""}</p>
    </>}
  </section>;
}
