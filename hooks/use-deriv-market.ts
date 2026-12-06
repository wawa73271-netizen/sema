"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  calculateDigitStats, DERIV_PUBLIC_WS, normalizeMarkets, normalizeTick,
  TICK_WINDOW_SIZE, type TickPoint, type VolatilityMarket,
} from "@/lib/deriv";

type ConnectionState = "connecting" | "connected" | "disconnected" | "error";
type DerivMessage = {
  msg_type?: string;
  error?: { message?: string; code?: string };
  active_symbols?: unknown;
  data?: { active_symbols?: unknown };
  history?: { prices?: unknown[]; times?: unknown[] };
  tick?: { quote?: unknown; epoch?: unknown; pip_size?: number };
  pip_size?: number;
  subscription?: { id?: string };
};

export function useDerivMarket() {
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const intentionallyClosedRef = useRef(new WeakSet<WebSocket>());
  const requestIdRef = useRef(1);
  const subscriptionIdRef = useRef<string | null>(null);
  const marketRef = useRef<VolatilityMarket | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [markets, setMarkets] = useState<VolatilityMarket[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState("");
  const [ticks, setTicks] = useState<TickPoint[]>([]);
  const [error, setError] = useState("");

  const selectedMarket = useMemo(
    () => markets.find((market) => market.symbol === selectedSymbol) ?? null,
    [markets, selectedSymbol],
  );

  useEffect(() => { marketRef.current = selectedMarket; }, [selectedMarket]);

  const connect = useCallback(() => {
    if (typeof window === "undefined") return;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    const previousSocket = socketRef.current;
    if (previousSocket) intentionallyClosedRef.current.add(previousSocket);
    previousSocket?.close();
    setConnection("connecting");
    setError("");
    const socket = new WebSocket(DERIV_PUBLIC_WS);
    socketRef.current = socket;

    socket.onopen = () => {
      reconnectAttemptsRef.current = 0;
      setConnection("connected");
      socket.send(JSON.stringify({ active_symbols: "full", req_id: requestIdRef.current++ }));
    };

    socket.onmessage = (event) => {
      let message: DerivMessage;
      try { message = JSON.parse(String(event.data)) as DerivMessage; } catch { return; }
      if (message.error) {
        setError(message.error.message ?? message.error.code ?? "Deriv API error");
        return;
      }
      if (message.msg_type === "active_symbols" || message.active_symbols || message.data?.active_symbols) {
        const found = normalizeMarkets(message);
        setMarkets(found);
        setSelectedSymbol((current) => current && found.some((item) => item.symbol === current)
          ? current
          : found.find((item) => /Volatility 75 \(1s\)/i.test(item.name))?.symbol ?? found[0]?.symbol ?? "");
      }
      const activeMarket = marketRef.current;
      if (message.history && activeMarket) {
        if (message.subscription?.id) subscriptionIdRef.current = message.subscription.id;
        const prices = message.history.prices ?? [];
        const times = message.history.times ?? [];
        const initial = prices.map((price, index) =>
          normalizeTick(price, times[index], message.pip_size ?? activeMarket.pipSize),
        ).filter((tick): tick is TickPoint => tick !== null).slice(-TICK_WINDOW_SIZE);
        setTicks(initial);
      }
      if (message.msg_type === "tick" && message.tick && activeMarket) {
        const next = normalizeTick(message.tick.quote, message.tick.epoch,
          message.tick.pip_size ?? activeMarket.pipSize);
        if (next) setTicks((current) => [...current, next].slice(-TICK_WINDOW_SIZE));
      }
    };
    socket.onerror = () => {
      setConnection("error");
      setError("Could not connect to the Deriv public market-data service.");
    };
    socket.onclose = () => {
      if (socketRef.current !== socket) return;
      if (intentionallyClosedRef.current.has(socket)) return;
      setConnection("disconnected");
      const delay = Math.min(30000, 1000 * (2 ** reconnectAttemptsRef.current));
      reconnectAttemptsRef.current += 1;
      reconnectTimerRef.current = setTimeout(() => connect(), delay);
    };
  }, []);

  useEffect(() => {
    const intentionallyClosed = intentionallyClosedRef.current;
    connect();
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      const socket = socketRef.current;
      if (socket) intentionallyClosed.add(socket);
      socket?.close();
    };
  }, [connect]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN || !selectedMarket) return;
    if (subscriptionIdRef.current) {
      socket.send(JSON.stringify({ forget: subscriptionIdRef.current, req_id: requestIdRef.current++ }));
      subscriptionIdRef.current = null;
    }
    setTicks([]);
    socket.send(JSON.stringify({
      ticks_history: selectedMarket.symbol,
      count: TICK_WINDOW_SIZE,
      end: "latest",
      style: "ticks",
      subscribe: 1,
      req_id: requestIdRef.current++,
    }));
  }, [selectedSymbol, selectedMarket]);

  const stats = useMemo(() => calculateDigitStats(ticks), [ticks]);
  const evenCount = ticks.filter((tick) => tick.digit % 2 === 0).length;
  const oddCount = ticks.length - evenCount;
  return {
    connection, markets, selectedSymbol, setSelectedSymbol, selectedMarket,
    ticks, stats, evenCount, oddCount, latestTick: ticks.at(-1) ?? null,
    error, reconnect: connect,
  };
}
