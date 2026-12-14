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
type RecoveryRow = { outstanding_loss: number; recovery_profit: number; recovery_target: number; status: "clear" | "pending" | "paused"; last_market_symbol: string | null; updated_at: string };
type Props = { derivAccountId: string | null; currency: string | null; onRecoveryStateChange: (state: { status: "clear" | "pending" | "paused"; outstandingLoss: number; symbol: string | null }) => void; onRecoverySummaryChange: (targetRemaining: number | null) => void; disabled: boolean; stake: string; setStake: (value: string) => void; stake2: string; setStake2: (value: string) => void; maxConsecutiveLosses: string; setMaxConsecutiveLosses: (value: string) => void; candleInterval: string; setCandleInterval: (value: string) => void; targetProfit: string; setTargetProfit: (value: string) => void; stopLoss: string; setStopLoss: (value: string) => void; durationTicks: string; setDurationTicks: (value: string) => void; contractType: "DIGITEVEN" | "DIGITODD"; setContractType: (value: "DIGITEVEN" | "DIGITODD") => void; symbol: string; setSymbol: (value: string) => void; mode: Mode; setMode: (value: Mode) => void; recoveryEnabled: boolean; setRecoveryEnabled: (value: boolean) => void; recoveryLossLimitPercent: string; setRecoveryLossLimitPercent: (value: string) => void; recoveryTarget: string; setRecoveryTarget: (value: string) => void; soundEnabled: boolean; setSoundEnabled: (value: boolean) => void; profitSoundEnabled: boolean; setProfitSoundEnabled: (value: boolean) => void; lossSoundEnabled: boolean; setLossSoundEnabled: (value: boolean) => void };

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString() : "Not started";
}

export function BotPersistencePanel({ derivAccountId, currency, onRecoveryStateChange, onRecoverySummaryChange, disabled, stake, setStake, stake2, setStake2, maxConsecutiveLosses, setMaxConsecutiveLosses, candleInterval, setCandleInterval, targetProfit, setTargetProfit, stopLoss, setStopLoss, durationTicks, setDurationTicks, contractType, setContractType, symbol, setSymbol, mode, setMode, recoveryEnabled, setRecoveryEnabled, recoveryLossLimitPercent, setRecoveryLossLimitPercent, recoveryTarget, setRecoveryTarget, soundEnabled, setSoundEnabled, profitSoundEnabled, setProfitSoundEnabled, lossSoundEnabled, setLossSoundEnabled }: Props) {
  const [userId, setUserId] = useState<string | null>(null);
  const [configs, setConfigs] = useState<SavedConfig[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [recoveryRecord, setRecoveryRecord] = useState<RecoveryRow | null>(null);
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
        setUserId(null); setConfigs([]); setSessions([]); setRecoveryRecord(null);
        onRecoveryStateChange({ status: "clear", outstandingLoss: 0, symbol: null });
        onRecoverySummaryChange(null);
        setMessage("Login to save your bot and view your history.");
        return;
      }
      setUserId(user.id);
      const [configResult, sessionResult, recoveryResult] = await Promise.all([
        supabase.from("bot_configs").select("id,name,underlying_symbol,contract_type,stake,currency,operating_mode,strategy_confirmation_trigger,duration,strategy_settings,updated_at").order("updated_at", { ascending: false }).limit(20),
        supabase.from("bot_sessions").select("id,underlying_symbol,operating_mode,status,started_at,ended_at,currency").order("created_at", { ascending: false }).limit(8),
        derivAccountId && currency ? supabase.from("recovery_accounts").select("outstanding_loss,recovery_profit,recovery_target,status,last_market_symbol,updated_at").eq("user_id", user.id).eq("deriv_account_id", derivAccountId).eq("currency", currency).maybeSingle() : Promise.resolve({ data: null, error: null }),
      ]);
      if (configResult.error) throw configResult.error;
      if (sessionResult.error) throw sessionResult.error;
      if (recoveryResult.error) throw recoveryResult.error;
      setConfigs((configResult.data ?? []) as SavedConfig[]);
      setSessions((sessionResult.data ?? []) as SessionRow[]);
      const recovery = recoveryResult.data as RecoveryRow | null;
      setRecoveryRecord(recovery);
      onRecoveryStateChange({ status: recovery?.status ?? "clear", outstandingLoss: Number(recovery?.outstanding_loss ?? 0), symbol: recovery?.last_market_symbol ?? null });
      onRecoverySummaryChange(recovery ? Math.max(0, Number(recovery.recovery_target ?? 0) - Number(recovery.recovery_profit ?? 0)) : null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load your saved data.");
    } finally {
      setLoading(false);
    }
  }, [derivAccountId, currency, onRecoveryStateChange, onRecoverySummaryChange]);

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
    const parsedStake2 = Number(stake2);
    const parsedLossLimit = Number(maxConsecutiveLosses);
    const parsedCandleInterval = Number(candleInterval);
    if (!Number.isFinite(parsedStake) || parsedStake < 0.35 || !Number.isFinite(parsedStake2) || parsedStake2 < 0.35) { setMessage("Stake 1 and Stake 2 must each be at least 0.35 in your account currency."); return; }
    if (!Number.isSafeInteger(parsedLossLimit) || parsedLossLimit < 1 || parsedLossLimit > 20) { setMessage("Choose a consecutive-loss limit between 1 and 20."); return; }
    if (!Number.isSafeInteger(parsedCandleInterval) || parsedCandleInterval < 1) { setMessage("Choose a valid candle interval."); return; }
    const parsedRecoveryLimit = Number(recoveryLossLimitPercent);
    const parsedRecoveryTarget = Number(recoveryTarget);
    if (!Number.isFinite(parsedRecoveryLimit) || parsedRecoveryLimit < 1 || parsedRecoveryLimit > 50 || !Number.isFinite(parsedRecoveryTarget) || parsedRecoveryTarget < 0) { setMessage("Recovery protection must be 1–50% and the recovery target cannot be negative."); return; }
    if (!symbol) { setMessage("Select an available Volatility market before saving."); return; }
    setSaving(true); setMessage("");
    try {
      const { error } = await createClient().from("bot_configs").insert({
        user_id: userId, name: configName.trim() || "My Even/Odd bot", underlying_symbol: symbol,
        stake: parsedStake, contract_type: contractType, operating_mode: mode, duration: Number(durationTicks), duration_unit: "t", amount_basis: "stake",
        strategy_settings: { strategy: "even_odd", observation_window: 1000, momentum_windows: [10, 50], strong_digit_percent: 10,
          strong_digit_minimum_count: 100, green_digit_required: true, blue_digit_support: true, tie_behavior: "wait",
          entry_rules: { standard_opposite_run_lengths: [3, 4], dominance_early_entry_run_length: 2,
            dominance_requires_10_50_momentum_agreement: true, dominance_requires_matching_parity_trend: true,
            dominance_requires_50_tick_percentage_lead: true, reject_opposite_run_length_gte: 5 },
          direction_shift: { warning_starts_at_opposite_streak: 4, shift_at_opposite_streak: 7, resume_old_side_if_streak_breaks_before_shift: true },
          every_tick_max_opportunities: 7, stake_2: parsedStake2, candle_interval: parsedCandleInterval, stake_progression: "stake_1_then_stake_2_reset_on_win",
          max_consecutive_losses: parsedLossLimit, target_profit: targetProfit === "" ? null : Number(targetProfit),
          stop_loss: stopLoss === "" ? null : Number(stopLoss),
          recovery_strategy: { enabled: recoveryEnabled, loss_limit_percent: parsedRecoveryLimit, recovery_target: parsedRecoveryTarget, debt_persists_across_markets: true, stop_market_on_safety_override: true }, sound_notifications: { enabled: soundEnabled, profit: profitSoundEnabled, loss: lossSoundEnabled } },
      });
      if (error) throw error;
      setMessage("Bot saved.");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save bot configuration.");
    } finally { setSaving(false); }
  }

  function loadConfig() {
    const config = configs.find((item) => item.id === selectedConfigId);
    if (!config) return;
    const settings = config.strategy_settings ?? {};
    setStake(String(config.stake)); setStake2(settings.stake_2 == null ? String(config.stake * 2) : String(settings.stake_2)); setMaxConsecutiveLosses(settings.max_consecutive_losses == null ? "2" : String(settings.max_consecutive_losses)); setCandleInterval(settings.candle_interval == null ? "1" : String(settings.candle_interval)); setMode(config.operating_mode); if (config.underlying_symbol) setSymbol(config.underlying_symbol);
    setTargetProfit(settings.target_profit == null ? "" : String(settings.target_profit));
    setStopLoss(settings.stop_loss == null ? "" : String(settings.stop_loss));
    const recovery = (settings.recovery_strategy ?? {}) as Record<string, unknown>;
    setRecoveryEnabled(recovery.enabled === true);
    setRecoveryLossLimitPercent(recovery.loss_limit_percent == null ? "10" : String(recovery.loss_limit_percent));
    setRecoveryTarget(recovery.recovery_target == null ? "0.05" : String(recovery.recovery_target));
    const sounds = (settings.sound_notifications ?? {}) as Record<string, unknown>;
    setSoundEnabled(sounds.enabled === true);
    setProfitSoundEnabled(sounds.profit !== false);
    setLossSoundEnabled(sounds.loss !== false);
    setDurationTicks(String(config.duration ?? 1));
    if (config.contract_type) setContractType(config.contract_type);
    setMessage(`Loaded “${config.name}”. Save again to store your changes as a new configuration.`);
  }

  return <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5 xl:col-span-2">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="font-semibold">Saved bots & history</h3><p className="mt-1 text-sm text-[var(--muted)]">Save your settings and review past activity.</p></div>
    </div>
    <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h4 className="font-semibold">Recovery Strategy</h4><p className="mt-1 max-w-2xl text-xs text-slate-600">When enabled, realised losses are carried across markets in a persistent account ledger. A safety stop ends the current market session but does not erase the recovery debt.</p></div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={recoveryEnabled} disabled={disabled} onChange={(event) => setRecoveryEnabled(event.target.checked)} /> Enable recovery</label>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-slate-600">Account loss safety limit (%)
          <input type="number" min="1" max="50" step="1" value={recoveryLossLimitPercent} disabled={disabled || !recoveryEnabled} onChange={(event) => setRecoveryLossLimitPercent(event.target.value)} className="rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm text-slate-900" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-600">Recovery profit target (0 = recover loss only)
          <input type="number" min="0" step="0.01" value={recoveryTarget} disabled={disabled || !recoveryEnabled} onChange={(event) => setRecoveryTarget(event.target.value)} className="rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm text-slate-900" />
        </label>
      </div>
      <p className="mt-2 text-xs text-slate-600">Default safety limit: 10% of the balance when the first recovery loss occurs. This is independent of the optional Target Profit and Stop Loss fields. Reaching it pauses recovery and blocks further automated purchases.</p>
      <div className="mt-3 grid gap-2 rounded-lg border border-emerald-200 bg-white p-3 sm:grid-cols-3">
        <div><p className="text-xs text-slate-500">Outstanding recovery debt</p><p className="mt-1 text-lg font-semibold tabular-nums">{recoveryRecord ? `${Number(recoveryRecord.outstanding_loss).toFixed(2)} ${currency ?? ""}` : `0.00 ${currency ?? ""}`}</p></div>
        <div><p className="text-xs text-slate-500">Recovery status</p><p className="mt-1 text-sm font-semibold">{recoveryRecord?.status === "paused" ? "Safety paused" : recoveryRecord?.status === "pending" ? "Recovery pending" : "No outstanding debt"}</p></div>
        <div><p className="text-xs text-slate-500">Last market</p><p className="mt-1 truncate text-sm font-semibold">{recoveryRecord?.last_market_symbol ?? "—"}</p></div>
      </div>
      <p className="mt-2 text-xs text-slate-500">{derivAccountId ? "Recovery figures are scoped to the connected Deriv account and currency. Sequential recovery uses the actual quoted net payout rate and caps recovery stakes at 2× the configured base stake; Every Tick mode retains its configured per-tick stake." : "Connect a Deriv account to view its recovery ledger."}</p>
    </div>
    <div className="mt-5 grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
      <label className="flex flex-col gap-2 text-xs text-[var(--muted)]">BOT NAME
        <input value={configName} onChange={(event) => setConfigName(event.target.value)} maxLength={60} disabled={disabled} className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-3 text-sm text-white" />
      </label>
      <label className="flex flex-col gap-2 text-xs text-[var(--muted)]">SAVED BOTS
        <select value={selectedConfigId} onChange={(event) => setSelectedConfigId(event.target.value)} disabled={disabled} className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-3 text-sm text-white">
          <option value="">Choose a saved configuration…</option>
          {configs.map((config) => <option key={config.id} value={config.id}>{config.name} · {config.stake} · {config.operating_mode}</option>)}
        </select>
      </label>
      <div className="flex gap-2">
        <button onClick={loadConfig} disabled={disabled || !selectedConfigId} className="rounded-lg border border-[var(--border)] px-4 py-3 text-sm disabled:opacity-40">Load</button>
        <button onClick={saveConfig} disabled={disabled || !userId || saving} className="rounded-lg bg-emerald-400 px-4 py-3 text-sm font-semibold text-slate-950 disabled:opacity-40">{saving ? "Saving…" : "Save bot"}</button>
      </div>
    </div>
    <div className="mt-5 grid gap-3 sm:grid-cols-3">
      <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Saved bots</p><p className="mt-1 text-xl font-semibold">{configs.length}</p></div>
      <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Previous runs</p><p className="mt-1 text-xl font-semibold">{sessions.length}</p></div>
      <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Current market</p><p className="mt-1 truncate text-sm font-semibold">{symbol || "Waiting for market"}</p></div>
    </div>
    <div className="mt-5">
      <div className="flex items-center justify-between gap-3"><h4 className="text-sm font-semibold">Recent runs</h4><button onClick={() => void refresh()} className="text-xs text-emerald-300 underline">Refresh</button></div>
      {sessions.length ? <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-xs">
        <thead className="text-[var(--muted)]"><tr><th className="pb-2">Market</th><th className="pb-2">Mode</th><th className="pb-2">Status</th><th className="pb-2">Started</th><th className="pb-2">Currency</th></tr></thead>
        <tbody>{sessions.map((session) => <tr key={session.id} className="border-t border-[var(--border)]">
          <td className="py-3">{session.underlying_symbol}</td><td className="py-3">{session.operating_mode}</td><td className="py-3">{session.status}</td><td className="py-3">{formatDate(session.started_at)}</td><td className="py-3">{session.currency ?? "—"}</td>
        </tr>)}</tbody>
      </table></div> : <p className="mt-3 rounded-lg border border-dashed border-[var(--border)] p-4 text-sm text-[var(--muted)]">No trading history yet.</p>}
    </div>
    {message && <p role="status" className="mt-4 text-sm text-[var(--muted)]">{message}</p>}
    {loading && <p className="mt-2 text-xs text-[var(--muted)]">Loading…</p>}
  </section>;
}
