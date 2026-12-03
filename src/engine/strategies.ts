import { atr, priorHigh, priorLow, rsi, sma } from "./indicators";

/** RSI level below which the dip rule calls a token oversold. */
export const DIP_OVERSOLD = 30;
import type { Bar, StrategyParams } from "./types";

/** Signals evaluated at each bar's close; the engine executes them at the next open. */
export interface Signals {
  enter: boolean[];
  exit: boolean[];
  stop: number[]; // initial stop if entering at this close
}

export function signals(bars: Bar[], p: StrategyParams): Signals {
  const a = atr(bars);
  const stop = bars.map((b, i) => b.c - p.atrStop * a[i]);
  if (p.id === "breakout") {
    const hi = priorHigh(bars, p.entry);
    const lo = priorLow(bars, p.exit);
    return {
      enter: bars.map((b, i) => b.c > hi[i]),
      exit: bars.map((b, i) => b.c < lo[i]),
      stop,
    };
  }
  if (p.id === "dip") {
    // Buy the dip: enter when RSI climbs back above the oversold line, exit on a close above the exit MA.
    const r = rsi(bars, p.entry);
    const ma = sma(bars, p.exit);
    return {
      enter: bars.map((_, i) => r[i - 1] < DIP_OVERSOLD && r[i] >= DIP_OVERSOLD),
      exit: bars.map((b, i) => b.c > ma[i]),
      stop,
    };
  }
  const fast = sma(bars, p.entry);
  const slow = sma(bars, p.exit);
  return {
    enter: bars.map((b, i) => fast[i] > slow[i] && b.c > fast[i] && !(fast[i - 1] > slow[i - 1])),
    exit: bars.map((_, i) => fast[i] < slow[i]),
    stop,
  };
}

export const STRATEGIES: Record<StrategyParams["id"], { name: string; entryLabel: string; exitLabel: string; pairLabel: string; defaults: StrategyParams }> = {
  breakout: {
    name: "Channel breakout",
    entryLabel: "Entry channel (days)",
    exitLabel: "Exit channel (days)",
    pairLabel: "entry / exit channel",
    defaults: { id: "breakout", entry: 20, exit: 10, atrStop: 2 },
  },
  trend: {
    name: "Moving-average trend",
    entryLabel: "Fast MA (days)",
    exitLabel: "Slow MA (days)",
    pairLabel: "fast / slow MA",
    defaults: { id: "trend", entry: 10, exit: 30, atrStop: 3 },
  },
  dip: {
    name: "Buy the dip (RSI)",
    entryLabel: "RSI period (days)",
    exitLabel: "Exit MA (days)",
    pairLabel: "RSI period / exit MA",
    defaults: { id: "dip", entry: 14, exit: 10, atrStop: 3 },
  },
};
