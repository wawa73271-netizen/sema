"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  calculateDigitStats, DERIV_PUBLIC_WS, normalizeMarkets, normalizeTick,
  TICK_WINDOW_SIZE, type TickPoint, type VolatilityMarket,
} from "@/lib/deriv";

type ConnectionState = "connecting" | "connected" | "disconnected" | "error";
type DerivMessage = {
  msg_type?: string;
  req_id?: number;
  error?: { message?: string; code?: string };
  active_symbols?: unknown;
  data?: { active_symbols?: unknown };
  history?: { prices?: unknown[]; times?: unknown[] };
  tick?: { quote?: unknown; epoch?: unknown; pip_size?: number };
  pip_size?: number;
  echo_req?: { ticks_history?: string; ticks?: string };
  subscription?: { id?: string };
};

export function useDerivMarket() {
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const staleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const intentionallyClosedRef = useRef(new WeakSet<WebSocket>());
  const requestIdRef = useRef(1);
  const historyRequestRef = useRef<number | null>(null);
  const subscriptionIdRef = useRef<string | null>(null);
  const marketRef = useRef<VolatilityMarket | null>(null);
  const lastMessageAtRef = useRef(0);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [markets, setMarkets] = useState<VolatilityMarket[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState("");
  const [ticks, setTicks] = useState<TickPoint[]>([]);
  const [ticksSymbol, setTicksSymbol] = useState("");
  const ticksSymbolRef = useRef("");
  // Monotonic counter for live ticks received by this browser session. Historical backfill is not counted.
  const [tickSequence, setTickSequence] = useState(0);
  // Mutable live snapshot is updated inside the WebSocket callback, before React renders.
  const tickSequenceRef = useRef(0);
  const tickSnapshotRef = useRef({ sequence: 0, epoch: 0, digit: null as number | null, sampledAt: new Date().toISOString() });
  const [error, setError] = useState("");

  const selectedMarket = useMemo(
    () => markets.find((market) => market.symbol === selectedSymbol) ?? null,
    [markets, selectedSymbol],
  );

  useEffect(() => { marketRef.current = selectedMarket; }, [selectedMarket]);

  const clearSocketTimers = useCallback(() => {
    if (heartbeatTimerRef.current) clearInterval(heartbeatTimerRef.current);
    if (staleTimerRef.current) clearInterval(staleTimerRef.current);
    heartbeatTimerRef.current = null;
    staleTimerRef.current = null;
  }, []);

  const subscribeSelectedMarket = useCallback((socket: WebSocket) => {
    const market = marketRef.current;
    if (!market || socket.readyState !== WebSocket.OPEN) return;
    if (subscriptionIdRef.current) {
      socket.send(JSON.stringify({ forget: subscriptionIdRef.current, req_id: requestIdRef.current++ }));
      subscriptionIdRef.current = null;
    }
    setTicks([]);
    setTicksSymbol("");
    ticksSymbolRef.current = "";
    const reqId = requestIdRef.current++;
    historyRequestRef.current = reqId;
    socket.send(JSON.stringify({
      ticks_history: market.symbol,
      count: TICK_WINDOW_SIZE,
      end: "latest",
      style: "ticks",
      subscribe: 1,
      req_id: reqId,
    }));
  }, []);

  const connect = useCallback(() => {
    if (typeof window === "undefined") return;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    clearSocketTimers();
    const previousSocket = socketRef.current;
    if (previousSocket) intentionallyClosedRef.current.add(previousSocket);
    previousSocket?.close();
    subscriptionIdRef.current = null;
    historyRequestRef.current = null;
    setConnection("connecting");
    setError("");
    const socket = new WebSocket(DERIV_PUBLIC_WS);
    socketRef.current = socket;

    socket.onopen = () => {
      if (socketRef.current !== socket) return;
      reconnectAttemptsRef.current = 0;
      lastMessageAtRef.current = Date.now();
      setConnection("connected");
      socket.send(JSON.stringify({ active_symbols: "full", req_id: requestIdRef.current++ }));
      // Keep the public feed alive and detect half-open connections that never
      // emit close/error events (common after network changes or laptop sleep).
      heartbeatTimerRef.current = setInterval(() => {
        if (socketRef.current !== socket || socket.readyState !== WebSocket.OPEN) return;
        socket.send(JSON.stringify({ ping: 1, req_id: requestIdRef.current++ }));
      }, 25000);
      staleTimerRef.current = setInterval(() => {
        if (socketRef.current !== socket) return;
        if (Date.now() - lastMessageAtRef.current > 65000) {
          clearSocketTimers();
          intentionallyClosedRef.current.add(socket);
          socket.close();
          if (socketRef.current === socket) {
            socketRef.current = null;
            setConnection("disconnected");
            scheduleReconnect();
          }
        }
      }, 10000);
      // The selected market may already be known from a previous connection.
      subscribeSelectedMarket(socket);
    };

    socket.onmessage = (event) => {
      if (socketRef.current !== socket) return;
      lastMessageAtRef.current = Date.now();
      let message: DerivMessage;
      try { message = JSON.parse(String(event.data)) as DerivMessage; } catch { return; }
      if (message.error) {
        setError(message.error.message ?? message.error.code ?? "Deriv API error");
        return;
      }
      if (message.msg_type === "active_symbols" || message.active_symbols || message.data?.active_symbols) {
        const found = normalizeMarkets(message);
        setMarkets(found);
        setSelectedSymbol((current) => {
          const next = current && found.some((item) => item.symbol === current)
            ? current
            : found.find((item) => /Volatility 75 \(1s\)/i.test(item.name))?.symbol ?? found[0]?.symbol ?? "";
          return next;
        });
      }
      if (message.msg_type === "history" && message.req_id === historyRequestRef.current) {
        const market = marketRef.current;
        if (!market) return;
        if (message.subscription?.id) subscriptionIdRef.current = message.subscription.id;
        const prices = message.history?.prices ?? [];
        const times = message.history?.times ?? [];
        const initial = prices.map((price, index) =>
          normalizeTick(price, times[index], message.pip_size ?? market.pipSize),
        ).filter((tick): tick is TickPoint => tick !== null).slice(-TICK_WINDOW_SIZE);
        setTicks(initial);
        setTicksSymbol(market.symbol);
        ticksSymbolRef.current = market.symbol;
        const latest = initial.at(-1);
        if (latest) tickSnapshotRef.current = { ...tickSnapshotRef.current, epoch: Number(latest.epoch ?? 0), digit: latest.digit, sampledAt: new Date().toISOString() };
      }
      if (message.msg_type === "tick" && message.tick) {
        const market = marketRef.current;
        const echoedSymbol = String(message.echo_req?.ticks ?? "");
        if (!market || ticksSymbolRef.current !== market.symbol || (echoedSymbol && echoedSymbol !== market.symbol)) return;
        const next = normalizeTick(message.tick.quote, message.tick.epoch,
          message.tick.pip_size ?? market.pipSize);
        if (next) {
          const nextSequence = tickSequenceRef.current + 1;
          tickSequenceRef.current = nextSequence;
          tickSnapshotRef.current = { sequence: nextSequence, epoch: Number(next.epoch ?? 0), digit: next.digit, sampledAt: new Date().toISOString() };
          setTickSequence(nextSequence);
          setTicks((current) => [...current, next].slice(-TICK_WINDOW_SIZE));
        }
      }
    };

    socket.onerror = () => {
      if (socketRef.current !== socket) return;
      setConnection("error");
      setError("Market-data connection interrupted. Reconnecting…");
      // onclose normally follows; force-close so reconnect does not depend on
      // the browser eventually delivering a close event.
      try { socket.close(); } catch { scheduleReconnect(); }
    };
    socket.onclose = () => {
      if (socketRef.current !== socket || intentionallyClosedRef.current.has(socket)) return;
      clearSocketTimers();
      socketRef.current = null;
      subscriptionIdRef.current = null;
      historyRequestRef.current = null;
      setConnection("disconnected");
      scheduleReconnect();
    };
  }, [clearSocketTimers, subscribeSelectedMarket]);

  function scheduleReconnect() {
    if (reconnectTimerRef.current) return;
    const delay = Math.min(30000, 1000 * (2 ** reconnectAttemptsRef.current));
    reconnectAttemptsRef.current += 1;
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      connect();
    }, delay);
  }

  useEffect(() => {
    connect();
    const onOnline = () => {
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) connect();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) connect();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      clearSocketTimers();
      const socket = socketRef.current;
      if (socket) intentionallyClosedRef.current.add(socket);
      socket?.close();
    };
  }, [connect, clearSocketTimers]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN || !selectedMarket) return;
    subscribeSelectedMarket(socket);
  }, [selectedSymbol, selectedMarket, connection, subscribeSelectedMarket]);

  const stats = useMemo(() => calculateDigitStats(ticks), [ticks]);
  const evenCount = ticks.filter((tick) => tick.digit % 2 === 0).length;
  const oddCount = ticks.length - evenCount;
  return {
    connection, markets, selectedSymbol, setSelectedSymbol, selectedMarket,
    ticks, ticksSymbol, stats, evenCount, oddCount, latestTick: ticks.at(-1) ?? null, tickSequence, tickSnapshotRef,
    error, reconnect: connect,
  };
}
