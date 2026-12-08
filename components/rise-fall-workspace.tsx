"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DERIV_PUBLIC_WS, type VolatilityMarket } from "@/lib/deriv";

type Candle = { time: number; open: number; high: number; low: number; close: number };
type IndicatorPoint = { candle: Candle; rsi: number | null; middle: number | null; upper: number | null; lower: number | null };
type Props = { symbol: string; markets: VolatilityMarket[]; onMarketChange: (symbol: string) => void; marketChangeDisabled: boolean; connection: string; enabled: boolean; signalIntervalMinutes: number; onAnalysisUpdate: (signal: "RISE" | "FALL" | null, signalEpoch: number, completedCandles: number, signalVersion: number, candleRemainingSeconds: number) => void };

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

function toEpochSeconds(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : Number.NaN;
}

export function RiseFallWorkspace({ symbol, markets, onMarketChange, marketChangeDisabled, connection, enabled, signalIntervalMinutes, onAnalysisUpdate }: Props) {
  const [chartCandles, setChartCandles] = useState<Candle[]>([]);
  const [signalCandles, setSignalCandles] = useState<Candle[]>([]);
  const [chartIntervalMinutes, setChartIntervalMinutes] = useState(2);
  const signalVersionRef = useRef(0);
  const tickPatternRef = useRef<{ epoch: number; lastClose: number; direction: "RISE" | "FALL" | null; adverseTicks: number; pullbackReady: boolean; momentumTicks: number; triggered: boolean }>({ epoch: 0, lastClose: Number.NaN, direction: null, adverseTicks: 0, pullbackReady: false, momentumTicks: 0, triggered: false });
  const [entrySignal, setEntrySignal] = useState<"RISE" | "FALL" | null>(null);
  const [clockNow, setClockNow] = useState(Date.now());
  const socketRef = useRef<WebSocket | null>(null);
  const lastSocketMessageAtRef = useRef(0);
  const streamReconnectAttemptsRef = useRef(0);
  const [streamReconnectKey, setStreamReconnectKey] = useState(0);
  const nextRequestIdRef = useRef(7100);
  const activeChartRequestIdRef = useRef(0);
  const activeSignalRequestIdRef = useRef(0);
  const chartSubscriptionIdRef = useRef("");
  const signalSubscriptionIdRef = useRef("");
  const chartGranularity = chartIntervalMinutes * 60;
  const signalGranularity = signalIntervalMinutes * 60;
  const chartGranularityRef = useRef(chartGranularity);
  const signalGranularityRef = useRef(signalGranularity);
  useEffect(() => { chartGranularityRef.current = chartGranularity; }, [chartGranularity]);
  useEffect(() => { signalGranularityRef.current = signalGranularity; }, [signalGranularity]);

  const subscribeCandleStream = useCallback((kind: "chart" | "signal") => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const isChart = kind === "chart";
    const previousSubscription = isChart ? chartSubscriptionIdRef.current : signalSubscriptionIdRef.current;
    if (previousSubscription) socket.send(JSON.stringify({ forget: previousSubscription }));
    const requestId = ++nextRequestIdRef.current;
    if (isChart) {
      chartSubscriptionIdRef.current = "";
      activeChartRequestIdRef.current = requestId;
      setChartCandles([]);
    } else {
      signalSubscriptionIdRef.current = "";
      activeSignalRequestIdRef.current = requestId;
      setSignalCandles([]);
    }
    socket.send(JSON.stringify({
      ticks_history: symbol,
      count: 150,
      end: "latest",
      style: "candles",
      granularity: isChart ? chartGranularityRef.current : signalGranularityRef.current,
      subscribe: 1,
      req_id: requestId,
    }));
  }, [symbol]);

  useEffect(() => {
    if (!enabled || !symbol) {
      setChartCandles([]);
      setSignalCandles([]);
      return;
    }
    let disposed = false;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const socket = new WebSocket(DERIV_PUBLIC_WS);
    socketRef.current = socket;
    socket.onopen = () => {
      if (disposed || socketRef.current !== socket) return;
      streamReconnectAttemptsRef.current = 0;
      lastSocketMessageAtRef.current = Date.now();
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = setInterval(() => {
        if (disposed || socketRef.current !== socket || socket.readyState !== WebSocket.OPEN) return;
        if (Date.now() - lastSocketMessageAtRef.current > 45000) {
          socket.close();
          return;
        }
        socket.send(JSON.stringify({ ping: 1 }));
      }, 20000);
      chartSubscriptionIdRef.current = "";
      signalSubscriptionIdRef.current = "";
      subscribeCandleStream("chart");
      subscribeCandleStream("signal");
    };
    socket.onmessage = (event) => {
      if (disposed || socketRef.current !== socket) return;
      lastSocketMessageAtRef.current = Date.now();
      let data: Record<string, unknown>;
      try { data = JSON.parse(String(event.data)) as Record<string, unknown>; } catch { return; }
      if (data.error) return;
      const echoRequest = data.echo_req && typeof data.echo_req === "object" ? data.echo_req as Record<string, unknown> : {};
      const requestId = Number(data.req_id ?? echoRequest.req_id);
      const subscription = data.subscription && typeof data.subscription === "object" ? data.subscription as Record<string, unknown> : {};
      const ohlcPayload = data.ohlc && typeof data.ohlc === "object" ? data.ohlc as Record<string, unknown> : null;
      // Deriv includes the active stream ID on the nested OHLC update too.
      const subscriptionId = String(subscription.id ?? ohlcPayload?.id ?? "");
      if (data.msg_type === "candles" && Array.isArray(data.candles)) {
        const parsed = (data.candles as Array<Record<string, unknown>>).map((item) => ({
          time: Number(item.epoch), open: Number(item.open), high: Number(item.high),
          low: Number(item.low), close: Number(item.close),
        })).filter((item) => Number.isFinite(item.time) && [item.open, item.high, item.low, item.close].every(Number.isFinite));
        if (requestId === activeChartRequestIdRef.current) {
          chartSubscriptionIdRef.current = subscriptionId;
          setChartCandles(parsed);
        }
        if (requestId === activeSignalRequestIdRef.current) {
          signalSubscriptionIdRef.current = subscriptionId;
          setSignalCandles(parsed);
        }
        if (requestId !== activeChartRequestIdRef.current && requestId !== activeSignalRequestIdRef.current && subscriptionId) {
          socket.send(JSON.stringify({ forget: subscriptionId }));
        }
      }
      if (data.msg_type === "ohlc" && data.ohlc && typeof data.ohlc === "object") {
        const item = ohlcPayload ?? data.ohlc as Record<string, unknown>;
        // OHLC stream updates carry both epoch (update time) and open_time
        // (the fixed start time of the candle). Key by open_time so every tick
        // revises the same candle instead of creating a new candle per tick.
        const candleTime = toEpochSeconds(item.open_time) || toEpochSeconds(item.epoch);
        const candle = { time: candleTime, open: Number(item.open), high: Number(item.high), low: Number(item.low), close: Number(item.close) };
        if (![candle.time, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)) return;
        const echoedGranularity = Number(echoRequest.granularity ?? item.granularity);
        const isChartUpdate = requestId === activeChartRequestIdRef.current ||
          (subscriptionId && subscriptionId === chartSubscriptionIdRef.current) ||
          (!Number.isFinite(requestId) && echoedGranularity === chartGranularityRef.current);
        const isSignalUpdate = requestId === activeSignalRequestIdRef.current ||
          (subscriptionId && subscriptionId === signalSubscriptionIdRef.current) ||
          (!Number.isFinite(requestId) && echoedGranularity === signalGranularityRef.current);
        const merge = (current: Candle[]) => {
          const next = current.filter((entry) => entry.time !== candle.time);
          next.push(candle);
          return next.sort((a, b) => a.time - b.time).slice(-150);
        };
        if (isChartUpdate) setChartCandles(merge);
        if (isSignalUpdate) setSignalCandles(merge);
      }
    };
    socket.onerror = () => {
      if (!disposed) socket.close();
    };
    socket.onclose = () => {
      if (socketRef.current === socket) socketRef.current = null;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = null;
      if (disposed) return;
      const attempt = streamReconnectAttemptsRef.current;
      const baseDelay = Math.min(30000, 1000 * (2 ** Math.min(attempt, 5)));
      const delay = Math.round(baseDelay * (0.8 + Math.random() * 0.4));
      streamReconnectAttemptsRef.current += 1;
      reconnectTimer = setTimeout(() => {
        if (!disposed) setStreamReconnectKey((current) => current + 1);
      }, delay);
    };
    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (socketRef.current === socket) socketRef.current = null;
      socket.close();
    };
  }, [symbol, enabled, subscribeCandleStream, streamReconnectKey]);

  useEffect(() => {
    if (enabled && symbol && socketRef.current?.readyState === WebSocket.OPEN) subscribeCandleStream("chart");
  }, [chartGranularity, enabled, symbol, subscribeCandleStream]);

  useEffect(() => {
    if (enabled && symbol && socketRef.current?.readyState === WebSocket.OPEN) subscribeCandleStream("signal");
  }, [signalGranularity, enabled, symbol, subscribeCandleStream]);

  useEffect(() => { const timer = setInterval(() => setClockNow(Date.now()), 250); return () => clearInterval(timer); }, []);
  const nowEpoch = Math.floor(clockNow / 1000);
  const completedChartCandles = chartCandles.filter((candle) => candle.time + chartGranularity <= nowEpoch);
  const completedSignalCandles = signalCandles.filter((candle) => candle.time + signalGranularity <= nowEpoch);
  const analysis = useMemo(() => calculateIndicators(chartCandles), [chartCandles]);
  const signalAnalysis = useMemo(() => calculateIndicators(signalCandles), [signalCandles]);
  const [chartZoom, setChartZoom] = useState(1);
  const [chartPanOffset, setChartPanOffset] = useState(0);
  const panGestureRef = useRef<{ pointerId: number; startX: number; startOffset: number } | null>(null);
  const visibleCount = Math.max(10, Math.round(60 / chartZoom));
  const visibleEnd = Math.max(0, analysis.length - chartPanOffset);
  const visibleStart = Math.max(0, visibleEnd - visibleCount);
  const visible = analysis.slice(visibleStart, visibleEnd);
  const latest = analysis.at(-1);
  const zoomIn = () => setChartZoom((value) => Math.min(6, Number((value * 1.25).toFixed(2))));
  const zoomOut = () => setChartZoom((value) => Math.max(1, Number((value / 1.25).toFixed(2))));
  const resetChartView = () => { setChartZoom(1); setChartPanOffset(0); };
  const handleChartWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    setChartZoom((value) => Math.max(1, Math.min(6, Number((value * (event.deltaY < 0 ? 1.15 : 1 / 1.15)).toFixed(2)))));
  };
  const handleChartPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    panGestureRef.current = { pointerId: event.pointerId, startX: event.clientX, startOffset: chartPanOffset };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const handleChartPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = panGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const candleWidth = Math.max(5, event.currentTarget.clientWidth / visibleCount);
    const deltaCandles = Math.round((gesture.startX - event.clientX) / candleWidth);
    const maxOffset = Math.max(0, analysis.length - visibleCount);
    setChartPanOffset(Math.max(0, Math.min(maxOffset, gesture.startOffset + deltaCandles)));
  };
  const endChartPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (panGestureRef.current?.pointerId === event.pointerId) panGestureRef.current = null;
  };
  const signalLatest = signalAnalysis.at(-1);
  const signalPrevious = signalAnalysis.at(-2);
  const enough = completedChartCandles.length >= 34;
  const signalReady = completedSignalCandles.length >= 34 && Boolean(
    signalLatest && signalPrevious && signalLatest.candle.time + signalGranularity > nowEpoch,
  );

  // Recalculate RSI and Bollinger from the forming candle on every streamed
  // OHLC update, allowing the strategy to evaluate before the candle closes.
  const riseSignal = Boolean(signalReady && signalLatest && signalPrevious &&
    signalLatest.rsi !== null && signalPrevious.rsi !== null &&
    signalPrevious.rsi < 30 && signalLatest.rsi > signalPrevious.rsi &&
    signalPrevious.lower !== null && signalPrevious.candle.low <= signalPrevious.lower &&
    signalLatest.lower !== null && signalLatest.upper !== null &&
    signalLatest.candle.close > signalLatest.lower && signalLatest.candle.close < signalLatest.upper);
  const fallSignal = Boolean(signalReady && signalLatest && signalPrevious &&
    signalLatest.rsi !== null && signalPrevious.rsi !== null &&
    signalPrevious.rsi > 70 && signalLatest.rsi < signalPrevious.rsi &&
    signalPrevious.upper !== null && signalPrevious.candle.high >= signalPrevious.upper &&
    signalLatest.lower !== null && signalLatest.upper !== null &&
    signalLatest.candle.close < signalLatest.upper && signalLatest.candle.close > signalLatest.lower);
  const indicatorDirection: "RISE" | "FALL" | null = riseSignal ? "RISE" : fallSignal ? "FALL" : null;
  // Trend-continuation mode: RSI must be on the correct side of 50 and
  // strengthening, while price is on the matching side of the Bollinger midline.
  const momentumDirection: "RISE" | "FALL" | null = signalReady && signalLatest && signalPrevious &&
    signalLatest.rsi !== null && signalPrevious.rsi !== null &&
    signalLatest.middle !== null &&
    signalLatest.rsi > 50 && signalLatest.rsi > signalPrevious.rsi && signalLatest.candle.close > signalLatest.middle
      ? "RISE"
      : signalReady && signalLatest && signalPrevious &&
        signalLatest.rsi !== null && signalPrevious.rsi !== null &&
        signalLatest.middle !== null &&
        signalLatest.rsi < 50 && signalLatest.rsi < signalPrevious.rsi && signalLatest.candle.close < signalLatest.middle
        ? "FALL" : null;
  const activeDirection = indicatorDirection ?? momentumDirection;
  const signalEpoch = signalLatest?.candle.time ?? 0;
  const candleRemainingSeconds = signalEpoch ? Math.max(0, signalEpoch + signalGranularity - clockNow / 1000) : 0;
  // Track both entry patterns independently inside this one forming candle:
  // (1) three adverse price moves then a move back with the trend;
  // (2) five consecutive moves with strengthening RSI + Bollinger trend context.
  // All counters reset at the candle boundary and a candle can trigger only once.
  useEffect(() => {
    const candle = signalLatest?.candle;
    if (!candle || !signalReady) { setEntrySignal(null); return; }
    const pattern = tickPatternRef.current;
    if (pattern.epoch !== candle.time) {
      tickPatternRef.current = { epoch: candle.time, lastClose: candle.close, direction: activeDirection, adverseTicks: 0, pullbackReady: false, momentumTicks: 0, triggered: false };
      setEntrySignal(null);
      return;
    }
    if (!pattern.direction && activeDirection) pattern.direction = activeDirection;
    const movement = candle.close > pattern.lastClose ? 1 : candle.close < pattern.lastClose ? -1 : 0;
    if (movement !== 0) {
      const direction = pattern.direction;
      if (direction && !pattern.triggered) {
        const adverse = direction === "RISE" ? movement < 0 : movement > 0;
        const withTrend = direction === "RISE" ? movement > 0 : movement < 0;
        if (withTrend) {
          pattern.momentumTicks += 1;
          if (pattern.pullbackReady || pattern.momentumTicks >= 5) {
            const candleMatchesTrend = direction === "RISE" ? candle.close > candle.open : candle.close < candle.open;
            if (candleMatchesTrend) {
              pattern.triggered = true;
              setEntrySignal(direction);
            }
          }
        } else {
          pattern.momentumTicks = 0;
          if (!pattern.pullbackReady) {
            pattern.adverseTicks = adverse ? pattern.adverseTicks + 1 : 0;
            if (pattern.adverseTicks >= 3) pattern.pullbackReady = true;
          }
        }
      }
      pattern.lastClose = candle.close;
    }
  }, [signalCandles, signalLatest?.candle.time, signalLatest?.candle.close, signalReady, activeDirection]);
  const signal = entrySignal && candleRemainingSeconds > 5 ? entrySignal : "WAIT";
  useEffect(() => {
    signalVersionRef.current += 1;
    onAnalysisUpdate(signal === "WAIT" ? null : signal, signalEpoch, completedSignalCandles.length, signalVersionRef.current, candleRemainingSeconds);
  }, [signal, signalEpoch, completedSignalCandles.length, candleRemainingSeconds, onAnalysisUpdate]);

  const chartPrices = visible.flatMap((item) => [item.candle.low, item.candle.high, item.lower, item.upper].filter((value): value is number => value !== null));
  const min = chartPrices.length ? Math.min(...chartPrices) : 0;
  const max = chartPrices.length ? Math.max(...chartPrices) : 1;
  // Reserve a right-side live area so the forming candle is not clipped
  // against the chart boundary and has visual room to develop tick by tick.
  const plotWidth = 800;
  const upperPath = pathFor(visible.map((item) => item.upper), min, max, plotWidth, 250);
  const middlePath = pathFor(visible.map((item) => item.middle), min, max, plotWidth, 250);
  const lowerPath = pathFor(visible.map((item) => item.lower), min, max, plotWidth, 250);
  const rsiPath = pathFor(visible.map((item) => item.rsi), 0, 100, plotWidth, 100);
  return <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_310px]">
    <div className="min-w-0 space-y-4">
      <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">Rise/Fall · Live chart</p><h2 className="mt-1 text-xl font-bold">{markets.find((item) => item.symbol === symbol)?.name ?? symbol ?? "Select a Volatility market"}</h2></div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-xs font-semibold text-[var(--muted)]">
              Volatility market
              <select aria-label="Rise/Fall volatility market" value={symbol} onChange={(event) => onMarketChange(event.target.value)} disabled={marketChangeDisabled || !markets.length} className="min-w-56 rounded-md border border-[var(--border)] bg-white px-3 py-2 text-sm font-medium text-slate-900 disabled:opacity-50">
                {markets.length ? markets.map((item) => <option key={item.symbol} value={item.symbol}>{item.name}</option>) : <option value="">Loading markets…</option>}
              </select>
            </label>
            <span className={`rounded-full px-3 py-2 text-xs font-semibold ${connection === "connected" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{connection}</span>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
          <label htmlFor="rise-fall-chart-interval" className="font-semibold">Chart interval</label>
          <select id="rise-fall-chart-interval" value={chartIntervalMinutes} onChange={(event) => setChartIntervalMinutes(Number(event.target.value))} className="rounded-md border border-[var(--border)] bg-white px-2 py-1">
            {[1, 2, 3, 5, 10, 15, 30, 60].map((minutes) => <option key={minutes} value={minutes}>{minutes} minute{minutes === 1 ? "" : "s"}</option>)}
          </select>
          <span className="rounded-md bg-slate-100 px-2 py-1">Bot signals: {signalIntervalMinutes} min live candles</span>
          <span className={`rounded-md px-2 py-1 font-semibold tabular-nums ${candleRemainingSeconds <= 5 ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"}`}>Candle closes in {Math.floor(candleRemainingSeconds / 60).toString().padStart(2,"0")}:{Math.floor(candleRemainingSeconds % 60).toString().padStart(2,"0")}</span>
          <span className="rounded-md bg-slate-100 px-2 py-1">Opposite ticks: {tickPatternRef.current.adverseTicks}/3</span>
          <span className={`rounded-md px-2 py-1 font-semibold ${signal === "RISE" ? "bg-emerald-100 text-emerald-800" : signal === "FALL" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800"}`}>Live bot signal: {signalReady ? signal : "COLLECTING"}</span>
          <span className="rounded-md bg-slate-100 px-2 py-1">Bollinger 20, 2σ</span>
          <span className="rounded-md bg-slate-100 px-2 py-1">RSI 14</span>
          <div className="ml-auto flex items-center gap-1" aria-label="Chart zoom controls">
            <button type="button" onClick={zoomOut} disabled={chartZoom <= 1} className="rounded-md border border-[var(--border)] px-2 py-1 text-sm font-semibold disabled:opacity-40" aria-label="Zoom out">−</button>
            <span className="min-w-12 text-center tabular-nums">{chartZoom.toFixed(1)}×</span>
            <button type="button" onClick={zoomIn} disabled={chartZoom >= 6} className="rounded-md border border-[var(--border)] px-2 py-1 text-sm font-semibold disabled:opacity-40" aria-label="Zoom in">+</button>
            <button type="button" onClick={resetChartView} className="rounded-md border border-[var(--border)] px-2 py-1 text-xs font-semibold">Reset</button>
          </div>
        </div>
        <div
          className="mt-4 overflow-hidden rounded-lg border border-[var(--border)] bg-white p-2"
          onWheel={handleChartWheel}
          onPointerDown={handleChartPointerDown}
          onPointerMove={handleChartPointerMove}
          onPointerUp={endChartPointer}
          onPointerCancel={endChartPointer}
          style={{ cursor: "grab", touchAction: "none" }}
          title="Scroll to zoom; drag left or right to pan through candle history"
        >
          {visible.length ? <svg viewBox="0 0 900 250" role="img" aria-label="Live price close with Bollinger Bands" className="h-auto w-full">
            <path d={upperPath} fill="none" stroke="#0ea5e9" strokeWidth="2" strokeDasharray="5 4"/>
            <path d={middlePath} fill="none" stroke="#64748b" strokeWidth="1.5"/>
            <path d={lowerPath} fill="none" stroke="#0ea5e9" strokeWidth="2" strokeDasharray="5 4"/>
            {visible.map((item, index) => {
              const x = index * plotWidth / Math.max(1, visible.length - 1);
              const y = (value: number) => 250 - ((value - min) / Math.max(0.0000001, max - min)) * 250;
              const rising = item.candle.close >= item.candle.open;
              return <g key={item.candle.time} stroke={rising ? "#059669" : "#e11d48"} fill={rising ? "#10b981" : "#fb7185"}>
                <line x1={x} x2={x} y1={y(item.candle.high)} y2={y(item.candle.low)} strokeWidth="1.5"/>
                <rect x={x - 3.5} y={Math.min(y(item.candle.open), y(item.candle.close))} width="7" height={Math.max(1.5, Math.abs(y(item.candle.open) - y(item.candle.close)))} strokeWidth="1"/>
              </g>;
            })}
          </svg> : <div className="grid h-56 place-items-center text-sm text-slate-500">Waiting for live candle updates…</div>}
        </div>
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-[var(--muted)]"><span className="text-emerald-700">— OHLC candles</span><span className="text-sky-600">- - Bollinger upper/lower</span><span>— Middle band (SMA 20)</span></div>
        <p className="mt-2 text-[11px] text-[var(--muted)]">Scroll to zoom · Drag horizontally to pan through candle history · Reset returns to the latest 60 candles</p>
        <div className="mt-5 flex items-center justify-between"><h3 className="font-semibold">RSI (14)</h3><span className="text-sm font-bold tabular-nums">{latest?.rsi === null || latest?.rsi === undefined ? "Collecting candles" : latest.rsi.toFixed(2)}</span></div>
        <div className="mt-2 overflow-hidden rounded-lg border border-[var(--border)] bg-white p-2">
          <svg viewBox="0 0 900 100" role="img" aria-label="Relative Strength Index" className="h-auto w-full">
            <path d="M0 30 H900 M0 70 H900" stroke="#cbd5e1" strokeDasharray="5 5"/>
            <path d={rsiPath} fill="none" stroke="#7c3aed" strokeWidth="2.5"/>
          </svg>
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-[var(--muted)]"><span>Oversold 30</span><span>Neutral 50</span><span>Overbought 70</span></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Completed candles</p><p className="mt-1 text-xl font-semibold tabular-nums">{completedChartCandles.length}</p></div>
          <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">RSI</p><p className="mt-1 text-xl font-semibold tabular-nums">{latest?.rsi?.toFixed(1) ?? "—"}</p></div>
          <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Latest candle</p><p className="mt-1 text-sm font-semibold">{latest ? formatTime(latest.candle.time) : "—"}</p></div>
        </div>
        {!enough && <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">Collecting at least 34 completed {chartIntervalMinutes}-minute chart candles. Current: {completedChartCandles.length}.</p>}
      </section>
    </div>
  </div>;
}
