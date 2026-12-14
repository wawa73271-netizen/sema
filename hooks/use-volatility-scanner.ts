"use client";

import { useEffect, useMemo, useState } from "react";
import { DERIV_PUBLIC_WS, normalizeMarkets, normalizeTick, type TickPoint, type VolatilityMarket } from "@/lib/deriv";
import { summarizeShortTermParity } from "@/lib/market-balance-learning";

export type VolatilityScanResult = {
  market: VolatilityMarket; observedTicks: number; score: number; eligible: boolean;
  evenPercent: number | null; oddPercent: number | null;
  shortEvenPercent: number | null; shortOddPercent: number | null; shortBalanceScore: number | null;
  momentum50: "EVEN" | "ODD" | "NEUTRAL"; momentum10: "EVEN" | "ODD" | "NEUTRAL";
  entryPatterns: number; shortEntryPatterns: number; status: "COLLECTING" | "READY";
};

function momentum(ticks: TickPoint[]): "EVEN" | "ODD" | "NEUTRAL" {
  if (ticks.length < 10) return "NEUTRAL";
  const half = Math.floor(ticks.length / 2);
  const rate = (items: TickPoint[]) => items.filter((tick) => tick.digit % 2 === 0).length / items.length;
  const delta = rate(ticks.slice(half)) - rate(ticks.slice(0, half));
  return delta >= 0.08 ? "EVEN" : delta <= -0.08 ? "ODD" : "NEUTRAL";
}

function countEntryPatterns(ticks: TickPoint[]): number {
  let count = 0;
  for (let index = 3; index < ticks.length; index += 1) {
    const parity = ticks[index].digit % 2;
    let run = 0;
    for (let cursor = index - 1; cursor >= 0 && ticks[cursor].digit % 2 !== parity; cursor -= 1) run += 1;
    if (run === 3 || run === 4) count += 1;
  }
  return count;
}

function scoreMarket(market: VolatilityMarket, ticks: TickPoint[]): VolatilityScanResult {
  const sample = ticks.slice(-1000);
  const even = sample.filter((tick) => tick.digit % 2 === 0).length;
  const odd = sample.length - even;
  const recent50 = sample.slice(-50);
  const recent10 = sample.slice(-10);
  const momentum50 = momentum(recent50);
  const momentum10 = momentum(recent10);
  const entryPatterns = countEntryPatterns(sample);
  const shortEntryPatterns = countEntryPatterns(recent50);
  const shortBalance = summarizeShortTermParity(recent10, recent50);
  const ready = sample.length >= 1000;
  const momentumAgreement = momentum50 !== "NEUTRAL" && momentum50 === momentum10 ? 1 : momentum50 === "NEUTRAL" || momentum10 === "NEUTRAL" ? 0.5 : 0;
  // Short 10/50-tick parity balance drives the balance score; 1,000 ticks is context/readiness only.
  const patternScore = Math.min(1, shortEntryPatterns / 3);
  const score = ready ? Math.round((shortBalance.score * 30 + momentumAgreement * 30 + patternScore * 40) * 10) / 10 : 0;
  return {
    market, observedTicks: sample.length, score, eligible: ready && entryPatterns > 0,
    evenPercent: ready ? even / sample.length * 100 : null,
    oddPercent: ready ? odd / sample.length * 100 : null,
    shortEvenPercent: shortBalance.evenPercent, shortOddPercent: shortBalance.oddPercent,
    shortBalanceScore: shortBalance.sampleSize >= 10 ? Math.round(shortBalance.score * 1000) / 10 : null,
    momentum50, momentum10, entryPatterns, shortEntryPatterns, status: ready ? "READY" : "COLLECTING",
  };
}

export function useVolatilityScanner(enabled: boolean) {
  const [markets, setMarkets] = useState<VolatilityMarket[]>([]);
  const [ticksBySymbol, setTicksBySymbol] = useState<Record<string, TickPoint[]>>({});
  const [connection, setConnection] = useState<"connecting" | "connected" | "disconnected">("connecting");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!enabled) return;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let reqId = 50000;
    const requestMarkets = new Map<number, VolatilityMarket>();
    const marketLookup = new Map<string, VolatilityMarket>();
    const connect = () => {
      if (closed) return;
      setConnection("connecting");
      socket = new WebSocket(DERIV_PUBLIC_WS);
      const current = socket;
      current.onopen = () => {
        if (closed || socket !== current) return;
        setConnection("connected");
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
          const found = normalizeMarkets(message).filter((item) => /1s\)/i.test(item.name) || /^1HZ/i.test(item.symbol)).slice(0, 8);
          setMarkets(found);
          marketLookup.clear();
          for (const market of found) {
            marketLookup.set(market.symbol, market);
            const id = reqId++;
            requestMarkets.set(id, market);
            current.send(JSON.stringify({ ticks_history: market.symbol, count: 1000, end: "latest", style: "ticks", subscribe: 1, req_id: id }));
          }
          if (!found.length) setError("No supported 1-second Volatility markets were returned by Deriv.");
          return;
        }
        const id = Number(message.req_id);
        const market = requestMarkets.get(id);
        if (msgType === "history" && market) {
          const history = message.history as { prices?: unknown[]; times?: unknown[] } | undefined;
          const prices = history?.prices ?? [];
          const times = history?.times ?? [];
          const initial = prices.map((price, index) => normalizeTick(price, times[index], Number(message.pip_size ?? market.pipSize))).filter((tick): tick is TickPoint => tick !== null).slice(-1000);
          setTicksBySymbol((currentTicks) => ({ ...currentTicks, [market.symbol]: initial }));
          requestMarkets.delete(id);
          return;
        }
        if (msgType === "tick" && message.tick) {
          const tick = message.tick as { quote?: unknown; epoch?: unknown; pip_size?: number; symbol?: string };
          const echoed = message.echo_req as { ticks?: string; ticks_history?: string } | undefined;
          const symbol = String(tick.symbol ?? echoed?.ticks ?? echoed?.ticks_history ?? "");
          if (!symbol) return;
          const target = marketLookup.get(symbol) ?? requestMarkets.get(id);
          if (!target) return;
          const normalized = normalizeTick(tick.quote, tick.epoch, Number(tick.pip_size ?? target.pipSize));
          if (normalized) setTicksBySymbol((currentTicks) => ({ ...currentTicks, [symbol]: [...(currentTicks[symbol] ?? []), normalized].slice(-1000) }));
        }
      };
      current.onerror = () => { if (!closed && socket === current) setError("Volatility scanner connection interrupted."); };
      current.onclose = () => {
        if (closed || socket !== current) return;
        setConnection("disconnected");
        retry = setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      const active = socket;
      socket = null;
      active?.close();
    };
  }, [enabled]);

  const results = useMemo(() => markets.map((market) => scoreMarket(market, ticksBySymbol[market.symbol] ?? []))
    .sort((a, b) => b.score - a.score), [markets, ticksBySymbol]);
  const bestMarket = results.find((item) => item.eligible) ?? null;
  return { results, bestMarket, connection, error };
}
