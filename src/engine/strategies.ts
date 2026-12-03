import { atr, priorHigh, priorLow, sma } from "./indicators";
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
  const fast = sma(bars, p.entry);
  const slow = sma(bars, p.exit);
  return {
    enter: bars.map((b, i) => fast[i] > slow[i] && b.c > fast[i] && !(fast[i - 1] > slow[i - 1])),
    exit: bars.map((_, i) => fast[i] < slow[i]),
    stop,
  };
}

export const STRATEGIES: Record<StrategyParams["id"], { name: string; entryLabel: string; exitLabel: string; defaults: StrategyParams }> = {
  breakout: {
    name: "Channel breakout",
    entryLabel: "Entry channel (days)",
    exitLabel: "Exit channel (days)",
    defaults: { id: "breakout", entry: 20, exit: 10, atrStop: 2 },
  },
  trend: {
    name: "Moving-average trend",
    entryLabel: "Fast MA (days)",
    exitLabel: "Slow MA (days)",
    defaults: { id: "trend", entry: 10, exit: 30, atrStop: 3 },
  },
};
