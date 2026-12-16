import {
  analyzeSlidingWindowIntelligence,
  classifyShortTermDominance,
  detectExactParityEntry,
  isSlidingWindowDirectionEligible,
  isSlidingWindowReversalConfirmed,
  isSlidingWindowRecoveryConfirmed,
  summarizeParityWindow,
  type SlidingWindowIntelligence,
  type SlidingWindowHistorySnapshot,
} from "./even-odd-intelligence.ts";
import type { TickPoint } from "./deriv.ts";

export type MarketStrategySide = "EVEN" | "ODD";
export type LiveMarketEntryCandidate = {
  symbol: string;
  side: "DIGITEVEN" | "DIGITODD";
  lockedSide: MarketStrategySide;
  oppositeRunLength: 2 | 3 | 4;
  strength: "very_strong" | "strong" | "moderate";
  tickEpoch: number;
  latestDigit: number;
  tickSequence: number;
  intelligence: SlidingWindowIntelligence;
};
export type MarketStrategySnapshot = {
  symbol: string;
  lockedSide: MarketStrategySide | null;
  phase: SlidingWindowIntelligence["phase"];
  broadSide: SlidingWindowIntelligence["broadSide"];
  momentumSide: SlidingWindowIntelligence["momentumSide"];
  trendAlignment: SlidingWindowIntelligence["trendAlignment"];
  oppositeRunLength: number;
  candidate: LiveMarketEntryCandidate | null;
  intelligence: SlidingWindowIntelligence;
};

/**
 * Keeps strategy state isolated per Deriv symbol. Call update once for each
 * newly received tick; the engine never shares direction, run counts, or
 * rolling-history snapshots between markets.
 */
export class PerMarketEvenOddEngine {
  private readonly histories = new Map<string, SlidingWindowHistorySnapshot[]>();
  private readonly locks = new Map<string, MarketStrategySide>();
  private readonly oppositeRuns = new Map<string, number>();
  private readonly lastSequences = new Map<string, number>();

  reset(symbol?: string) {
    if (symbol) {
      this.histories.delete(symbol);
      this.locks.delete(symbol);
      this.oppositeRuns.delete(symbol);
      this.lastSequences.delete(symbol);
      return;
    }
    this.histories.clear();
    this.locks.clear();
    this.oppositeRuns.clear();
    this.lastSequences.clear();
  }

  update(symbol: string, ticks: ReadonlyArray<TickPoint>, sequence: number): MarketStrategySnapshot | null {
    if (!symbol || !Number.isSafeInteger(sequence) || sequence < 0 || !ticks.length) return null;
    const latest = ticks[ticks.length - 1];
    const lastSequence = this.lastSequences.get(symbol);
    if (lastSequence === sequence) return this.evaluate(symbol, ticks, sequence);
    this.lastSequences.set(symbol, sequence);

    const history = this.histories.get(symbol) ?? [];
    const intelligence = analyzeSlidingWindowIntelligence(ticks, history, sequence);
    this.histories.set(symbol, [...history, intelligence.snapshot].slice(-8));

    let lockedSide = this.locks.get(symbol) ?? null;
    if (!lockedSide && ticks.length >= 1000) {
      const sample = ticks.slice(-1000);
      const counts = Array.from({ length: 10 }, (_, digit) => sample.filter((tick) => tick.digit === digit).length);
      const ranked = counts.map((count, digit) => ({ digit, count })).sort((a, b) => b.count - a.count || a.digit - b.digit);
      const green = ranked[0];
      const evenStrong = counts.filter((count, digit) => digit % 2 === 0 && count >= 100).length;
      const oddStrong = counts.filter((count, digit) => digit % 2 === 1 && count >= 100).length;
      const greenSide: MarketStrategySide = green.digit % 2 === 0 ? "EVEN" : "ODD";
      const parityShare = sample.filter((tick) => tick.digit % 2 === 0).length / sample.length;
      const parityGaining = intelligence.longTermTrendSide === greenSide ||
        (intelligence.longTermTrendSide === "NEUTRAL" && intelligence.broadSide === greenSide);
      const greenTiedAcrossSides = ranked.filter((item) => item.count === green.count)
        .some((item) => item.digit % 2 !== green.digit % 2);
      const strongSide = greenSide === "EVEN" ? evenStrong : oddStrong;
      const strongOther = greenSide === "EVEN" ? oddStrong : evenStrong;
      const greenHasThreshold = green.count >= 100;
      const broadDirectionEligible = isSlidingWindowDirectionEligible(intelligence, greenSide);
      if (greenHasThreshold && !greenTiedAcrossSides &&
          strongSide > strongOther && parityGaining && broadDirectionEligible &&
          (greenSide === "EVEN" ? parityShare > 0.5 : parityShare < 0.5)) {
        lockedSide = greenSide;
        this.locks.set(symbol, lockedSide);
      }
    }

    if (lockedSide) {
      const opposite = lockedSide === "EVEN" ? "ODD" : "EVEN";
      let run = 0;
      for (let index = ticks.length - 1; index >= 0; index -= 1) {
        const parity = ticks[index].digit % 2 === 0 ? "EVEN" : "ODD";
        if (parity !== opposite) break;
        run += 1;
      }
      this.oppositeRuns.set(symbol, run);
      if (run >= 7 && isSlidingWindowReversalConfirmed(intelligence, lockedSide)) {
        lockedSide = opposite;
        this.locks.set(symbol, opposite);
        this.oppositeRuns.set(symbol, 0);
      } else if (run === 0 && isSlidingWindowRecoveryConfirmed(intelligence, lockedSide)) {
        this.oppositeRuns.set(symbol, 0);
      }
    }
    return this.evaluate(symbol, ticks, sequence);
  }

  private evaluate(symbol: string, ticks: ReadonlyArray<TickPoint>, sequence: number): MarketStrategySnapshot | null {
    const history = this.histories.get(symbol) ?? [];
    const intelligence = analyzeSlidingWindowIntelligence(ticks, history.slice(0, -1), sequence);
    const lockedSide = this.locks.get(symbol) ?? null;
    const latestParity = ticks[ticks.length - 1].digit % 2 === 0 ? "EVEN" : "ODD";
    let oppositeRunLength = 0;
    if (lockedSide && latestParity === lockedSide) {
      const opposite = lockedSide === "EVEN" ? "ODD" : "EVEN";
      for (let index = ticks.length - 2; index >= 0; index -= 1) {
        const parity = ticks[index].digit % 2 === 0 ? "EVEN" : "ODD";
        if (parity !== opposite) break;
        oppositeRunLength += 1;
      }
    } else {
      oppositeRunLength = this.oppositeRuns.get(symbol) ?? 0;
    }
    let candidate: LiveMarketEntryCandidate | null = null;
    if (lockedSide && latestParity === lockedSide && ticks.length >= 200 && oppositeRunLength >= 2 && oppositeRunLength <= 4) {
      const recent200 = summarizeParityWindow(ticks, 200);
      const recent100 = summarizeParityWindow(ticks, 100);
      const recent50 = summarizeParityWindow(ticks, 50);
      const recent30 = summarizeParityWindow(ticks, 30);
      const recent60 = summarizeParityWindow(ticks, 60);
      const plan = classifyShortTermDominance(recent200, recent100, recent50, recent30, recent60, false, lockedSide);
      const entry = detectExactParityEntry(ticks, plan);
      if (entry && entry.side === (lockedSide === "EVEN" ? "DIGITEVEN" : "DIGITODD")) {
        candidate = {
          symbol, side: entry.side, lockedSide, oppositeRunLength: entry.oppositeRunLength,
          strength: plan?.strength ?? "moderate", tickEpoch: Number(ticks[ticks.length - 1]?.epoch ?? 0),
          latestDigit: ticks[ticks.length - 1].digit, tickSequence: sequence, intelligence,
        };
      }
    }
    return {
      symbol, lockedSide, phase: intelligence.phase, broadSide: intelligence.broadSide,
      momentumSide: intelligence.momentumSide, trendAlignment: intelligence.trendAlignment,
      oppositeRunLength, candidate, intelligence,
    };
  }
}
