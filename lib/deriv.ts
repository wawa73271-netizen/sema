export const DERIV_PUBLIC_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
export const TICK_WINDOW_SIZE = 1000;

export type VolatilityMarket = {
  symbol: string;
  name: string;
  pipSize: number;
  market?: string;
  submarket?: string;
};

export type TickPoint = {
  quote: string;
  epoch: number;
  digit: number;
};

export type DigitStats = {
  digit: number;
  count: number;
  percent: number;
};

export function isVolatilityMarket(item: Record<string, unknown>): boolean {
  const name = String(item.underlying_symbol_name ?? item.display_name ?? item.name ?? "");
  const symbol = String(item.underlying_symbol ?? "");
  return /volatility/i.test(name) || /^R_[0-9]+(?:_1S)?$/i.test(symbol);
}

export function normalizeMarkets(payload: unknown): VolatilityMarket[] {
  const root = payload as { active_symbols?: unknown; data?: { active_symbols?: unknown } };
  const list = Array.isArray(root?.active_symbols)
    ? root.active_symbols
    : Array.isArray(root?.data?.active_symbols)
      ? root.data.active_symbols
      : [];
  return list
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object")
    .filter(isVolatilityMarket)
    .map((entry) => ({
      symbol: String(entry.underlying_symbol ?? ""),
      name: String(entry.underlying_symbol_name ?? entry.display_name ?? entry.name ?? entry.underlying_symbol ?? "Volatility Index"),
      pipSize: Number(entry.pip_size ?? 2),
      market: typeof entry.market === "string" ? entry.market : undefined,
      submarket: typeof entry.submarket === "string" ? entry.submarket : undefined,
    }))
    .filter((market) => market.symbol.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function digitFromQuote(quote: unknown, pipSize: number): number | null {
  if (quote === null || quote === undefined) return null;
  const numeric = Number(quote);
  if (!Number.isFinite(numeric)) return null;
  const precision = Math.max(0, Math.min(10, Math.trunc(pipSize)));
  const fixed = numeric.toFixed(precision);
  const fractional = fixed.split(".")[1] ?? "";
  const last = fractional.at(-1);
  return last && /[0-9]/.test(last) ? Number(last) : null;
}

export function normalizeTick(quote: unknown, epoch: unknown, pipSize: number): TickPoint | null {
  const digit = digitFromQuote(quote, pipSize);
  if (digit === null) return null;
  return {
    quote: String(Number(quote).toFixed(Math.max(0, Math.min(10, Math.trunc(pipSize))))),
    epoch: Number(epoch) || Math.floor(Date.now() / 1000),
    digit,
  };
}

export function calculateDigitStats(ticks: TickPoint[]): DigitStats[] {
  const counts = Array.from({ length: 10 }, (_, digit) => ({
    digit,
    count: 0,
    percent: 0,
  }));
  for (const tick of ticks) counts[tick.digit].count += 1;
  return counts.map((item) => ({
    ...item,
    percent: ticks.length ? (item.count / ticks.length) * 100 : 0,
  }));
}
