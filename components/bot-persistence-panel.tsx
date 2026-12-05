"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Mode = "run" | "strategy";
type SavedConfig = {
  id: string; name: string; underlying_symbol: string | null; contract_type: "DIGITEVEN" | "DIGITODD" | null;
  stake: number; currency: string | null; operating_mode: Mode; strategy_confirmation_trigger: string | null; duration: number | null; strategy_settings: Record<string, unknown> | null; updated_at: string;
};
type SessionRow = {
  id: string; underlying_symbol: string; operating_mode: Mode; status: string;
  started_at: string | null; ended_at: string | null; currency: string | null;
};
type Props = { stake: string; setStake: (value: string) => void; stake2: string; setStake2: (value: string) => void; targetProfit: string; setTargetProfit: (value: string) => void; stopLoss: string; setStopLoss: (value: string) => void; durationTicks: string; setDurationTicks: (value: string) => void; candleInterval: string; setCandleInterval: (value: string) => void; contractType: "DIGITEVEN" | "DIGITODD"; setContractType: (value: "DIGITEVEN" | "DIGITODD") => void; symbol: string; setSymbol: (value: string) => void; mode: Mode; setMode: (value: Mode) => void };

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString() : "Not started";
}

export function BotPersistencePanel({ stake, setStake, stake2, setStake2, targetProfit, setTargetProfit, stopLoss, setStopLoss, durationTicks, setDurationTicks, candleInterval, setCandleInterval, contractType, setContractType, symbol, setSymbol, mode, setMode }: Props) {
  const [userId, setUserId] = useState<string | null>(null);
  const [configs, setConfigs] = useState<SavedConfig[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [selectedConfigId, setSelectedConfigId] = useState("");
  const [configName, setConfigName] = useState("My Even/Odd bot");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setMessage("");
    try {
      const supabase = createClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      if (!user) {
        setUserId(null); setConfigs([]); setSessions([]);
        setMessage("Authorize with Deriv and sign in to SEMA to save bot settings and view account history.");
        return;
      }
      setUserId(user.id);
      const { error: profileError } = await supabase.from("profiles").upsert(
        { user_id: user.id }, { onConflict: "user_id", ignoreDuplicates: true },
      );
      if (profileError) throw profileError;
      const [configResult, sessionResult] = await Promise.all([
        supabase.from("bot_configs").select("id,name,underlying_symbol,contract_type,stake,currency,operating_mode,strategy_confirmation_trigger,duration,strategy_settings,updated_at").order("updated_at", { ascending: false }).limit(20),
        supabase.from("bot_sessions").select("id,underlying_symbol,operating_mode,status,started_at,ended_at,currency").order("created_at", { ascending: false }).limit(8),
      ]);
      if (configResult.error) throw configResult.error;
      if (sessionResult.error) throw sessionResult.error;
      setConfigs((configResult.data ?? []) as SavedConfig[]);
      setSessions((sessionResult.data ?? []) as SessionRow[]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load your saved SEMA data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    let subscription: { unsubscribe: () => void } | undefined;
    try {
      const { data } = createClient().auth.onAuthStateChange(() => { window.setTimeout(() => { void refresh(); }, 0); });
      subscription = data.subscription;
    } catch { /* Supabase environment variables may not be configured locally yet. */ }
    return () => subscription?.unsubscribe();
  }, [refresh]);

  async function saveConfig() {
    if (!userId || saving) return;
    const parsedStake = Number(stake);
    if (!Number.isFinite(parsedStake) || parsedStake < 0.35) { setMessage("Stake must be at least 0.35 in your Deriv account currency."); return; }
    if (!symbol) { setMessage("Select an available Volatility market before saving."); return; }
    setSaving(true); setMessage("");
    try {
      const { error } = await createClient().from("bot_configs").insert({
        user_id: userId, name: configName.trim() || "My Even/Odd bot", underlying_symbol: symbol,
        stake: parsedStake, contract_type: contractType, operating_mode: mode, duration: Number(durationTicks), duration_unit: "t", amount_basis: "stake",
        strategy_settings: { strategy: "even_odd", observation_window: 1000, strong_digit_percent: 10,
          strong_digit_minimum_count: 100, green_digit_required: true, tie_behavior: "wait", stake_2: Number(stake2),
          target_profit: targetProfit === "" ? null : Number(targetProfit), stop_loss: stopLoss === "" ? null : Number(stopLoss), candle_interval: Number(candleInterval) },
      });
      if (error) throw error;
      setMessage("Bot configuration saved to your SEMA account.");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save bot configuration.");
    } finally { setSaving(false); }
  }

  function loadConfig() {
    const config = configs.find((item) => item.id === selectedConfigId);
    if (!config) return;
    setStake(String(config.stake)); setMode(config.operating_mode); if (config.underlying_symbol) setSymbol(config.underlying_symbol);
    const settings = config.strategy_settings ?? {};
    setStake2(String(settings.stake_2 ?? "0.35"));
    setTargetProfit(settings.target_profit == null ? "" : String(settings.target_profit));
    setStopLoss(settings.stop_loss == null ? "" : String(settings.stop_loss));
    setDurationTicks(String(config.duration ?? 1));
    setCandleInterval(String(settings.candle_interval ?? 1));
    if (config.contract_type) setContractType(config.contract_type);
    setMessage(`Loaded “${config.name}”. Save again to store your changes as a new configuration.`);
  }

  return <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5 xl:col-span-2">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="font-semibold">Saved bot configurations & account history</h3><p className="mt-1 text-sm text-[var(--muted)]">Your settings and session records are stored under your signed-in SEMA identity.</p></div>
      <span className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs">{userId ? "SEMA SIGNED IN" : "SIGN-IN REQUIRED"}</span>
    </div>
    <div className="mt-5 grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
      <label className="flex flex-col gap-2 text-xs text-[var(--muted)]">CONFIGURATION NAME
        <input value={configName} onChange={(event) => setConfigName(event.target.value)} maxLength={60} className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-3 text-sm text-white" />
      </label>
      <label className="flex flex-col gap-2 text-xs text-[var(--muted)]">SAVED CONFIGURATIONS
        <select value={selectedConfigId} onChange={(event) => setSelectedConfigId(event.target.value)} className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-3 text-sm text-white">
          <option value="">Choose a saved configuration…</option>
          {configs.map((config) => <option key={config.id} value={config.id}>{config.name} · {config.stake} · {config.operating_mode}</option>)}
        </select>
      </label>
      <div className="flex gap-2">
        <button onClick={loadConfig} disabled={!selectedConfigId} className="rounded-lg border border-[var(--border)] px-4 py-3 text-sm disabled:opacity-40">Load</button>
        <button onClick={saveConfig} disabled={!userId || saving} className="rounded-lg bg-emerald-400 px-4 py-3 text-sm font-semibold text-slate-950 disabled:opacity-40">{saving ? "Saving…" : "Save config"}</button>
      </div>
    </div>
    <div className="mt-5 grid gap-3 sm:grid-cols-3">
      <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Saved configurations</p><p className="mt-1 text-xl font-semibold">{configs.length}</p></div>
      <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Recorded bot sessions</p><p className="mt-1 text-xl font-semibold">{sessions.length}</p></div>
      <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Current market</p><p className="mt-1 truncate text-sm font-semibold">{symbol || "Waiting for market"}</p></div>
    </div>
    <div className="mt-5">
      <div className="flex items-center justify-between gap-3"><h4 className="text-sm font-semibold">Recent bot sessions</h4><button onClick={() => void refresh()} className="text-xs text-emerald-300 underline">Refresh</button></div>
      {sessions.length ? <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs">
        <thead className="text-[var(--muted)]"><tr><th className="pb-2">Market</th><th className="pb-2">Mode</th><th className="pb-2">Status</th><th className="pb-2">Started</th><th className="pb-2">Currency</th></tr></thead>
        <tbody>{sessions.map((session) => <tr key={session.id} className="border-t border-[var(--border)]">
          <td className="py-3">{session.underlying_symbol}</td><td className="py-3">{session.operating_mode}</td><td className="py-3">{session.status}</td><td className="py-3">{formatDate(session.started_at)}</td><td className="py-3">{session.currency ?? "—"}</td>
        </tr>)}</tbody>
      </table></div> : <p className="mt-3 rounded-lg border border-dashed border-[var(--border)] p-4 text-sm text-[var(--muted)]">No bot sessions have been recorded yet. Session history will populate when the execution lifecycle is connected.</p>}
    </div>
    {message && <p role="status" className="mt-4 text-sm text-[var(--muted)]">{message}</p>}
    {loading && <p className="mt-2 text-xs text-[var(--muted)]">Loading your SEMA account data…</p>}
  </section>;
}
