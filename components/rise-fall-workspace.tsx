"use client";

import { useMemo, useState } from "react";
import type { TickPoint } from "@/lib/deriv";

type Candle = { time: number; open: number; high: number; low: number; close: number };
type IndicatorPoint = { candle: Candle; rsi: number | null; middle: number | null; upper: number | null; lower: number | null };
type Props = { ticks: TickPoint[]; symbol: string; connection: string };

function buildCandles(ticks: TickPoint[]): Candle[] {
  const candles = new Map<number, Candle>();
  for (const tick of ticks) {
    const time = Math.floor(tick.epoch / 120) * 120;
    const price = Number(tick.quote);
    if (!Number.isFinite(price)) continue;
    const current = candles.get(time);
    if (!current) candles.set(time, { time, open: price, high: price, low: price, close: price });
    else {
      current.high = Math.max(current.high, price);
      current.low = Math.min(current.low, price);
      current.close = price;
    }
  }
  return [...candles.values()].sort((a, b) => a.time - b.time);
}

function calculateRsi(closes: number[], period = 14): Array<number | null> {
  const result: Array<number | null> = Array(closes.length).fill(null);
  if (closes.length <= period) return result;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = closes[i] - closes[i - 1];
    if (change > 0) gains += change;
    else losses -= change;
  }
  let averageGain = gains / period;
  let averageLoss = losses / period;
  result[period] = averageLoss === 0 ? (averageGain === 0 ? 50 : 100) : 100 - 100 / (1 + averageGain / averageLoss);
  for (let i = period + 1; i < closes.length; i += 1) {
    const change = closes[i] - closes[i - 1];
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    result[i] = averageLoss === 0 ? (averageGain === 0 ? 50 : 100) : 100 - 100 / (1 + averageGain / averageLoss);
  }
  return result;
}

function calculateIndicators(candles: Candle[]): IndicatorPoint[] {
  const closes = candles.map((candle) => candle.close);
  const rsi = calculateRsi(closes, 14);
  return candles.map((candle, index) => {
    if (index < 19) return { candle, rsi: rsi[index], middle: null, upper: null, lower: null };
    const window = closes.slice(index - 19, index + 1);
    const middle = window.reduce((sum, value) => sum + value, 0) / 20;
    const variance = window.reduce((sum, value) => sum + (value - middle) ** 2, 0) / 20;
    const deviation = Math.sqrt(variance);
    return { candle, rsi: rsi[index], middle, upper: middle + 2 * deviation, lower: middle - 2 * deviation };
  });
}

function pathFor(points: Array<number | null>, min: number, max: number, width: number, height: number): string {
  const valid = points.map((value, index) => value === null ? null : [index * width / Math.max(1, points.length - 1), height - ((value - min) / Math.max(0.0000001, max - min)) * height] as const);
  return valid.map((point, index) => point ? `${index === 0 || !valid[index - 1] ? "M" : "L"} ${point[0].toFixed(1)} ${point[1].toFixed(1)}` : "").filter(Boolean).join(" ");
}

function formatTime(epoch: number) {
  return new Date(epoch * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function RiseFallWorkspace({ ticks, symbol, connection }: Props) {
  const [stake, setStake] = useState("0.35");
  const [duration, setDuration] = useState("1");
  const [targetProfit, setTargetProfit] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const analysis = useMemo(() => { const candles = buildCandles(ticks); return calculateIndicators(candles.slice(0, -1)); }, [ticks]);
  const visible = analysis.slice(-60);
  const latest = analysis.at(-1);
  const previous = analysis.at(-2);
  const enough = analysis.length >= 34;
  const riseSignal = Boolean(latest && previous && latest.rsi !== null && previous.rsi !== null &&
    previous.rsi < 30 && latest.rsi > previous.rsi && previous.lower !== null &&
    previous.candle.low <= previous.lower && latest.middle !== null &&
    latest.candle.close > latest.lower! && latest.candle.close < latest.upper!);
  const fallSignal = Boolean(latest && previous && latest.rsi !== null && previous.rsi !== null &&
    previous.rsi > 70 && latest.rsi < previous.rsi && previous.upper !== null &&
    previous.candle.high >= previous.upper && latest.middle !== null &&
    latest.candle.close < latest.upper! && latest.candle.close > latest.lower!);
  const signal = riseSignal ? "RISE" : fallSignal ? "FALL" : "WAIT";
  const prices = visible.flatMap((item) => [item.candle.low, item.candle.high, item.lower, item.upper].filter((value): value is number => value !== null));
  const min = prices.length ? Math.min(...prices) : 0;
  const max = prices.length ? Math.max(...prices) : 1;
  const pricePath = pathFor(visible.map((item) => item.candle.close), min, max, 900, 250);
  const upperPath = pathFor(visible.map((item) => item.upper), min, max, 900, 250);
  const middlePath = pathFor(visible.map((item) => item.middle), min, max, 900, 250);
  const lowerPath = pathFor(visible.map((item) => item.lower), min, max, 900, 250);
  const rsiPath = pathFor(visible.map((item) => item.rsi), 0, 100, 900, 100);
  return <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_310px]">
    <div className="min-w-0 space-y-4">
      <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Rise/Fall · Live chart</p><h2 className="mt-1 text-xl font-bold">{symbol || "Select a Volatility market"}</h2></div>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${connection === "connected" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{connection}</span>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-xs"><span className="rounded-md bg-slate-100 px-2 py-1">2-minute candles</span><span className="rounded-md bg-slate-100 px-2 py-1">Bollinger 20, 2σ</span><span className="rounded-md bg-slate-100 px-2 py-1">RSI 14</span></div>
        <div className="mt-4 overflow-hidden rounded-lg border border-[var(--border)] bg-white p-2">
          {visible.length ? <svg viewBox="0 0 900 250" role="img" aria-label="Live price close with Bollinger Bands" className="h-auto w-full">
            <path d={upperPath} fill="none" stroke="#0ea5e9" strokeWidth="2" strokeDasharray="5 4"/>
            <path d={middlePath} fill="none" stroke="#64748b" strokeWidth="1.5"/>
            <path d={lowerPath} fill="none" stroke="#0ea5e9" strokeWidth="2" strokeDasharray="5 4"/>
            <path d={pricePath} fill="none" stroke="#0f766e" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round"/>
          </svg> : <div className="grid h-56 place-items-center text-sm text-slate-500">Waiting for live tick history…</div>}
        </div>
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-[var(--muted)]"><span className="text-teal-700">— Price close</span><span className="text-sky-600">- - Bollinger upper/lower</span><span>— Middle band (SMA 20)</span></div>
        <div className="mt-5 flex items-center justify-between"><h3 className="font-semibold">RSI (14)</h3><span className="text-sm font-bold tabular-nums">{latest?.rsi === null || latest?.rsi === undefined ? "Collecting candles" : latest.rsi.toFixed(2)}</span></div>
        <div className="mt-2 overflow-hidden rounded-lg border border-[var(--border)] bg-white p-2">
          <svg viewBox="0 0 900 100" role="img" aria-label="Relative Strength Index" className="h-auto w-full">
            <path d="M0 30 H900 M0 70 H900" stroke="#cbd5e1" strokeDasharray="5 5"/>
            <path d={rsiPath} fill="none" stroke="#7c3aed" strokeWidth="2.5"/>
          </svg>
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-[var(--muted)]"><span>Oversold 30</span><span>Neutral 50</span><span>Overbought 70</span></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Completed candles</p><p className="mt-1 text-xl font-semibold tabular-nums">{analysis.length}</p></div>
          <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">RSI</p><p className="mt-1 text-xl font-semibold tabular-nums">{latest?.rsi?.toFixed(1) ?? "—"}</p></div>
          <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Latest candle</p><p className="mt-1 text-sm font-semibold">{latest ? formatTime(latest.candle.time) : "—"}</p></div>
        </div>
        {!enough && <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">Collecting at least 34 completed 2-minute candles before RSI and Bollinger signals can be evaluated reliably. Current: {analysis.length}.</p>}
      </section>
    </div>
    <aside className="h-fit space-y-4 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4 xl:sticky xl:top-4">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Rise/Fall trading sidebar</p><h2 className="mt-1 text-lg font-bold">Strategy controls</h2></div>
      <div className={`rounded-lg p-3 ${signal === "RISE" ? "bg-emerald-50 text-emerald-900" : signal === "FALL" ? "bg-rose-50 text-rose-900" : "bg-amber-50 text-amber-900"}`}>
        <p className="text-xs font-semibold uppercase tracking-wide">Indicator signal</p><p className="mt-1 text-2xl font-black">{signal}</p><p className="mt-1 text-xs">{!enough ? "Waiting for sufficient candle history" : signal === "WAIT" ? "Both-indicator entry conditions are not met" : "Both RSI and Bollinger conditions are met on the latest completed candle"}</p>
      </div>
      <label className="block text-sm font-medium">Stake (USD)<input className="mt-1 w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2" type="number" min="0.35" step="0.01" value={stake} onChange={(event) => setStake(event.target.value)}/></label>
      <label className="block text-sm font-medium">Contract duration<select className="mt-1 w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2" value={duration} onChange={(event) => setDuration(event.target.value)}><option value="1">1 tick</option><option value="5">5 ticks</option><option value="10">10 ticks</option></select></label>
      <label className="block text-sm font-medium">Target profit (optional)<input className="mt-1 w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2" type="number" min="0.01" step="0.01" value={targetProfit} onChange={(event) => setTargetProfit(event.target.value)} placeholder="Not set"/></label>
      <label className="block text-sm font-medium">Stop loss (optional)<input className="mt-1 w-full rounded-lg border border-[var(--border)] bg-white px-3 py-2" type="number" min="0.01" step="0.01" value={stopLoss} onChange={(event) => setStopLoss(event.target.value)} placeholder="Not set"/></label>
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs leading-5 text-amber-900"><strong>Execution is not enabled yet.</strong> These controls are configuration previews only. Live Rise/Fall purchases remain disabled until Deriv contract support, persistence and settlement reconciliation are implemented and tested.</div>
      <div className="border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)]">Settings preview · stake {stake || "—"} · duration {duration} tick(s)</div>
    </aside>
  </div>;
}
