"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDerivMarket } from "@/hooks/use-deriv-market";
import { DerivAccountPanel, type EntryContext, type MarketContextSnapshot } from "@/components/deriv-account-panel";
import { BotPersistencePanel } from "@/components/bot-persistence-panel";
import { BotPerformanceSidebar } from "@/components/bot-performance-sidebar";
import { BotBuilderWorkspace, BotWidget } from "@/components/bot-builder-workspace";
import { RiseFallWorkspace } from "@/components/rise-fall-workspace";
import { RiseFallExecutionPanel } from "@/components/rise-fall-execution-panel";
import { analyzeSlidingWindowIntelligence, classifyShortTermDominance, detectBalancedTwoTickCandidate, detectExactParityEntry, summarizeParityWindow, type SlidingWindowHistorySnapshot } from "@/lib/even-odd-intelligence";
import { EvenOddHistoricalPerformance } from "@/components/even-odd-historical-performance";
import { useVolatilityScanner } from "@/hooks/use-volatility-scanner";
import { assessEvenOddStrategyMarket } from "@/lib/even-odd-market-assessment";
import { capBalancedMarketBuyCount, isNearBalancedParity, recommendMarketBuyCount, summarizeShortTermParity } from "@/lib/market-balance-learning";

type Tab = "analyzer" | "bot-builder" | "rise-fall";
type Mode = "run" | "strategy";
type DerivConnectionStatus = "connected" | "connecting" | "error" | "disconnected";
type AccountBalance = { accountId: string; balance: number | null; currency: string | null; accountType: "Demo" | "Real" };
type RunCommand = { id: number; action: "start" | "stop" | "pause" | "resume" };
type ExecutionUiState = { started: boolean; running: boolean; paused: boolean; contractOpen: boolean; marketSwitchBlocked?: boolean; ticks: number | null; duration: number; result: "won" | "lost" | null };
const EMPTY_EXECUTION_STATE: ExecutionUiState = { started: false, running: false, paused: false, contractOpen: false, ticks: null, duration: 1, result: null };

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4">
    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">{label}</p>
    <p className="mt-2 text-2xl font-semibold tracking-tight">{value}</p>
    <p className="mt-1 text-xs text-[var(--muted)]">{note}</p>
  </div>;
}

export default function Home() {
  const [activeTab, setActiveTab] = useState<Tab>("analyzer");
  const [stake, setStake] = useState("0.35");
  const [stake2, setStake2] = useState("0.70");
  const [maxConsecutiveLosses, setMaxConsecutiveLosses] = useState("2");
  const [candleInterval, setCandleInterval] = useState("2");
  const [targetProfit, setTargetProfit] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [durationTicks, setDurationTicks] = useState("1");
  const [evenOddBurstEnabled, setEvenOddBurstEnabled] = useState(false);
  const [evenOddEveryTickEnabled, setEvenOddEveryTickEnabled] = useState(false);
  const [dynamicEvenOddMomentumEnabled, setDynamicEvenOddMomentumEnabled] = useState(false);
  const [autoVolatilityScanEnabled, setAutoVolatilityScanEnabled] = useState(false);
  const [recoveryEnabled, setRecoveryEnabled] = useState(false);
  const [recoveryLossLimitPercent, setRecoveryLossLimitPercent] = useState("10");
  const [recoveryTarget, setRecoveryTarget] = useState("0.05");
  const [recoveryMarketLock, setRecoveryMarketLock] = useState<{ status: "clear" | "pending" | "paused"; outstandingLoss: number; symbol: string | null }>({ status: "clear", outstandingLoss: 0, symbol: null });
  const [recoveryTargetRemaining, setRecoveryTargetRemaining] = useState<number | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [profitSoundEnabled, setProfitSoundEnabled] = useState(true);
  const [lossSoundEnabled, setLossSoundEnabled] = useState(true);
  const audioContextRef = useRef<AudioContext | null>(null);
  const soundedContractsRef = useRef(new Set<string>());
  const prepareSound = useCallback(() => {
    try {
      const AudioContextConstructor = window.AudioContext;
      if (!AudioContextConstructor) return;
      if (!audioContextRef.current) audioContextRef.current = new AudioContextConstructor();
      if (audioContextRef.current.state === "suspended") void audioContextRef.current.resume();
    } catch { /* Audio is optional and never affects execution. */ }
  }, []);
  const handleSettlementSound = useCallback(async (contractId: string, profit: number) => {
    if (!soundEnabled || !contractId || soundedContractsRef.current.has(contractId) || !Number.isFinite(profit) || profit === 0) return;
    if (profit > 0 && !profitSoundEnabled) return;
    if (profit < 0 && !lossSoundEnabled) return;
    const context = audioContextRef.current;
    if (!context) return;

    // Reserve the contract ID before resuming audio so duplicate settlement
    // messages can never play the same notification twice.
    soundedContractsRef.current.add(contractId);
    try {
      if (context.state === "suspended") await context.resume();
      if (context.state !== "running") {
        soundedContractsRef.current.delete(contractId);
        return;
      }

      // Two-note, clearly audible trading alerts. Keep the gain high enough
      // to hear over normal desktop activity without driving the output into
      // digital clipping. The two outcomes use different pitch movement.
      const notes = profit > 0 ? [784, 1046.5] : [392, 196];
      const noteDuration = 0.22;
      const noteGap = 0.035;
      notes.forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const noteStart = context.currentTime + index * (noteDuration + noteGap);
        const noteEnd = noteStart + noteDuration;
        oscillator.type = "triangle";
        oscillator.frequency.setValueAtTime(frequency, noteStart);
        gain.gain.setValueAtTime(0.0001, noteStart);
        gain.gain.exponentialRampToValueAtTime(0.78, noteStart + 0.025);
        gain.gain.setValueAtTime(0.78, noteEnd - 0.055);
        gain.gain.exponentialRampToValueAtTime(0.0001, noteEnd);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(noteStart);
        oscillator.stop(noteEnd + 0.01);
      });
    } catch {
      soundedContractsRef.current.delete(contractId);
      // Audio failure must never interrupt trading or settlement handling.
    }
  }, [soundEnabled, profitSoundEnabled, lossSoundEnabled]);
  const [tradeSide, setTradeSide] = useState<"DIGITEVEN" | "DIGITODD">("DIGITEVEN");
  const [strategyLockedDirection, setStrategyLockedDirection] = useState<"EVEN" | "ODD" | null>(null);
  const [contractFamily, setContractFamily] = useState<"even_odd" | "over_under" | "rise_fall">("even_odd");
  const [predictionDigit, setPredictionDigit] = useState("");
  const [mode, setMode] = useState<Mode>("strategy");
  const [accountBalance, setAccountBalance] = useState<AccountBalance | null>(null);
  const [derivConnectionStatus, setDerivConnectionStatus] = useState<DerivConnectionStatus>("disconnected");
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [runCommand, setRunCommand] = useState<RunCommand | null>(null);
  const [riseFallRunCommand, setRiseFallRunCommand] = useState<RunCommand | null>(null);
  const [botRunning, setBotRunning] = useState(false);
  const [executionUi, setExecutionUi] = useState<ExecutionUiState>(EMPTY_EXECUTION_STATE);
  const [riseFallExecutionUi, setRiseFallExecutionUi] = useState<ExecutionUiState>(EMPTY_EXECUTION_STATE);
  const [riseFallAnalysis, setRiseFallAnalysis] = useState<{ signal: "RISE" | "FALL" | null; signalEpoch: number; completedCandles: number; signalVersion: number; candleRemainingSeconds: number }>({ signal: null, signalEpoch: 0, completedCandles: 0, signalVersion: 0, candleRemainingSeconds: 0 });
  const [loginError, setLoginError] = useState("");
  const updateExecutionUi = useCallback((state: ExecutionUiState) => setExecutionUi(state), []);
  const updateRiseFallExecutionUi = useCallback((state: ExecutionUiState) => setRiseFallExecutionUi(state), []);
  const updateRiseFallAnalysis = useCallback((signal: "RISE" | "FALL" | null, signalEpoch: number, completedCandles: number, signalVersion: number, candleRemainingSeconds: number) => setRiseFallAnalysis({ signal, signalEpoch, completedCandles, signalVersion, candleRemainingSeconds }), []);
  const issueRunAction = useCallback((action: RunCommand["action"]) => setRunCommand((current) => ({ id: (current?.id ?? 0) + 1, action })), []);
  const issueRiseFallRunAction = useCallback((action: RunCommand["action"]) => setRiseFallRunCommand((current) => ({ id: (current?.id ?? 0) + 1, action })), []);
  const showAccountPicker = useCallback(() => setActiveTab("bot-builder"), []);
  const showLoginError = useCallback((message: string) => setLoginError(message), []);
  const market = useDerivMarket();
  // Never reuse a previous market's history during a dynamic handoff.
  const marketDataCurrent = market.ticksSymbol === market.selectedSymbol;
  const currentMarketTicks = marketDataCurrent ? market.ticks : [];
  const currentMarketStats = marketDataCurrent ? market.stats : [];
  const currentEvenCount = marketDataCurrent ? market.evenCount : 0;
  const currentOddCount = marketDataCurrent ? market.oddCount : 0;
  const currentLatestTick = marketDataCurrent ? market.latestTick : null;
  // Even/Odd Strategy keeps the all-market scanner active; the toggle enables scanning in other modes.
  const backgroundMarketMonitorEnabled = autoVolatilityScanEnabled || (contractFamily === "even_odd" && mode === "strategy") || (evenOddEveryTickEnabled && mode === "strategy");
  const volatilityScanner = useVolatilityScanner(backgroundMarketMonitorEnabled);
  // Near-balanced parity is a cautious mode: it limits the next Every Tick run
  // to at most three individual purchases, independently of entry streak length.
  const shortTermParityBalance = summarizeShortTermParity(currentMarketTicks.slice(-10), currentMarketTicks.slice(-50));
  const nearBalancedParity = isNearBalancedParity(shortTermParityBalance.score, currentMarketTicks.length >= 50);
  // Select individual purchases for the next Every Tick run, not a number of runs.
  // Execution allowance is calculated from the selected market by the separate
  // Even/Odd strategy assessor, never from the general market-quality ranking.
  const strategyMarketAssessment = useMemo(() => assessEvenOddStrategyMarket(currentMarketTicks), [currentMarketTicks]);
  const marketRecommendedBuyCount = strategyMarketAssessment.eligible
    ? recommendMarketBuyCount(strategyMarketAssessment.score, strategyMarketAssessment.eligible)
    : 3;
  const adaptiveRunBuyLimit = capBalancedMarketBuyCount(marketRecommendedBuyCount, shortTermParityBalance.score, currentMarketTicks.length >= 50);
  const marketChallengeRef = useRef<{ symbol: string; evaluations: number } | null>(null);
  useEffect(() => {
    if (!backgroundMarketMonitorEnabled) {
      marketChallengeRef.current = null;
      return;
    }
    const strategyScanning = contractFamily === "even_odd" && mode === "strategy";
    // Keep evaluating and stabilizing the best challenger during a trade.
    // Only the actual market handoff waits for a safe purchase boundary.
    if (botRunning && !strategyScanning) {
      marketChallengeRef.current = null;
      return;
    }
    const handoffBlocked = executionUi.marketSwitchBlocked ?? executionUi.contractOpen;
    const best = strategyScanning
      ? volatilityScanner.bestStrategyMarket
      : volatilityScanner.bestMarket;
    if (!best || best.market.symbol === market.selectedSymbol) {
      marketChallengeRef.current = null;
      return;
    }
    const current = volatilityScanner.results.find((item) => item.market.symbol === market.selectedSymbol);
    const bestCombinedScore = best.score + (strategyScanning ? best.strategyScore : 0);
    const currentCombinedScore = current ? current.score + (strategyScanning ? current.strategyScore : 0) : 0;
    const currentPasses = current?.eligible;
    const hasAdvantage = !currentPasses || bestCombinedScore >= currentCombinedScore + 8;
    if (!hasAdvantage) {
      marketChallengeRef.current = null;
      return;
    }
    // Two consecutive updates are enough for a live strategy handoff; while
    // stopped retain the original three-update anti-flapping requirement.
    // If a contract/cycle is active, retain this challenger count until the
    // safe boundary rather than discarding the work done by the scanner.
    const previous = marketChallengeRef.current;
    const evaluations = previous?.symbol === best.market.symbol ? previous.evaluations + 1 : 1;
    marketChallengeRef.current = { symbol: best.market.symbol, evaluations };
    const requiredEvaluations = botRunning ? 2 : 3;
    if (evaluations >= requiredEvaluations && !handoffBlocked) {
      market.setSelectedSymbol(best.market.symbol);
      marketChallengeRef.current = null;
    }
  }, [backgroundMarketMonitorEnabled, autoVolatilityScanEnabled, botRunning, mode, contractFamily, executionUi.contractOpen, executionUi.marketSwitchBlocked, recoveryMarketLock, volatilityScanner.bestMarket, volatilityScanner.bestStrategyMarket, volatilityScanner.results, market.selectedSymbol, market.setSelectedSymbol]);
  const total = currentMarketTicks.length;
  const recent50 = useMemo(() => summarizeParityWindow(currentMarketTicks, 50), [currentMarketTicks]);
  const recent20 = useMemo(() => summarizeParityWindow(currentMarketTicks, 20), [currentMarketTicks]);
  const recent10 = useMemo(() => summarizeParityWindow(currentMarketTicks, 10), [currentMarketTicks]);
  const recent5 = useMemo(() => summarizeParityWindow(currentMarketTicks, 5), [currentMarketTicks]);
  // Keep a small rolling history of per-tick snapshots. These are overlapping
  // observations and are used for persistence/noise checks, never counted as
  // independent statistical samples.
  const slidingWindowHistoryRef = useRef<SlidingWindowHistorySnapshot[]>([]);
  const slidingWindowHistorySymbolRef = useRef(market.selectedSymbol);
  if (slidingWindowHistorySymbolRef.current !== market.selectedSymbol) {
    slidingWindowHistorySymbolRef.current = market.selectedSymbol;
    slidingWindowHistoryRef.current = [];
  }
  const slidingWindowIntelligence = useMemo(
    () => analyzeSlidingWindowIntelligence(currentMarketTicks, slidingWindowHistoryRef.current, market.tickSequence),
    [currentMarketTicks, market.tickSequence],
  );
  useEffect(() => {
    const history = slidingWindowHistoryRef.current;
    if (history[history.length - 1]?.sequence === slidingWindowIntelligence.snapshot.sequence) return;
    slidingWindowHistoryRef.current = [...history, slidingWindowIntelligence.snapshot].slice(-8);
  }, [slidingWindowIntelligence, market.tickSequence]);

  const evenPercent = total ? (currentEvenCount / total * 100).toFixed(1) : "—";
  const oddPercent = total ? (currentOddCount / total * 100).toFixed(1) : "—";
  type ParityTrend = "DIGITEVEN" | "DIGITODD" | "NEUTRAL";
  const paritySnapshotsRef = useRef<Array<{ evenPercent: number; oddPercent: number }>>([]);
  const [parityTrend, setParityTrend] = useState<ParityTrend>("NEUTRAL");
  useEffect(() => {
    if (total < 1000) {
      paritySnapshotsRef.current = [];
      setParityTrend("NEUTRAL");
      return;
    }
    const snapshot = {
      evenPercent: currentEvenCount / total * 100,
      oddPercent: currentOddCount / total * 100,
    };
    const snapshots = [...paritySnapshotsRef.current, snapshot].slice(-6);
    paritySnapshotsRef.current = snapshots;
    if (snapshots.length < 6) {
      setParityTrend("NEUTRAL");
      return;
    }
    // Compare the current rolling 1,000-tick balance with its value five
    // incoming ticks earlier, so rapid shifts and reversals are detected.
    const movement = snapshot.evenPercent - snapshots[0].evenPercent;
    setParityTrend(movement >= 0.2 ? "DIGITEVEN" : movement <= -0.2 ? "DIGITODD" : "NEUTRAL");
  }, [currentMarketTicks, currentEvenCount, currentOddCount, total]);
  const ranked = useMemo(() => [...currentMarketStats].sort((a, b) => b.count - a.count), [currentMarketStats]);
  const greenDigit = total ? ranked[0]?.digit : undefined;
  const blueDigit = total ? ranked[1]?.digit : undefined;
  const redDigit = total ? ranked[9]?.digit : undefined;
  const yellowDigit = total ? ranked[8]?.digit : undefined;
  const strongDigitMinimum = Math.ceil(total * 0.1);
  const strongEven = total ? currentMarketStats.filter((x) => x.digit % 2 === 0 && x.count >= strongDigitMinimum).length : 0;
  const strongOdd = total ? currentMarketStats.filter((x) => x.digit % 2 === 1 && x.count >= strongDigitMinimum).length : 0;
  // Statistical analysis is performed continuously for display/readiness,
  // but Strategy mode captures this direction once when RUN is pressed.
  const strategyDirection = useMemo(() => {
    if (total < 1000) return null;
    const green = ranked[0];
    const blue = ranked[1];
    if (!green || green.count < 100) return null;
    const leadingDigits = ranked.filter((item) => item.count === green.count);
    const leadingParities = new Set(leadingDigits.map((item) => item.digit % 2));
    if (leadingParities.size > 1) return null;
    const greenSide = green.digit % 2 === 0 ? "DIGITEVEN" as const : "DIGITODD" as const;
    // Session direction must be supported by the longer 200/100/50-tick
    // windows. A five-tick rolling-balance fluctuation is too noisy to lock it.
    const windows = [
      { summary: summarizeParityWindow(currentMarketTicks, 200), size: 200 },
      { summary: summarizeParityWindow(currentMarketTicks, 100), size: 100 },
      { summary: summarizeParityWindow(currentMarketTicks, 50), size: 50 },
    ];
    const supports = ({ summary, size }: typeof windows[number]) =>
      summary.sampleSize >= size &&
      (greenSide === "DIGITEVEN"
        ? summary.evenPercent! > summary.oddPercent!
        : summary.oddPercent! > summary.evenPercent!);
    // Keep the 200-tick anchor, but do not demand perfect agreement from every
    // shorter window. At least one of 100/50 must corroborate the anchor.
    const windowsAgree = supports(windows[0]) &&
      (supports(windows[1]) || supports(windows[2]));
    if (!windowsAgree) return null;
    const greenBlueGroup = [green, blue].filter((item): item is NonNullable<typeof item> => Boolean(item) &&
      item.count >= strongDigitMinimum && item.digit % 2 === green.digit % 2);
    if (!greenBlueGroup.some((item) => item.digit === green.digit)) return null;
    const sideStrong = greenSide === "DIGITEVEN" ? strongEven : strongOdd;
    const oppositeStrong = greenSide === "DIGITEVEN" ? strongOdd : strongEven;
    if (sideStrong <= oppositeStrong) return null;
    return greenSide;
  }, [ranked, strongEven, strongOdd, strongDigitMinimum, total, currentMarketTicks]);
  const balancedTwoTickCandidate = detectBalancedTwoTickCandidate(
    currentMarketTicks,
    strategyDirection === "DIGITEVEN" ? "EVEN" : strategyDirection === "DIGITODD" ? "ODD" : null,
    slidingWindowIntelligence,
  );
  // Dominance selects exactly one entry threshold: 2 (very strong), 3 (strong),
  // or 4 (moderate). Unclear/conflicting dominance produces no entry.
  const recent200 = useMemo(() => summarizeParityWindow(currentMarketTicks, 200), [currentMarketTicks]);
  const recent100 = useMemo(() => summarizeParityWindow(currentMarketTicks, 100), [currentMarketTicks]);
  const recent60 = useMemo(() => summarizeParityWindow(currentMarketTicks, 60), [currentMarketTicks]);
  const recent30 = useMemo(() => summarizeParityWindow(currentMarketTicks, 30), [currentMarketTicks]);
  const entryLockedSide = strategyLockedDirection ?? (strategyDirection === "DIGITEVEN" ? "EVEN" : strategyDirection === "DIGITODD" ? "ODD" : null);
  const dominanceEntryPlan = classifyShortTermDominance(recent200, recent100, recent50, recent30, recent60, nearBalancedParity, entryLockedSide);
  const strategyEntry = useMemo(() => detectExactParityEntry(currentMarketTicks, dominanceEntryPlan), [currentMarketTicks, dominanceEntryPlan]);
  const strategyEntrySignal = strategyEntry?.side ?? null;
  const strategyEntryContext = useMemo<EntryContext | null>(() => {
    if (!strategyEntry) return null;
    return {
      triggerRunLength: strategyEntry.oppositeRunLength,
      lockedSide: strategyEntry.side === "DIGITEVEN" ? "EVEN" : "ODD",
      overallEvenPercent: total ? currentEvenCount / total * 100 : null,
      overallOddPercent: total ? currentOddCount / total * 100 : null,
      strongEven,
      strongOdd,
      greenDigit: greenDigit ?? null,
      blueDigit: blueDigit ?? null,
      momentum50: recent50.momentum,
      evenPercent50: recent50.evenPercent,
      oddPercent50: recent50.oddPercent,
      momentum10: recent10.momentum,
      evenPercent10: recent10.evenPercent,
      oddPercent10: recent10.oddPercent,
      parityTrend,
    };
  }, [strategyEntry, total, currentEvenCount, currentOddCount, strongEven, strongOdd, greenDigit, blueDigit, recent50, recent10, parityTrend]);
  // Separate rolling market snapshot: unlike entry_context, this is refreshed
  // for every rendered market update and attached to each automated purchase.
  const strategyMarketContextRef = useRef<MarketContextSnapshot>({
    tickSequence: 0, tickEpoch: 0, latestDigit: null, observedTicks: 0,
    evenPercent: null, oddPercent: null, strongEven: 0, strongOdd: 0,
    strongDigits: [], digitCounts: [], greenDigit: null, blueDigit: null,
    momentum200: "UNKNOWN", momentum100: "UNKNOWN", momentum50: "UNKNOWN",
    evenPercent200: null, oddPercent200: null, evenPercent100: null, oddPercent100: null,
    evenPercent50: null, oddPercent50: null,
    momentum10: "UNKNOWN", evenPercent10: null, oddPercent10: null, parityTrend: "NEUTRAL",
    slidingWindow: null,
  });
  strategyMarketContextRef.current = {
    tickSequence: market.tickSequence,
    tickEpoch: Number(currentLatestTick?.epoch ?? 0),
    latestDigit: currentLatestTick?.digit ?? null,
    observedTicks: total,
    evenPercent: total ? currentEvenCount / total * 100 : null,
    oddPercent: total ? currentOddCount / total * 100 : null,
    strongEven, strongOdd,
    strongDigits: currentMarketStats.filter((item) => item.count >= strongDigitMinimum).map((item) => item.digit),
    digitCounts: currentMarketStats.map((item) => ({ digit: item.digit, count: item.count })),
    greenDigit: greenDigit ?? null,
    blueDigit: blueDigit ?? null,
    momentum200: recent200.momentum, momentum100: recent100.momentum, momentum50: recent50.momentum,
    evenPercent200: recent200.evenPercent, oddPercent200: recent200.oddPercent,
    evenPercent100: recent100.evenPercent, oddPercent100: recent100.oddPercent,
    evenPercent50: recent50.evenPercent, oddPercent50: recent50.oddPercent,
    momentum10: recent10.momentum, evenPercent10: recent10.evenPercent, oddPercent10: recent10.oddPercent,
    parityTrend,
    slidingWindow: slidingWindowIntelligence,
  };
  const strategyTickEpoch = Number(currentLatestTick?.epoch ?? 0);
  const strategyTickSequence = market.tickSequence;
  const riseFallSelected = contractFamily === "rise_fall";
  const activeExecutionUi = riseFallSelected ? riseFallExecutionUi : executionUi;
  const activeMarketSignal = riseFallSelected ? riseFallAnalysis.signal : strategyDirection;
  const activeObservedCount = riseFallSelected ? riseFallAnalysis.completedCandles : total;
  const activeObservedTarget = riseFallSelected ? 34 : 1000;
  const activeObservedUnit = riseFallSelected ? "completed candles" : "ticks";

  return <main className="mx-auto min-h-screen w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
    <header className="flex flex-col justify-between gap-5 border-b border-[var(--border)] pb-6 sm:flex-row sm:items-center">
      <div className="flex items-center gap-3">
        <div className="grid size-10 place-items-center rounded-xl bg-emerald-100 text-lg font-black text-emerald-800">S</div>
        <div><h1 className="text-xl font-bold tracking-[0.18em]">SEMA</h1><p className="text-xs text-[var(--muted)]">VOLATILITY TRADING</p></div>
      </div>
      {derivConnectionStatus === "connected" ? <div className="flex items-center gap-3">
        <span className={`flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold ${accountBalance?.accountType === "Real" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
          <span aria-hidden="true" className={`size-2 rounded-full ${accountBalance?.accountType === "Real" ? "bg-amber-500" : "bg-emerald-500"}`} />
          {accountBalance?.accountType ?? "Connected"}
        </span>
        <div className="rounded-full border border-[var(--border)] bg-[var(--panel)] px-4 py-2">
          <span className="text-xs text-[var(--muted)]">Balance</span>
          <strong className="ml-2 text-sm text-slate-900">
            {accountBalance?.balance === null || accountBalance?.balance === undefined
              ? "—"
              : `${accountBalance.balance.toFixed(2)} ${accountBalance.currency ?? ""}`}
          </strong>
        </div>
      </div> : derivConnectionStatus === "connecting" ? <span role="status" className="rounded-full border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-800">Connecting…</span>
        : isLoggedIn ? <button type="button" onClick={() => setActiveTab("bot-builder")} className="rounded-lg border border-emerald-600 px-5 py-3 text-sm font-semibold text-emerald-800">{accountBalance?.accountId ? "Reconnect account" : "Choose account"}</button>
        : <a href="/api/deriv/auth/start" className="rounded-lg bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700">Login</a>}
    </header>

    <nav aria-label="Main navigation" className="mt-6 flex w-full gap-2 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-1 sm:w-fit">
      {(["analyzer", "bot-builder", "rise-fall"] as const).map((tab) => <button key={tab} type="button" disabled={botRunning && tab === "rise-fall" && contractFamily !== "rise_fall"} onClick={() => { if (tab === "rise-fall" && contractFamily !== "rise_fall") { setContractFamily("rise_fall"); setRunCommand((current) => ({ id: (current?.id ?? 0) + 1, action: "stop" })); setRiseFallRunCommand((current) => ({ id: (current?.id ?? 0) + 1, action: "stop" })); } setActiveTab(tab); }}
        aria-current={activeTab === tab ? "page" : undefined}
        className={`rounded-lg px-5 py-3 text-sm font-semibold transition ${activeTab === tab ? "bg-emerald-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-slate-950"}`}>
        {tab === "analyzer" ? "Analyzer" : tab === "bot-builder" ? "Bot Builder" : "Rise/Fall"}
      </button>)}
    </nav>

    {loginError && <div role="alert" className="mt-4 rounded-lg border border-rose-400/40 bg-rose-50 px-4 py-3 text-sm text-rose-900">
      <div className="flex items-start justify-between gap-3">
        <p><strong>Login failed:</strong> {loginError}</p>
        <button type="button" aria-label="Dismiss login error" onClick={() => setLoginError("")} className="font-semibold">Dismiss</button>
      </div>
    </div>}

    <section className="mt-7 flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
      <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-800">{activeTab === "analyzer" ? "Market intelligence" : activeTab === "rise-fall" || contractFamily === "rise_fall" ? "Rise/Fall strategy" : "Automation workspace"}</p>
        <h2 className="mt-2 text-2xl font-semibold sm:text-3xl">{activeTab === "analyzer" ? "Volatility Analyzer" : activeTab === "rise-fall" || contractFamily === "rise_fall" ? "Rise/Fall RSI + Bollinger" : "Bot Builder"}</h2>
        <p className="mt-2 max-w-2xl text-sm text-[var(--muted)]">{activeTab === "analyzer" ? "Live digit patterns and Even/Odd balance." : activeTab === "rise-fall" || contractFamily === "rise_fall" ? "RSI and Bollinger reversal signals on completed 2-minute candles." : "Choose a trade, stake, and limits for your bot."}</p>
      </div>
      {activeTab === "analyzer" && <label className="flex min-w-64 flex-col gap-2 text-xs font-bold uppercase tracking-[0.08em] text-slate-700">ACTIVE VOLATILITY MARKET
        <select value={market.selectedSymbol} onChange={(e) => market.setSelectedSymbol(e.target.value)} disabled={!market.markets.length || botRunning || (contractFamily === "even_odd" && recoveryEnabled && recoveryMarketLock.status === "pending")}
          className="min-w-64 rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm font-semibold text-slate-900 shadow-sm outline-none transition hover:border-slate-400 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100">
          {market.markets.length ? market.markets.map((item) => <option className="bg-white text-slate-900" key={item.symbol} value={item.symbol}>{item.name}</option>) : <option className="bg-white text-slate-900" value="">Discovering available markets…</option>}
        </select>
      </label>}
    </section>

    {market.error && <div role="alert" className="mt-4 rounded-lg border border-rose-400/25 bg-rose-400/10 px-4 py-3 text-sm text-rose-200">{market.error}
      <button className="ml-3 underline" onClick={market.reconnect}>Reconnect</button></div>}

    <div hidden={activeTab !== "analyzer"}>
      <section aria-label="Live price ticker" className="mt-6 flex min-h-20 items-center justify-between gap-4 rounded-xl border border-sky-200 bg-sky-100 px-5 py-4 text-slate-900 shadow-sm sm:px-7">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">LIVE PRICE</p>
          <p className="mt-1 truncate text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl">{currentLatestTick?.quote ?? "—"}</p>
          <p className="mt-1 truncate text-xs text-slate-500">{market.selectedMarket?.name ?? "Waiting for market data"}</p>
        </div>
        <div className="shrink-0 border-l border-sky-200 pl-6 text-right sm:pl-8">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">LAST DIGIT</p>
          <p className="mt-0.5 text-4xl font-bold tabular-nums leading-none sm:text-5xl">{currentLatestTick?.digit ?? "—"}</p>
        </div>
      </section>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Metric label="OBSERVATION WINDOW" value={total.toLocaleString()} note="Of 1,000 target ticks" />
        <Metric label="EVEN / ODD" value={total ? `${currentEvenCount} / ${currentOddCount}` : "— / —"} note={total ? `${evenPercent}% Even · ${oddPercent}% Odd` : "Waiting for tick history"} />
        <Metric label="ANALYSIS STATUS" value={total >= 1000 ? "1,000 ready" : total ? "Collecting" : "Standby"} note={market.connection === "connected" ? "Market data connection open" : "Market connection unavailable"} />
      </div>
      <div className="mt-5 grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
          <div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Last 1,000 ticks · digit distribution</h3><span className="text-xs text-[var(--muted)]">{total}/1,000 ticks</span></div>
          <div className="mt-6 grid grid-cols-5 gap-x-2 gap-y-4 sm:grid-cols-10">
            {currentMarketStats.map((item) => {
              const isCurrent = currentLatestTick?.digit === item.digit;
              const isMost = item.digit === greenDigit;
              const isSecond = item.digit === blueDigit;
              const isLeast = item.digit === redDigit;
              const isSecondLeast = item.digit === yellowDigit;
              const rankColor = isMost ? "border-emerald-600 bg-emerald-500 text-white shadow-sm" : isSecond ? "border-sky-600 bg-sky-500 text-white shadow-sm" : isLeast ? "border-rose-600 bg-rose-500 text-white shadow-sm" : isSecondLeast ? "border-amber-500 bg-amber-400 text-slate-900 shadow-sm" : "border-slate-300 bg-slate-100 text-slate-700";
              return <div key={item.digit} className="relative flex min-w-0 flex-col items-center pt-4 text-center">
                {isCurrent && <span aria-label="Current digit" title="Current digit" className="absolute top-0 left-1/2 z-10 -translate-x-1/2 border-x-[9px] border-t-[14px] border-x-transparent border-t-sky-500 drop-shadow-sm" />}
                <div className={`grid size-11 place-items-center rounded-full border-2 text-base font-bold tabular-nums ${rankColor} ${isCurrent ? "ring-2 ring-sky-300/70 ring-offset-2 ring-offset-[var(--panel)]" : ""}`}>{item.digit}</div>
                <p className="mt-2 text-xs font-semibold tabular-nums">{item.percent.toFixed(1)}%</p>
                <p className="text-[10px] text-[var(--muted)] tabular-nums">{item.count}</p>
                <div className="mt-1 min-h-8 text-[10px] font-semibold leading-3">
                  {isCurrent && <span className="block text-sky-700">Current digit</span>}
                  {isMost && <span className="block text-emerald-700">Most frequent</span>}
                  {isSecond && <span className="block text-sky-700">2nd</span>}
                  {isLeast && <span className="block text-rose-700">Least</span>}
                  {isSecondLeast && <span className="block text-amber-700">2nd least</span>}
                </div>
              </div>;
            })}
          </div>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-[var(--border)] pt-3 text-xs font-medium">
            <span className="text-emerald-700">Green · most frequent</span><span className="text-sky-700">Blue · second</span><span className="text-rose-700">Red · least</span><span className="text-amber-700">Yellow · second least</span><span className="text-sky-700">Blue triangle · current digit</span>
          </div>
        </section>
        <section className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
          <h3 className="font-semibold">Even/Odd analysis</h3>
          <div className="mt-4 space-y-4">
            <div>
              <div className="flex items-center justify-between text-sm"><span>Even <span className="ml-1 text-xs text-[var(--muted)]">({currentEvenCount})</span></span><strong className="tabular-nums">{total ? `${evenPercent}%` : "—"}</strong></div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-emerald-400 transition-all" style={{ width: total ? `${evenPercent}%` : "0%" }} /></div>
            </div>
            <div>
              <div className="flex items-center justify-between text-sm"><span>Odd <span className="ml-1 text-xs text-[var(--muted)]">({currentOddCount})</span></span><strong className="tabular-nums">{total ? `${oddPercent}%` : "—"}</strong></div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-700"><div className="h-full rounded-full bg-sky-400 transition-all" style={{ width: total ? `${oddPercent}%` : "0%" }} /></div>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Strong Even digits</p><p className="mt-1 text-xl font-semibold tabular-nums">{strongEven}</p></div>
            <div className="rounded-lg bg-[var(--panel-soft)] p-3"><p className="text-xs text-[var(--muted)]">Strong Odd digits</p><p className="mt-1 text-xl font-semibold tabular-nums">{strongOdd}</p></div>
          </div>
          <div className="mt-4 rounded-lg border border-[var(--border)] p-3">
            <p className="text-xs font-semibold text-[var(--muted)]">LIVE FREQUENCY TREND · 1,000-TICK WINDOW</p>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
              <span className={parityTrend === "DIGITEVEN" ? "font-semibold text-emerald-700" : parityTrend === "DIGITODD" ? "text-slate-500" : "text-slate-500"}>Even {parityTrend === "DIGITEVEN" ? "↑ Increasing" : parityTrend === "DIGITODD" ? "↓ Decreasing" : "— Neutral / collecting"}</span>
              <span className={parityTrend === "DIGITODD" ? "font-semibold text-sky-700" : parityTrend === "DIGITEVEN" ? "text-slate-500" : "text-slate-500"}>Odd {parityTrend === "DIGITODD" ? "↑ Increasing" : parityTrend === "DIGITEVEN" ? "↓ Decreasing" : "— Neutral / collecting"}</span>
            </div>
            <p className="mt-2 text-[11px] text-[var(--muted)]">Trend compares the current balance with its reading five incoming ticks earlier. Changes below 0.2 percentage points are neutral.</p>
          </div>
          <div className="mt-4 rounded-lg border border-[var(--border)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[var(--muted)]">SLIDING-WINDOW INTELLIGENCE</p>
              <span className="rounded-full bg-[var(--panel-soft)] px-2 py-1 text-[11px] font-semibold">{slidingWindowIntelligence.phase}</span>
            </div>
            <p className="mt-1 text-[11px] text-[var(--muted)]">Broad side: {slidingWindowIntelligence.broadSide} · Persistent 1,000-tick trend: {slidingWindowIntelligence.longTermTrendSide} ({slidingWindowIntelligence.longTermTrendChangePoints === null ? "collecting" : `${slidingWindowIntelligence.longTermTrendChangePoints > 0 ? "+" : ""}${slidingWindowIntelligence.longTermTrendChangePoints.toFixed(2)}pp`}) · Weighted momentum: {slidingWindowIntelligence.momentumSide} · Trend: {slidingWindowIntelligence.trendAlignment}</p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[460px] text-left text-xs">
                <thead><tr className="border-b border-[var(--border)] text-[var(--muted)]"><th className="py-2 pr-2">Window</th><th className="py-2 pr-2">E / O</th><th className="py-2 pr-2">E change</th><th className="py-2 pr-2">Gaining</th><th className="py-2">Runs E/O</th></tr></thead>
                <tbody>{slidingWindowIntelligence.windows.map((item) => <tr key={item.size} className="border-b border-[var(--border)] last:border-0">
                  <td className="py-2 pr-2 font-semibold">{item.size.toLocaleString()}</td>
                  <td className="py-2 pr-2 tabular-nums">{item.evenPercent === null ? "—" : `${item.evenPercent.toFixed(1)} / ${item.oddPercent?.toFixed(1)}%`}</td>
                  <td className="py-2 pr-2 tabular-nums">{item.percentageChangePoints === null ? "—" : `${item.percentageChangePoints > 0 ? "+" : ""}${item.percentageChangePoints.toFixed(1)}pp`}</td>
                  <td className="py-2 pr-2">{item.persistent ? item.gainingSide : "Unconfirmed"}</td>
                  <td className="py-2 tabular-nums">{item.longestEvenRun}/{item.longestOddRun}</td>
                </tr>)}</tbody>
              </table>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <p className="text-[11px] text-[var(--muted)]">Noise check: {slidingWindowIntelligence.noiseWarning ? "short-window reading conflicts with broad direction; not allowed to change direction" : "no current micro-window conflict detected"}.</p>
              <p className="text-[11px] text-[var(--muted)]">Patterns: 50-tick alternation {((slidingWindowIntelligence.windows.find((item) => item.size === 50)?.alternationRate ?? 0) * 100).toFixed(0)}% · 2/3/4/5+ runs are counted.</p>
            </div>
            <p className="mt-2 text-[11px] text-[var(--muted)]">Live entries can use 2/3/4 opposite ticks according to evidence strength. Five or more are rejected. Short windows grade timing; they do not independently change the locked direction. Sliding windows overlap and are not independent confirmations.</p>
            {balancedTwoTickCandidate && <p className="mt-2 rounded-md bg-amber-50 p-2 text-[11px] font-semibold text-amber-900">Balanced 2-tick candidate detected · eligible when the active evidence grade supports it.</p>}
          </div>
          <p className="mt-4 text-xs text-[var(--muted)]">Strong digit threshold: 10% of the current observation window.</p>
        </section>
      </div>
      <section className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
        <div className="flex items-center justify-between"><h3 className="font-semibold">Recent E/O history</h3><span className="text-xs text-[var(--muted)]">Latest 10 outcomes</span></div>
        <div className="mt-4 flex flex-wrap gap-2">{currentMarketTicks.slice(-10).map((tick, index) => {
          const isEven = tick.digit % 2 === 0;
          return <span key={`${tick.epoch}-${index}`} title={`Digit ${tick.digit} · ${isEven ? "Even" : "Odd"}`} className={`grid size-8 place-items-center rounded-full text-xs font-bold shadow-sm ${isEven ? "bg-emerald-500 text-white" : "bg-rose-500 text-white"}`}>{isEven ? "E" : "O"}</span>;
        })}</div>
      </section>
    </div>
    <div hidden={activeTab !== "bot-builder"}>
      <div className="bot-builder-layout">
        <div className="bot-builder-main">
        <div className="bot-builder-canvas">
        <BotBuilderWorkspace>
        <BotWidget id="volatility-market-scanner" title="Volatility market scanner">
          <div className="bot-block-body">
            <div className="bot-row">
              <span>Automatic market selection:</span>
              <button type="button" role="switch" aria-checked={backgroundMarketMonitorEnabled} disabled={contractFamily === "even_odd" && mode === "strategy"}
                onClick={() => setAutoVolatilityScanEnabled((value) => !value)}
                className={`rounded-full px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed ${backgroundMarketMonitorEnabled ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-700"}`}>
                {contractFamily === "even_odd" && mode === "strategy" ? "ON · strategy scan" : autoVolatilityScanEnabled ? "ON · scanning" : "OFF"}
              </button>
            </div>
            <p className="bot-note">Continuously scans all Volatility markets returned by Deriv, including standard and 1-second variants. In Even/Odd Strategy mode it also grades each market independently using its 1,000-tick history, parity momentum and 3/4-tick entry-pattern history. It can hand off to a better eligible market between purchases while the bot is running; an open or pending contract is never moved.</p>
            {contractFamily === "even_odd" && recoveryEnabled && recoveryMarketLock.status === "pending" && recoveryMarketLock.symbol && <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">Recovery debt originated on: {recoveryMarketLock.symbol}. Outstanding recovery debt: {recoveryMarketLock.outstandingLoss.toFixed(2)} {accountBalance?.currency ?? ""}. The debt remains account-wide; automatic scanning may select another eligible market before the next run.</p>}
            <div className="bot-row"><span>Scanner connection:</span><strong>{backgroundMarketMonitorEnabled ? volatilityScanner.connection : "OFF"}</strong></div>
            <div className="bot-row"><span>Pending run purchase limit:</span><strong>{adaptiveRunBuyLimit} / 10 buys</strong></div>
            <p className="bot-note">Market-quality ranking is separate from execution sizing. The pending Every Tick run allowance is calculated by the selected-market Even/Odd strategy assessor using its existing short-term balance, momentum and entry-pattern assessment; a general market-quality score cannot increase trade size.</p>
            {volatilityScanner.error && <p role="status" className="text-xs text-rose-700">{volatilityScanner.error}</p>}
            {contractFamily === "even_odd" && mode === "strategy" && volatilityScanner.bestStrategyMarket && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Best Even/Odd strategy market</p><p className="mt-1 font-semibold text-emerald-950">{volatilityScanner.bestStrategyMarket.market.name}</p><p className="mt-1 text-xs text-emerald-800">General quality {volatilityScanner.bestStrategyMarket.score}/100 · Strategy assessment {volatilityScanner.bestStrategyMarket.strategyScore}/100 · Historical 3/4 patterns {volatilityScanner.bestStrategyMarket.strategyEntryPatterns} · 50-tick momentum {volatilityScanner.bestStrategyMarket.strategyMomentum50}</p></div>}
            {volatilityScanner.bestMarket && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Highest-quality market</p>
              <p className="mt-1 font-semibold text-emerald-950">{volatilityScanner.bestMarket.market.name}</p>
              <p className="mt-1 text-xs text-emerald-800">General market quality {volatilityScanner.bestMarket.score}/100 · Green {volatilityScanner.bestMarket.greenDigit ?? "—"} ({volatilityScanner.bestMarket.greenSide ?? "—"}) · Blue {volatilityScanner.bestMarket.blueDigit ?? "—"} ({volatilityScanner.bestMarket.blueSide ?? "—"})</p>
              <p className="mt-1 text-xs text-emerald-800">Strong EVEN: {volatilityScanner.bestMarket.strongEvenDigits.join(", ") || "none"} · Strong ODD: {volatilityScanner.bestMarket.strongOddDigits.join(", ") || "none"}</p>
            </div>}
            <div className="space-y-2">
              {volatilityScanner.results.map((item) => <div key={item.market.symbol} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] p-2 text-xs">
                <div className="min-w-0 flex-1"><p className="truncate font-semibold">{item.market.name}</p><p className="text-[var(--muted)]">{item.observedTicks}/1,000 ticks · {item.status} · E {item.evenPercent?.toFixed(1) ?? "—"}% / O {item.oddPercent?.toFixed(1) ?? "—"}%</p><p className="text-[var(--muted)]">Strong E [{item.strongEvenDigits.join(",") || "—"}] · O [{item.strongOddDigits.join(",") || "—"}] · Green {item.greenDigit ?? "—"} {item.greenSide ?? ""} · Blue {item.blueDigit ?? "—"} {item.blueSide ?? ""}</p><p className="text-[var(--muted)]">3/4 history {item.strategyEligible ? "PRESENT" : "NONE"} · strategy {item.strategyScore}/100 · {item.strategyEntryPatterns} patterns · Speed {item.tickSpeedScore?.toFixed(1) ?? "—"}/15 · Digit stability {item.distributionStabilityScore?.toFixed(1) ?? "—"}/15 · Dominance {item.dominanceConsistencyScore?.toFixed(1) ?? "—"}/10</p><p className="text-[var(--muted)]">Concentration {item.concentrationScore?.toFixed(1) ?? "—"}/10 · Parity stability {item.parityStabilityScore?.toFixed(1) ?? "—"}/10 · Turnover {item.digitTurnoverScore?.toFixed(1) ?? "—"}/10 · Runs {item.runBehaviourScore?.toFixed(1) ?? "—"}/5 · Data {item.dataQualityScore?.toFixed(1) ?? "—"}/5</p></div>
                <div className="shrink-0 text-right"><strong className="tabular-nums">{item.status === "READY" ? item.score : "—"}</strong><p className="text-[10px] text-[var(--muted)]">{item.eligible ? "QUALITY PASS" : item.status === "READY" ? "DATA CHECK" : "COLLECTING"}</p></div>
              </div>)}
              {!volatilityScanner.results.length && <p className="text-xs text-[var(--muted)]">{backgroundMarketMonitorEnabled ? "Discovering Volatility markets…" : "Enable scanning to compare markets."}</p>}
            </div>
            <p className="bot-note">The 100-point score ranks general market characteristics, not expected profit or win probability. Strong-digit/Green-Blue alignment (20), tick-speed consistency (15), digit-distribution stability (15), 200/100/50 dominance consistency (10), digit concentration (10), parity-percentage stability (10), Green/Blue turnover (10), natural parity-run behaviour (5), and tick-data quality (5). A separate Even/Odd strategy evaluation must validate actual results before trading.</p>
          </div>
        </BotWidget>

        <BotWidget id="trade-parameters" title="Trade parameter">
          <div className="bot-block-body">
            <div className="bot-row"><span>Provider / Source:</span><strong>Deriv</strong></div>
            <div className="bot-row"><span>Market category:</span><strong>Continuous Indices</strong></div>
            <div className="bot-row">
              <label htmlFor="active-market">Volatility market:</label>
              <select id="active-market" aria-label="Volatility market" value={market.selectedSymbol} onChange={(event) => market.setSelectedSymbol(event.target.value)} disabled={!market.markets.length || botRunning} className="bot-select bot-select-wide">
                {market.markets.length ? market.markets.map((item) => <option key={item.symbol} value={item.symbol}>{item.name}</option>) : <option value="">Loading markets…</option>}
              </select>
            </div>
            <div className="bot-row"><span>Trade type:</span><strong>{contractFamily === "rise_fall" ? "Price" : "Digit"}</strong></div>
            <div className="bot-row">
              <label htmlFor="contract-family">Contract type:</label>
              <select id="contract-family" aria-label="Contract type" value={contractFamily} onChange={(event) => {
                const nextFamily = event.target.value as "even_odd" | "over_under" | "rise_fall";
                setRunCommand((current) => ({ id: (current?.id ?? 0) + 1, action: "stop" }));
                setRiseFallRunCommand((current) => ({ id: (current?.id ?? 0) + 1, action: "stop" }));
                setContractFamily(nextFamily);
                setPredictionDigit("");
              }} disabled={botRunning} className="bot-select">
                <option value="even_odd">Even/Odd</option><option value="over_under">Over/Under</option><option value="rise_fall">Rise/Fall</option>
              </select>
            </div>
            {contractFamily === "even_odd" ? (
              <div className="bot-row">
                <label htmlFor="trade-side">Prediction:</label>
                <select id="trade-side" aria-label="Even or Odd prediction" value={tradeSide} onChange={(event) => setTradeSide(event.target.value as "DIGITEVEN" | "DIGITODD")} disabled={botRunning} className="bot-select">
                  <option value="DIGITEVEN">Even</option><option value="DIGITODD">Odd</option>
                </select>
              </div>
            ) : contractFamily === "over_under" ? (
              <div className="bot-row">
                <label htmlFor="prediction-digit">Prediction digit:</label>
                <select id="prediction-digit" aria-label="Prediction digit threshold" value={predictionDigit} onChange={(event) => setPredictionDigit(event.target.value)} disabled={botRunning} className="bot-select">
                  <option value="">Select threshold…</option>
                  {Array.from({ length: 10 }, (_, digit) => <option key={digit} value={String(digit)}>{digit}</option>)}
                </select>
              </div>
            ) : <div className="bot-row"><span>Strategy:</span><strong>RSI 14 + Bollinger Bands 20, 2σ</strong></div>}
            {contractFamily === "rise_fall" ? <>
              <div className="bot-row">
                <label htmlFor="candle-interval">Signal candle interval:</label>
                <select id="candle-interval" value={candleInterval} onChange={(event) => setCandleInterval(event.target.value)} disabled={botRunning} className="bot-select">
                  {[1, 2, 3, 5, 10, 15, 30, 60].map((minutes) => <option key={minutes} value={String(minutes)}>{minutes} minute{minutes === 1 ? "" : "s"}</option>)}
                </select>
              </div>
              <div className="bot-row"><span>Signal strategy:</span><strong>Live RSI 14 + Bollinger 20, 2σ</strong></div>
              <p className="bot-note">Default: 1-minute bot signals. The chart has its own interval selector and opens at 2 minutes.</p>
            </> : <>
              <div className="bot-row">
                <label htmlFor="candle-interval">Candle interval:</label>
                <select id="candle-interval" value={candleInterval} onChange={(event) => setCandleInterval(event.target.value)} disabled={botRunning} className="bot-select">
                  <option value="1">1</option><option value="5">5</option><option value="15">15</option><option value="30">30</option><option value="60">60</option>
                </select>
              </div>
              <p className="bot-note">The live analyzer currently evaluates tick data; this interval is saved as a bot setting and does not convert the analyzer to candle data.</p>
            </>}
          </div>
        </BotWidget>

        <BotWidget id="entry-intelligence" title="Smart entry intelligence">
          <div className="bot-block-body">
            <div className="bot-row"><span>Locked direction source:</span><strong>Initial 1,000-tick analysis</strong></div>
            <div className="bot-row"><span>Entry trigger:</span><strong>3 or 4 opposite bits; 2 only when all dominance gates agree</strong></div>
            <div className="bot-row"><span>Rejected sequence:</span><strong>5 or more opposite bits</strong></div>
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-[var(--border)] p-3">
              <div><p className="text-xs text-[var(--muted)]">Last 50 ticks</p><p className="mt-1 text-sm font-semibold tabular-nums">{recent50.sampleSize ? `E ${recent50.evenPercent?.toFixed(1)}% · O ${recent50.oddPercent?.toFixed(1)}%` : "Collecting…"}</p><p className="mt-1 text-xs text-[var(--muted)]">{recent50.momentum === "NEUTRAL" ? "Momentum neutral" : `${recent50.momentum} gaining`}</p></div>
              <div><p className="text-xs text-[var(--muted)]">Last 10 ticks</p><p className="mt-1 text-sm font-semibold tabular-nums">{recent10.sampleSize ? `E ${recent10.evenPercent?.toFixed(1)}% · O ${recent10.oddPercent?.toFixed(1)}%` : "Collecting…"}</p><p className="mt-1 text-xs text-[var(--muted)]">{recent10.momentum === "NEUTRAL" ? "Momentum neutral" : `${recent10.momentum} gaining`}</p></div>
            </div>
            <p className="bot-note">Normal 3/4 entries remain immediate. The optional 2-digit entry requires 10/50-tick momentum agreement, matching parity trend, and a 50-tick percentage lead. Historical win-rate and expected-value gating remain disabled until enough labelled trade outcomes are collected and validated.</p>
          </div>
        </BotWidget>

        <BotWidget id="historical-performance" title="Historical entry performance">
          <EvenOddHistoricalPerformance />
        </BotWidget>

        <BotWidget id="run-once" title="Run once at start">
          <div className="bot-block-body">
            <label className="bot-row"><span>Target profit</span>
              <input aria-label="Target profit" type="number" min="0.01" step="0.01" value={targetProfit} onChange={(event) => setTargetProfit(event.target.value)} placeholder="Not set" disabled={botRunning} className="bot-number" />
            </label>
            <label className="bot-row"><span>Stop loss</span>
              <input aria-label="Stop loss" type="number" min="0.01" step="0.01" value={stopLoss} onChange={(event) => setStopLoss(event.target.value)} placeholder="Not set" disabled={botRunning} className="bot-number" />
            </label>
            <label className="bot-row"><span>Stake 1</span>
              <input aria-label="Stake 1" type="number" min="0.35" step="0.01" value={stake} onChange={(event) => setStake(event.target.value)} disabled={botRunning} className="bot-number" />
              <span className="bot-note">Minimum 0.35</span>
            </label>
            <label className="bot-row"><span>Stake 2</span>
              <input aria-label="Stake 2" type="number" min="0.35" step="0.01" value={stake2} onChange={(event) => setStake2(event.target.value)} disabled={botRunning} className="bot-number" />
              <span className="bot-note">Used after one loss</span>
            </label>
            <div className="bot-row">
              <label htmlFor="max-consecutive-losses">Stop after consecutive losses:</label>
              <select id="max-consecutive-losses" aria-label="Stop after consecutive losses" value={maxConsecutiveLosses} onChange={(event) => setMaxConsecutiveLosses(event.target.value)} disabled={botRunning} className="bot-select">
                <option value="1">1 loss</option><option value="2">2 losses</option><option value="3">3 losses</option><option value="4">4 losses</option><option value="5">5 losses</option><option value="10">10 losses</option><option value="15">15 losses</option><option value="20">20 losses</option>
              </select>
            </div>
            {contractFamily !== "rise_fall" && <div className="bot-row">
              <label htmlFor="execution-mode">Mode:</label>
              <select id="execution-mode" value={mode} onChange={(event) => { const nextMode = event.target.value as Mode; setMode(nextMode); if (nextMode !== "strategy") setEvenOddEveryTickEnabled(false); }} disabled={botRunning} className="bot-select">
                <option value="run">RUN</option><option value="strategy">Strategy</option>
              </select>
            </div>}
            <p className="bot-note">Stake 1 is used first; Stake 2 follows a loss; a win resets to Stake 1. Automation stops at your selected consecutive-loss limit.</p>
          </div>
        </BotWidget>

        <BotWidget id="trade-options" title="Trade options">
          <div className="bot-block-body">
            <div className="bot-row">
              <label htmlFor="duration-ticks">Duration:</label><span>Ticks</span>
              <select id="duration-ticks" value={durationTicks} onChange={(event) => setDurationTicks(event.target.value)} disabled={botRunning} className="bot-select">
                {(contractFamily === "rise_fall" ? [1, 5, 10] : [1, 2, 3, 5, 10, 15, 20, 30, 50, 100]).map((ticks) => <option key={ticks} value={String(ticks)}>{ticks}</option>)}
              </select>
            </div>
            {contractFamily === "even_odd" && <section className="rounded-lg border border-[var(--border)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h4 className="text-sm font-semibold">Recovery Strategy</h4><p className="mt-1 text-xs text-[var(--muted)]">Carry realised losses across markets using the connected account’s persistent recovery ledger.</p></div>
                <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" role="switch" checked={recoveryEnabled} disabled={botRunning} onChange={(event) => setRecoveryEnabled(event.target.checked)} /> Enable recovery</label>
              </div>
              {recoveryEnabled && <div className="mt-3 space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">Account loss safety limit (%)
                    <input type="number" min="1" max="50" step="1" value={recoveryLossLimitPercent} disabled={botRunning} onChange={(event) => setRecoveryLossLimitPercent(event.target.value)} className="bot-number" />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">Recovery profit target (0 = recover loss only)
                    <input type="number" min="0" step="0.01" value={recoveryTarget} disabled={botRunning} onChange={(event) => setRecoveryTarget(event.target.value)} className="bot-number" />
                  </label>
                </div>
                <p className="text-xs text-[var(--muted)]">The default safety limit is 10% of the balance when the first recovery loss occurs. Reaching it pauses new automated purchases; it does not erase debt.</p>
              </div>}
              <div className="mt-3 grid gap-2 rounded-lg bg-[var(--panel-soft)] p-3 sm:grid-cols-3">
                <div><p className="text-xs text-[var(--muted)]">Outstanding debt</p><p className="mt-1 text-base font-semibold tabular-nums">{recoveryMarketLock.outstandingLoss.toFixed(2)} {accountBalance?.currency ?? ""}</p></div>
                <div><p className="text-xs text-[var(--muted)]">Recovery status</p><p className="mt-1 text-sm font-semibold">{recoveryMarketLock.status === "paused" ? "Safety paused" : recoveryMarketLock.status === "pending" ? "Recovery pending" : "No outstanding debt"}</p></div>
                <div><p className="text-xs text-[var(--muted)]">Debt originated on</p><p className="mt-1 truncate text-sm font-semibold">{recoveryMarketLock.symbol ?? "—"}</p></div>
              </div>
              <p className="mt-2 text-xs text-[var(--muted)]">{accountBalance?.accountId ? `Ledger is account-wide for ${accountBalance.accountId} (${accountBalance.currency ?? "account currency"}). Market changes and saved-bot changes do not reset recovery debt.` : "Connect a Deriv account to view its recovery ledger."} Sequential recovery uses the actual quoted net payout rate and caps recovery stakes at 2× the configured base stake; Every Tick retains its configured per-tick stake.</p>
            </section>}
            <div className="rounded-lg border border-[var(--border)] p-3">
              <div className="flex items-center justify-between gap-3"><label htmlFor="sound-notifications" className="text-sm font-semibold">Sound notifications</label><input id="sound-notifications" type="checkbox" role="switch" checked={soundEnabled} onChange={(event) => { prepareSound(); setSoundEnabled(event.target.checked); }} disabled={botRunning} aria-label="Enable sound notifications" /></div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={profitSoundEnabled} onChange={(event) => setProfitSoundEnabled(event.target.checked)} disabled={!soundEnabled || botRunning} /> Profit sound</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={lossSoundEnabled} onChange={(event) => setLossSoundEnabled(event.target.checked)} disabled={!soundEnabled || botRunning} /> Loss sound</label>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => { prepareSound(); void handleSettlementSound(`test-profit-${Date.now()}`, 1); }} disabled={!soundEnabled || !profitSoundEnabled || botRunning} className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium disabled:opacity-50">Test profit sound</button>
                <button type="button" onClick={() => { prepareSound(); void handleSettlementSound(`test-loss-${Date.now()}`, -1); }} disabled={!soundEnabled || !lossSoundEnabled || botRunning} className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium disabled:opacity-50">Test loss sound</button>
              </div>
              <p className="mt-2 text-xs text-[var(--muted)]">Plays once after a confirmed settlement. Use the test buttons to check browser audio. Sound settings are saved with the bot configuration and never affect trading.</p>
            </div>
            {contractFamily === "even_odd" && <section className="rounded-lg border border-sky-400/30 bg-sky-50/40 p-3">
              <div className="bot-row">
                <label htmlFor="dynamic-even-odd-momentum">Dynamic EVEN/ODD momentum:</label>
                <div className="flex items-center gap-3">
                  <button id="dynamic-even-odd-momentum" type="button" role="switch" aria-checked={dynamicEvenOddMomentumEnabled}
                    onClick={() => { setDynamicEvenOddMomentumEnabled((enabled) => !enabled); if (!dynamicEvenOddMomentumEnabled) { setEvenOddEveryTickEnabled(false); setEvenOddBurstEnabled(false); } }}
                    disabled={botRunning}
                    className={`rounded-full px-3 py-2 text-xs font-semibold ${dynamicEvenOddMomentumEnabled ? "bg-sky-600 text-white" : "bg-slate-200 text-slate-700"} disabled:opacity-50`}>
                    {dynamicEvenOddMomentumEnabled ? "ON · momentum selected" : "OFF"}
                  </button>
                  <span className="bot-note">Separate strategy selection. Uses the 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 150 and 200 tick windows to assess EVEN/ODD momentum and digit patterns.</span>
                </div>
              </div>
              {dynamicEvenOddMomentumEnabled && <p className="mt-2 text-xs text-sky-800">Experimental selection only: live purchases remain disabled until the independent momentum signal is implemented and validated against historical outcomes. The existing locked-direction strategy is not substituted.</p>}
            </section>}
            {contractFamily === "even_odd" && <div className="bot-row">
              <label htmlFor="even-odd-every-tick">EVERY TICK:</label>
              <div className="flex items-center gap-3">
                <button id="even-odd-every-tick" type="button" role="switch" aria-checked={evenOddEveryTickEnabled}
                  onClick={() => { const next = !evenOddEveryTickEnabled; setEvenOddEveryTickEnabled(next); if (next) setEvenOddBurstEnabled(false); }} disabled={botRunning || mode !== "strategy"}
                  className={`rounded-full px-3 py-2 text-xs font-semibold ${evenOddEveryTickEnabled ? "bg-sky-600 text-white" : "bg-slate-200 text-slate-700"} disabled:opacity-50`}>
                  {evenOddEveryTickEnabled ? "ON · adaptive buys" : "OFF"}
                </button>
                <span className="bot-note">Strategy mode only. After a valid entry, SEMA buys on consecutive ticks up to the selected 1–10 purchase limit. While waiting for entry, the background monitor can update that limit. Once a run starts, its limit stays fixed until all contracts settle. Missed ticks are not queued.</span>
              </div>
            </div>}
            {contractFamily === "even_odd" && <div className="bot-row">
              <label htmlFor="even-odd-burst">Burst buying:</label>
              <div className="flex items-center gap-3">
                <button id="even-odd-burst" type="button" role="switch" aria-checked={evenOddBurstEnabled}
                  onClick={() => { const next = !evenOddBurstEnabled; setEvenOddBurstEnabled(next); if (next) setEvenOddEveryTickEnabled(false); }} disabled={botRunning}
                  className={`rounded-full px-3 py-2 text-xs font-semibold ${evenOddBurstEnabled ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-700"} disabled:opacity-50`}>
                  {evenOddBurstEnabled ? "ON · 3 trades" : "OFF · 1 trade"}
                </button>
                <span className="bot-note">ON sends 3 contracts per signal; OFF waits for each settlement.</span>
              </div>
            </div>}
          </div>
        </BotWidget>
        </BotBuilderWorkspace>
        </div>

        <div className="space-y-4">
        <div className="grid gap-4 xl:grid-cols-2">
          <section className="bot-support-panel">
            <h3 className="font-semibold text-slate-900">Trading account</h3>
            <div hidden={contractFamily !== "rise_fall"}>
              <RiseFallExecutionPanel
                symbol={market.selectedSymbol}
                signal={riseFallAnalysis.signal ?? "WAIT"}
                signalEpoch={riseFallAnalysis.signalEpoch}
                signalVersion={riseFallAnalysis.signalVersion}
                candleRemainingSeconds={riseFallAnalysis.candleRemainingSeconds}
                signalIntervalMinutes={Number(candleInterval) || 2}
                enabled={contractFamily === "rise_fall"}
                stake={stake}
                stake2={stake2}
                durationTicks={durationTicks}
                targetProfit={targetProfit}
                stopLoss={stopLoss}
                maxConsecutiveLosses={maxConsecutiveLosses}
                runCommand={riseFallRunCommand}
                onExecutionUiStateChange={updateRiseFallExecutionUi}
                onRunStateChange={setBotRunning}
                onConnectionStatusChange={setDerivConnectionStatus}
                onLoginStateChange={setIsLoggedIn}
                onBalanceChange={(accountId, balance, currency, accountType) => setAccountBalance(
                  accountId && accountType ? { accountId, balance, currency, accountType } : null,
                )}
              />
            </div>
            {contractFamily !== "rise_fall" && <DerivAccountPanel
              symbol={market.selectedSymbol}
              stake={stake}
              stake2={stake2}
              maxConsecutiveLosses={maxConsecutiveLosses}
              targetProfit={targetProfit}
              stopLoss={stopLoss}
              durationTicks={durationTicks}
              mode={mode}
              burstEnabled={contractFamily === "even_odd" && evenOddBurstEnabled}
              everyTickEnabled={contractFamily === "even_odd" && evenOddEveryTickEnabled}
              adaptiveRunBuyLimit={adaptiveRunBuyLimit}
              recoveryEnabled={recoveryEnabled}
              recoveryLossLimitPercent={Number.isFinite(Number(recoveryLossLimitPercent)) ? Number(recoveryLossLimitPercent) : 10}
              recoveryTarget={Number.isFinite(Number(recoveryTarget)) ? Number(recoveryTarget) : 0.05}
              tradeSide={tradeSide}
              strategyDirection={strategyDirection}
              onStrategyDirectionChange={setStrategyLockedDirection}
              strategyEntrySignal={strategyEntrySignal}
              liveMarketEntryCandidates={volatilityScanner.liveEntryCandidates}
              strategyTickEpoch={strategyTickEpoch}
              strategyTickSequence={strategyTickSequence}
              strategyLatestDigit={currentLatestTick?.digit ?? null}
              strategyEntryContext={strategyEntryContext}
              strategyTickSnapshotRef={market.tickSnapshotRef}
              strategyMarketContextRef={strategyMarketContextRef}
              runCommand={runCommand}
              onRunStateChange={setBotRunning}
              onRecoveryStateChange={setRecoveryMarketLock}
              onSettlement={handleSettlementSound}
              onExecutionUiStateChange={updateExecutionUi}
              onConnectionStatusChange={setDerivConnectionStatus}
              onLoginStateChange={setIsLoggedIn}
              onChooseAccountRequired={showAccountPicker}
              onLoginError={showLoginError}
              onBalanceChange={(accountId, balance, currency, accountType) => setAccountBalance(
                accountId && accountType ? { accountId, balance, currency, accountType } : null,
              )}
            />}
          </section>
          <section className="bot-support-panel">
            <h3 className="font-semibold text-slate-900">Before you run the bot</h3>
            <p className="mt-1 text-xs text-slate-600">{contractFamily === "rise_fall" ? "RSI 14 + Bollinger 20, 2σ evaluate live " + candleInterval + "-minute forming candles. The chart opens at 2 minutes and can be changed independently." : "Strategy watches the last 1,000 ticks and waits for a signal."}</p>
            <p className="mt-3 rounded bg-amber-50 p-2 text-xs text-amber-900">Check your stake and limits before starting. The bot stops at your selected consecutive-loss limit or if your balance is too low. You’ll confirm before any real-money run.</p>
            <p className="mt-3 text-xs text-slate-600">The bot stops if you disconnect or reload the page.</p>
          </section>
        </div>
        {contractFamily !== "rise_fall" && <section className="bot-support-panel">
          <BotPersistencePanel derivAccountId={accountBalance?.accountId ?? null} currency={accountBalance?.currency ?? null} onRecoveryStateChange={setRecoveryMarketLock} onRecoverySummaryChange={setRecoveryTargetRemaining} soundEnabled={soundEnabled} setSoundEnabled={setSoundEnabled} profitSoundEnabled={profitSoundEnabled} setProfitSoundEnabled={setProfitSoundEnabled} lossSoundEnabled={lossSoundEnabled} setLossSoundEnabled={setLossSoundEnabled} disabled={botRunning} stake={stake} setStake={setStake} stake2={stake2} setStake2={setStake2} maxConsecutiveLosses={maxConsecutiveLosses} setMaxConsecutiveLosses={setMaxConsecutiveLosses} candleInterval={candleInterval} setCandleInterval={setCandleInterval} targetProfit={targetProfit} setTargetProfit={setTargetProfit} stopLoss={stopLoss} setStopLoss={setStopLoss} durationTicks={durationTicks} setDurationTicks={setDurationTicks} contractType={tradeSide} setContractType={setTradeSide} symbol={market.selectedSymbol} setSymbol={market.setSelectedSymbol} mode={mode} setMode={setMode} recoveryEnabled={recoveryEnabled} setRecoveryEnabled={setRecoveryEnabled} recoveryLossLimitPercent={recoveryLossLimitPercent} setRecoveryLossLimitPercent={setRecoveryLossLimitPercent} recoveryTarget={recoveryTarget} setRecoveryTarget={setRecoveryTarget} />
        </section>}
        </div>
        </div>
      </div>
    </div>

    <div hidden={!(activeTab === "rise-fall" || (activeTab === "bot-builder" && contractFamily === "rise_fall"))} className="mt-7">
      <RiseFallWorkspace
        symbol={market.selectedSymbol}
        markets={market.markets}
        onMarketChange={market.setSelectedSymbol}
        marketChangeDisabled={botRunning || riseFallExecutionUi.contractOpen || (contractFamily === "even_odd" && recoveryEnabled && recoveryMarketLock.status === "pending")}
        connection={market.connection}
        enabled={contractFamily === "rise_fall"}
        signalIntervalMinutes={Number(candleInterval) || 2}
        onAnalysisUpdate={updateRiseFallAnalysis}
      />
    </div>

    <BotPerformanceSidebar
      running={activeExecutionUi.running}
      paused={activeExecutionUi.paused}
      started={activeExecutionUi.started}
      contractOpen={activeExecutionUi.contractOpen}
      ticks={activeExecutionUi.ticks}
      duration={activeExecutionUi.duration}
      result={activeExecutionUi.result}
      marketSignal={activeMarketSignal}
      observedTicks={activeObservedCount}
      observedTarget={activeObservedTarget}
      observedUnit={activeObservedUnit}
      accountBalance={accountBalance?.balance ?? null}
      accountCurrency={accountBalance?.currency ?? null}
      recoveryDebt={recoveryMarketLock.outstandingLoss}
      recoveryStatus={recoveryMarketLock.status}
      recoveryTargetRemaining={recoveryTargetRemaining}
      recoveryEnabled={recoveryEnabled}
      onStartRun={() => riseFallSelected ? issueRiseFallRunAction("start") : issueRunAction("start")}
      onStopRun={() => riseFallSelected ? issueRiseFallRunAction("stop") : issueRunAction("stop")}
      onTogglePause={() => riseFallSelected
        ? issueRiseFallRunAction(activeExecutionUi.paused ? "resume" : "pause")
        : issueRunAction(activeExecutionUi.paused ? "resume" : "pause")}
    />

    <footer className="mt-10 border-t border-[var(--border)] py-5 text-xs text-[var(--muted)]">SEMA · Volatility markets</footer>
  </main>;
}
