"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DERIV_PUBLIC_WS, normalizeMarkets, normalizeTick, type TickPoint, type VolatilityMarket } from "@/lib/deriv";
import { assessEvenOddStrategyMarket } from "@/lib/even-odd-market-assessment";
import { PerMarketEvenOddEngine, type MarketStrategySnapshot } from "@/lib/per-market-even-odd-engine";

type Side = "EVEN" | "ODD";
type DigitFrequency = { digit: number; count: number; percent: number };
export type VolatilityScanResult = {
  market: VolatilityMarket;
  observedTicks: number;
  score: number;
  eligible: boolean;
  evenPercent: number | null;
  oddPercent: number | null;
  greenDigit: number | null;
  blueDigit: number | null;
  greenSide: Side | null;
  blueSide: Side | null;
  strongEvenDigits: number[];
  strongOddDigits: number[];
  strongEvenCount: number;
  strongOddCount: number;
  tickIntervalMeanMs: number | null;
  tickIntervalCv: number | null;
  tickSpeedScore: number | null;
  distributionStabilityScore: number | null;
  dominanceConsistencyScore: number | null;
  concentrationScore: number | null;
  parityStabilityScore: number | null;
  digitTurnoverScore: number | null;
  runBehaviourScore: number | null;
  dataQualityScore: number | null;
  status: "COLLECTING" | "READY";
  sampleHistory: number;
  strategyScore: number;
  strategyEligible: boolean;
  strategyEntryPatterns: number;
  strategyShortEntryPatterns: number;
  strategyMomentum50: "EVEN" | "ODD" | "NEUTRAL";
  strategyMomentum10: "EVEN" | "ODD" | "NEUTRAL";
  liveStrategy: MarketStrategySnapshot | null;
};

const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const parity = (digit: number): Side => digit % 2 === 0 ? "EVEN" : "ODD";

function frequencies(ticks: TickPoint[]): DigitFrequency[] {
  const counts = Array.from({ length: 10 }, (_, digit) => ({ digit, count: 0, percent: 0 }));
  for (const tick of ticks) counts[tick.digit].count += 1;
  return counts.map((item) => ({ ...item, percent: ticks.length ? item.count / ticks.length * 100 : 0 }));
}

function parityShare(ticks: TickPoint[]): number {
  return ticks.length ? ticks.filter((tick) => tick.digit % 2 === 0).length / ticks.length * 100 : 50;
}

function scoreMarket(market: VolatilityMarket, ticks: TickPoint[]): VolatilityScanResult {
  const sample = ticks.slice(-1000);
  const ready = sample.length >= 1000;
  const strategy = assessEvenOddStrategyMarket(sample);
  const stats = frequencies(sample);
  const ranked = [...stats].sort((a, b) => b.count - a.count || a.digit - b.digit);
  const green = ready ? ranked[0] : null;
  const blue = ready ? ranked[1] : null;
  const strong = stats.filter((item) => item.percent >= 10);
  const strongEvenDigits = strong.filter((item) => item.digit % 2 === 0).map((item) => item.digit);
  const strongOddDigits = strong.filter((item) => item.digit % 2 === 1).map((item) => item.digit);
  const strongDifference = strongEvenDigits.length - strongOddDigits.length;
  const strongDistribution = clamp(0.5 + strongDifference / 8);
  const greenBlueAlignment = green && blue ? (parity(green.digit) === parity(blue.digit) ? 1 : 0.55) : 0;
  const strongAlignmentScore = ready ? (strongDistribution * 0.65 + greenBlueAlignment * 0.35) * 20 : 0;
  const intervals = sample.slice(1).map((tick, index) => (tick.epoch - sample[index].epoch) * 1000)
    .filter((interval) => Number.isFinite(interval) && interval >= 0);
  const meanInterval = intervals.length ? intervals.reduce((sum, value) => sum + value, 0) / intervals.length : null;
  const variance = meanInterval !== null && intervals.length
    ? intervals.reduce((sum, value) => sum + (value - meanInterval) ** 2, 0) / intervals.length : null;
  const intervalCv = meanInterval && variance !== null ? Math.sqrt(variance) / meanInterval : null;
  const tickSpeedScore = intervalCv !== null ? clamp(1 - intervalCv) * 15 : 0;
  const history = ticks.slice(-4000);
  const windows: TickPoint[][] = [];
  for (let end = history.length; end >= 1000; end -= 1000) windows.push(history.slice(end - 1000, end));
  const historyStats = windows.map((window) => frequencies(window));
  const historyEvenShares = windows.map(parityShare);
  const historyGreens = historyStats.map((items) => [...items].sort((a, b) => b.count - a.count || a.digit - b.digit)[0]?.digit);
  const historyBlues = historyStats.map((items) => [...items].sort((a, b) => b.count - a.count || a.digit - b.digit)[1]?.digit);
  const leadingDigitRetention = historyGreens.length > 1
    ? historyGreens.slice(1).filter((digit) => digit === historyGreens[0]).length / (historyGreens.length - 1) : 0.5;
  const distributionRange = historyStats.length > 1
    ? Math.max(...historyStats.map((items) => Math.max(...items.map((item) => item.percent))))
      - Math.min(...historyStats.map((items) => Math.max(...items.map((item) => item.percent)))) : 20;
  const distributionStabilityScore = (leadingDigitRetention * 0.5 + clamp(1 - distributionRange / 15) * 0.5) * 15;
  const shares = [sample.slice(-200), sample.slice(-100), sample.slice(-50)].map(parityShare);
  const dominantSides = shares.map((share) => share === 50 ? "NEUTRAL" : share > 50 ? "EVEN" : "ODD");
  const nonNeutral = dominantSides.filter((side) => side !== "NEUTRAL");
  const dominanceConsistencyScore = ready
    ? (nonNeutral.length === 0 ? 5 : nonNeutral.length / 3 * (nonNeutral.every((side) => side === nonNeutral[0]) ? 10 : 4)) : 0;
  const concentrationScore = ready ? clamp((Number(green?.percent ?? 0) + Number(blue?.percent ?? 0) - 20) / 15) * 10 : 0;
  const parityRange = historyEvenShares.length > 1 ? Math.max(...historyEvenShares) - Math.min(...historyEvenShares) : 25;
  const parityStabilityScore = clamp(1 - parityRange / 25) * 10;
  const blueRetention = historyBlues.length > 1
    ? historyBlues.slice(1).filter((digit) => digit === historyBlues[0]).length / (historyBlues.length - 1) : 0.5;
  const digitTurnoverScore = (leadingDigitRetention * 0.5 + blueRetention * 0.5) * 10;
  const runLengths: number[] = [];
  for (let index = 0; index < sample.length;) {
    let end = index + 1;
    while (end < sample.length && sample[end].digit % 2 === sample[index].digit % 2) end += 1;
    runLengths.push(end - index);
    index = end;
  }
  const meanRun = runLengths.length ? runLengths.reduce((sum, value) => sum + value, 0) / runLengths.length : 0;
  const runBehaviourScore = ready ? clamp(1 - Math.abs(meanRun - 2) / 6) * 5 : 0;
  let ordered = 0;
  let duplicate = 0;
  for (let index = 1; index < sample.length; index += 1) {
    if (sample[index].epoch < sample[index - 1].epoch) ordered += 1;
    if (sample[index].epoch === sample[index - 1].epoch && sample[index].quote === sample[index - 1].quote) duplicate += 1;
  }
  const dataQualityScore = ready ? clamp(1 - (ordered + duplicate) / Math.max(1, sample.length - 1)) * 5 : 0;
  const score = ready ? Math.round((strongAlignmentScore + tickSpeedScore + distributionStabilityScore
    + dominanceConsistencyScore + concentrationScore + parityStabilityScore + digitTurnoverScore
    + runBehaviourScore + dataQualityScore) * 10) / 10 : 0;
  const qualityPass = ready && dataQualityScore >= 4.5;
  const even = sample.filter((tick) => tick.digit % 2 === 0).length;
  return {
    market, observedTicks: sample.length, score, eligible: qualityPass,
    evenPercent: ready ? even / sample.length * 100 : null,
    oddPercent: ready ? (sample.length - even) / sample.length * 100 : null,
    greenDigit: green?.digit ?? null, blueDigit: blue?.digit ?? null,
    greenSide: green ? parity(green.digit) : null, blueSide: blue ? parity(blue.digit) : null,
    strongEvenDigits, strongOddDigits, strongEvenCount: strongEvenDigits.length, strongOddCount: strongOddDigits.length,
    tickIntervalMeanMs: meanInterval, tickIntervalCv: intervalCv,
    tickSpeedScore: ready ? Math.round(tickSpeedScore * 10) / 10 : null,
    distributionStabilityScore: ready ? Math.round(distributionStabilityScore * 10) / 10 : null,
    dominanceConsistencyScore: ready ? Math.round(dominanceConsistencyScore * 10) / 10 : null,
    concentrationScore: ready ? Math.round(concentrationScore * 10) / 10 : null,
    parityStabilityScore: ready ? Math.round(parityStabilityScore * 10) / 10 : null,
    digitTurnoverScore: ready ? Math.round(digitTurnoverScore * 10) / 10 : null,
    runBehaviourScore: ready ? Math.round(runBehaviourScore * 10) / 10 : null,
    dataQualityScore: ready ? Math.round(dataQualityScore * 10) / 10 : null,
    status: ready ? "READY" : "COLLECTING", sampleHistory: windows.length,
    strategyScore: strategy.score, strategyEligible: strategy.eligible,
    strategyEntryPatterns: strategy.entryPatterns, strategyShortEntryPatterns: strategy.shortEntryPatterns,
    strategyMomentum50: strategy.momentum50, strategyMomentum10: strategy.momentum10, liveStrategy: null,
  };
}

export function useVolatilityScanner(enabled: boolean) {
  const [markets, setMarkets] = useState<VolatilityMarket[]>([]);
  const [ticksBySymbol, setTicksBySymbol] = useState<Record<string, TickPoint[]>>({});
  const [connection, setConnection] = useState<"connecting" | "connected" | "disconnected">("connecting");
  const [error, setError] = useState("");
  const strategyEngineRef = useRef(new PerMarketEvenOddEngine());
  const strategySequenceRef = useRef(new Map<string, number>());
  const strategyLastTickRef = useRef(new Map<string, string>());
  const [strategyBySymbol, setStrategyBySymbol] = useState<Record<string, MarketStrategySnapshot>>({});
  const ticksBySymbolRef = useRef(ticksBySymbol);
  useEffect(() => { ticksBySymbolRef.current = ticksBySymbol; }, [ticksBySymbol]);

  useEffect(() => {
    if (!enabled) return;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let reqId = 50000;
    let retryDelay = 3000;
    let stableTimer: ReturnType<typeof setTimeout> | null = null;
    const requestMarkets = new Map<number, VolatilityMarket>();
    const marketLookup = new Map<string, VolatilityMarket>();
    const connect = () => {
      if (closed) return;
      setConnection("connecting");
      socket = new WebSocket(DERIV_PUBLIC_WS);
      const current = socket;
      // Deriv may emit catalogue updates more than once. Request each market's
      // initial history only once for this socket connection.
      let catalogueHandled = false;
      current.onopen = () => {
        if (closed || socket !== current) return;
        setConnection("connected");
        if (stableTimer) clearTimeout(stableTimer);
        stableTimer = setTimeout(() => { retryDelay = 3000; }, 30000);
        current.send(JSON.stringify({ active_symbols: "full", req_id: reqId++ }));
      };
      current.onmessage = (event) => {
        if (closed || socket !== current) return;
        let message: Record<string, unknown>;
        try { message = JSON.parse(String(event.data)) as Record<string, unknown>; } catch { return; }
        if (message.error) {
          const apiError = message.error as { message?: string };
          setError(apiError.message ?? "Deriv scanner request failed.");
          return;
        }
        const msgType = String(message.msg_type ?? "");
        if (msgType === "active_symbols" || message.active_symbols || (message.data as Record<string, unknown> | undefined)?.active_symbols) {
          if (catalogueHandled) return;
          catalogueHandled = true;
          const found = normalizeMarkets(message);
          setMarkets(found);
          marketLookup.clear();
          for (const market of found) {
            marketLookup.set(market.symbol, market);
            const existing = ticksBySymbolRef.current[market.symbol] ?? [];
            const id = reqId++;
            if (existing.length) {
              current.send(JSON.stringify({ ticks: market.symbol, subscribe: 1, req_id: id }));
            } else {
              requestMarkets.set(id, market);
              current.send(JSON.stringify({ ticks_history: market.symbol, count: 4000, end: "latest", style: "ticks", subscribe: 1, req_id: id }));
            }
          }
          if (!found.length) setError("Deriv returned no Volatility markets for scanning.");
          else setError("");
          return;
        }
        const id = Number(message.req_id);
        const market = requestMarkets.get(id);
        if (msgType === "history" && market) {
          const history = message.history as { prices?: unknown[]; times?: unknown[] } | undefined;
          const prices = history?.prices ?? [];
          const times = history?.times ?? [];
          const initial = prices.map((price, index) => normalizeTick(price, times[index], Number(message.pip_size ?? market.pipSize)))
            .filter((tick): tick is TickPoint => tick !== null).slice(-4000);
          setTicksBySymbol((currentTicks) => ({ ...currentTicks, [market.symbol]: initial }));
          requestMarkets.delete(id);
          return;
        }
        if (msgType === "tick" && message.tick) {
          const tick = message.tick as { quote?: unknown; epoch?: unknown; pip_size?: number; symbol?: string };
          const echoed = message.echo_req as { ticks?: string; ticks_history?: string } | undefined;
          const symbol = String(tick.symbol ?? echoed?.ticks ?? echoed?.ticks_history ?? "");
          if (!symbol) return;
          const target = marketLookup.get(symbol) ?? market;
          if (!target) return;
          const normalized = normalizeTick(tick.quote, tick.epoch, Number(tick.pip_size ?? target.pipSize));
          if (normalized) setTicksBySymbol((currentTicks) => {
            const previous = currentTicks[symbol] ?? [];
            const last = previous[previous.length - 1];
            if (last && last.epoch === normalized.epoch && last.quote === normalized.quote) return currentTicks;
            return { ...currentTicks, [symbol]: [...previous, normalized].slice(-4000) };
          });
        }
      };
      current.onerror = () => { if (!closed && socket === current) setError("Volatility scanner connection interrupted."); };
      current.onclose = () => {
        if (closed || socket !== current) return;
        setConnection("disconnected");
        if (stableTimer) clearTimeout(stableTimer);
        retry = setTimeout(connect, retryDelay);
        retryDelay = Math.min(30000, retryDelay * 2);
      };
    };
    connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      if (stableTimer) clearTimeout(stableTimer);
      const active = socket;
      socket = null;
      active?.close();
    };
  }, [enabled]);

  useEffect(() => {
    const updates: Record<string, MarketStrategySnapshot> = {};
    for (const market of markets) {
      const ticks = ticksBySymbol[market.symbol] ?? [];
      if (!ticks.length) continue;
      const last = ticks[ticks.length - 1];
      const signature = String(last.epoch) + ":" + String(last.quote);
      if (strategyLastTickRef.current.get(market.symbol) !== signature) {
        strategyLastTickRef.current.set(market.symbol, signature);
        const sequence = (strategySequenceRef.current.get(market.symbol) ?? 0) + 1;
        strategySequenceRef.current.set(market.symbol, sequence);
        const snapshot = strategyEngineRef.current.update(market.symbol, ticks, sequence);
        if (snapshot) updates[market.symbol] = snapshot;
      }
    }
    if (Object.keys(updates).length) setStrategyBySymbol((current) => ({ ...current, ...updates }));
  }, [markets, ticksBySymbol]);

  // Re-score only markets whose tick-buffer reference changed. A live tick for
  // one symbol must not rescan 4,000 ticks for every other symbol.
  const scoreCacheRef = useRef(new Map<string, { ticks: TickPoint[]; result: Omit<VolatilityScanResult, "liveStrategy"> }>());
  const results = useMemo(() => markets.map((market) => {
    const marketTicks = ticksBySymbol[market.symbol] ?? [];
    const cached = scoreCacheRef.current.get(market.symbol);
    let scored = cached?.ticks === marketTicks ? cached.result : null;
    if (!scored) {
      scored = scoreMarket(market, marketTicks);
      scoreCacheRef.current.set(market.symbol, { ticks: marketTicks, result: scored });
    }
    return { ...scored, liveStrategy: strategyBySymbol[market.symbol] ?? null };
  }).sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score), [markets, ticksBySymbol, strategyBySymbol]);
  const bestMarket = results.find((item) => item.eligible) ?? null;
  const liveEntryCandidates = results.flatMap((item) => item.liveStrategy?.candidate ? [item.liveStrategy.candidate] : []);
  const bestStrategyMarket = results
    .filter((item) => item.eligible && item.observedTicks >= 1000)
    .sort((a, b) => (b.score + b.strategyScore) - (a.score + a.strategyScore))[0] ?? null;
  return { results, bestMarket, bestStrategyMarket, liveEntryCandidates, connection, error };
}
