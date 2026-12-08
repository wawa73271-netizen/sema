"use client";

import { useEffect, useMemo, useState } from "react";
import { DERIV_PUBLIC_WS, type TickPoint } from "@/lib/deriv";
import { RiseFallExecutionPanel } from "@/components/rise-fall-execution-panel";

type Candle = { time: number; open: number; high: number; low: number; close: number };
type IndicatorPoint = { candle: Candle; rsi: number | null; middle: number | null; upper: number | null; lower: number | null };
type Props = { ticks: TickPoint[]; symbol: string; connection: string; enabled: boolean };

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

export function RiseFallWorkspace({ ticks, symbol, connection, enabled }: Props) {
  const [historyCandles, setHistoryCandles] = useState<Candle[]>([]);
  useEffect(() => {
    if (!symbol) { setHistoryCandles([]); return; }
    const socket = new WebSocket(DERIV_PUBLIC_WS);
    socket.onopen = () => socket.send(JSON.stringify({
      ticks_history: symbol, count: 100, end: "latest", style: "candles",
      granularity: 120, subscribe: 1, req_id: 7101,
    }));
    socket.onmessage = (event) => {
      let data: Record<string, unknown>;
      try { data = JSON.parse(String(event.data)) as Record<string, unknown>; } catch { return; }
      if (data.error) return;
      if (data.msg_type === "candles" && Array.isArray(data.candles)) {
        const parsed = (data.candles as Array<Record<string, unknown>>).map((item) => ({
          time: Number(item.epoch), open: Number(item.open), high: Number(item.high),
          low: Number(item.low), close: Number(item.close),
        })).filter((item) => Number.isFinite(item.time) && [item.open, item.high, item.low, item.close].every(Number.isFinite));
        setHistoryCandles(parsed);
      }
      if (data.msg_type === "ohlc" && data.ohlc && typeof data.ohlc === "object") {
        const item = data.ohlc as Record<string, unknown>;
        const candle = { time: Number(item.epoch), open: Number(item.open), high: Number(item.high), low: Number(item.low), close: Number(item.close) };
        if (![candle.time, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)) return;
        setHistoryCandles((current) => {
          const next = current.filter((entry) => entry.time !== candle.time);
          next.push(candle);
          return next.sort((a, b) => a.time - b.time).slice(-150);
        });
      }
    };
    return () => socket.close();
  }, [symbol]);
  const completedCandles = useMemo(
    () => historyCandles.filter((candle) => candle.time + 120 <= Math.floor(Date.now() / 1000)),
    [historyCandles],
  );
  const analysis = useMemo(() => calculateIndicators(completedCandles), [completedCandles]);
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
            {visible.map((item, index) => {
              const x = index * 900 / Math.max(1, visible.length - 1);
              const y = (value: number) => 250 - ((value - min) / Math.max(0.0000001, max - min)) * 250;
              const rising = item.candle.close >= item.candle.open;
              return <g key={item.candle.time} stroke={rising ? "#059669" : "#e11d48"} fill={rising ? "#10b981" : "#fb7185"}>
                <line x1={x} x2={x} y1={y(item.candle.high)} y2={y(item.candle.low)} strokeWidth="1.5"/>
                <rect x={x - 3.5} y={Math.min(y(item.candle.open), y(item.candle.close))} width="7" height={Math.max(1.5, Math.abs(y(item.candle.open) - y(item.candle.close)))} strokeWidth="1"/>
              </g>;
            })}
          </svg> : <div className="grid h-56 place-items-center text-sm text-slate-500">Waiting for live tick history…</div>}
        </div>
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-[var(--muted)]"><span className="text-emerald-700">— OHLC candles</span><span className="text-sky-600">- - Bollinger upper/lower</span><span>— Middle band (SMA 20)</span></div>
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
    <aside className="h-fit space-y-4">
      <RiseFallExecutionPanel symbol={symbol} signal={signal} signalEpoch={latest?.candle.time ?? 0} enabled={enabled}/>
    </aside>
  </div>;
}
