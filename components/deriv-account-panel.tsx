"use client";

import { useEffect, useRef, useState } from "react";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { parseAvailableDigitContracts, type AvailableDigitContracts } from "@/lib/deriv-trading";

type Account = { account_id: string; account_type: string; currency: string; balance?: number };
const CONTRACTS_REQ_ID = 9001;

export function DerivAccountPanel({ symbol }: { symbol: string }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState("");
  const [authStatus, setAuthStatus] = useState("disconnected");
  const [wsStatus, setWsStatus] = useState("disconnected");
  const [identityStatus, setIdentityStatus] = useState("not linked");
  const [linking, setLinking] = useState(false);
  const [message, setMessage] = useState("");
  const [contracts, setContracts] = useState<AvailableDigitContracts | null>(null);
  const [contractsSymbol, setContractsSymbol] = useState("");
  const socketRef = useRef<WebSocket | null>(null);

  async function loadAccounts() {
    setAuthStatus("loading");
    setMessage("");
    try {
      const response = await fetch("/api/deriv/accounts", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Unable to retrieve Deriv accounts.");
      const root = payload.data ?? payload;
      const rows = Array.isArray(root) ? root : Array.isArray(root.accounts) ? root.accounts : [];
      const parsed = rows.map((item: Record<string, unknown>) => ({
        account_id: String(item.account_id ?? item.accountId ?? item.id ?? ""),
        account_type: String(item.account_type ?? item.type ?? "unknown"),
        currency: String(item.currency ?? ""),
        balance: typeof item.balance === "number" ? item.balance : undefined,
      })).filter((item: Account) => item.account_id);
      if (!parsed.length) throw new Error("No Options accounts were returned. Check the Deriv app permissions.");
      setAccounts(parsed);
      setAccountId((current) => parsed.some((item: Account) => item.account_id === current) ? current : parsed[0].account_id);
      setAuthStatus("connected");
      setMessage("Account list retrieved from Deriv.");
    } catch (error) {
      setAuthStatus("error");
      setMessage(error instanceof Error ? error.message : "Could not load accounts.");
    }
  }

  async function linkSemaIdentity() {
    if (!accountId || linking) return;
    setLinking(true);
    setMessage("");
    try {
      const response = await fetch("/api/deriv/identity-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId }),
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok || !result.email || !result.token_hash) {
        throw new Error(result.error ?? "Could not link your SEMA identity.");
      }
      const supabase = createSupabaseClient();
      const { error } = await supabase.auth.verifyOtp({
        email: result.email,
        token_hash: result.token_hash,
        type: "magiclink",
      });
      if (error) throw error;
      setIdentityStatus("linked");
      setMessage(`SEMA identity linked to Deriv account ${result.account_id}.`);
    } catch (error) {
      setIdentityStatus("error");
      setMessage(error instanceof Error ? error.message : "SEMA identity linking failed.");
    } finally {
      setLinking(false);
    }
  }

  function requestContractCheck(socket: WebSocket, marketSymbol: string) {
    if (socket.readyState !== WebSocket.OPEN || !marketSymbol) return;
    setContracts(null);
    setContractsSymbol(marketSymbol);
    socket.send(JSON.stringify({ contracts_for: marketSymbol, req_id: CONTRACTS_REQ_ID }));
  }

  async function connectAccountSocket() {
    if (!accountId) return;
    setWsStatus("connecting");
    setContracts(null);
    try {
      const response = await fetch("/api/deriv/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      const result = await response.json();
      if (!response.ok || !result.url) throw new Error(result.error ?? "Unable to get authenticated WebSocket URL.");
      socketRef.current?.close();
      const socket = new WebSocket(result.url);
      socketRef.current = socket;
      socket.onopen = () => {
        setWsStatus("connected");
        socket.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: 1 }));
        requestContractCheck(socket, symbol);
      };
      socket.onerror = () => { setWsStatus("error"); setMessage("Authenticated WebSocket connection failed."); };
      socket.onclose = () => setWsStatus("disconnected");
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data));
          if (data.error) setMessage(data.error.message ?? "Deriv WebSocket error.");
          if (data.msg_type === "balance" && data.balance) {
            const currency = String(data.balance.currency ?? "");
            const balance = Number(data.balance.balance);
            setAccounts((current) => current.map((account) => account.account_id === accountId
              ? { ...account, currency: currency || account.currency, balance: Number.isFinite(balance) ? balance : account.balance }
              : account));
          }
          if (data.msg_type === "contracts_for" && data.req_id === CONTRACTS_REQ_ID) {
            setContracts(parseAvailableDigitContracts(data));
            setContractsSymbol(String(data.echo_req?.contracts_for ?? symbol));
          }
        } catch { /* Ignore non-JSON messages. */ }
      };
    } catch (error) {
      setWsStatus("error");
      setMessage(error instanceof Error ? error.message : "Could not connect account WebSocket.");
    }
  }

  async function disconnect() {
    socketRef.current?.close();
    socketRef.current = null;
    await fetch("/api/deriv/auth/logout", { method: "POST" });
    try { await createSupabaseClient().auth.signOut(); } catch { /* Supabase identity may not have been configured. */ }
    setAccounts([]);
    setAccountId("");
    setAuthStatus("disconnected");
    setWsStatus("disconnected");
    setIdentityStatus("not linked");
    setContracts(null);
    setContractsSymbol("");
    setMessage("Deriv session and SEMA sign-in disconnected.");
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("deriv_connected") === "1") {
      void loadAccounts();
      window.history.replaceState({}, "", window.location.pathname);
    }
    const error = params.get("deriv_error");
    if (error) {
      setAuthStatus("error");
      setMessage(error);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  useEffect(() => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN && symbol) {
      setContracts(null);
      setContractsSymbol(symbol);
      socket.send(JSON.stringify({ contracts_for: symbol, req_id: CONTRACTS_REQ_ID }));
    }
  }, [symbol]);

  useEffect(() => () => socketRef.current?.close(), []);

  const selected = accounts.find((account) => account.account_id === accountId);

  return <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5 xl:col-span-2">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h3 className="font-semibold">Deriv authorization</h3><p className="mt-1 text-sm text-[var(--muted)]">Use your Deriv authorization for both account access and your SEMA sign-in.</p></div>
      <span className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs">{authStatus.toUpperCase()}</span>
    </div>
    <div className="mt-5 flex flex-wrap gap-3">
      <a href="/api/deriv/auth/start" className="rounded-lg bg-emerald-400 px-4 py-3 text-sm font-semibold text-slate-950">Authorize with Deriv</a>
      <button onClick={loadAccounts} className="rounded-lg border border-[var(--border)] px-4 py-3 text-sm">Refresh accounts</button>
      <button onClick={disconnect} className="rounded-lg border border-[var(--border)] px-4 py-3 text-sm">Disconnect</button>
    </div>
    {accounts.length > 0 && <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
      <label className="flex flex-col gap-2 text-xs text-[var(--muted)]">DERIV OPTIONS ACCOUNT
        <select value={accountId} onChange={(event) => { setAccountId(event.target.value); setIdentityStatus("not linked"); }} className="rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] px-3 py-3 text-sm text-white">
          {accounts.map((account) => <option key={account.account_id} value={account.account_id}>{account.account_id} · {account.account_type} · {account.currency || "Currency unavailable"}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        <button onClick={linkSemaIdentity} disabled={linking} className="rounded-lg border border-emerald-400/40 px-4 py-3 text-sm font-semibold text-emerald-200 disabled:opacity-50">{linking ? "Linking…" : "Sign in to SEMA"}</button>
        <button onClick={connectAccountSocket} className="rounded-lg border border-[var(--border)] px-4 py-3 text-sm">Connect & verify contracts</button>
      </div>
    </div>}
    {selected && <p className="mt-3 text-xs text-[var(--muted)]">Currency: <strong className="text-white">{selected.currency || "Awaiting balance subscription"}</strong> · Account type: {selected.account_type}{selected.balance !== undefined ? ` · Balance: ${selected.balance.toFixed(2)} ${selected.currency}` : ""}</p>}
    <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--panel-soft)] p-3">
      <p className="text-xs font-semibold">DIGIT CONTRACT AVAILABILITY · {contractsSymbol || symbol}</p>
      {contracts ? <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
        <p>Even: <strong className={contracts.even ? "text-emerald-300" : "text-rose-300"}>{contracts.even ? "Listed" : "Not listed"}</strong> · 1 tick: {contracts.evenOneTick === null ? "Not confirmed by metadata" : contracts.evenOneTick ? "Supported" : "Not supported"}</p>
        <p>Odd: <strong className={contracts.odd ? "text-emerald-300" : "text-rose-300"}>{contracts.odd ? "Listed" : "Not listed"}</strong> · 1 tick: {contracts.oddOneTick === null ? "Not confirmed by metadata" : contracts.oddOneTick ? "Supported" : "Not supported"}</p>
      </div> : <p className="mt-2 text-xs text-[var(--muted)]">Connect the authenticated WebSocket to check DIGITEVEN and DIGITODD for the selected market. This check does not place an order.</p>}
    </div>
    <p className="mt-3 text-xs text-[var(--muted)]">SEMA identity: {identityStatus}. Each selected Deriv account currently has its own SEMA identity. Authenticated WebSocket: {wsStatus}. Contract checks are read-only; no proposal or purchase requests are sent.</p>
    {message && <p role="status" className="mt-3 text-sm text-[var(--muted)]">{message}</p>}
  </section>;
}
